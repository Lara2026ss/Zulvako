/** Domain 14: Services — Direct integration with local desktop/academic services (PSeInt). */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZalvryxError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { buildSandboxedEnv, redactString, validateSafePath } from "../security/index.mjs";

const execFileAsync = promisify(execFile);

const PSEINT_CANDIDATE_DIRS = [
  "C:\\Program Files\\PSeInt",
  "C:\\Program Files (x86)\\PSeInt",
  path.join(process.env.LOCALAPPDATA || "", "Programs", "PSeInt"),
  path.join(process.env.LOCALAPPDATA || "", "PSeInt"),
];

const EXPORT_LANGUAGES = ["bas", "c", "cpp", "html", "java", "js", "pas", "php", "py2", "py3", "vb"];

const PSEINT_TEMPLATES = {
  secuencial: (name = "algoritmo_secuencial") =>
    [
      `Proceso ${name}`,
      `\tDefinir a, b, resultado Como Real;`,
      `\tEscribir "Ingresa el primer valor: ";`,
      `\tLeer a;`,
      `\tEscribir "Ingresa el segundo valor: ";`,
      `\tLeer b;`,
      `\tresultado <- a + b;`,
      `\tEscribir "El resultado es: ", resultado;`,
      `FinProceso`,
      ``,
    ].join("\n"),
  condicional_si: (name = "condicional_si") =>
    [
      `Proceso ${name}`,
      `\tDefinir n Como Real;`,
      `\tEscribir "Ingresa un número: ";`,
      `\tLeer n;`,
      `\tSi n >= 0 Entonces`,
      `\t\tEscribir "El número es positivo o cero.";`,
      `\tSiNo`,
      `\t\tEscribir "El número es negativo.";`,
      `\tFinSi`,
      `FinProceso`,
      ``,
    ].join("\n"),
  segun_caso: (name = "menu_segun") =>
    [
      `Proceso ${name}`,
      `\tDefinir opcion Como Entero;`,
      `\tEscribir "Elige una opción (1-3): ";`,
      `\tLeer opcion;`,
      `\tSegun opcion Hacer`,
      `\t\t1: Escribir "Opción 1 seleccionada";`,
      `\t\t2: Escribir "Opción 2 seleccionada";`,
      `\t\t3: Escribir "Opción 3 seleccionada";`,
      `\t\tDe Otro Modo: Escribir "Opción no válida";`,
      `\tFinSegun`,
      `FinProceso`,
      ``,
    ].join("\n"),
  ciclo_para: (name = "ciclo_para") =>
    [
      `Proceso ${name}`,
      `\tDefinir i, n, suma Como Entero;`,
      `\tsuma <- 0;`,
      `\tEscribir "¿Cuántos números sumar?: ";`,
      `\tLeer n;`,
      `\tPara i <- 1 Hasta n Con Paso 1 Hacer`,
      `\t\tsuma <- suma + i;`,
      `\tFinPara`,
      `\tEscribir "La suma total es: ", suma;`,
      `FinProceso`,
      ``,
    ].join("\n"),
  ciclo_mientras: (name = "ciclo_mientras") =>
    [
      `Proceso ${name}`,
      `\tDefinir contador Como Entero;`,
      `\tcontador <- 1;`,
      `\tMientras contador <= 5 Hacer`,
      `\t\tEscribir "Iteración: ", contador;`,
      `\t\tcontador <- contador + 1;`,
      `\tFinMientras`,
      `FinProceso`,
      ``,
    ].join("\n"),
  arreglos: (name = "manejo_arreglos") =>
    [
      `Proceso ${name}`,
      `\tDefinir i, n Como Entero;`,
      `\tDefinir datos Como Real;`,
      `\tEscribir "Tamaño del arreglo: ";`,
      `\tLeer n;`,
      `\tDimension datos[n];`,
      `\tPara i <- 0 Hasta n - 1 Con Paso 1 Hacer`,
      `\t\tEscribir "Elemento ", i, ": ";`,
      `\t\tLeer datos[i];`,
      `\tFinPara`,
      `\tPara i <- 0 Hasta n - 1 Con Paso 1 Hacer`,
      `\t\tEscribir "datos[", i, "] = ", datos[i];`,
      `\tFinPara`,
      `FinProceso`,
      ``,
    ].join("\n"),
  subproceso_funcion: (name = "programa_modular") =>
    [
      `Funcion res <- Sumar(x, y)`,
      `\tDefinir res Como Real;`,
      `\tres <- x + y;`,
      `FinFuncion`,
      ``,
      `Proceso ${name}`,
      `\tDefinir a, b, total Como Real;`,
      `\tEscribir "Valor A: ";`,
      `\tLeer a;`,
      `\tEscribir "Valor B: ";`,
      `\tLeer b;`,
      `\ttotal <- Sumar(a, b);`,
      `\tEscribir "Resultado: ", total;`,
      `FinProceso`,
      ``,
    ].join("\n"),
};

