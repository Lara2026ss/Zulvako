/**
 * PSeInt Structural Validator, Transcript Builder & Hardened CLI Runner.
 */
import { spawn } from "node:child_process";
import { buildSandboxedEnv, redactString } from "../../security/index.mjs";

export function validatePseintCode(code) {
  const lines = String(code || "").split(/\r?\n/);
  const errors = [];
  const warnings = [];
  const variables = [];
  const subprocesses = [];
  let processName = null;

  const blockPairs = [
    { open: /^(proceso|algoritmo)\s+([A-Za-z_]\w*)/i, close: /^fin(proceso|algoritmo)\b/i, label: "Proceso/Algoritmo" },
    { open: /^si\b.*\bentonces\b/i, close: /^finsi\b/i, label: "Si/FinSi" },
    { open: /^segun\b.*\bhacer\b/i, close: /^finsegun\b/i, label: "Segun/FinSegun" },
    { open: /^para\b.*\bhacer\b/i, close: /^finpara\b/i, label: "Para/FinPara" },
    { open: /^mientras\b.*\bhacer\b/i, close: /^finmientras\b/i, label: "Mientras/FinMientras" },
    { open: /^repetir\b/i, close: /^hasta\s+que\b/i, label: "Repetir/Hasta Que" },
    { open: /^(subproceso|funcion)\b/i, close: /^fin(subproceso|funcion)\b/i, label: "SubProceso/Funcion" },
  ];

  const stack = [];

  lines.forEach((rawLine, idx) => {
    const lineNo = idx + 1;
    const stripped = rawLine.replace(/\/\/.*$/, "").trim();
    if (!stripped) return;

    const quoteCount = (stripped.match(/"/g) || []).length;
    if (quoteCount % 2 !== 0) {
      errors.push({ line: lineNo, message: "Comillas dobles sin cerrar." });
    }

    const procMatch = stripped.match(/^(?:proceso|algoritmo)\s+([A-Za-z_]\w*)/i);
    if (procMatch) processName = procMatch[1];

    const subMatch = stripped.match(/^(?:subproceso|funcion)\s+(?:[A-Za-z_]\w*\s*<-\s*)?([A-Za-z_]\w*)/i);
    if (subMatch) subprocesses.push(subMatch[1]);

    const defMatch = stripped.match(/^definir\s+(.+?)\s+como\s+(entero|real|caracter|cadena|logico)\s*;?$/i);
    if (defMatch) {
      const names = defMatch[1].split(",").map((s) => s.trim()).filter(Boolean);
      for (const v of names) variables.push({ name: v, type: defMatch[2] });
    }

    for (const bp of blockPairs) {
      if (bp.open.test(stripped)) {
        stack.push({ label: bp.label, line: lineNo });
        break;
      }
      if (bp.close.test(stripped)) {
        if (stack.length === 0 || stack[stack.length - 1].label !== bp.label) {
          errors.push({ line: lineNo, message: `Cierre inesperado para bloque ${bp.label}.` });
        } else {
          stack.pop();
        }
        break;
      }
    }
  });

  for (const unclosed of stack) {
    errors.push({ line: unclosed.line, message: `Bloque ${unclosed.label} abierto sin cierre correspondiente.` });
  }

  if (!processName) {
    warnings.push({ line: 1, message: "No se detectó cabecera 'Proceso <nombre>' o 'Algoritmo <nombre>'." });
  }

  return {
    valid: errors.length === 0,
    process_name: processName,
    line_count: lines.length,
    variables,
    subprocesses,
    errors,
    warnings,
  };
}

export function buildExecutionTranscript(stdout, stdinLines = [], exitCode = 0) {
  const cleanOut = String(stdout || "").replace(/\r\n/g, "\n");
  const lines = [];
  lines.push({ kind: "banner", text: "*** Ejecución Iniciada. ***" });

  const parts = cleanOut.split("> ");
  for (let i = 0; i < parts.length; i++) {
    const chunk = parts[i];
    const subLines = chunk.split("\n");
    if (i > 0) {
      const inputVal = stdinLines[i - 1] !== undefined ? String(stdinLines[i - 1]) : "";
      lines.push({ kind: "input", text: `> ${inputVal}` });
    }
    for (const sl of subLines) {
      if (sl === "") continue;
      const isErr = /ERROR\s+\d+:/i.test(sl);
      lines.push({ kind: isErr ? "error" : "output", text: sl });
    }
  }

  lines.push({
    kind: exitCode === 0 ? "banner" : "error",
    text: exitCode === 0 ? "*** Ejecución Finalizada. ***" : `*** Ejecución Finalizada con errores (código ${exitCode}). ***`,
  });
  return lines;
}

export async function runPseintCli({ cliExe, filePath, stdinLines = [], profile = "", noinput = false, seed = null, timeoutMs = 8000, extraArgs = [] }) {
  const cliArgs = [filePath, "--nouser", "--fixwincharset", ...extraArgs];
  if (profile) cliArgs.push(`--profile=${profile}`);
  if (noinput) cliArgs.push("--noinput");
  if (typeof seed === "number") cliArgs.push(`--seed=${seed}`);

  return await new Promise((resolve) => {
    const child = spawn(cliExe, cliArgs, {
      env: buildSandboxedEnv(),
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(payload);
    };

    const timer = setTimeout(() => {
      try { child.kill(); } catch {}
      finish({
        exit_code: -1,
        timed_out: true,
        stdout: redactString(stdout),
        stderr: redactString(stderr),
      });
    }, timeoutMs);
    timer.unref?.();

    child.on("error", (err) => {
      finish({
        exit_code: -1,
        timed_out: false,
        stdout: redactString(stdout),
        stderr: redactString(stderr || err.message),
      });
    });

    child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
    child.on("close", (code) => {
      finish({
        exit_code: typeof code === "number" ? code : 0,
        timed_out: false,
        stdout: redactString(stdout),
        stderr: redactString(stderr),
      });
    });

    child.stdin.on("error", () => {});
    if (stdinLines.length > 0) {
      child.stdin.write(stdinLines.join("\n") + "\n");
    }
    child.stdin.end();
  });
}
