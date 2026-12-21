/** Persistent PowerShell session manager (warm runspace) with FIFO queue, UTF-8, AbortSignal, idle TTL, and clean shutdown. */

import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import { ErrorCode, ZulvakoError } from "../contracts.mjs";
import { assessCriticalShellCommand, buildSandboxedEnv, redactString, validateShellCommand } from "../security/index.mjs";

const MAX_OUTPUT_CHARS = 65_536;
const DEFAULT_IDLE_TTL_MS = 10 * 60_000;
export const DEFAULT_WARM_SESSION_NAME = "default_session";
const sessions = new Map();
let cachedPwshProbe = null;
let exitHookRegistered = false;
let prewarmTimer = null;

export function clipAndRedactWithMeta(raw) {
  const txt = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw || "");
  const clean = redactString(txt.replace(/^\uFEFF/, "").trim());
  if (clean.length <= MAX_OUTPUT_CHARS) {
    return { text: clean, truncated: false };
  }
  const headLen = Math.floor(MAX_OUTPUT_CHARS * 0.45);
  const tailLen = Math.floor(MAX_OUTPUT_CHARS * 0.45);
  const omitted = clean.length - headLen - tailLen;
  return {
    text: `${clean.slice(0, headLen)}\n... [TRUNCATED ${omitted} chars] ...\n${clean.slice(clean.length - tailLen)}`,
    truncated: true,
  };
}

export function applyTailGrep(text, { tail = null, grep = null } = {}) {
  let out = String(text || "");
  if (!out) return out;
  if (grep) {
    let rx = null;
    try {
      rx = new RegExp(String(grep), "i");
    } catch {
      const needle = String(grep).toLowerCase();
      rx = { test: (line) => line.toLowerCase().includes(needle) };
    }
    out = out.split(/\r?\n/).filter((line) => rx.test(line)).join("\n");
  }
  if (tail && Number.isFinite(Number(tail)) && Number(tail) > 0) {
    const lines = out.replace(/(?:\r?\n)+$/, "").split(/\r?\n/);
    if (lines.length > Number(tail)) {
      out = lines.slice(lines.length - Number(tail)).join("\n");
    } else {
      out = lines.join("\n");
    }
  }
  return out;
}

export function killProcessTree(pid) {
  if (!pid) return;
  try {
    execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } catch {
    // already exited
  }
}

export function detectPwsh({ refresh = false } = {}) {
  if (!refresh && cachedPwshProbe) return cachedPwshProbe;
  try {
    const out = execFileSync("where.exe", ["pwsh.exe"], { encoding: "utf8", windowsHide: true, timeout: 2500, stdio: ["ignore", "pipe", "ignore"] });
    const first = String(out || "").split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) {
      let version = null;
      try {
        version = execFileSync(first, ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"], {
          encoding: "utf8",
          windowsHide: true,
          timeout: 4000,
        }).trim();
      } catch {}
      cachedPwshProbe = { available: true, path: first, version };
      return cachedPwshProbe;
    }
  } catch {}
  cachedPwshProbe = { available: false, path: null, version: null };
  return cachedPwshProbe;
}

export function resolveShellExecutable(requested = "auto") {
  const req = String(requested || "auto").trim().toLowerCase();
  if (req === "cmd") {
    return { kind: "cmd", exe: "cmd.exe" };
  }
  if (req === "powershell" || req === "ps5") {
    return { kind: "powershell", exe: "powershell.exe" };
  }
  const pwsh = detectPwsh();
  if (req === "pwsh" || req === "ps7") {
    if (pwsh.available && pwsh.path) return { kind: "pwsh", exe: pwsh.path };
    return { kind: "powershell", exe: "powershell.exe", fallback_from: "pwsh" };
  }
  // auto
  if (pwsh.available && pwsh.path) return { kind: "pwsh", exe: pwsh.path };
  return { kind: "powershell", exe: "powershell.exe" };
}

export function wrapPowerShellUtf8(cmd) {
  return `$ProgressPreference = 'SilentlyContinue'; [Console]::InputEncoding = [Text.UTF8Encoding]::new($false); [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding;\n${cmd}`;
}

function registerExitHook() {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once("exit", () => {
    for (const s of sessions.values()) {
      s.destroyNow();
    }
    sessions.clear();
  });
}