function findPseintBinaries() {
  let baseDir = null;
  let guiExe = null;
  let cliExe = null;
  let drawExe = null;
  let exportExe = null;
  let evalExe = null;
  let termExe = null;
  let perfilesDir = null;

  for (const dir of PSEINT_CANDIDATE_DIRS) {
    if (!dir || !fs.existsSync(dir)) continue;
    if (!baseDir) baseDir = dir;

    const pick = (rel) => {
      const p = path.join(dir, rel);
      return fs.existsSync(p) ? p : null;
    };

    if (!guiExe) guiExe = pick("wxPSeInt.exe");
    if (!cliExe) cliExe = pick("pseint.exe") || pick(path.join("bin", "pseint.exe"));
    if (!drawExe) drawExe = pick("psdraw3.exe") || pick("psdrawE.exe");
    if (!exportExe) exportExe = pick("psexport.exe");
    if (!evalExe) evalExe = pick("pseval.exe");
    if (!termExe) termExe = pick("psterm.exe");
    if (!perfilesDir) {
      const pDir = path.join(dir, "perfiles");
      if (fs.existsSync(pDir)) perfilesDir = pDir;
    }
  }

  return {
    installed: Boolean(guiExe || cliExe),
    base_dir: baseDir,
    gui_exe: guiExe,
    cli_exe: cliExe,
    draw_exe: drawExe,
    export_exe: exportExe,
    eval_exe: evalExe,
    term_exe: termExe,
    perfiles_dir: perfilesDir,
  };
}

function defaultCapturePath(prefix = "pseint") {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "ZalvryxHost", "captures", `${prefix}_${Date.now()}.png`);
}

async function runPowerShell(script, timeoutMs = 15_000) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  );
  return stdout.trim();
}

function validatePseintCode(code) {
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

function buildExecutionTranscript(stdout, stdinLines = [], exitCode = 0) {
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

async function runPseintCli({ cliExe, filePath, stdinLines = [], profile = "", noinput = false, seed = null, timeoutMs = 8000, extraArgs = [] }) {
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
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        resolve({
          exit_code: -1,
          timed_out: true,
          stdout: redactString(stdout),
          stderr: redactString(stderr),
        });
      }
    }, timeoutMs);

    child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          exit_code: typeof code === "number" ? code : 0,
          timed_out: false,
          stdout: redactString(stdout),
          stderr: redactString(stderr),
        });
      }
    });
    if (stdinLines.length > 0) {
      child.stdin.write(stdinLines.join("\n") + "\n");
    }
    child.stdin.end();
  });
}

