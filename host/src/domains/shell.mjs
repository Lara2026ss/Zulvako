/** Domain 3: Shell — Enhanced PowerShell/CMD execution with auto pwsh detection, persistent warm sessions, execFile fast-path, UTF-8 without BOM, and AGY guards. */

import { execFile, execFileSync, spawn } from "node:child_process";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { assessCriticalShellCommand, buildSandboxedEnv, redactString, validateSafePath, validateShellCommand } from "../security/index.mjs";
import {
  DEFAULT_WARM_SESSION_NAME,
  applyTailGrep,
  clipAndRedactWithMeta,
  closeAllShellSessions,
  closeShellSession,
  detectPwsh,
  getOrCreateShellSession,
  killProcessTree,
  listShellSessions,
  prewarmDefaultShellSession,
  resolveShellExecutable,
  scheduleShellPrewarm,
  wrapPowerShellUtf8,
} from "./shell-session.mjs";

export {
  DEFAULT_WARM_SESSION_NAME,
  closeAllShellSessions,
  closeShellSession,
  detectPwsh,
  listShellSessions,
  prewarmDefaultShellSession,
  resolveShellExecutable,
  scheduleShellPrewarm,
};

const jobs = new Map();
let jobSeq = 0;

function clipAndRedact(raw) {
  return clipAndRedactWithMeta(raw).text;
}

function isProcessElevated() {
  try {
    execFileSync("net.exe", ["session"], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function resolveTimeoutMs(args) {
  if (args.timeout_ms !== undefined && args.timeout_ms !== null) {
    return Math.min(Math.max(Number(args.timeout_ms), 100), 180_000);
  }
  return Math.min(Math.max(Number(args.timeout_sec || 30) * 1000, 1000), 180_000);
}

function runSpawnCaptured(exe, args, { cwd, timeoutMs, envExtra = null, tail = null, grep = null }) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const proc = spawn(exe, args, {
      cwd: cwd || undefined,
      env: buildSandboxedEnv(envExtra),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const outChunks = [];
    const errChunks = [];
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(proc.pid);
    }, timeoutMs);
    timer.unref?.();

    proc.stdout.on("data", (d) => outChunks.push(d));
    proc.stderr.on("data", (d) => errChunks.push(d));
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new ZulvakoError(ErrorCode.TIMEOUT, `El comando excedió ${Math.round(timeoutMs / 1000)}s (árbol de procesos terminado).`));
        return;
      }
      const outRes = clipAndRedactWithMeta(applyTailGrep(Buffer.concat(outChunks).toString("utf8"), { tail, grep }));
      const errRes = clipAndRedactWithMeta(applyTailGrep(Buffer.concat(errChunks).toString("utf8"), { tail, grep }));
      resolve({
        exitCode: code ?? 0,
        stdout: outRes.text,
        stderr: errRes.text,
        truncated: outRes.truncated || errRes.truncated,
        durationMs: Date.now() - startedAt,
        timedOut: false,
      });
    });
  });
}

function runExecFileCaptured(bin, args = [], { cwd = null, timeoutMs = 30_000, envExtra = null, tail = null, grep = null } = {}) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const child = execFile(
      bin,
      args,
      {
        cwd: cwd || undefined,
        env: buildSandboxedEnv(envExtra),
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
      },
      (err, stdout, stderr) => {
        const outRes = clipAndRedactWithMeta(applyTailGrep(stdout || "", { tail, grep }));
        const errRes = clipAndRedactWithMeta(applyTailGrep(stderr || "", { tail, grep }));
        if (err && err.killed && err.signal) {
          reject(new ZulvakoError(ErrorCode.TIMEOUT, `execFile '${bin}' excedió ${Math.round(timeoutMs / 1000)}s.`));
          return;
        }
        const exitCode = err ? (typeof err.code === "number" ? err.code : 1) : 0;
        if (err && err.code === "ENOENT") {
          resolve({
            exitCode: 127,
            stdout: "",
            stderr: `Ejecutable no encontrado: '${bin}'.`,
            truncated: false,
            durationMs: Date.now() - startedAt,
            timedOut: false,
          });
          return;
        }
        resolve({
          exitCode,
          stdout: outRes.text,
          stderr: errRes.text || (exitCode !== 0 && err?.message ? clipAndRedact(err.message) : ""),
          truncated: outRes.truncated || errRes.truncated,
          durationMs: Date.now() - startedAt,
          timedOut: false,
        });
      }
    );
    child.unref?.();
  });
}