const SESSION_INIT_SCRIPT = [
  "$ProgressPreference = 'SilentlyContinue'",
  "$ErrorActionPreference = 'Continue'",
  "[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)",
  "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)",
  "$OutputEncoding = [Console]::OutputEncoding",
].join("; ") + "\r\n";

class PersistentShellSession {
  constructor(name, { shell = "auto", idleTtlMs = DEFAULT_IDLE_TTL_MS, cwd = null, env = null, isolateCwd = false } = {}) {
    this.name = String(name || "default");
    this.requestedShell = shell;
    this.idleTtlMs = Math.max(5_000, Number(idleTtlMs) || DEFAULT_IDLE_TTL_MS);
    this.initialCwd = cwd || null;
    this.envExtra = env || null;
    this.isolateCwd = Boolean(isolateCwd);
    this.proc = null;
    this.shellInfo = null;
    this.queue = Promise.resolve();
    this.lastUsedAt = Date.now();
    this.idleTimer = null;
    this.commandCount = 0;
    this.destroyed = false;
    this.currentCwd = cwd || process.cwd();
  }

  _unrefProcessHandles() {
    if (!this.proc) return;
    this.proc.unref?.();
    this.proc.stdin?.unref?.();
    this.proc.stdout?.unref?.();
    this.proc.stderr?.unref?.();
  }

  _refProcessHandles() {
    if (!this.proc) return;
    this.proc.ref?.();
    this.proc.stdout?.ref?.();
    this.proc.stderr?.ref?.();
  }