async function renderPseintConsolePng({ title, transcriptLines, outPath, theme = "classic" }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const payloadJson = JSON.stringify({
    title: title || "PSeInt - Ejecución",
    lines: transcriptLines,
    theme,
    outPath,
  });
  const b64 = Buffer.from(payloadJson, "utf8").toString("base64");

  const psScript = `
    Add-Type -AssemblyName System.Drawing
    $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
    $data = $json | ConvertFrom-Json
    $isDark = ($data.theme -eq 'dark')

    $bg = if ($isDark) { [System.Drawing.Color]::FromArgb(24, 26, 31) } else { [System.Drawing.Color]::FromArgb(255, 255, 255) }
    $titleBg = if ($isDark) { [System.Drawing.Color]::FromArgb(37, 40, 48) } else { [System.Drawing.Color]::FromArgb(240, 242, 245) }
    $borderCol = if ($isDark) { [System.Drawing.Color]::FromArgb(62, 68, 81) } else { [System.Drawing.Color]::FromArgb(190, 196, 204) }
    $titleTextCol = if ($isDark) { [System.Drawing.Color]::FromArgb(225, 229, 235) } else { [System.Drawing.Color]::FromArgb(30, 34, 40) }
    $outCol = if ($isDark) { [System.Drawing.Color]::FromArgb(229, 233, 240) } else { [System.Drawing.Color]::FromArgb(24, 24, 27) }
    $bannerCol = if ($isDark) { [System.Drawing.Color]::FromArgb(115, 201, 145) } else { [System.Drawing.Color]::FromArgb(0, 128, 64) }
    $inputCol = if ($isDark) { [System.Drawing.Color]::FromArgb(97, 175, 239) } else { [System.Drawing.Color]::FromArgb(0, 92, 185) }
    $errCol = if ($isDark) { [System.Drawing.Color]::FromArgb(224, 108, 117) } else { [System.Drawing.Color]::FromArgb(196, 30, 30) }

    $fontTitle = New-Object System.Drawing.Font("Segoe UI", 10, [System.Drawing.FontStyle]::Regular)
    $fontCode = New-Object System.Drawing.Font("Consolas", 12, [System.Drawing.FontStyle]::Regular)

    $padX = 20
    $titleH = 34
    $lineH = 24
    $lines = @($data.lines)
    $maxW = 620
    $tmpBmp = New-Object System.Drawing.Bitmap(10, 10)
    $tmpG = [System.Drawing.Graphics]::FromImage($tmpBmp)
    foreach ($ln in $lines) {
      $sz = $tmpG.MeasureString([string]$ln.text, $fontCode)
      if (($sz.Width + ($padX * 2) + 20) -gt $maxW) { $maxW = [int][Math]::Ceiling($sz.Width + ($padX * 2) + 20) }
    }
    $tmpG.Dispose(); $tmpBmp.Dispose()

    $width = [Math]::Min(1280, $maxW)
    $height = [Math]::Max(240, $titleH + ($lines.Count * $lineH) + 36)

    $bmp = New-Object System.Drawing.Bitmap($width, $height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.Clear($bg)

    $titleBrush = New-Object System.Drawing.SolidBrush($titleBg)
    $g.FillRectangle($titleBrush, 0, 0, $width, $titleH)

    $borderPen = New-Object System.Drawing.Pen($borderCol, 1)
    $g.DrawRectangle($borderPen, 0, 0, $width - 1, $height - 1)
    $g.DrawLine($borderPen, 0, $titleH, $width, $titleH)

    # Window icon badge (PSeInt style)
    $badgeBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(46, 125, 200))
    $g.FillRectangle($badgeBrush, 10, 8, 18, 18)
    $badgeFont = New-Object System.Drawing.Font("Segoe UI", 8, [System.Drawing.FontStyle]::Bold)
    $whiteBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::White)
    $g.DrawString("PS", $badgeFont, $whiteBrush, 10, 10)

    $titleTextBrush = New-Object System.Drawing.SolidBrush($titleTextCol)
    $g.DrawString([string]$data.title, $fontTitle, $titleTextBrush, 36, 7)

    # Window control glyphs (minimize, maximize, close)
    $g.DrawString("_", $fontTitle, $titleTextBrush, $width - 78, 5)
    $g.DrawRectangle($borderPen, $width - 52, 11, 10, 10)
    $g.DrawString("x", $fontTitle, $titleTextBrush, $width - 26, 6)

    $y = $titleH + 16
    foreach ($ln in $lines) {
      $col = switch ($ln.kind) {
        'banner' { $bannerCol }
        'input' { $inputCol }
        'error' { $errCol }
        default { $outCol }
      }
      $b = New-Object System.Drawing.SolidBrush($col)
      $g.DrawString([string]$ln.text, $fontCode, $b, $padX, $y)
      $b.Dispose()
      $y += $lineH
    }

    $bmp.Save([string]$data.outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    $fontTitle.Dispose(); $fontCode.Dispose(); $badgeFont.Dispose()
    $titleBrush.Dispose(); $borderPen.Dispose(); $badgeBrush.Dispose(); $whiteBrush.Dispose(); $titleTextBrush.Dispose()
    Write-Output "$($width)x$($height)"
  `;

  const tmpPs1 = path.join(os.tmpdir(), `pseint_flow_${Date.now()}.ps1`);
  fs.writeFileSync(tmpPs1, psScript, "utf8");
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", tmpPs1],
      { timeout: 15_000, windowsHide: true }
    );
    const dims = String(stdout || "").trim();
    const [w, h] = dims.split("x").map(Number);
    return { path: outPath, width: w || 0, height: h || 0, size_bytes: fs.statSync(outPath).size };
  } finally {
    try { fs.unlinkSync(tmpPs1); } catch {}
  }
}

