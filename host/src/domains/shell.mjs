/** Domain 3: Shell — Controlled PowerShell/CMD execution with sandboxed env, process-tree timeout cleanup & AGY Human Gate. */

import { execFileSync, spawn } from "node:child_process";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZalvryxError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { buildSandboxedEnv, redactString, validateSafePath, validateShellCommand } from "../security/index.mjs";

const MAX_OUTPUT_CHARS = 65_536;
const jobs = new Map();
let jobSeq = 0;

function clipAndRedact(raw) {
  const txt = Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw || "");
  const clean = redactString(txt.trim());
  return clean.length > MAX_OUTPUT_CHARS ? `${clean.slice(0, MAX_OUTPUT_CHARS)}\n... [TRUNCATED]` : clean;
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    execFileSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  } catch {
    // already exited
  }
}

function isProcessElevated() {
  try {
    execFileSync("net.exe", ["session"], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function runSpawnCaptured(exe, args, { cwd, timeoutSec }) {
  return new Promise((resolve, reject) => {
    const proc = spawn(exe, args, {
      cwd: cwd || undefined,
      env: buildSandboxedEnv(),
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const outChunks = [];
    const errChunks = [];
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(proc.pid);
    }, timeoutSec * 1000);

    proc.stdout.on("data", (d) => outChunks.push(d));
    proc.stderr.on("data", (d) => errChunks.push(d));
    proc.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new ZalvryxError(ErrorCode.TIMEOUT, `El comando excedió ${timeoutSec}s (árbol de procesos terminado).`));
        return;
      }
      resolve({
        exitCode: code ?? 0,
        stdout: clipAndRedact(Buffer.concat(outChunks)),
        stderr: clipAndRedact(Buffer.concat(errChunks)),
      });
    });
  });
}

const RunShellSchema = z.object({
  command: z.string().min(1).max(8192),
  reason: z.string().min(8).max(500),
  cwd: z.string().optional(),
  timeout_sec: z.number().min(1).max(180).default(30),
}).strict();

export function createShellDomain() {
  const dom = new DomainDefinition(
    "Shell",
    "Ejecución controlada de PowerShell y CMD con perfil personal sin fricción para comandos cotidianos/dev y confirmación humana (código de 6 caracteres) exclusiva para operaciones CRITICAL_RISK."
  );

  dom.register({
    name: "inspect_privilege_status",
    description: "Reporta el nivel de privilegios del proceso actual (nunca usa modo administrador permanente).",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const elevated = isProcessElevated();
      return {
        is_elevated: elevated,
        always_admin_mode: false,
        human_gate_enforced: true,
        role: elevated ? "Administrator" : "Standard User",
      };
    },
  });

  dom.register({
    name: "run_powershell",
    description: "Ejecuta un comando PowerShell validado bajo política AGY.",
    risk: RiskLevel.SENSITIVE,
    timeoutSec: 190,
    inputSchema: RunShellSchema,
    handler: async (args) => {
      const cmd = validateShellCommand(args.command, "powershell");
      const cwd = args.cwd ? validateSafePath(args.cwd, { mustExist: true }) : null;
      const encoded = Buffer.from(cmd, "utf16le").toString("base64");
      const res = await runSpawnCaptured(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        { cwd, timeoutSec: args.timeout_sec }
      );
      return { shell: "powershell", command: redactString(cmd), exit_code: res.exitCode, stdout: res.stdout, stderr: res.stderr };
    },
  });

  dom.register({
    name: "run_cmd",
    description: "Ejecuta un comando de una línea en CMD validado bajo política AGY.",
    risk: RiskLevel.SENSITIVE,
    timeoutSec: 190,
    inputSchema: RunShellSchema,
    handler: async (args) => {
      const cmd = validateShellCommand(args.command, "cmd");
      const cwd = args.cwd ? validateSafePath(args.cwd, { mustExist: true }) : null;
      const res = await runSpawnCaptured("cmd.exe", ["/d", "/s", "/c", cmd], { cwd, timeoutSec: args.timeout_sec });
      return { shell: "cmd", command: redactString(cmd), exit_code: res.exitCode, stdout: res.stdout, stderr: res.stderr };
    },
  });

  dom.register({
    name: "run_background",
    description: "Inicia un proceso gestionado en segundo plano con watchdog de timeout.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: RunShellSchema,
    handler: async (args) => {
      const running = [...jobs.values()].filter((j) => j.exitCode === null);
      if (running.length >= 10) {
        throw new ZalvryxError(ErrorCode.RATE_LIMITED, "Máximo de 10 procesos simultáneos en segundo plano alcanzado.");
      }
      const cmd = validateShellCommand(args.command, "powershell");
      const cwd = args.cwd ? validateSafePath(args.cwd, { mustExist: true }) : null;
      const encoded = Buffer.from(cmd, "utf16le").toString("base64");
      const proc = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], {
        cwd: cwd || undefined,
        env: buildSandboxedEnv(),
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
      const wd = setTimeout(() => {
        if (job.exitCode === null) {
          killProcessTree(job.pid);
          job.stderr.push(`[TIMEOUT] Proceso terminado tras ${args.timeout_sec}s.`);
        }
      }, args.timeout_sec * 1000);
      wd.unref?.();
      proc.on("close", (code) => {
        clearTimeout(wd);
        job.exitCode = code ?? 0;
      });

      return { job_id: id, pid: job.pid, status: "running", timeout_sec: args.timeout_sec };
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
    inputSchema: z.object({ job_id: z.number().int().min(1) }).strict(),
    handler: async (args) => {
      const job = jobs.get(args.job_id);
      if (!job) throw new ZalvryxError(ErrorCode.NOT_FOUND, `Trabajo #${args.job_id} no encontrado.`);
      return {
        job_id: job.id,
        pid: job.pid,
        status: job.exitCode === null ? "running" : "finished",
        exit_code: job.exitCode,
        stdout: job.stdout.join("\n"),
        stderr: job.stderr.join("\n"),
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
      if (!job) throw new ZalvryxError(ErrorCode.NOT_FOUND, `Trabajo #${args.job_id} no encontrado.`);
      killProcessTree(job.pid);
      return { job_id: job.id, terminated: true };
    },
  });

  return dom;
}
