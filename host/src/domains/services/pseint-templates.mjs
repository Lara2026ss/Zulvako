/**
 * PSeInt Binary Discovery, Templates & PowerShell Helper.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const PSEINT_CANDIDATE_DIRS = [
  "C:\\Program Files\\PSeInt",
  "C:\\Program Files (x86)\\PSeInt",
  path.join(process.env.LOCALAPPDATA || "", "Programs", "PSeInt"),
  path.join(process.env.LOCALAPPDATA || "", "PSeInt"),
];

export const EXPORT_LANGUAGES = ["bas", "c", "cpp", "html", "java", "js", "pas", "php", "py2", "py3", "vb"];

export const PSEINT_TEMPLATES = {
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

export function findPseintBinaries() {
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

export function defaultCapturePath(prefix = "pseint") {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "ZulvakoHost", "captures", `${prefix}_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.png`);
}

export async function runPowerShell(script, timeoutMs = 15_000) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }
  );
  return stdout.trim();
}