function parsePseintFlowchartTree(sourceText) {
  const rawLines = sourceText
    .split(/\r?\n/)
    .map((l) => l.replace(/\/\/.*$/, "").trim())
    .filter((l) => l.length > 0)
    .map((l) => l.replace(/;$/, "").trim());

  let idx = 0;
  function parseBlock(stopWords) {
    const nodes = [];
    while (idx < rawLines.length) {
      const line = rawLines[idx];
      const upper = line.toUpperCase();
      if (stopWords.some((sw) => upper === sw || upper.startsWith(sw + " ") || upper.startsWith(sw + ":"))) {
        break;
      }
      idx++;
      if (/^(ALGORITMO|PROCESO)\b/i.test(line)) {
        nodes.push({ type: "start", text: line.replace(/^(Algoritmo|Proceso)\s+/i, "") });
      } else if (/^(FINALGORITMO|FINPROCESO)\b/i.test(line)) {
        nodes.push({ type: "end", text: line });
      } else if (/^ESCRIBIR\b/i.test(line)) {
        nodes.push({ type: "output", text: line.replace(/^Escribir\s+/i, "") });
      } else if (/^LEER\b/i.test(line)) {
        nodes.push({ type: "input", text: line.replace(/^Leer\s+/i, "") });
      } else if (/^SI\b/i.test(line)) {
        const cond = line.replace(/^Si\s+/i, "").replace(/\s+Entonces$/i, "").trim();
        const thenBranch = parseBlock(["SINO", "FINSI"]);
        let elseBranch = [];
        if (idx < rawLines.length && /^SINO\b/i.test(rawLines[idx])) {
          idx++;
          elseBranch = parseBlock(["FINSI"]);
        }
        if (idx < rawLines.length && /^FINSI\b/i.test(rawLines[idx])) idx++;
        nodes.push({ type: "if", text: cond, thenBranch, elseBranch });
      } else if (/^SEGUN\b/i.test(line)) {
        const expr = line.replace(/^Segun\s+/i, "").replace(/\s+Hacer$/i, "").trim();
        const cases = [];
        while (idx < rawLines.length && !/^FINSEGUN\b/i.test(rawLines[idx])) {
          const cLine = rawLines[idx];
          const m = cLine.match(/^([^:]+):\s*(.*)$/);
          if (m) {
            idx++;
            const label = m[1].trim();
            const inlineStmt = m[2].trim();
            const body = [];
            if (inlineStmt) {
              if (/^ESCRIBIR\b/i.test(inlineStmt)) body.push({ type: "output", text: inlineStmt.replace(/^Escribir\s+/i, "") });
              else if (/^LEER\b/i.test(inlineStmt)) body.push({ type: "input", text: inlineStmt.replace(/^Leer\s+/i, "") });
              else body.push({ type: "process", text: inlineStmt });
            }
            const sub = parseBlock(["DE OTRO MODO", "FINSEGUN"]);
            // Stop at next case label too
            cases.push({ label, body: body.concat(sub) });
          } else {
            idx++;
          }
        }
        if (idx < rawLines.length && /^FINSEGUN\b/i.test(rawLines[idx])) idx++;
        nodes.push({ type: "switch", text: expr, cases });
      } else if (/^(MIENTRAS|PARA)\b/i.test(line)) {
        const cond = line.replace(/\s+Hacer$/i, "").trim();
        const body = parseBlock(["FINMIENTRAS", "FINPARA"]);
        if (idx < rawLines.length && /^(FINMIENTRAS|FINPARA)\b/i.test(rawLines[idx])) idx++;
        nodes.push({ type: "loop", text: cond, body });
      } else if (/^REPETIR\b/i.test(line)) {
        const body = parseBlock(["HASTA QUE", "HASTA"]);
        let cond = "Hasta";
        if (idx < rawLines.length && /^HASTA\b/i.test(rawLines[idx])) {
          cond = rawLines[idx];
          idx++;
        }
        nodes.push({ type: "loop", text: cond, body });
      } else {
        nodes.push({ type: "process", text: line });
      }
    }
    return nodes;
  }

  return parseBlock([]);
}