  _resetIdleTimer() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      this.close();
    }, this.idleTtlMs);
    this.idleTimer.unref?.();
  }

  _ensureProcess() {
    if (this.destroyed) {
      throw new ZulvakoError(ErrorCode.EXECUTION_ERROR, `La sesión PowerShell '${this.name}' está cerrada.`);
    }
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) {
      return;
    }
    const info = resolveShellExecutable(this.requestedShell === "cmd" ? "auto" : this.requestedShell);
    this.shellInfo = info;
    const args = ["-NoProfile", "-NonInteractive", "-NoLogo", "-Command", "-"];
    this.proc = spawn(info.exe, args, {
      cwd: this.currentCwd || this.initialCwd || undefined,
      env: buildSandboxedEnv(this.envExtra),
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stdout.setEncoding("utf8");
    this.proc.stderr.setEncoding("utf8");
    this.proc.stdin?.on("error", () => {});
    this.proc.stdout?.on("error", () => {});
    this.proc.stderr?.on("error", () => {});
    this.proc.on("exit", () => {
      this.proc = null;
    });
    this.proc.on("error", () => {
      this.proc = null;
    });
    this.proc.stdin.write(SESSION_INIT_SCRIPT);
    this._unrefProcessHandles();
    this._resetIdleTimer();
  }

  run(command, { cwd = null, timeoutMs = 30_000, signal = null, tail = null, grep = null } = {}) {
    const cmd = validateShellCommand(command, "powershell");
    const crit = assessCriticalShellCommand(cmd);
    if (crit.isCritical) {
      return Promise.resolve({
        ok: false,
        blocked: true,
        code: "CRITICAL_RISK_SHELL_BLOCKED",
        requires_user_confirmation: true,
        shell: this.shellInfo?.kind || "powershell",
        session: this.name,
        command: redactString(cmd),
        exit_code: 1,
        stdout: "",
        stderr: crit.warning_for_user || "Operación CRITICAL_RISK bloqueada en sesión persistente.",
        duration_ms: 0,
        truncated: false,
        cwd: this.currentCwd,
        timed_out: false,
      });
    }

    const task = this.queue.then(async () => {
      try {
        return await this._runInternal(cmd, { cwd, timeoutMs, signal, tail, grep });
      } catch (err) {
        // Auto-recover once if warm session process died while idle before executing
        if (!signal?.aborted && !this.destroyed && String(err?.message || "").includes("terminó inesperadamente") && !this.proc) {
          return this._runInternal(cmd, { cwd, timeoutMs, signal, tail, grep });
        }
        throw err;
      }
    });
    // Keep queue moving even if one command rejects
    this.queue = task.catch(() => {});
    return task;
  }

  _runInternal(cmd, { cwd, timeoutMs, signal, tail, grep }) {
    return new Promise((resolve, reject) => {
      const startedAt = Date.now();
      this.lastUsedAt = startedAt;
      try {
        this._ensureProcess();
      } catch (err) {
        reject(err);
        return;
      }

      const proc = this.proc;
      if (!proc || !proc.stdin || proc.stdin.destroyed) {
        reject(new ZulvakoError(ErrorCode.EXECUTION_ERROR, `No se pudo inicializar el proceso PowerShell '${this.name}'.`));
        return;
      }

      const token = crypto.randomBytes(6).toString("hex");
      const endOutPrefix = `__ZLV_OUT_${token}__`;
      const endErrMarker = `__ZLV_ERR_${token}__`;

      let stdoutBuf = "";
      let stderrBuf = "";
      let outDone = false;
      let errDone = false;
      let settled = false;
      let exitCode = 0;
      let reportedCwd = this.currentCwd;

      const cleanup = () => {
        if (timer) clearTimeout(timer);
        proc.stdout.off("data", onStdout);
        proc.stderr.off("data", onStderr);
        proc.off("exit", onExit);
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        this._unrefProcessHandles();
      };

      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        this._resetIdleTimer();
        this.commandCount += 1;
        this.currentCwd = reportedCwd || this.currentCwd;
        const outClean = clipAndRedactWithMeta(applyTailGrep(stdoutBuf.replace(/\r?\n$/, ""), { tail, grep }));
        const errClean = clipAndRedactWithMeta(applyTailGrep(stderrBuf.replace(/\r?\n$/, ""), { tail, grep }));
        resolve({
          ok: exitCode === 0,
          shell: this.shellInfo?.kind || "powershell",
          session: this.name,
          persistent: true,
          command: redactString(cmd),
          exit_code: exitCode,
          stdout: outClean.text,
          stderr: errClean.text,
          duration_ms: Date.now() - startedAt,
          truncated: outClean.truncated || errClean.truncated,
          cwd: this.currentCwd,
          timed_out: false,
        });
      };

      const parseOutDone = () => {
        const idx = stdoutBuf.indexOf(endOutPrefix);
        if (idx === -1) return false;
        const after = stdoutBuf.slice(idx + endOutPrefix.length);
        const nl = after.indexOf("\n");
        if (nl === -1) return false;
        const metaLine = after.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(0, idx);
        const sep = metaLine.indexOf("|");
        if (sep !== -1) {
          const parsedCode = Number(metaLine.slice(0, sep));
          if (Number.isFinite(parsedCode)) exitCode = parsedCode;
          const cwdPart = metaLine.slice(sep + 1).trim();
          if (cwdPart) reportedCwd = cwdPart;
        }
        return true;
      };

      const parseErrDone = () => {
        const idx = stderrBuf.indexOf(endErrMarker);
        if (idx === -1) return false;
        stderrBuf = stderrBuf.slice(0, idx);
        return true;
      };

      const onStdout = (chunk) => {
        stdoutBuf += chunk;
        if (!outDone && parseOutDone()) {
          outDone = true;
          if (errDone) finish();
        }
      };

      const onStderr = (chunk) => {
        stderrBuf += chunk;
        if (!errDone && parseErrDone()) {
          errDone = true;
          if (outDone) finish();
        }
      };

      const onExit = (code) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new ZulvakoError(ErrorCode.EXECUTION_ERROR, `Sesión PowerShell '${this.name}' terminó inesperadamente (code=${code ?? -1}).`));
      };

      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        this.destroyNow();
        reject(new ZulvakoError(ErrorCode.CANCELLED || ErrorCode.TIMEOUT, `Comando abortado en sesión '${this.name}'. Sesión reiniciada.`));
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        this.destroyNow();
        reject(new ZulvakoError(ErrorCode.TIMEOUT, `Comando excedió ${Math.round(timeoutMs / 1000)}s en sesión '${this.name}'. Proceso reiniciado.`));
      }, timeoutMs);
      timer.unref?.();

      this._refProcessHandles();
      proc.stdout.on("data", onStdout);
      proc.stderr.on("data", onStderr);
      proc.on("exit", onExit);
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const targetCwd = this.isolateCwd ? (cwd || process.cwd()) : cwd;
      const escapedCwd = targetCwd ? String(targetCwd).replace(/'/g, "''") : "";
      let fullCmd = cmd;
      if (this.isolateCwd && escapedCwd) {
        fullCmd = `$__zlv_prev_cwd = (Get-Location).Path; Set-Location -LiteralPath '${escapedCwd}'; try {\n${cmd}\n} finally { $__zlv_exec_cwd = (Get-Location).Path; try { Set-Location -LiteralPath $__zlv_prev_cwd } catch {} }`;
      } else if (escapedCwd) {
        fullCmd = `Set-Location -LiteralPath '${escapedCwd}'; ${cmd}`;
      }
      const b64 = Buffer.from(fullCmd, "utf8").toString("base64");
      const cwdExpr = this.isolateCwd && escapedCwd ? "$(if ($__zlv_exec_cwd) { $__zlv_exec_cwd } else { (Get-Location).Path })" : "$((Get-Location).Path)";
      const payload = `$global:LASTEXITCODE = 0; $__zlv_exec_cwd = $null; try { . ([scriptblock]::Create([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))); $__zlv_ok = $?; $__zlv_code = if ($global:LASTEXITCODE -is [int] -and $global:LASTEXITCODE -ne 0) { $global:LASTEXITCODE } elseif (-not $__zlv_ok) { 1 } else { 0 } } catch { [Console]::Error.WriteLine($_.Exception.Message); $__zlv_code = 1 }; [Console]::Error.WriteLine('${endErrMarker}'); [Console]::Out.WriteLine("${endOutPrefix}$__zlv_code|${cwdExpr}"); [Console]::Out.Flush(); [Console]::Error.Flush()\r\n`;

      try {
        proc.stdin.write(payload, "utf8");
      } catch (err) {
        if (!settled) {
          settled = true;
          cleanup();
          this.destroyNow();
          reject(err);
        }
      }
    });
  }

  destroyNow() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const p = this.proc;
    this.proc = null;
    if (p && p.pid) {
      killProcessTree(p.pid);
    }
  }

  close() {
    this.destroyed = true;
    this.destroyNow();
  }

  info() {
    return {
      name: this.name,
      shell: this.shellInfo?.kind || this.requestedShell,
      pid: this.proc?.pid || null,
      alive: Boolean(this.proc && this.proc.exitCode === null),
      cwd: this.currentCwd,
      command_count: this.commandCount,
      last_used_at: new Date(this.lastUsedAt).toISOString(),
    };
  }
}