const RunShellSchema = z.object({
  command: z.string().min(1).max(8192),
  reason: z.string().min(8).max(500),
  cwd: z.string().optional(),
  shell: z.enum(["auto", "pwsh", "powershell", "cmd", "cold"]).optional(),
  session: z.string().min(1).max(64).optional(),
  env: z.record(z.string()).optional(),
  timeout_sec: z.number().min(1).max(180).default(30),
  timeout_ms: z.number().min(100).max(180_000).optional(),
  tail: z.number().int().min(1).max(5000).optional(),
  grep: z.string().max(500).optional(),
  dry_run: z.boolean().optional(),
}).strict();

const ExecFileSchema = z.object({
  bin: z.string().min(1).max(512),
  args: z.array(z.string().max(4096)).max(128).default([]),
  cwd: z.string().optional(),
  env: z.record(z.string()).optional(),
  timeout_sec: z.number().min(1).max(180).default(30),
  timeout_ms: z.number().min(100).max(180_000).optional(),
  tail: z.number().int().min(1).max(5000).optional(),
  grep: z.string().max(500).optional(),
  dry_run: z.boolean().optional(),
}).strict();

export function createShellDomain() {
  const dom = new DomainDefinition(
    "Shell",
    "Ejecución controlada de PowerShell (auto pwsh/5.1 + sesiones persistentes + UTF-8 sin BOM), CMD y execFile directo con perfil personal y confirmación humana exclusiva para CRITICAL_RISK."
  );

  dom.register({
    name: "inspect_privilege_status",
    description: "Reporta el nivel de privilegios del proceso actual y runtimes shell detectados.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const elevated = isProcessElevated();
      return {
        is_elevated: elevated,
        always_admin_mode: false,
        human_gate_enforced: true,
        role: elevated ? "Administrator" : "Standard User",
        pwsh: detectPwsh(),
        active_sessions: listShellSessions().length,
      };
    },
  });

  dom.register({
    name: "run_powershell",
    description: "Ejecuta un comando PowerShell (auto pwsh/5.1, UTF-8 estricto, sesión persistente opcional, tail/grep).",
    risk: RiskLevel.SENSITIVE,
    timeoutSec: 190,
    inputSchema: RunShellSchema,
    handler: async (args) => {
      const cmd = validateShellCommand(args.command, "powershell");
      const reqShell = args.shell === "cold" ? "auto" : (args.shell || "auto");
      const shellInfo = resolveShellExecutable(reqShell);
      if (args.dry_run === true) {
        const crit = assessCriticalShellCommand(cmd);
        if (crit.isCritical) {
          return {
            ok: false,
            dry_run: true,
            executed: false,
            requires_user_confirmation: true,
            code: "CRITICAL_RISK_SHELL_BLOCKED",
            shell: shellInfo.kind,
            command: redactString(cmd),
            risk_level: "critical",
            warning: crit.warning_for_user || "Operación CRITICAL_RISK detectada.",
          };
        }
        return {
          ok: true,
          dry_run: true,
          executed: false,
          requires_user_confirmation: false,
          shell: shellInfo.kind,
          command: redactString(cmd),
          risk_level: "sensitive",
          would_require_confirmation: false,
        };
      }

      const cwd = args.cwd ? validateSafePath(args.cwd, { mustExist: true }) : null;
      const timeoutMs = resolveTimeoutMs(args);
      const hasCustomEnv = Boolean(args.env && Object.keys(args.env).length > 0);

      if (args.session) {
        const sess = getOrCreateShellSession(args.session, {
          shell: reqShell,
          cwd,
          env: args.env || null,
          isolateCwd: false,
        });
        return sess.run(cmd, { cwd, timeoutMs, tail: args.tail, grep: args.grep });
      }

      if (args.shell !== "cold" && !hasCustomEnv) {
        const warmSess = getOrCreateShellSession(DEFAULT_WARM_SESSION_NAME, {
          shell: reqShell,
          isolateCwd: true,
        });
        return warmSess.run(cmd, { cwd, timeoutMs, tail: args.tail, grep: args.grep });
      }

      const utf8Wrapped = wrapPowerShellUtf8(cmd);
      const encoded = Buffer.from(utf8Wrapped, "utf16le").toString("base64");
      const res = await runSpawnCaptured(
        shellInfo.exe,
        ["-NoProfile", "-NonInteractive", "-NoLogo", "-OutputFormat", "Text", "-EncodedCommand", encoded],
        { cwd, timeoutMs, envExtra: args.env || null, tail: args.tail, grep: args.grep }
      );
      return {
        ok: res.exitCode === 0,
        shell: shellInfo.kind,
        ...(shellInfo.fallback_from ? { fallback_from: shellInfo.fallback_from } : {}),
        command: redactString(cmd),
        exit_code: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
        duration_ms: res.durationMs,
        truncated: res.truncated,
        cwd: cwd || process.cwd(),
        timed_out: res.timedOut,
      };
    },
  });

  dom.register({
    name: "run_cmd",
    description: "Ejecuta un comando de una línea en CMD con UTF-8 (chcp 65001) validado bajo política AGY.",
    risk: RiskLevel.SENSITIVE,
    timeoutSec: 190,
    inputSchema: RunShellSchema,
    handler: async (args) => {
      const cmd = validateShellCommand(args.command, "cmd");
      if (args.dry_run === true) {
        const crit = assessCriticalShellCommand(cmd);
        return {
          ok: !crit.isCritical,
          dry_run: true,
          executed: false,
          shell: "cmd",
          command: redactString(cmd),
          risk_level: crit.isCritical ? "critical" : "sensitive",
          ...(crit.isCritical ? { code: "CRITICAL_RISK_SHELL_BLOCKED", requires_user_confirmation: true, warning: crit.warning_for_user } : {}),
        };
      }
      const cwd = args.cwd ? validateSafePath(args.cwd, { mustExist: true }) : null;
      const timeoutMs = resolveTimeoutMs(args);
      const cmdUtf8 = /^chcp\s+65001/i.test(cmd) ? cmd : `chcp 65001>nul && ${cmd}`;
      const res = await runSpawnCaptured("cmd.exe", ["/d", "/s", "/c", cmdUtf8], {
        cwd,
        timeoutMs,
        envExtra: args.env || null,
        tail: args.tail,
        grep: args.grep,
      });
      return {
        ok: res.exitCode === 0,
        shell: "cmd",
        command: redactString(cmd),
        exit_code: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
        duration_ms: res.durationMs,
        truncated: res.truncated,
        cwd: cwd || process.cwd(),
        timed_out: res.timedOut,
      };
    },
  });

  dom.register({
    name: "exec_file",
    description: "Vía rápida directa vía execFile (sin interpolar shell) para git, node, npm, dotnet, python.",
    risk: RiskLevel.SENSITIVE,
    timeoutSec: 190,
    inputSchema: ExecFileSchema,
    handler: async (args) => {
      const bin = String(args.bin || "").trim();
      if (!bin || bin.includes("\0")) {
        throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "Binario inválido para exec_file.");
      }
      const safeArgs = (args.args || []).map((a) => {
        const s = String(a ?? "");
        if (s.includes("\0")) {
          throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "Byte nulo detectado en argumentos de exec_file.");
        }
        return s;
      });
      const joined = [bin, ...safeArgs].join(" ");
      validateShellCommand(joined, "powershell");
      const crit = assessCriticalShellCommand(joined, 0, { isExecFile: true, bin });
      if (args.dry_run === true) {
        return {
          ok: !crit.isCritical,
          dry_run: true,
          executed: false,
          shell: "exec_file",
          bin,
          args: safeArgs,
          risk_level: crit.isCritical ? "critical" : "sensitive",
          ...(crit.isCritical ? { code: "CRITICAL_RISK_SHELL_BLOCKED", requires_user_confirmation: true, warning: crit.warning_for_user } : {}),
        };
      }
      if (crit.isCritical) {
        return {
          ok: false,
          blocked: true,
          code: "CRITICAL_RISK_SHELL_BLOCKED",
          requires_user_confirmation: true,
          shell: "exec_file",
          command: redactString(joined),
          exit_code: 1,
          stdout: "",
          stderr: crit.warning_for_user || "Operación CRITICAL_RISK bloqueada en exec_file.",
          duration_ms: 0,
          truncated: false,
        };
      }
      const cwd = args.cwd ? validateSafePath(args.cwd, { mustExist: true }) : null;
      const timeoutMs = resolveTimeoutMs(args);
      const res = await runExecFileCaptured(bin, safeArgs, {
        cwd,
        timeoutMs,
        envExtra: args.env || null,
        tail: args.tail,
        grep: args.grep,
      });
      return {
        ok: res.exitCode === 0,
        shell: "exec_file",
        bin,
        args: safeArgs,
        command: redactString(joined),
        exit_code: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
        duration_ms: res.durationMs,
        truncated: res.truncated,
        cwd: cwd || process.cwd(),
        timed_out: res.timedOut,
      };
    },
  });

  dom.register({
    name: "list_sessions",
    description: "Lista sesiones PowerShell persistentes activas.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const items = listShellSessions();
      return { ok: true, count: items.length, sessions: items };
    },
  });

  dom.register({
    name: "close_session",
    description: "Cierra una sesión PowerShell persistente o todas (all: true).",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({ session: z.string().optional(), all: z.boolean().optional() }).strict(),
    handler: async (args) => {
      if (args.all) return closeAllShellSessions();
      return closeShellSession(args.session || "default");
    },
  });

  dom.register({
    name: "run_background",
    description: "Inicia un proceso gestionado en segundo plano con watchdog de timeout y UTF-8.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: RunShellSchema,
    handler: async (args) => {
      const cmd = validateShellCommand(args.command, "powershell");
      const shellInfo = resolveShellExecutable(args.shell || "auto");
      if (args.dry_run === true) {
        const crit = assessCriticalShellCommand(cmd);
        return {
          ok: !crit.isCritical,
          dry_run: true,
          executed: false,
          shell: shellInfo.kind,
          command: redactString(cmd),
          risk_level: crit.isCritical ? "critical" : "sensitive",
          ...(crit.isCritical ? { code: "CRITICAL_RISK_SHELL_BLOCKED", requires_user_confirmation: true, warning: crit.warning_for_user } : {}),
        };
      }
      const running = [...jobs.values()].filter((j) => j.exitCode === null);
      if (running.length >= 10) {
        throw new ZulvakoError(ErrorCode.RATE_LIMITED, "Máximo de 10 procesos simultáneos en segundo plano alcanzado.");
      }
      const cwd = args.cwd ? validateSafePath(args.cwd, { mustExist: true }) : null;
      const encoded = Buffer.from(wrapPowerShellUtf8(cmd), "utf16le").toString("base64");
      const proc = spawn(shellInfo.exe, ["-NoProfile", "-NonInteractive", "-NoLogo", "-EncodedCommand", encoded], {
        cwd: cwd || undefined,
        env: buildSandboxedEnv(args.env || null),
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      const id = ++jobSeq;
      const job = { id, pid: proc.pid || 0, command: redactString(cmd), stdout: [], stderr: [], exitCode: null };
      jobs.set(id, job);

      proc.stdout.on("data", (d) => {
        job.stdout.push(clipAndRedact(d));
        if (job.stdout.length > 250) job.stdout.shift();
      });
      proc.stderr.on("data", (d) => {
        job.stderr.push(clipAndRedact(d));
        if (job.stderr.length > 250) job.stderr.shift();
      });
      const timeoutMs = resolveTimeoutMs(args);
      const wd = setTimeout(() => {
        if (job.exitCode === null) {
          killProcessTree(job.pid);
          job.stderr.push(`[TIMEOUT] Proceso terminado tras ${Math.round(timeoutMs / 1000)}s.`);
        }
      }, timeoutMs);
      wd.unref?.();
      proc.on("error", (err) => {
        clearTimeout(wd);
        job.stderr.push(`[SPAWN_ERROR] ${redactString(err?.message || String(err))}`);
        job.exitCode = 1;
      });
      proc.on("close", (code) => {
        clearTimeout(wd);
        if (job.exitCode === null) job.exitCode = code ?? 0;
      });

      return { job_id: id, pid: job.pid, shell: shellInfo.kind, status: "running", timeout_sec: Math.round(timeoutMs / 1000) };
    },
  });

  dom.register({
    name: "list_jobs",
    description: "Lista todos los trabajos gestionados en segundo plano y su estado.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const items = [...jobs.values()].reverse().slice(0, 50).map((j) => ({
        job_id: j.id,
        pid: j.pid,
        command: j.command,
        status: j.exitCode === null ? "running" : "finished",
        exit_code: j.exitCode,
      }));
      return { count: items.length, jobs: items };
    },
  });

  dom.register({
    name: "get_job_output",
    description: "Obtiene la salida acumulada y el estado de un trabajo gestionado.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ job_id: z.number().int().min(1), tail: z.number().int().min(1).max(5000).optional() }).strict(),
    handler: async (args) => {
      const job = jobs.get(args.job_id);
      if (!job) throw new ZulvakoError(ErrorCode.NOT_FOUND, `Trabajo #${args.job_id} no encontrado.`);
      return {
        job_id: job.id,
        pid: job.pid,
        status: job.exitCode === null ? "running" : "finished",
        exit_code: job.exitCode,
        stdout: applyTailGrep(job.stdout.join("\n"), { tail: args.tail }),
        stderr: applyTailGrep(job.stderr.join("\n"), { tail: args.tail }),
      };
    },
  });

  dom.register({
    name: "stop_job",
    description: "Termina el árbol completo de procesos de un trabajo gestionado.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({ job_id: z.number().int().min(1) }).strict(),
    handler: async (args) => {
      const job = jobs.get(args.job_id);
      if (!job) throw new ZulvakoError(ErrorCode.NOT_FOUND, `Trabajo #${args.job_id} no encontrado.`);
      killProcessTree(job.pid);
      return { job_id: job.id, terminated: true };
    },
  });

  return dom;
}