async function renderPseintFlowchartPng({ title, sourceText, outPath, theme = "classic" }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const tree = parsePseintFlowchartTree(sourceText);
  const payload = JSON.stringify({ title, tree, outPath, theme });
  const b64 = Buffer.from(payload, "utf8").toString("base64");

  const psScript = `
    Add-Type -AssemblyName System.Drawing
    $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'))
    $data = $json | ConvertFrom-Json
    $isDark = ($data.theme -eq 'dark')

    $bgCol = if ($isDark) { [System.Drawing.Color]::FromArgb(24, 26, 31) } else { [System.Drawing.Color]::FromArgb(255, 255, 255) }
    $titleBg = if ($isDark) { [System.Drawing.Color]::FromArgb(37, 40, 48) } else { [System.Drawing.Color]::FromArgb(240, 242, 245) }
    $borderCol = if ($isDark) { [System.Drawing.Color]::FromArgb(62, 68, 81) } else { [System.Drawing.Color]::FromArgb(190, 196, 204) }
    $titleTextCol = if ($isDark) { [System.Drawing.Color]::FromArgb(225, 229, 235) } else { [System.Drawing.Color]::FromArgb(30, 34, 40) }
    $textCol = if ($isDark) { [System.Drawing.Color]::FromArgb(235, 238, 244) } else { [System.Drawing.Color]::FromArgb(20, 24, 32) }
    $arrowCol = [System.Drawing.Color]::FromArgb(196, 36, 36)

    $fontTitle = New-Object System.Drawing.Font("Segoe UI", 10, [System.Drawing.FontStyle]::Regular)
    $fontNode = New-Object System.Drawing.Font("Consolas", 10.5, [System.Drawing.FontStyle]::Regular)
    $fontLabel = New-Object System.Drawing.Font("Segoe UI", 9, [System.Drawing.FontStyle]::Bold)

    $tmpBmp = New-Object System.Drawing.Bitmap(10, 10)
    $tmpG = [System.Drawing.Graphics]::FromImage($tmpBmp)

    function Measure-NodeBox($text, $minW, $padX) {
      $sz = $tmpG.MeasureString([string]$text, $fontNode)
      $w = [Math]::Max($minW, [int][Math]::Ceiling($sz.Width) + $padX)
      return $w
    }

    $gapY = 26
    $gapX = 34
    $nodeH = 38
    $diamondH = 58

    function Measure-List($nodes) {
      $totalH = 0
      $maxW = 180
      $arr = @($nodes)
      for ($i = 0; $i -lt $arr.Count; $i++) {
        $n = $arr[$i]
        if ($n.type -eq 'if') {
          $dw = Measure-NodeBox $n.text 150 70
          $tSz = Measure-List $n.thenBranch
          $eSz = Measure-List $n.elseBranch
          $brW = $tSz.w + $eSz.w + $gapX
          $w = [Math]::Max($dw, $brW)
          $h = $diamondH + $gapY + [Math]::Max($tSz.h, $eSz.h) + $gapY
          if ($w -gt $maxW) { $maxW = $w }
          $totalH += $h
        } elseif ($n.type -eq 'switch') {
          $dw = Measure-NodeBox ("Segun " + $n.text) 160 70
          $colsW = 0
          $maxColH = 20
          $cs = @($n.cases)
          for ($c = 0; $c -lt $cs.Count; $c++) {
            $cSz = Measure-List $cs[$c].body
            $cw = [Math]::Max($cSz.w, (Measure-NodeBox $cs[$c].label 80 28))
            $colsW += $cw
            if ($c -lt $cs.Count - 1) { $colsW += 18 }
            if ($cSz.h -gt $maxColH) { $maxColH = $cSz.h }
          }
          $w = [Math]::Max($dw, $colsW)
          $h = $diamondH + $gapY + $maxColH + $gapY + 18
          if ($w -gt $maxW) { $maxW = $w }
          $totalH += $h
        } elseif ($n.type -eq 'loop') {
          $lw = Measure-NodeBox $n.text 160 56
          $bSz = Measure-List $n.body
          $w = [Math]::Max($lw, $bSz.w + 48)
          $h = $nodeH + $gapY + $bSz.h + $gapY
          if ($w -gt $maxW) { $maxW = $w }
          $totalH += $h
        } else {
          $nw = Measure-NodeBox $n.text 150 48
          if ($nw -gt $maxW) { $maxW = $nw }
          $totalH += $nodeH
        }
        if ($i -lt $arr.Count - 1) { $totalH += $gapY }
      }
      if ($arr.Count -eq 0) { $totalH = 10 }
      return @{ w = $maxW; h = $totalH }
    }

    $treeArr = @($data.tree)
    $layout = Measure-List $treeArr
    $tmpG.Dispose(); $tmpBmp.Dispose()

    $titleH = 34
    $padOuter = 36
    $width = [Math]::Max(520, $layout.w + ($padOuter * 2))
    $height = [Math]::Max(320, $titleH + $layout.h + ($padOuter * 2))

    $bmp = New-Object System.Drawing.Bitmap($width, $height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::ClearTypeGridFit
    $g.Clear($bgCol)

    $titleBrush = New-Object System.Drawing.SolidBrush($titleBg)
    $g.FillRectangle($titleBrush, 0, 0, $width, $titleH)
    $borderPen = New-Object System.Drawing.Pen($borderCol, 1)
    $g.DrawRectangle($borderPen, 0, 0, $width - 1, $height - 1)
    $g.DrawLine($borderPen, 0, $titleH, $width, $titleH)
    $titleTextBrush = New-Object System.Drawing.SolidBrush($titleTextCol)
    $g.DrawString([string]$data.title, $fontTitle, $titleTextBrush, 14, 7)

    $arrowPen = New-Object System.Drawing.Pen($arrowCol, 1.8)
    $arrowBrush = New-Object System.Drawing.SolidBrush($arrowCol)
    $textBrush = New-Object System.Drawing.SolidBrush($textCol)
    $sf = New-Object System.Drawing.StringFormat
    $sf.Alignment = [System.Drawing.StringAlignment]::Center
    $sf.LineAlignment = [System.Drawing.StringAlignment]::Center

    function Draw-Arrow($x1, $y1, $x2, $y2) {
      $g.DrawLine($arrowPen, [float]$x1, [float]$y1, [float]$x2, [float]$y2)
      if ($y2 -gt $y1) {
        $pts = @(
          (New-Object System.Drawing.PointF($x2, $y2)),
          (New-Object System.Drawing.PointF(($x2 - 4), ($y2 - 7))),
          (New-Object System.Drawing.PointF(($x2 + 4), ($y2 - 7)))
        )
        $g.FillPolygon($arrowBrush, $pts)
      }
    }

    function Draw-SingleNode($n, $cx, $y) {
      if ($n.type -eq 'start' -or $n.type -eq 'end') {
        $w = [Math]::Max(150, [int][Math]::Ceiling(($g.MeasureString([string]$n.text, $fontNode)).Width) + 48)
        $x = $cx - ($w / 2)
        $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 250, 232))
        $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(196, 160, 56), 1.6)
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $r = $nodeH
        $path.AddArc($x, $y, $r, $r, 90, 180)
        $path.AddArc($x + $w - $r, $y, $r, $r, 270, 180)
        $path.CloseFigure()
        $g.FillPath($fill, $path); $g.DrawPath($pen, $path)
        $g.DrawString([string]$n.text, $fontNode, $textBrush, (New-Object System.Drawing.RectangleF($x, $y, $w, $nodeH)), $sf)
        $fill.Dispose(); $pen.Dispose(); $path.Dispose()
        return $nodeH
      } elseif ($n.type -eq 'output' -or $n.type -eq 'input') {
        $w = [Math]::Max(150, [int][Math]::Ceiling(($g.MeasureString([string]$n.text, $fontNode)).Width) + 54)
        $x = $cx - ($w / 2)
        $sk = 12
        $pts = @(
          (New-Object System.Drawing.PointF(($x + $sk), $y)),
          (New-Object System.Drawing.PointF(($x + $w), $y)),
          (New-Object System.Drawing.PointF(($x + $w - $sk), ($y + $nodeH))),
          (New-Object System.Drawing.PointF($x, ($y + $nodeH)))
        )
        if ($n.type -eq 'output') {
          $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(236, 252, 238))
          $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(72, 168, 86), 1.6)
        } else {
          $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(254, 236, 244))
          $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(196, 92, 136), 1.6)
        }
        $g.FillPolygon($fill, $pts); $g.DrawPolygon($pen, $pts)
        $g.DrawString([string]$n.text, $fontNode, $textBrush, (New-Object System.Drawing.RectangleF(($x + 8), $y, ($w - 16), $nodeH)), $sf)
        $fill.Dispose(); $pen.Dispose()
        return $nodeH
      } else {
        $w = [Math]::Max(150, [int][Math]::Ceiling(($g.MeasureString([string]$n.text, $fontNode)).Width) + 40)
        $x = $cx - ($w / 2)
        $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 252, 235))
        $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(196, 176, 72), 1.6)
        $g.FillRectangle($fill, $x, $y, $w, $nodeH); $g.DrawRectangle($pen, $x, $y, $w, $nodeH)
        $g.DrawString([string]$n.text, $fontNode, $textBrush, (New-Object System.Drawing.RectangleF($x, $y, $w, $nodeH)), $sf)
        $fill.Dispose(); $pen.Dispose()
        return $nodeH
      }
    }

    function Draw-List($nodes, $cx, $startY) {
      $y = $startY
      $arr = @($nodes)
      for ($i = 0; $i -lt $arr.Count; $i++) {
        $n = $arr[$i]
        if ($n.type -eq 'if') {
          $dw = [Math]::Max(160, [int][Math]::Ceiling(($g.MeasureString([string]$n.text, $fontNode)).Width) + 74)
          $pts = @(
            (New-Object System.Drawing.PointF($cx, $y)),
            (New-Object System.Drawing.PointF(($cx + ($dw / 2)), ($y + ($diamondH / 2)))),
            (New-Object System.Drawing.PointF($cx, ($y + $diamondH))),
            (New-Object System.Drawing.PointF(($cx - ($dw / 2)), ($y + ($diamondH / 2))))
          )
          $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(234, 243, 255))
          $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(88, 134, 206), 1.6)
          $g.FillPolygon($fill, $pts); $g.DrawPolygon($pen, $pts)
          $g.DrawString([string]$n.text, $fontNode, $textBrush, (New-Object System.Drawing.RectangleF(($cx - ($dw / 2) + 14), $y, ($dw - 28), $diamondH)), $sf)
          $fill.Dispose(); $pen.Dispose()

          $tSz = Measure-List $n.thenBranch
          $eSz = Measure-List $n.elseBranch
          $totalBrW = $tSz.w + $eSz.w + $gapX
          $leftCx = $cx - ($totalBrW / 2) + ($eSz.w / 2)
          $rightCx = $cx + ($totalBrW / 2) - ($tSz.w / 2)
          $midY = $y + ($diamondH / 2)
          $brTopY = $y + $diamondH + $gapY
          $maxBrH = [Math]::Max($tSz.h, $eSz.h)
          $joinY = $brTopY + $maxBrH + $gapY

          $g.DrawString("F", $fontLabel, $arrowBrush, ($cx - ($dw / 2) - 16), ($midY - 16))
          $g.DrawString("V", $fontLabel, $arrowBrush, ($cx + ($dw / 2) + 4), ($midY - 16))

          # Left (F / SiNo)
          $g.DrawLine($arrowPen, [float]($cx - ($dw / 2)), [float]$midY, [float]$leftCx, [float]$midY)
          if (@($n.elseBranch).Count -gt 0) {
            Draw-Arrow $leftCx $midY $leftCx $brTopY
            $endL = Draw-List $n.elseBranch $leftCx $brTopY
            $g.DrawLine($arrowPen, [float]$leftCx, [float]$endL, [float]$leftCx, [float]$joinY)
          } else {
            $g.DrawLine($arrowPen, [float]$leftCx, [float]$midY, [float]$leftCx, [float]$joinY)
          }

          # Right (V / Entonces)
          $g.DrawLine($arrowPen, [float]($cx + ($dw / 2)), [float]$midY, [float]$rightCx, [float]$midY)
          if (@($n.thenBranch).Count -gt 0) {
            Draw-Arrow $rightCx $midY $rightCx $brTopY
            $endR = Draw-List $n.thenBranch $rightCx $brTopY
            $g.DrawLine($arrowPen, [float]$rightCx, [float]$endR, [float]$rightCx, [float]$joinY)
          } else {
            $g.DrawLine($arrowPen, [float]$rightCx, [float]$midY, [float]$rightCx, [float]$joinY)
          }

          $g.DrawLine($arrowPen, [float]$leftCx, [float]$joinY, [float]$rightCx, [float]$joinY)
          $y = $joinY
        } elseif ($n.type -eq 'switch') {
          $dw = [Math]::Max(170, [int][Math]::Ceiling(($g.MeasureString(("Segun " + [string]$n.text), $fontNode)).Width) + 74)
          $pts = @(
            (New-Object System.Drawing.PointF($cx, $y)),
            (New-Object System.Drawing.PointF(($cx + ($dw / 2)), ($y + ($diamondH / 2)))),
            (New-Object System.Drawing.PointF($cx, ($y + $diamondH))),
            (New-Object System.Drawing.PointF(($cx - ($dw / 2)), ($y + ($diamondH / 2))))
          )
          $fill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(234, 243, 255))
          $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(88, 134, 206), 1.6)
          $g.FillPolygon($fill, $pts); $g.DrawPolygon($pen, $pts)
          $g.DrawString(("Segun " + [string]$n.text), $fontNode, $textBrush, (New-Object System.Drawing.RectangleF(($cx - ($dw / 2) + 14), $y, ($dw - 28), $diamondH)), $sf)
          $fill.Dispose(); $pen.Dispose()

          $cs = @($n.cases)
          $colWidths = @()
          $totalColsW = 0
          $maxColH = 20
          for ($c = 0; $c -lt $cs.Count; $c++) {
            $cSz = Measure-List $cs[$c].body
            $cw = [Math]::Max($cSz.w, (Measure-NodeBox $cs[$c].label 80 28))
            $colWidths += $cw
            $totalColsW += $cw
            if ($c -lt $cs.Count - 1) { $totalColsW += 18 }
            if ($cSz.h -gt $maxColH) { $maxColH = $cSz.h }
          }
          $busY = $y + $diamondH + 14
          $brTopY = $busY + 26
          $joinY = $brTopY + $maxColH + $gapY
          $g.DrawLine($arrowPen, [float]$cx, [float]($y + $diamondH), [float]$cx, [float]$busY)

          $curX = $cx - ($totalColsW / 2)
          $firstCx = $curX + ($colWidths[0] / 2)
          $lastCx = $firstCx
          for ($c = 0; $c -lt $cs.Count; $c++) {
            $colCx = $curX + ($colWidths[$c] / 2)
            $lastCx = $colCx
            $g.DrawString([string]$cs[$c].label, $fontLabel, $arrowBrush, ($colCx - 16), ($busY - 16))
            Draw-Arrow $colCx $busY $colCx $brTopY
            $endC = Draw-List $cs[$c].body $colCx $brTopY
            $g.DrawLine($arrowPen, [float]$colCx, [float]$endC, [float]$colCx, [float]$joinY)
            $curX += $colWidths[$c] + 18
          }
          $g.DrawLine($arrowPen, [float]$firstCx, [float]$busY, [float]$lastCx, [float]$busY)
          $g.DrawLine($arrowPen, [float]$firstCx, [float]$joinY, [float]$lastCx, [float]$joinY)
          $y = $joinY
        } elseif ($n.type -eq 'loop') {
          $h = Draw-SingleNode $n $cx $y
          $bTop = $y + $h + $gapY
          Draw-Arrow $cx ($y + $h) $cx $bTop
          $bEnd = Draw-List $n.body $cx $bTop
          $y = $bEnd + $gapY
        } else {
          $h = Draw-SingleNode $n $cx $y
          $y += $h
        }
        if ($i -lt $arr.Count - 1) {
          Draw-Arrow $cx $y $cx ($y + $gapY)
          $y += $gapY
        }
      }
      return $y
    }

    Draw-List $treeArr ($width / 2) ($titleH + $padOuter) | Out-Null

    $bmp.Save([string]$data.outPath, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    $fontTitle.Dispose(); $fontNode.Dispose(); $fontLabel.Dispose()
    $titleBrush.Dispose(); $borderPen.Dispose(); $titleTextBrush.Dispose()
    $arrowPen.Dispose(); $arrowBrush.Dispose(); $textBrush.Dispose()
    Write-Output "$($width)x$($height)"
  `;

  const tmpPs1 = path.join(os.tmpdir(), `pseint_flow_${Date.now()}.ps1`);
  fs.writeFileSync(tmpPs1, psScript, "utf8");
  try {
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", tmpPs1],
      { timeout: 15_000, windowsHide: true }
    );
    const dims = String(stdout || "").trim();
    const [w, h] = dims.split("x").map(Number);
    return { path: outPath, width: w || 0, height: h || 0, size_bytes: fs.statSync(outPath).size };
  } finally {
    try { fs.unlinkSync(tmpPs1); } catch {}
  }
}

