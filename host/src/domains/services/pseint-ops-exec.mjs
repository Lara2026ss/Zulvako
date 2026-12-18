/**
 * PSeInt Execution, Export & Visual Capture Operations: run, export, capture.
 */
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZalvryxError } from "../../contracts.mjs";
import { buildSandboxedEnv, validateSafePath } from "../../security/index.mjs";
import { defaultCapturePath, findPseintBinaries } from "./pseint-templates.mjs";
import { buildExecutionTranscript, runPseintCli } from "./pseint-cli.mjs";
import { captureWindowByProcess, renderPseintConsolePng } from "./pseint-console-capture.mjs";
import { renderPseintFlowchartPng } from "./pseint-flowchart.mjs";

const execFileAsync = promisify(execFile);

export function registerPseintExecOps(dom) {
  dom.register({
    name: "pseint_run",
    description: "Ejecuta un archivo .psc con el intérprete real de PSeInt (pseint.exe --nouser --fixwincharset) y entradas para 'Leer'.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z
      .object({
        path: z.string().min(1),
        stdin_lines: z.array(z.string()).default([]),
        profile: z.string().min(1).optional(),
        noinput: z.boolean().default(false),
        seed: z.number().int().optional(),
        timeout_ms: z.number().int().min(500).max(30000).default(8000),
      })
      .strict(),
    handler: async (args) => {
      const filePath = validateSafePath(args.path, { mustExist: true });
      const bins = findPseintBinaries();
      if (!bins.cli_exe) {
        throw new ZalvryxError(
          ErrorCode.NOT_FOUND,
          "No se encontró el intérprete CLI 'pseint.exe'. Instala PSeInt desde https://pseint.sourceforge.net/"
        );
      }
      const res = await runPseintCli({
        cliExe: bins.cli_exe,
        filePath,
        stdinLines: args.stdin_lines,
        profile: args.profile || "",
        noinput: args.noinput,
        seed: args.seed ?? null,
        timeoutMs: args.timeout_ms,
      });
      const transcript = buildExecutionTranscript(res.stdout, args.stdin_lines, res.exit_code).map((l) => l.text);
      return { ...res, transcript };
    },
  });

  dom.register({
    name: "pseint_export",
    description: "Exporta un archivo .psc a otro lenguaje (py3, cpp, c, java, js, html, php, pas, bas, vb) usando psexport.exe.",
    risk: RiskLevel.WRITE,
    inputSchema: z
      .object({
        path: z.string().min(1),
        language: z.enum(["bas", "c", "cpp", "html", "java", "js", "pas", "php", "py2", "py3", "vb"]),
        output_path: z.string().min(1),
      })
      .strict(),
    handler: async (args) => {
      const filePath = validateSafePath(args.path, { mustExist: true });
      const outPath = validateSafePath(args.output_path);
      const bins = findPseintBinaries();
      if (!bins.cli_exe || !bins.export_exe) {
        throw new ZalvryxError(ErrorCode.NOT_FOUND, "No se encontró pseint.exe o psexport.exe en la instalación de PSeInt.");
      }

      const psdPath = path.join(os.tmpdir(), `zalvryx_pseint_exp_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.psd`);
      try {
        await runPseintCli({ cliExe: bins.cli_exe, filePath, extraArgs: ["--draw", psdPath], timeoutMs: 8000 });
        if (!fs.existsSync(psdPath)) {
          throw new ZalvryxError(ErrorCode.EXECUTION_FAILED, "No se pudo generar el archivo intermedio .psd para exportar.");
        }
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        await execFileAsync(bins.export_exe, [`--lang=${args.language}`, psdPath, outPath], {
          env: buildSandboxedEnv(),
          timeout: 8000,
          windowsHide: true,
        });
        return {
          path: outPath,
          language: args.language,
          size_bytes: fs.statSync(outPath).size,
        };
      } finally {
        if (fs.existsSync(psdPath)) {
          try { fs.unlinkSync(psdPath); } catch {}
        }
      }
    },
  });

  dom.register({
    name: "pseint_capture",
    description: "Toma una captura PNG realista de PSeInt: 'console' (ventana de ejecución con entradas/salidas reales), 'editor' (ventana real de wxPSeInt.exe) o 'flowchart' (diagrama de flujo psdraw3.exe).",
    risk: RiskLevel.WRITE,
    inputSchema: z
      .object({
        path: z.string().min(1),
        mode: z.enum(["console", "editor", "flowchart"]).default("console"),
        stdin_lines: z.array(z.string()).default([]),
        output_path: z.string().min(1).optional(),
        theme: z.enum(["classic", "dark"]).default("classic"),
        profile: z.string().min(1).optional(),
        wait_ms: z.number().int().min(500).max(10000).default(2500),
        close_after: z.boolean().default(false),
      })
      .strict(),
    handler: async (args) => {
      const filePath = validateSafePath(args.path, { mustExist: true });
      const bins = findPseintBinaries();
      const outPath = args.output_path
        ? validateSafePath(args.output_path)
        : defaultCapturePath(`pseint_${args.mode}`);

      if (args.mode === "console") {
        if (!bins.cli_exe) {
          throw new ZalvryxError(ErrorCode.NOT_FOUND, "No se encontró pseint.exe para ejecutar y capturar la consola.");
        }
        const execRes = await runPseintCli({
          cliExe: bins.cli_exe,
          filePath,
          stdinLines: args.stdin_lines,
          profile: args.profile || "",
          timeoutMs: 10000,
        });
        const transcriptLines = buildExecutionTranscript(execRes.stdout, args.stdin_lines, execRes.exit_code);
        const title = `PSeInt - Ejecución (${path.basename(filePath)})`;
        const img = await renderPseintConsolePng({
          title,
          transcriptLines,
          outPath,
          theme: args.theme,
        });
        return {
          mode: "console",
          ...img,
          exit_code: execRes.exit_code,
          transcript: transcriptLines.map((l) => l.text),
        };
      }

      if (args.mode === "flowchart") {
        if (!bins.cli_exe) {
          throw new ZalvryxError(ErrorCode.NOT_FOUND, "No se encontró pseint.exe para validar y generar el diagrama.");
        }
        const val = await runPseintCli({ cliExe: bins.cli_exe, filePath, extraArgs: ["--norun"], profile: args.profile || "" });
        if (val.exit_code !== 0) {
          throw new ZalvryxError(ErrorCode.VALIDATION_FAILED, `El pseudocódigo tiene errores de sintaxis: ${val.stdout || val.stderr}`);
        }
        const sourceText = fs.readFileSync(filePath, "utf8");
        const title = `PSeInt - Diagrama de flujo (${path.basename(filePath)})`;
        const img = await renderPseintFlowchartPng({
          title,
          sourceText,
          outPath,
          theme: args.theme,
        });
        return { mode: "flowchart", ...img };
      }

      if (!bins.gui_exe) {
        throw new ZalvryxError(ErrorCode.NOT_FOUND, "No se encontró wxPSeInt.exe para capturar la ventana del editor.");
      }
      const cap = await captureWindowByProcess({
        processNames: ["wxPSeInt"],
        launchExe: bins.gui_exe,
        launchArgs: [filePath],
        waitMs: args.wait_ms,
        outPath,
        closeAfter: args.close_after,
      });
      return { mode: "editor", ...cap };
    },
  });
}
