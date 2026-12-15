/** Domain 8: Shortcuts — Windows .lnk creation/inspection via WScript.Shell & local anti-recursion action macros. */

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZalvryxError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { validateSafePath } from "../security/index.mjs";

const execFileAsync = promisify(execFile);

function macrosPath() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const p = path.join(localApp, "ZalvryxHost", "shortcuts", "macros.json");
  fs.mkdirSync(path.dirname(p), { recursive: true });
  return p;
}

async function runPs(script) {
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { timeout: 12_000, windowsHide: true }
  );
  return stdout.trim();
}

export function createShortcutsDomain() {
  const dom = new DomainDefinition(
    "Shortcuts",
    "Creación e inspección de accesos directos .lnk de Windows (WScript.Shell) y macros locales con protección contra recursión."
  );

  dom.register({
    name: "create_windows_lnk",
    description: "Crea un archivo de acceso directo .lnk real de Windows validando rutas.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      shortcut_path: z.string().min(1),
      target_path: z.string().min(1),
      arguments: z.string().default(""),
      working_directory: z.string().optional(),
      icon_location: z.string().optional(),
      description: z.string().default(""),
    }).strict(),
    handler: async (args) => {
      const lnk = validateSafePath(args.shortcut_path);
      if (path.extname(lnk).toLowerCase() !== ".lnk") {
        throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, "El acceso directo debe terminar en '.lnk'.");
      }
      const target = validateSafePath(args.target_path, { mustExist: true });
      const workDir = args.working_directory ? validateSafePath(args.working_directory, { mustExist: true }) : path.dirname(target);
      const iconLoc = args.icon_location ? validateSafePath(args.icon_location, { mustExist: true }) : "";
      fs.mkdirSync(path.dirname(lnk), { recursive: true });

      const esc = (s) => String(s).replace(/'/g, "''");
      await runPs(`
        $ws = New-Object -ComObject WScript.Shell
        $sc = $ws.CreateShortcut('${esc(lnk)}')
        $sc.TargetPath = '${esc(target)}'
        $sc.Arguments = '${esc(args.arguments)}'
        $sc.WorkingDirectory = '${esc(workDir)}'
        ${iconLoc ? `$sc.IconLocation = '${esc(iconLoc)}'` : ""}
        $sc.Description = '${esc(args.description.slice(0, 240))}'
        $sc.Save()
      `);
      return { created: true, shortcut_path: lnk, target_path: target };
    },
  });

  dom.register({
    name: "inspect_windows_lnk",
    description: "Inspecciona el destino, argumentos e icono de un acceso directo .lnk existente.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ shortcut_path: z.string().min(1) }).strict(),
    handler: async (args) => {
      const lnk = validateSafePath(args.shortcut_path, { mustExist: true });
      const esc = lnk.replace(/'/g, "''");
      const raw = await runPs(`
        $ws = New-Object -ComObject WScript.Shell
        $sc = $ws.CreateShortcut('${esc}')
        @{ target_path=$sc.TargetPath; arguments=$sc.Arguments; working_directory=$sc.WorkingDirectory; icon_location=$sc.IconLocation; description=$sc.Description } | ConvertTo-Json -Compress
      `);
      return { shortcut_path: lnk, ...JSON.parse(raw) };
    },
  });

  dom.register({
    name: "save_macro",
    description: "Guarda una macro reusable hacia una operación segura de Zalvryx.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      macro_id: z.string().regex(/^[a-zA-Z0-9_-]{2,48}$/),
      domain: z.string().min(1),
      target_operation: z.string().min(1),
      default_args: z.record(z.any()).default({}),
    }).strict(),
    handler: async (args) => {
      const mf = macrosPath();
      const store = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, "utf8")) : {};
      store[args.macro_id] = {
        macro_id: args.macro_id,
        domain: args.domain,
        target_operation: args.target_operation,
        default_args: args.default_args,
      };
      fs.writeFileSync(mf, JSON.stringify(store, null, 2), "utf8");
      return { saved: true, macro_id: args.macro_id };
    },
  });

  dom.register({
    name: "list_macros",
    description: "Lista las macros locales registradas.",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const mf = macrosPath();
      const store = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, "utf8")) : {};
      return { count: Object.keys(store).length, macros: Object.values(store) };
    },
  });

  dom.register({
    name: "run_macro",
    description: "Ejecuta una macro guardada pasando por todas las políticas de seguridad.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      macro_id: z.string().min(1),
      override_args: z.record(z.any()).default({}),
    }).strict(),
    handler: async (args, { engine }) => {
      const mf = macrosPath();
      const store = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, "utf8")) : {};
      const macro = store[args.macro_id];
      if (!macro) throw new ZalvryxError(ErrorCode.NOT_FOUND, `Macro '${args.macro_id}' no existe.`);
      if (macro.domain.toLowerCase() === "shortcuts" && macro.target_operation === "run_macro") {
        throw new ZalvryxError(ErrorCode.SECURITY_VIOLATION, "Recursión infinita de macros bloqueada.");
      }
      const env = await engine.execute(macro.domain, {
        operation: macro.target_operation,
        args: { ...(macro.default_args || {}), ...(args.override_args || {}) },
      });
      return { macro_id: args.macro_id, result: env };
    },
  });

  return dom;
}