async function captureWindowByProcess({ processNames, launchExe, launchArgs, waitMs = 2500, outPath, closeAfter = false, preferScreenCopy = false }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let spawnedPid = null;
  if (launchExe) {
    const child = spawn(launchExe, launchArgs, { detached: true, stdio: "ignore", windowsHide: false });
    spawnedPid = child.pid;
    child.unref();
  }

  const namesList = processNames.map((n) => `'${n.replace(/'/g, "''")}'`).join(",");
  const escapedOut = outPath.replace(/'/g, "''");

  const psScript = `
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    Add-Type -TypeDefinition '
      using System;
      using System.Runtime.InteropServices;
      public struct ZRect { public int Left; public int Top; public int Right; public int Bottom; }
      public class ZCapWin {
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out ZRect rect);
        [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
      }
    '
    $names = @(${namesList})
    $deadline = (Get-Date).AddMilliseconds(${Math.max(500, waitMs)})
    $proc = $null
    while ((Get-Date) -lt $deadline) {
      $proc = Get-Process -ErrorAction SilentlyContinue | Where-Object { $names -contains $_.ProcessName -and $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' } | Sort-Object StartTime -Descending | Select-Object -First 1
      if ($proc) { break }
      Start-Sleep -Milliseconds 200
    }
    if (-not $proc) { Write-Output 'NO_WINDOW'; exit 0 }

    $h = $proc.MainWindowHandle
    [ZCapWin]::ShowWindow($h, 9) | Out-Null
    [ZCapWin]::SetForegroundWindow($h) | Out-Null
    Start-Sleep -Milliseconds 1000

    $r = New-Object ZRect
    $ok = [ZCapWin]::GetWindowRect($h, [ref]$r)
    $w = $r.Right - $r.Left
    $ht = $r.Bottom - $r.Top
    if (-not $ok -or $w -le 20 -or $ht -le 20) {
      $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
      $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
      $bmp.Save('${escapedOut}', [System.Drawing.Imaging.ImageFormat]::Png)
      $g.Dispose(); $bmp.Dispose()
      $w = $b.Width; $ht = $b.Height
    } else {
      $bmp = New-Object System.Drawing.Bitmap($w, $ht)
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      if (${preferScreenCopy ? "$true" : "$false"}) {
        $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $ht)))
      } else {
        $hdc = $g.GetHdc()
        $pwOk = [ZCapWin]::PrintWindow($h, $hdc, 2)
        if (-not $pwOk) { $pwOk = [ZCapWin]::PrintWindow($h, $hdc, 0) }
        $g.ReleaseHdc($hdc)
        if (-not $pwOk) {
          $g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size($w, $ht)))
        }
      }
      $bmp.Save('${escapedOut}', [System.Drawing.Imaging.ImageFormat]::Png)
      $g.Dispose(); $bmp.Dispose()
    }
    ${closeAfter ? "try { $proc.CloseMainWindow() | Out-Null } catch {}" : ""}
    Write-Output "$($w)x$($ht)|$($proc.Id)|$($proc.MainWindowTitle)"
  `;

  const res = await runPowerShell(psScript, Math.max(12_000, waitMs + 6000));
  if (res === "NO_WINDOW") {
    throw new ZalvryxError(
      ErrorCode.TIMEOUT,
      `No se detectó la ventana de ${processNames.join("/")} dentro de ${waitMs}ms.`
    );
  }
  const [dims, pidStr, ...titleParts] = res.split("|");
  const [w, h] = dims.split("x").map(Number);
  return {
    path: outPath,
    width: w || 0,
    height: h || 0,
    size_bytes: fs.statSync(outPath).size,
    pid: Number(pidStr) || spawnedPid,
    window_title: titleParts.join("|"),
  };
}

export function createServicesDomain() {
  const dom = new DomainDefinition(
    "Services",
    "Conexión directa con servicios y aplicaciones locales (PSeInt: detección, plantillas, edición, validación real, ejecución CLI, exportación y capturas visuales)."
  );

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
      } catch {
        // Ignore tasklist probe failure
      }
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
        throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, "Proporciona 'path' o 'code' para validar.");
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
          tmpFile = path.join(os.tmpdir(), `zalvryx_val_${Date.now()}.psc`);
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
        throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, "El archivo debe tener extensión .psc");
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
        throw new ZalvryxError(ErrorCode.NOT_FOUND, "El bloque 'target' no se encontró en el archivo .psc.");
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
        throw new ZalvryxError(
          ErrorCode.NOT_FOUND,
          "PSeInt no está instalado en rutas estándar. Descárgalo en https://pseint.sourceforge.net/"
        );
      }

      if (args.mode === "flowchart") {
        if (!bins.cli_exe || !bins.draw_exe) {
          throw new ZalvryxError(ErrorCode.NOT_FOUND, "No se encontró pseint.exe o psdraw3.exe para abrir el diagrama.");
        }
        const psdPath = path.join(os.tmpdir(), `pseint_draw_${Date.now()}.psd`);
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

      const psdPath = path.join(os.tmpdir(), `pseint_exp_${Date.now()}.psd`);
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

      // mode === "editor"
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

  return dom;
}
