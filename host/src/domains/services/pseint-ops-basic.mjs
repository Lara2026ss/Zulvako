/**
 * PSeInt Basic Operations: status, validate, template, write, edit, open.
 */
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../../contracts.mjs";
import { buildSandboxedEnv, validateSafePath } from "../../security/index.mjs";
import { EXPORT_LANGUAGES, PSEINT_TEMPLATES, findPseintBinaries } from "./pseint-templates.mjs";
import { runPseintCli, validatePseintCode } from "./pseint-cli.mjs";

const execFileAsync = promisify(execFile);

export function registerPseintBasicOps(dom) {
  dom.register({
    name: "pseint_status",
    description: "Detecta PSeInt en Windows, todos sus ejecutables (wxPSeInt, pseint, psdraw3, psexport, pseval, psterm), perfiles e instancias activas.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const bins = findPseintBinaries();
      let running = false;
      let pids = [];
      try {
        const { stdout } = await execFileAsync(
          "tasklist.exe",
          ["/FI", "IMAGENAME eq wxPSeInt.exe", "/FO", "CSV", "/NH"],
          { env: buildSandboxedEnv(), timeout: 5000, windowsHide: true }
        );
        for (const line of stdout.split(/\r?\n/)) {
          const m = line.match(/^"wxPSeInt\.exe","(\d+)"/i);
          if (m) {
            running = true;
            pids.push(Number(m[1]));
          }
        }
      } catch {}
      return {
        ...bins,
        export_languages: EXPORT_LANGUAGES,
        running,
        pids,
        download_url: "https://pseint.sourceforge.net/",
      };
    },
  });

  dom.register({
    name: "pseint_validate",
    description: "Valida sintaxis de pseudocódigo PSeInt (.psc o código directo): análisis estructural + compilación real con pseint.exe --norun.",
    risk: RiskLevel.READ,
    inputSchema: z
      .object({
        path: z.string().min(1).optional(),
        code: z.string().min(1).optional(),
        use_cli: z.boolean().default(true),
        profile: z.string().min(1).optional(),
      })
      .strict(),
    handler: async (args) => {
      if (!args.path && !args.code) {
        throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "Proporciona 'path' o 'code' para validar.");
      }
      let source = args.code || "";
      let resolvedPath = null;
      if (args.path) {
        resolvedPath = validateSafePath(args.path, { mustExist: true });
        source = fs.readFileSync(resolvedPath, "utf8");
      }

      const structural = validatePseintCode(source);
      const bins = findPseintBinaries();
      let cliValidation = null;

      if (args.use_cli && bins.cli_exe) {
        let targetFile = resolvedPath;
        let tmpFile = null;
        if (!targetFile) {
          tmpFile = path.join(os.tmpdir(), `zulvako_val_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.psc`);
          fs.writeFileSync(tmpFile, source, "utf8");
          targetFile = tmpFile;
        }
        try {
          const res = await runPseintCli({
            cliExe: bins.cli_exe,
            filePath: targetFile,
            profile: args.profile || "",
            extraArgs: ["--norun"],
            timeoutMs: 6000,
          });
          cliValidation = {
            checked: true,
            exit_code: res.exit_code,
            valid: res.exit_code === 0,
            output: res.stdout || res.stderr || "",
          };
        } finally {
          if (tmpFile && fs.existsSync(tmpFile)) {
            try { fs.unlinkSync(tmpFile); } catch {}
          }
        }
      }

      return {
        path: resolvedPath,
        ...structural,
        valid: cliValidation ? structural.valid && cliValidation.valid : structural.valid,
        cli_validation: cliValidation,
      };
    },
  });

  dom.register({
    name: "pseint_template",
    description: "Genera una plantilla PSeInt limpia (simple o avanzada) y opcionalmente la guarda en un archivo .psc.",
    risk: RiskLevel.WRITE,
    inputSchema: z
      .object({
        template: z.enum(["secuencial", "condicional_si", "segun_caso", "ciclo_para", "ciclo_mientras", "arreglos", "subproceso_funcion"]),
        process_name: z.string().regex(/^[A-Za-z_]\w*$/).default("mi_algoritmo"),
        path: z.string().min(1).optional(),
      })
      .strict(),
    handler: async (args) => {
      const code = PSEINT_TEMPLATES[args.template](args.process_name);
      let writtenPath = null;
      if (args.path) {
        writtenPath = validateSafePath(args.path);
        fs.mkdirSync(path.dirname(writtenPath), { recursive: true });
        fs.writeFileSync(writtenPath, code, "utf8");
      }
      return { template: args.template, path: writtenPath, code };
    },
  });

  dom.register({
    name: "pseint_write",
    description: "Crea o sobrescribe un archivo .psc con validación estructural automática y opción de abrirlo en PSeInt.",
    risk: RiskLevel.WRITE,
    inputSchema: z
      .object({
        path: z.string().min(1),
        code: z.string().min(1),
        auto_open: z.boolean().default(false),
      })
      .strict(),
    handler: async (args) => {
      const target = validateSafePath(args.path);
      if (!target.toLowerCase().endsWith(".psc")) {
        throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "El archivo debe tener extensión .psc");
      }
      const validation = validatePseintCode(args.code);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, args.code, "utf8");

      let opened = false;
      if (args.auto_open) {
        const bins = findPseintBinaries();
        const exe = bins.gui_exe || bins.cli_exe;
        if (exe) {
          const child = spawn(exe, [target], { detached: true, stdio: "ignore", windowsHide: false });
          child.unref();
          opened = true;
        }
      }
      return { path: target, bytes: Buffer.byteLength(args.code, "utf8"), validation, opened };
    },
  });

  dom.register({
    name: "pseint_edit",
    description: "Edita atómicamente un archivo .psc existente (reemplazo exacto de bloque) y valida la estructura resultante.",
    risk: RiskLevel.WRITE,
    inputSchema: z
      .object({
        path: z.string().min(1),
        target: z.string().min(1),
        replacement: z.string(),
      })
      .strict(),
    handler: async (args) => {
      const filePath = validateSafePath(args.path, { mustExist: true });
      const original = fs.readFileSync(filePath, "utf8");
      if (!original.includes(args.target)) {
        throw new ZulvakoError(ErrorCode.NOT_FOUND, "El bloque 'target' no se encontró en el archivo .psc.");
      }
      const updated = original.replace(args.target, args.replacement);
      const validation = validatePseintCode(updated);
      fs.writeFileSync(filePath, updated, "utf8");
      return { path: filePath, validation };
    },
  });

  dom.register({
    name: "pseint_open",
    description: "Abre un archivo .psc en la interfaz gráfica de PSeInt (editor wxPSeInt.exe o diagrama de flujo psdraw3.exe).",
    risk: RiskLevel.WRITE,
    inputSchema: z
      .object({
        path: z.string().min(1),
        mode: z.enum(["editor", "flowchart"]).default("editor"),
      })
      .strict(),
    handler: async (args) => {
      const filePath = validateSafePath(args.path, { mustExist: true });
      const bins = findPseintBinaries();
      if (!bins.installed) {
        throw new ZulvakoError(
          ErrorCode.NOT_FOUND,
          "PSeInt no está instalado en rutas estándar. Descárgalo en https://pseint.sourceforge.net/"
        );
      }

      if (args.mode === "flowchart") {
        if (!bins.cli_exe || !bins.draw_exe) {
          throw new ZulvakoError(ErrorCode.NOT_FOUND, "No se encontró pseint.exe o psdraw3.exe para abrir el diagrama.");
        }
        const psdPath = path.join(os.tmpdir(), `zulvako_pseint_draw_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.psd`);
        await runPseintCli({ cliExe: bins.cli_exe, filePath, extraArgs: ["--draw", psdPath], timeoutMs: 8000 });
        const child = spawn(bins.draw_exe, [psdPath], { detached: true, stdio: "ignore", windowsHide: false });
        child.unref();
        return { opened: true, mode: "flowchart", executable: bins.draw_exe, path: filePath, psd_path: psdPath };
      }

      const exe = bins.gui_exe || bins.cli_exe;
      const child = spawn(exe, [filePath], { detached: true, stdio: "ignore", windowsHide: false });
      child.unref();
      return { opened: true, mode: "editor", executable: exe, path: filePath };
    },
  });
}
