/** Domain 7: Dev — SDK detection, local Git inspection & diff, listening ports, and test/linter runner. */

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { buildSandboxedEnv, redactString, validateSafePath } from "../security/index.mjs";

const execFileAsync = promisify(execFile);

async function runCmdSafe(bin, args, { cwd = null, timeoutMs = 10_000 } = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      cwd: cwd || undefined,
      env: buildSandboxedEnv(),
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
    });
    return { code: 0, stdout: redactString(stdout.trim()), stderr: redactString(stderr.trim()) };
  } catch (err) {
    return {
      code: typeof err.code === "number" ? err.code : 1,
      stdout: redactString(String(err.stdout || "").trim()),
      stderr: redactString(String(err.stderr || err.message || "").trim()),
    };
  }
}

export function createDevDomain() {
  const dom = new DomainDefinition(
    "Dev",
    "Herramientas de desarrollo: detección de SDKs, inspección y diff de repositorios Git locales, puertos TCP en escucha y ejecución de pruebas."
  );

  dom.register({
    name: "detect_toolchains",
    description: "Detecta versiones instaladas de Node.js, npm, Git, Python, .NET y Rust.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const probes = [
        ["node", "node", ["--version"]],
        ["npm", "cmd.exe", ["/c", "npm", "--version"]],
        ["git", "git", ["--version"]],
        ["python", "python", ["--version"]],
        ["dotnet", "dotnet", ["--version"]],
        ["rustc", "rustc", ["--version"]],
      ];
      const toolchains = {};
      await Promise.all(
        probes.map(async ([name, bin, argv]) => {
          const r = await runCmdSafe(bin, argv, { timeoutMs: 4000 });
          toolchains[name] = {
            installed: r.code === 0,
            version: r.code === 0 ? r.stdout || r.stderr : null,
          };
        })
      );
      const availableCount = Object.values(toolchains).filter((v) => v.installed).length;
      return { available_count: availableCount, toolchains };
    },
  });

  dom.register({
    name: "inspect_git_repo",
    description: "Inspecciona rama actual, estado y últimos commits de un repositorio Git local.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ repo_dir: z.string().default(".") }).strict(),
    handler: async (args) => {
      const repo = validateSafePath(args.repo_dir, { mustExist: true });
      const b = await runCmdSafe("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repo });
      if (b.code !== 0) throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `No es un repositorio Git válido: ${repo}`);
      const st = await runCmdSafe("git", ["status", "--short"], { cwd: repo });
      const lg = await runCmdSafe("git", ["log", "-n", "5", "--oneline"], { cwd: repo });
      return {
        repo_dir: repo,
        branch: b.stdout,
        dirty_files: st.stdout ? st.stdout.split(/\r?\n/).filter(Boolean) : [],
        recent_commits: lg.stdout ? lg.stdout.split(/\r?\n/).filter(Boolean) : [],
      };
    },
  });

  dom.register({
    name: "git_diff_preview",
    description: "Obtiene resumen y diff acotado de cambios sin confirmar en un repositorio Git local.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ repo_dir: z.string().default(".") }).strict(),
    handler: async (args) => {
      const repo = validateSafePath(args.repo_dir, { mustExist: true });
      const stat = await runCmdSafe("git", ["diff", "--stat"], { cwd: repo });
      if (stat.code !== 0) throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `No es un repositorio Git válido: ${repo}`);
      const diff = await runCmdSafe("git", ["diff", "--unified=3"], { cwd: repo });
      return { repo_dir: repo, stat: stat.stdout, diff_preview: diff.stdout.slice(0, 25_000) };
    },
  });

  dom.register({
    name: "list_listening_ports",
    description: "Lista puertos TCP locales actualmente en estado LISTEN con su PID.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const r = await runCmdSafe("netstat.exe", ["-ano", "-p", "TCP"], { timeoutMs: 8000 });
      const listeners = [];
      for (const line of r.stdout.split(/\r?\n/)) {
        const m = line.trim().match(/^TCP\s+(\S+):(\d+)\s+\S+\s+LISTENING\s+(\d+)$/i);
        if (m) {
          listeners.push({ ip: m[1], port: Number(m[2]), pid: Number(m[3]) });
        }
      }
      listeners.sort((a, b) => a.port - b.port);
      return { count: listeners.length, listeners: listeners.slice(0, 100) };
    },
  });

  dom.register({
    name: "run_tests_or_linter",
    description: "Ejecuta herramientas de validación estándar (npm_test, node_test, pytest, dotnet_build).",
    risk: RiskLevel.SENSITIVE,
    timeoutSec: 190,
    inputSchema: z.object({
      cwd: z.string().min(1),
      tool: z.enum(["npm_test", "node_test", "pytest", "dotnet_build"]),
      timeout_sec: z.number().min(5).max(180).default(60),
    }).strict(),
    handler: async (args) => {
      const cwd = validateSafePath(args.cwd, { mustExist: true });
      const venvPy = path.join(cwd, ".venv", "Scripts", "python.exe");
      const pyBin = fs.existsSync(venvPy) ? venvPy : "python";
      const map = {
        npm_test: ["cmd.exe", ["/c", "npm", "test"]],
        node_test: ["node", ["--test"]],
        pytest: [pyBin, ["-m", "pytest", "-q"]],
        dotnet_build: ["dotnet", ["build", "--nologo"]],
      };
      const [bin, argv] = map[args.tool];
      const res = await runCmdSafe(bin, argv, { cwd, timeoutMs: args.timeout_sec * 1000 });
      return { tool: args.tool, exit_code: res.code, stdout: res.stdout.slice(0, 20_000), stderr: res.stderr.slice(0, 20_000) };
    },
  });

  return dom;
}