export function getOrCreateShellSession(name = "default", opts = {}) {
  registerExitHook();
  const key = String(name || "default").trim() || "default";
  const existing = sessions.get(key);
  if (existing && !existing.destroyed) {
    return existing;
  }
  if (sessions.size >= 8) {
    // Evict oldest session
    const oldestKey = sessions.keys().next().value;
    if (oldestKey) {
      sessions.get(oldestKey)?.close();
      sessions.delete(oldestKey);
    }
  }
  const s = new PersistentShellSession(key, opts);
  sessions.set(key, s);
  return s;
}

export function closeShellSession(name = "default") {
  const key = String(name || "default").trim() || "default";
  const s = sessions.get(key);
  if (!s) return { ok: true, session: key, closed: false };
  s.close();
  sessions.delete(key);
  return { ok: true, session: key, closed: true };
}

export function closeAllShellSessions() {
  if (prewarmTimer) {
    clearTimeout(prewarmTimer);
    prewarmTimer = null;
  }
  let count = 0;
  for (const [, s] of sessions.entries()) {
    s.close();
    count += 1;
  }
  sessions.clear();
  return { ok: true, closed_count: count };
}

export function listShellSessions() {
  return [...sessions.values()].map((s) => s.info());
}

export async function prewarmDefaultShellSession({ shell = "auto", cwd = null } = {}) {
  const sess = getOrCreateShellSession(DEFAULT_WARM_SESSION_NAME, {
    shell,
    cwd,
    isolateCwd: true,
  });
  if (sess.commandCount > 0 && sess.proc && sess.proc.exitCode === null) {
    return sess.info();
  }
  await sess.run("$null", { timeoutMs: 12_000 });
  return sess.info();
}

export function scheduleShellPrewarm({ delayMs = 45, shell = "auto" } = {}) {
  if (process.env.ZULVAKO_NO_SHELL_PREWARM === "1") return;
  const existing = sessions.get(DEFAULT_WARM_SESSION_NAME);
  if (existing && !existing.destroyed && existing.proc) return;
  if (prewarmTimer) return;
  prewarmTimer = setTimeout(() => {
    prewarmTimer = null;
    prewarmDefaultShellSession({ shell }).catch(() => {});
  }, Math.max(5, Number(delayMs) || 45));
  prewarmTimer.unref?.();
}
