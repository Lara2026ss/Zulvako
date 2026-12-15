/**
 * CORE DOMAINS v2.0: Studio, Instances, Properties, Scripts, Luau
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateCleanBaseplateRbxlx } from "../bridge/native-studio-bridge.mjs";

const IGNORED_DIRS = new Set([".git", "node_modules", ".vscode", ".idea", "dist", "build", "__pycache__"]);
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_SYNC_FILES = 1000;

function readTextUtf8Clean(filePath) {
  return fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
}

function sanitizeSegment(seg) {
  let clean = String(seg || "Unnamed").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "");
  if (!clean) clean = "Unnamed";
  if (WINDOWS_RESERVED.test(clean)) clean = `_${clean}`;
  return clean;
}

function walkScriptFiles(dir, baseDir = dir, out = []) {
  if (out.length >= MAX_SYNC_FILES) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (out.length >= MAX_SYNC_FILES) break;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkScriptFiles(path.join(dir, entry.name), baseDir, out);
    } else if (/\.(lua|luau)$/i.test(entry.name)) {
      const full = path.join(dir, entry.name);
      out.push({ full, rel: path.relative(baseDir, full) });
    }
  }
  return out;
}

function classifyScriptFile(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".server.lua") || lower.endsWith(".server.luau")) {
    return { className: "Script", name: filename.replace(/\.server\.luau?$/i, ""), isInit: lower.startsWith("init.") };
  }
  if (lower.endsWith(".client.lua") || lower.endsWith(".client.luau")) {
    return { className: "LocalScript", name: filename.replace(/\.client\.luau?$/i, ""), isInit: lower.startsWith("init.") };
  }
  return { className: "ModuleScript", name: filename.replace(/\.luau?$/i, ""), isInit: lower.startsWith("init.") };
}

function scriptExtension(className) {
  if (className === "Script") return ".server.luau";
  if (className === "LocalScript") return ".client.luau";
  return ".luau";
}

function computeSimpleDiff(aText, bText) {
  const aLines = String(aText || "").split(/\r?\n/);
  const bLines = String(bText || "").split(/\r?\n/);
  const max = Math.max(aLines.length, bLines.length);
  const changes = [];
  for (let i = 0; i < max; i++) {
    if (aLines[i] !== bLines[i]) {
      changes.push({
        line: i + 1,
        studio: aLines[i] ?? null,
        disk: bLines[i] ?? null,
      });
      if (changes.length >= 200) break;
    }
  }
  return {
    identical: aText === bText,
    studioLines: aLines.length,
    diskLines: bLines.length,
    changedLinesCount: changes.length,
    truncated: changes.length >= 200,
    changes,
  };
}

export function registerCoreDomains(kernel) {
  // 1. STUDIO
  kernel.registerDomain({
    name: "Studio",
    description: "Control de sesiones de Roblox Studio, transacciones atómicas, snapshots, telemetría, consola e historial.",
    operations: {
      list_sessions: {
        description: "Lista todas las ventanas/sesiones de Roblox Studio conectadas al puente.",
        local: async ({ bridge }) => bridge.listSessions(),
      },
      set_active_session: {
        description: "Selecciona qué sesión de Roblox Studio recibe los comandos por defecto.",
        params: { sessionId: "string" },
        local: async ({ bridge, args }) => bridge.setActiveSession(args.sessionId),
      },
      get_bridge_status: {
        description: "Muestra métricas, puerto, modo (hub/proxy) y estado del puente HTTP.",
        local: async ({ bridge }) => bridge.getStatus(),
      },
      get_command_history: {
        description: "Devuelve el historial reciente de comandos ejecutados con tiempos y errores.",
        params: { limit: "number (default 50)" },
        local: async ({ bridge, args }) => bridge.getHistory(args.limit ?? 50),
      },
      get_console_output: {
        description: "Obtiene los últimos logs de la consola Output de Roblox Studio.",
        params: { limit: "number (default 100)", clear: "boolean" },
        local: async ({ bridge, args, sessionId }) =>
          bridge.getConsoleLogs(sessionId, args.limit ?? 100, Boolean(args.clear)),
      },
      clear_console_buffer: {
        description: "Limpia el buffer de logs de consola almacenados para la sesión activa.",
        local: async ({ bridge, sessionId }) => bridge.getConsoleLogs(sessionId, 1, true),
      },
      transaction: {
        description: "Ejecuta múltiples operaciones {domain, operation, args} en un solo viaje HTTP envuelto en 1 grabación atómica de ChangeHistoryService (rollback automático si falla).",
        params: {
          name: "string (Undo display name)",
          steps: "Array<{domain, operation, args}>",
          stopOnError: "boolean (default true)",
          rollbackOnError: "boolean (default true)",
        },
        timeoutMs: 90_000,
      },
      export_scene_snapshot: {
        description: "Captura un snapshot estructurado ligero de un subárbol (rutas, clases, transforms, atributos, tags, hashes de scripts).",
        params: { path: "string (default workspace)", maxDepth: "number (default 4)", maxNodes: "number (default 300)" },
      },
      ping: { description: "Verifica latencia en vivo con Roblox Studio." },
      get_studio_info: { description: "Obtiene versión de Studio, modo (Edit/Play/Run), UserId de Studio y versión del plugin." },
      get_place_info: { description: "Obtiene PlaceId, GameId, nombre, CreatorId y conteo total de instancias en servicios de usuario." },
      get_services: { description: "Lista los servicios principales del DataModel y cuántos hijos tiene cada uno." },
      get_memory_stats: { description: "Lee métricas de memoria de Stats/GC dentro de Studio." },
      get_fps_stats: { description: "Mide heartbeat/frametime actual del viewport de Studio." },
      get_workspace_overview: {
        description: "Snapshot ejecutivo en 1 sola llamada: info del Place, conteo por servicio, scripts, selección actual, cámara y últimos errores de consola.",
      },
      capture_viewport_info: {
        description: "Inspecciona la cámara actual del viewport (frustum, tamaño, instancias visibles frente a la cámara) para orientación espacial del agente.",
        params: { maxVisible: "number (default 40)" },
      },
      export_model_to_obj: {
        description: "Exporta la geometría de una BasePart o Model de Roblox Studio a formato Wavefront .obj (texto) para abrirlo en Blender.",
        params: { path: "string" },
      },
      http_get: {
        description: "Realiza una petición HTTP GET local (sin depender de HttpService en Studio) útil para consultar documentación de Roblox o APIs públicas.",
        params: { url: "string", headers: "object", maxChars: "number (default 30000)" },
        local: async ({ args, signal }) => {
          if (!args.url || !/^https?:\/\//i.test(String(args.url))) {
            return { ok: false, error: "Se requiere una URL válida http:// o https://." };
          }
          try {
            const timeout = AbortSignal.timeout(20_000);
            const fetchSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;
            const res = await fetch(String(args.url), { headers: args.headers || {}, signal: fetchSignal });
            const text = await res.text();
            const limit = Math.min(Math.max(Number(args.maxChars) || 30_000, 500), 200_000);
            return {
              ok: res.ok,
              status: res.status,
              contentType: res.headers.get("content-type"),
              truncated: text.length > limit,
              body: text.slice(0, limit),
            };
          } catch (err) {
            return { ok: false, error: err.message };
          }
        },
      },
      open_cloud_invoke: {
        description: "Invoca cualquier endpoint REST de Roblox Open Cloud (usa automáticamente la sesión autenticada de Roblox Studio o ROBLOX_OPEN_CLOUD_API_KEY).",
        params: {
          endpoint: "string (ej. /cloud/v2/universes/{id})",
          method: "GET | POST | PATCH | DELETE (default GET)",
          body: "object",
          scopes: "string[] (opcional para OAuth nativo de Studio)",
          apiKey: "string (opcional)",
        },
        local: async ({ nativeStudio, args, sessionId, signal }) => {
          const apiKey = args.apiKey || process.env.ROBLOX_OPEN_CLOUD_API_KEY;
          const rawEndpoint = String(args.endpoint || "");
          if (!rawEndpoint) return { ok: false, error: "Se requiere 'endpoint'." };
          if (!apiKey && nativeStudio?.enabled) {
            const studioId = await nativeStudio.resolveStudioId(sessionId);
            if (studioId) {
              return nativeStudio.callNativeTool("open_cloud_invoke", {
                studio_id: studioId,
                endpoint: rawEndpoint,
                method: String(args.method || "GET").toUpperCase(),
                body: args.body ? JSON.stringify(args.body) : undefined,
                scopes: args.scopes,
              });
            }
          }
          if (!apiKey) {
            return {
              ok: false,
              errorCode: "MISSING_OPEN_CLOUD_KEY",
              error: "Abre Roblox Studio (para usar su autenticación nativa) o configura ROBLOX_OPEN_CLOUD_API_KEY.",
            };
          }
          const url = rawEndpoint.startsWith("http")
            ? rawEndpoint
            : `https://apis.roblox.com${rawEndpoint.startsWith("/") ? "" : "/"}${rawEndpoint}`;
          if (!url.startsWith("https://apis.roblox.com/")) {
            return { ok: false, error: "Por seguridad, open_cloud_invoke solo permite URLs bajo https://apis.roblox.com/." };
          }
          try {
            const method = String(args.method || "GET").toUpperCase();
            const timeout = AbortSignal.timeout(25_000);
            const fetchSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;
            const res = await fetch(url, {
              method,
              headers: { "x-api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
              body: args.body && method !== "GET" ? JSON.stringify(args.body) : undefined,
              signal: fetchSignal,
            });
            const text = await res.text();
            let data = text;
            try { data = JSON.parse(text); } catch {}
            return { ok: res.ok, status: res.status, url, data };
          } catch (err) {
            return { ok: false, error: err.message };
          }
        },
      },
      launch_studio: {
        description: "Inicia la aplicación Roblox Studio (RobloxStudioBeta.exe) en Windows 11 y trae su ventana al frente.",
        params: { placeFile: "string (opcional .rbxl/.rbxlx)", waitForConnect: "boolean (default true)" },
        local: async ({ nativeStudio, args }) =>
          nativeStudio.launchStudio({ placeFile: args.placeFile || null, waitForConnect: args.waitForConnect !== false }),
      },
      window_control: {
        description: "Control nativo de ventanas de Roblox Studio en Windows 11 (focus, maximize, minimize, restore, list).",
        params: { mode: "focus | maximize | minimize | restore | list" },
        local: async ({ nativeStudio, args }) => nativeStudio.windowControl(args.mode || "focus"),
      },
      open_new_baseplate: {
        description: "Crea un nuevo archivo Baseplate.rbxlx limpio (Baseplate 2048x16x2048 + SpawnLocation + Lighting + Terrain) y lo abre en Roblox Studio (o con inPlace=true reinicia el Place actual en 1 Undo).",
        params: { outputPath: "string (opcional .rbxlx)", inPlace: "boolean (default false)", clearScripts: "boolean (default false)" },
        local: async ({ bridge, nativeStudio, args, sessionId, signal }) => {
          if (args.inPlace) {
            return bridge.dispatch("Studio", "reset_to_baseplate", { clearScripts: args.clearScripts }, { sessionId, signal });
          }
          const targetPath = path.resolve(
            args.outputPath || path.join(os.homedir(), "Documents", `Zalvryx_Baseplate_${Date.now()}.rbxlx`)
          );
          fs.mkdirSync(path.dirname(targetPath), { recursive: true });
          fs.writeFileSync(targetPath, generateCleanBaseplateRbxlx(), "utf8");
          const launchRes = await nativeStudio.launchStudio({ placeFile: targetPath, waitForConnect: true });
          return { ok: launchRes.ok, baseplateFile: targetPath, ...launchRes };
        },
      },
      reset_to_baseplate: {
        description: "Reinicia el Place actualmente abierto a un Baseplate limpio con SpawnLocation e iluminación en 1 solo Undo.",
        params: { size: "[x,y,z]", color: "'#hex'|[r,g,b]", clearScripts: "boolean (default false)" },
      },
      open_place_file: {
        description: "Abre cualquier archivo .rbxl o .rbxlx del disco local en Roblox Studio.",
        params: { filePath: "string" },
        local: async ({ nativeStudio, args }) => {
          if (!args.filePath || !fs.existsSync(args.filePath)) {
            return { ok: false, error: `Archivo Place no encontrado: ${args.filePath}` };
          }
          return nativeStudio.launchStudio({ placeFile: args.filePath, waitForConnect: true });
        },
      },
      save_place: {
        description: "Guarda el Place abierto en Roblox Studio igual que presionar Ctrl+S (si es un Place de la nube guarda nueva versión en Roblox; si es archivo local lo guarda en disco).",
        params: { notes: "string (opcional nota de versión en Roblox)" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, errorCode: "NO_STUDIO_SESSION", error: "No hay ningún Place abierto en Roblox Studio." };
          const callArgs = { studio_id: studioId };
          if (args.notes) callArgs.notes = String(args.notes);
          return nativeStudio.callNativeTool("save_place", callArgs, 30_000);
        },
      },
      save_place_to_file: {
        description: "Guarda/exporta el Place abierto en vivo (o una subruta) directamente a un archivo .rbxlx o .rbxmx en el disco local (ensamblado por servicios para soportar Places grandes).",
        params: { outputPath: "string (.rbxlx o .rbxmx)", path: "string (default game)", maxItems: "number (default 4000)" },
        local: async ({ bridge, args, sessionId, signal }) => {
          if (!args.outputPath) return { ok: false, error: "Se requiere 'outputPath' (ej. C:/ruta/MiJuego.rbxlx)." };
          const targetPath = args.path || "game";
          let finalXml = "";
          let totalItems = 0;
          let anyTruncated = false;

          if (targetPath === "game") {
            const services = [
              "Workspace", "Lighting", "ReplicatedFirst", "ReplicatedStorage",
              "ServerScriptService", "ServerStorage", "StarterGui", "StarterPack",
              "StarterPlayer", "SoundService", "Teams", "TextChatService",
            ];
            const innerChunks = [];
            for (const svc of services) {
              const ser = await bridge.dispatch(
                "Studio",
                "serialize_to_rbxlx",
                { path: `game.${svc}`, maxItems: args.maxItems || 1500 },
                { sessionId, timeoutMs: 60_000, signal }
              );
              if (!ser.ok || typeof ser.data?.xmlContent !== "string") continue;
              totalItems += Number(ser.data.serializedItems || 0);
              if (ser.data.truncated) anyTruncated = true;
              const inner = ser.data.xmlContent
                .replace(/^<roblox[^>]*>\s*/i, "")
                .replace(/<External>null<\/External>\s*/i, "")
                .replace(/<External>nil<\/External>\s*/i, "")
                .replace(/\s*<\/roblox>\s*$/i, "");
              if (inner.trim()) innerChunks.push(inner);
            }
            if (innerChunks.length === 0) {
              return { ok: false, error: "No se pudo serializar ningún servicio del Place." };
            }
            finalXml = `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">\n\t<External>null</External>\n\t<External>nil</External>\n${innerChunks.join("\n")}\n</roblox>\n`;
          } else {
            const ser = await bridge.dispatch(
              "Studio",
              "serialize_to_rbxlx",
              { path: targetPath, maxItems: args.maxItems || 4000 },
              { sessionId, timeoutMs: 60_000, signal }
            );
            if (!ser.ok) return ser;
            if (typeof ser.data?.xmlContent !== "string") {
              return { ok: false, error: "La respuesta de serialize_to_rbxlx no devolvió xmlContent válido." };
            }
            finalXml = ser.data.xmlContent;
            totalItems = Number(ser.data.serializedItems || 0);
            anyTruncated = Boolean(ser.data.truncated);
          }

          const outFile = path.resolve(args.outputPath);
          fs.mkdirSync(path.dirname(outFile), { recursive: true });
          fs.writeFileSync(outFile, finalXml, "utf8");
          const stat = fs.statSync(outFile);
          return {
            ok: true,
            outputPath: outFile,
            sizeBytes: stat.size,
            serializedItems: totalItems,
            truncated: anyTruncated,
          };
        },
      },
      serialize_to_rbxlx: {
        description: "Serializa internamente el DataModel o un subárbol a XML .rbxlx/.rbxmx.",
        params: { path: "string", maxItems: "number" },
      },
      publish_place_open_cloud: {
        description: "Sube/publica un archivo .rbxl o .rbxlx local directamente a un Place de Roblox en la nube vía Open Cloud Places API.",
        params: { filePath: "string", universeId: "number|string", placeId: "number|string", publish: "boolean (default false -> Saved, true -> Published)", apiKey: "string" },
        local: async ({ args, signal }) => {
          const apiKey = args.apiKey || process.env.ROBLOX_OPEN_CLOUD_API_KEY;
          if (!apiKey) return { ok: false, error: "Se requiere ROBLOX_OPEN_CLOUD_API_KEY o parámetro apiKey." };
          if (!args.filePath || !fs.existsSync(args.filePath)) return { ok: false, error: `Archivo no encontrado: ${args.filePath}` };
          if (!args.universeId || !args.placeId) return { ok: false, error: "Se requieren 'universeId' y 'placeId'." };
          const versionType = args.publish ? "Published" : "Saved";
          const isXml = String(args.filePath).toLowerCase().endsWith(".rbxlx");
          const buf = fs.readFileSync(args.filePath);
          const url = `https://apis.roblox.com/universes/v1/${args.universeId}/places/${args.placeId}/versions?versionType=${versionType}`;
          const res = await fetch(url, {
            method: "POST",
            headers: {
              "x-api-key": apiKey,
              "Content-Type": isXml ? "application/xml" : "application/octet-stream",
            },
            body: buf,
            signal: signal || AbortSignal.timeout(60_000),
          });
          const text = await res.text();
          let data = text;
          try { data = JSON.parse(text); } catch {}
          return { ok: res.ok, status: res.status, versionType, data };
        },
      },
      screen_capture: {
        description: "Captura una imagen PNG real del viewport de Roblox Studio (con posición de cámara opcional) y la guarda en disco lista para inspeccionar con read_file.",
        params: { outputPath: "string (opcional .png)", cameraPosition: "[x,y,z]", lookAtPosition: "[x,y,z]" },
        local: async ({ nativeStudio, args, sessionId }) =>
          nativeStudio.captureScreenToDisk({
            studioId: sessionId,
            outputPath: args.outputPath,
            cameraPosition: args.cameraPosition,
            lookAtPosition: args.lookAtPosition,
          }),
      },
      video_capture: {
        description: "Inicia o detiene la grabación de video durante un Playtest en Roblox Studio.",
        params: { isStart: "boolean", datamodelType: "Server | Client (default Client)" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("video_capture", {
            studio_id: studioId,
            is_start: Boolean(args.isStart),
            datamodel_type: args.datamodelType || "Client",
          });
        },
      },
      get_studio_state: {
        description: "Obtiene el estado nativo de reproducción (Edit / Play) y DataModels activos de Roblox Studio.",
        local: async ({ nativeStudio, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("get_studio_state", { studio_id: studioId });
        },
      },
      list_plugin_actions: {
        description: "Lista todas las acciones y ventanas de plugins nativos de Roblox Studio.",
        local: async ({ nativeStudio, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("list_plugin_actions", { studio_id: studioId });
        },
      },
      open_plugin: {
        description: "Abre o cierra una ventana/acción de plugin nativo de Roblox Studio.",
        params: { pluginId: "string", itemId: "string", pluginType: "string", dataModel: "string", open: "boolean" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("open_plugin", {
            studio_id: studioId,
            plugin_id: args.pluginId,
            item_id: args.itemId,
            plugin_type: args.pluginType,
            data_model: args.dataModel,
            open: args.open,
          });
        },
      },
      list_roblox_skills: {
        description: "Lista las guías/skills oficiales internas de Roblox Studio (debugging, profiling, scene analysis, unit test, etc.).",
        local: async ({ nativeStudio, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("list_roblox_skills", { studio_id: studioId });
        },
      },
      get_roblox_skill: {
        description: "Carga el contenido completo de un skill oficial interno de Roblox Studio por nombre.",
        params: { skillName: "string" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("get_roblox_skill", { studio_id: studioId, skill_name: args.skillName });
        },
      },
      save_place_prompt: { description: "Abre el diálogo PromptSaveSelection para exportar la selección actual como .rbxm." },
    },
  });

  // 2. INSTANCES
  kernel.registerDomain({
    name: "Instances",
    description: "Manipulación completa del árbol de instancias (DataModel): explorar, buscar, crear, clonar, agrupar, mover y eliminar.",
    operations: {
      get_tree: {
        description: "Devuelve el árbol jerárquico desde un path (default: game) con profundidad, límite y filtro de clase.",
        params: { path: "string", maxDepth: "number (default 3)", maxChildren: "number (default 100)", classFilter: "string" },
      },
      search: {
        description: "Busca instancias por nombre (substring o patrón Lua con plain=false) y/o clase.",
        params: { query: "string", root: "string", className: "string", plain: "boolean (default true)", limit: "number", caseSensitive: "boolean" },
      },
      find_by_class: {
        description: "Encuentra todas las instancias que heredan de (IsA) o coinciden exactamente con una clase.",
        params: { className: "string", root: "string", exact: "boolean", limit: "number" },
      },
      find_by_property: {
        description: "Encuentra instancias donde una propiedad coincida con un valor dado.",
        params: { property: "string", value: "any", root: "string", className: "string", limit: "number" },
      },
      inspect: {
        description: "Inspecciona a fondo una instancia: clase, ruta, propiedades clave, atributos, tags, hijos y código si es Script.",
        params: { path: "string", includeChildren: "boolean", includeSource: "boolean" },
      },
      create: {
        description: "Crea una nueva instancia de cualquier clase con propiedades, atributos, tags e hijos opcionales.",
        params: { className: "string", parent: "string", name: "string", properties: "object", attributes: "object", tags: "string[]", children: "array" },
      },
      create_batch: {
        description: "Crea múltiples instancias (incluso jerarquías anidadas) en una sola grabación atómica.",
        params: { parent: "string (default workspace)", items: "Array<{className, parent?, name, properties?, attributes?, tags?, children?}>" },
      },
      clone: {
        description: "Clona una instancia a un nuevo padre con nuevo nombre opcional.",
        params: { path: "string", newParent: "string", newName: "string", count: "number" },
      },
      delete: {
        description: "Elimina (Destroy) una instancia por ruta.",
        params: { path: "string" },
      },
      delete_batch: {
        description: "Elimina múltiples instancias en lote en 1 solo Undo.",
        params: { paths: "string[]" },
      },
      reparent: {
        description: "Mueve una instancia a otro padre.",
        params: { path: "string", newParent: "string" },
      },
      rename: {
        description: "Renombra una instancia.",
        params: { path: "string", newName: "string" },
      },
      group_as_model: {
        description: "Agrupa una lista de rutas de instancias dentro de un nuevo Model o Folder.",
        params: { paths: "string[]", name: "string", containerClass: "Model | Folder", parent: "string", primaryPart: "string" },
      },
      ungroup_model: {
        description: "Saca todos los hijos de un Model/Folder a su padre y elimina el contenedor.",
        params: { path: "string" },
      },
      get_descendants_summary: {
        description: "Resumen estadístico de descendientes bajo una ruta.",
        params: { path: "string" },
      },
      count_by_class: {
        description: "Cuenta cuántas instancias hay de cada ClassName bajo una ruta.",
        params: { path: "string" },
      },
      compare_instances: {
        description: "Compara clase, hijos, atributos, tags y propiedades comunes entre dos instancias.",
        params: { pathA: "string", pathB: "string" },
      },
      native_search_tree: {
        description: "Explora el árbol del DataModel vía motor C++ nativo de StudioMCP (soporta Edit, Server y Client durante Playtest).",
        params: { path: "string", instanceType: "string", keywords: "string", maxDepth: "number", headLimit: "number", datamodelType: "Edit | Server | Client" },
        local: async ({ nativeStudio, args, sessionId, datamodelType }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("search_game_tree", {
            studio_id: studioId,
            datamodel_type: datamodelType || args.datamodelType || "Edit",
            path: args.path,
            instance_type: args.instanceType,
            keywords: args.keywords,
            max_depth: args.maxDepth,
            head_limit: args.headLimit,
          });
        },
      },
      native_inspect: {
        description: "Inspecciona todas las propiedades C++ expuestas de una instancia vía motor nativo StudioMCP.",
        params: { path: "string" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("inspect_instance", { studio_id: studioId, path: args.path });
        },
      },
    },
  });

  // 3. PROPERTIES
  kernel.registerDomain({
    name: "Properties",
    description: "Lectura/escritura universal de propiedades tipadas (Vector3, CFrame, Color3, UDim2, Enum, Font, ColorSequence, NumberSequence, PhysicalProperties), Attributes y Tags.",
    operations: {
      get: {
        description: "Lee una o varias propiedades de una instancia.",
        params: { path: "string", properties: "string[] | string" },
      },
      set: {
        description: "Establece una propiedad en una instancia con conversión automática de tipos Roblox.",
        params: { path: "string", property: "string", value: "any" },
      },
      set_batch: {
        description: "Establece múltiples propiedades en una instancia de golpe.",
        params: { path: "string", properties: "Record<string, any>" },
      },
      bulk_set_property: {
        description: "Aplica una propiedad a múltiples instancias por ruta o por filtro (root + className).",
        params: { paths: "string[]", root: "string", className: "string", property: "string", value: "any" },
      },
      get_attributes: {
        description: "Lee todos los Attributes de una instancia.",
        params: { path: "string" },
      },
      set_attribute: {
        description: "Establece un Attribute en una instancia.",
        params: { path: "string", name: "string", value: "any" },
      },
      set_attributes_batch: {
        description: "Establece múltiples Attributes en una instancia.",
        params: { path: "string", attributes: "Record<string, any>" },
      },
      delete_attribute: {
        description: "Elimina un Attribute (lo fija en nil).",
        params: { path: "string", name: "string" },
      },
      get_tags: {
        description: "Obtiene los CollectionService tags de una instancia.",
        params: { path: "string" },
      },
      add_tag: {
        description: "Agrega uno o varios CollectionService tags a una instancia.",
        params: { path: "string", tag: "string", tags: "string[]" },
      },
      remove_tag: {
        description: "Quita un CollectionService tag de una instancia.",
        params: { path: "string", tag: "string" },
      },
      find_by_tag: {
        description: "Encuentra todas las instancias con un CollectionService tag.",
        params: { tag: "string" },
      },
      list_all_tags: {
        description: "Lista todos los tags existentes en el Place y cuántas instancias tiene cada uno.",
      },
      copy_properties: {
        description: "Copia una lista de propiedades de una instancia origen a una o varias destino.",
        params: { sourcePath: "string", targetPaths: "string[]", properties: "string[]" },
      },
    },
  });

  // 4. SCRIPTS
  kernel.registerDomain({
    name: "Scripts",
    description: "Gestión integral de Script, LocalScript y ModuleScript: lectura (incluso cambios sin guardar), edición quirúrgica, validación de sintaxis, referencias, diff y sync con disco.",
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
        description: "Reemplaza un rango exacto de líneas (startLine..endLine, 1-indexed inclusivo) en un script sin depender de coincidencia exacta de espacios.",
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
        description: "Encuentra referencias a un módulo, RemoteEvent, servicio o símbolo (require, GetService, WaitForChild, FindFirstChild) en todos los scripts.",
        params: { symbol: "string", root: "string" },
      },
      validate_syntax: {
        description: "Verifica sintaxis Luau de un script existente (path) o de un bloque de código propuesto (source) antes de guardarlo.",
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
            if (!fs.existsSync(args.filePath)) return { ok: false, error: `Archivo no encontrado: ${args.filePath}` };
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
            fs.mkdirSync(args.outputDir, { recursive: true });
            const usedPaths = new Map();
            let written = 0;

            for (const s of scripts) {
              const rawSegs =
                Array.isArray(s.segments) && s.segments.length > 0
                  ? s.segments
                  : String(s.path || s.name || "Script").replace(/^game\./, "").split(".");
              const safeSegs = rawSegs.map(sanitizeSegment);
              const baseName = safeSegs.pop() || "Script";
              const targetDir = path.join(args.outputDir, ...safeSegs);
              fs.mkdirSync(targetDir, { recursive: true });

              const ext = scriptExtension(s.className);
              const key = path.join(targetDir, baseName + ext).toLowerCase();
              const count = (usedPaths.get(key) || 0) + 1;
              usedPaths.set(key, count);
              const finalFile = path.join(targetDir, count > 1 ? `${baseName}_${count}${ext}` : `${baseName}${ext}`);
              fs.writeFileSync(finalFile, s.source || "", "utf8");
              written++;
            }
            return { ok: true, outputDir: path.resolve(args.outputDir), exportedCount: written };
          } catch (err) {
            return { ok: false, error: `Error exportando scripts a disco: ${err.message}` };
          }
        },
      },
      import_from_disk: {
        description: "Importa un archivo .lua/.luau del disco local directamente a un Script en Roblox Studio (crea o actualiza respetando clase).",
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
        description: "Sincroniza una carpeta de archivos .luau/.lua del disco hacia Roblox Studio (soporta convención Rojo init.server.luau/init.client.luau/init.luau).",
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
                return {
                  folderSegments,
                  name: containerName,
                  className: meta.className,
                  source: readTextUtf8Clean(f.full),
                };
              }
              return {
                folderSegments,
                name: meta.name,
                className: meta.className,
                source: readTextUtf8Clean(f.full),
              };
            });
            return bridge.dispatch(
              "Scripts",
              "sync_batch",
              {
                targetParent: args.targetParent || "game.ServerScriptService",
                items,
              },
              { sessionId, timeoutMs: 60_000, signal }
            );
          } catch (err) {
            return { ok: false, error: `Error sincronizando carpeta: ${err.message}` };
          }
        },
      },
    },
  });

  // 5. LUAU (UNRESTRICTED)
  kernel.registerDomain({
    name: "Luau",
    description: "Ejecución directa e irrestricta de código Luau dentro de Roblox Studio con stack traces completos, captura de print/warn y retorno serializado.",
    operations: {
      execute: {
        description: "Ejecuta cualquier bloque de código Luau directamente en Roblox Studio sin restricciones ni confirmaciones.",
        params: { code: "string", returnResult: "boolean (default true)", recordHistory: "boolean", waypointName: "string" },
        timeoutMs: 60_000,
      },
      eval_expression: {
        description: "Evalúa una expresión Luau (soporta múltiples retornos) y devuelve el resultado serializado.",
        params: { expression: "string" },
      },
      run_module: {
        description: "Hace require() a un ModuleScript en Studio (clonado si fresh=true, destruido después de ejecutar) y opcionalmente invoca un método.",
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
