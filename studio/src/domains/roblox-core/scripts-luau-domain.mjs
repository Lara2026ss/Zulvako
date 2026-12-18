/**
 * SCRIPTS (24 ops) & LUAU (6 ops) DOMAINS.
 */
import fs from "node:fs";
import path from "node:path";
import {
  classifyScriptFile,
  computeSimpleDiff,
  readTextUtf8Clean,
  sanitizeSegment,
  scriptExtension,
  walkScriptFiles,
} from "./core-helpers.mjs";

export function registerScriptsAndLuauDomains(kernel) {
  kernel.registerDomain({
    name: "Scripts",
    description: "Gestión integral de Script, LocalScript y ModuleScript: lectura, edición quirúrgica, validación, referencias, diff y sync con disco.",
    operations: {
      list: {
        description: "Lista todos los scripts en el juego (o bajo un root) con tipo, líneas y estado Enabled.",
        params: { root: "string", className: "Script | LocalScript | ModuleScript" },
      },
      read: {
        description: "Lee el código fuente completo de un script (preferencia a ScriptEditorService si está abierto).",
        params: { path: "string", withLineNumbers: "boolean" },
      },
      read_lines: {
        description: "Lee un rango de líneas específico de un script.",
        params: { path: "string", startLine: "number", endLine: "number" },
      },
      write: {
        description: "Reemplaza el código fuente completo de un script (vía ScriptEditorService).",
        params: { path: "string", source: "string" },
      },
      create: {
        description: "Crea un nuevo Script, LocalScript o ModuleScript con código fuente.",
        params: { parent: "string", name: "string", className: "Script | LocalScript | ModuleScript", source: "string", enabled: "boolean", disabled: "boolean", runContext: "string" },
      },
      patch: {
        description: "Reemplazo quirúrgico de un fragmento exacto dentro de un script.",
        params: { path: "string", target: "string", replacement: "string", replaceAll: "boolean" },
      },
      multi_patch: {
        description: "Aplica múltiples reemplazos secuenciales en uno o varios scripts en 1 solo Undo.",
        params: { edits: "Array<{path, target, replacement, replaceAll?}>" },
      },
      patch_lines: {
        description: "Reemplaza un rango exacto de líneas (startLine..endLine, 1-indexed inclusivo) en un script.",
        params: { path: "string", startLine: "number", endLine: "number", replacement: "string" },
      },
      analyze_dependencies: {
        description: "Construye el mapa de dependencias require() y uso de servicios/remotes entre todos los scripts del Place.",
        params: { root: "string" },
      },
      append: {
        description: "Agrega código al final de un script.",
        params: { path: "string", code: "string" },
      },
      prepend: {
        description: "Agrega código al inicio de un script.",
        params: { path: "string", code: "string" },
      },
      grep: {
        description: "Busca texto o patrón Lua en TODOS los scripts del Place.",
        params: { query: "string", root: "string", plain: "boolean (default true)", caseSensitive: "boolean", maxMatches: "number" },
      },
      search_replace_global: {
        description: "Reemplaza texto o patrón Lua en todos los scripts bajo un root en 1 solo Undo.",
        params: { find: "string", replace: "string", root: "string", plain: "boolean (default true)" },
      },
      find_references: {
        description: "Encuentra referencias a un módulo, RemoteEvent, servicio o símbolo en todos los scripts.",
        params: { symbol: "string", root: "string" },
      },
      validate_syntax: {
        description: "Verifica sintaxis Luau de un script existente (path) o de un bloque de código propuesto (source).",
        params: { path: "string", source: "string" },
      },
      open_in_editor: {
        description: "Abre un script en el editor de Roblox Studio opcionalmente saltando a una línea.",
        params: { path: "string", line: "number" },
      },
      delete: {
        description: "Elimina un script por ruta.",
        params: { path: "string" },
      },
      toggle_disabled: {
        description: "Activa o desactiva (Enabled/Disabled) un BaseScript.",
        params: { path: "string", enabled: "boolean", disabled: "boolean" },
      },
      get_stats: {
        description: "Estadísticas de código del proyecto: total de scripts, líneas, caracteres por clase y por servicio.",
        params: { root: "string" },
      },
      diff_with_disk: {
        description: "Compara un script de Roblox Studio contra un archivo .lua/.luau del disco local.",
        params: { path: "string", filePath: "string" },
        local: async ({ bridge, args, sessionId, signal }) => {
          if (!args.path || !args.filePath) return { ok: false, error: "Se requieren 'path' y 'filePath'." };
          try {
            if (!fs.existsSync(args.filePath) || !fs.statSync(args.filePath).isFile()) {
              return { ok: false, error: `Archivo no encontrado: ${args.filePath}` };
            }
            const diskSource = readTextUtf8Clean(args.filePath);
            const res = await bridge.dispatch("Scripts", "read", { path: args.path }, { sessionId, signal });
            if (!res.ok) return res;
            return {
              ok: true,
              path: args.path,
              filePath: path.resolve(args.filePath),
              ...computeSimpleDiff(res.data?.source || "", diskSource),
            };
          } catch (err) {
            return { ok: false, error: err.message };
          }
        },
      },
      export_all_to_disk: {
        description: "Exporta todos los scripts de Roblox Studio a una carpeta local preservando jerarquía y desambiguando duplicados.",
        params: { outputDir: "string", root: "string" },
        local: async ({ bridge, args, sessionId, signal }) => {
          if (!args.outputDir) return { ok: false, error: "Se requiere 'outputDir'." };
          try {
            const res = await bridge.dispatch(
              "Scripts",
              "export_bundle",
              { root: args.root || "game" },
              { sessionId, timeoutMs: 60_000, signal }
            );
            if (!res.ok) return res;
            const scripts = res.data?.scripts || [];
            const rootOut = path.resolve(args.outputDir);
            fs.mkdirSync(rootOut, { recursive: true });
            const usedPaths = new Map();
            let written = 0;

            for (const s of scripts) {
              const rawSegs =
                Array.isArray(s.segments) && s.segments.length > 0
                  ? s.segments
                  : String(s.path || s.name || "Script").replace(/^game\./, "").split(".");
              const safeSegs = rawSegs.map(sanitizeSegment);
              const baseName = safeSegs.pop() || "Script";
              const targetDir = path.resolve(rootOut, ...safeSegs);
              if (targetDir !== rootOut && !targetDir.startsWith(rootOut + path.sep)) {
                continue;
              }
              fs.mkdirSync(targetDir, { recursive: true });

              const ext = scriptExtension(s.className);
              const key = path.join(targetDir, baseName + ext).toLowerCase();
              const count = (usedPaths.get(key) || 0) + 1;
              usedPaths.set(key, count);
              const finalFile = path.join(targetDir, count > 1 ? `${baseName}_${count}${ext}` : `${baseName}${ext}`);
              fs.writeFileSync(finalFile, s.source || "", "utf8");
              written++;
            }
            return { ok: true, outputDir: rootOut, exportedCount: written };
          } catch (err) {
            return { ok: false, error: `Error exportando scripts a disco: ${err.message}` };
          }
        },
      },
      import_from_disk: {
        description: "Importa un archivo .lua/.luau del disco local directamente a un Script en Roblox Studio.",
        params: { filePath: "string", parent: "string", name: "string", className: "Script | LocalScript | ModuleScript" },
        local: async ({ bridge, args, sessionId, signal }) => {
          if (!args.filePath) return { ok: false, error: "Se requiere 'filePath'." };
          try {
            if (!fs.existsSync(args.filePath)) return { ok: false, error: `Archivo no encontrado: ${args.filePath}` };
            const stat = fs.statSync(args.filePath);
            if (!stat.isFile()) return { ok: false, error: `La ruta no es un archivo: ${args.filePath}` };
            const source = readTextUtf8Clean(args.filePath);
            const inferred = classifyScriptFile(path.basename(args.filePath));
            return bridge.dispatch(
              "Scripts",
              "upsert",
              {
                parent: args.parent || "game.ServerScriptService",
                name: args.name || inferred.name,
                className: args.className || inferred.className,
                source,
              },
              { sessionId, signal }
            );
          } catch (err) {
            return { ok: false, error: `Error leyendo archivo: ${err.message}` };
          }
        },
      },
      sync_folder_to_studio: {
        description: "Sincroniza una carpeta de archivos .luau/.lua del disco hacia Roblox Studio (soporta convención Rojo).",
        params: { folderPath: "string", targetParent: "string (default game.ServerScriptService)" },
        local: async ({ bridge, args, sessionId, signal }) => {
          if (!args.folderPath) return { ok: false, error: "Se requiere 'folderPath'." };
          try {
            if (!fs.existsSync(args.folderPath) || !fs.statSync(args.folderPath).isDirectory()) {
              return { ok: false, error: `Carpeta no encontrada: ${args.folderPath}` };
            }
            const files = walkScriptFiles(args.folderPath);
            const items = files.map((f) => {
              const relDir = path.dirname(f.rel);
              const folderSegments = relDir === "." ? [] : relDir.split(path.sep);
              const meta = classifyScriptFile(path.basename(f.rel));
              if (meta.isInit && folderSegments.length > 0) {
                const containerName = folderSegments.pop();
                return { folderSegments, name: containerName, className: meta.className, source: readTextUtf8Clean(f.full) };
              }
              return { folderSegments, name: meta.name, className: meta.className, source: readTextUtf8Clean(f.full) };
            });
            return bridge.dispatch(
              "Scripts",
              "sync_batch",
              { targetParent: args.targetParent || "game.ServerScriptService", items },
              { sessionId, timeoutMs: 60_000, signal }
            );
          } catch (err) {
            return { ok: false, error: `Error sincronizando carpeta: ${err.message}` };
          }
        },
      },
    },
  });

  kernel.registerDomain({
    name: "Luau",
    description: "Ejecución directa e irrestricta de código Luau dentro de Roblox Studio con stack traces completos.",
    operations: {
      execute: {
        description: "Ejecuta cualquier bloque de código Luau directamente en Roblox Studio.",
        params: { code: "string", returnResult: "boolean (default true)", recordHistory: "boolean", waypointName: "string" },
        timeoutMs: 60_000,
      },
      eval_expression: {
        description: "Evalúa una expresión Luau (soporta múltiples retornos) y devuelve el resultado serializado.",
        params: { expression: "string" },
      },
      run_module: {
        description: "Hace require() a un ModuleScript en Studio (clonado si fresh=true, destruido después de ejecutar).",
        params: { path: "string", method: "string", callArgs: "any[]", fresh: "boolean (default true)" },
      },
      benchmark: {
        description: "Mide el tiempo exacto (en ms) de ejecutar un código Luau N iteraciones (con protección anti-freeze).",
        params: { code: "string", iterations: "number (default 100)", maxSeconds: "number (default 5)" },
      },
      inspect_globals: {
        description: "Inspecciona servicios activos, APIs disponibles y entorno del plugin.",
      },
      execute_file: {
        description: "Lee un archivo .lua/.luau del disco local y lo ejecuta inmediatamente en Roblox Studio.",
        params: { filePath: "string", recordHistory: "boolean" },
        local: async ({ bridge, args, sessionId, signal }) => {
          if (!args.filePath) return { ok: false, error: "Se requiere 'filePath'." };
          try {
            if (!fs.existsSync(args.filePath) || !fs.statSync(args.filePath).isFile()) {
              return { ok: false, error: `Archivo no encontrado: ${args.filePath}` };
            }
            const code = readTextUtf8Clean(args.filePath);
            return bridge.dispatch(
              "Luau",
              "execute",
              { code, recordHistory: args.recordHistory, waypointName: `Execute ${path.basename(args.filePath)}` },
              { sessionId, timeoutMs: 60_000, signal }
            );
          } catch (err) {
            return { ok: false, error: `Error leyendo archivo Luau: ${err.message}` };
          }
        },
      },
    },
  });
}
