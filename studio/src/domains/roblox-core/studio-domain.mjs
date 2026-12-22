/**
 * STUDIO DOMAIN (29 ops): sessions, bridge, snapshots, HTTP, Open Cloud, place files, captures.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateCleanBaseplateRbxlx } from "../../bridge/native-studio-bridge.mjs";
import { withNativeStudio } from "./core-helpers.mjs";

export function registerStudioDomain(kernel) {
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
        description: "Inspecciona la cámara actual del viewport (frustum, tamaño, instancias visibles frente a la cámara).",
        params: { maxVisible: "number (default 40)" },
      },
      export_model_to_obj: {
        description: "Exporta la geometría de una BasePart o Model de Roblox Studio a formato Wavefront .obj (texto) para abrirlo en Blender.",
        params: { path: "string" },
      },
      http_get: {
        description: "Realiza una petición HTTP GET local (sin depender de HttpService en Studio) para consultar documentación o APIs.",
        params: { url: "string", headers: "object", maxChars: "number (default 30000)" },
        local: async ({ args, signal }) => {
          let parsedUrl;
          try {
            parsedUrl = new URL(String(args.url || ""));
          } catch {
            return { ok: false, error: "Se requiere una URL válida http:// o https://." };
          }
          if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
            return { ok: false, error: "Se requiere una URL válida http:// o https://." };
          }
          if (parsedUrl.hostname === "169.254.169.254" || parsedUrl.hostname === "metadata.google.internal") {
            return { ok: false, error: "Bloqueado por seguridad: acceso a metadata cloud no permitido." };
          }
          try {
            const timeout = AbortSignal.timeout(20_000);
            const fetchSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;
            const res = await fetch(parsedUrl.href, { headers: args.headers || {}, signal: fetchSignal });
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
        description: "Invoca cualquier endpoint REST de Roblox Open Cloud (usa sesión autenticada de Studio o ROBLOX_OPEN_CLOUD_API_KEY).",
        params: {
          endpoint: "string (ej. /cloud/v2/universes/{id})",
          method: "GET | POST | PATCH | DELETE (default GET)",
          body: "object",
          scopes: "string[]",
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
        description: "Crea un nuevo archivo Baseplate.rbxlx limpio y lo abre en Roblox Studio (o con inPlace=true reinicia el Place actual).",
        params: { outputPath: "string (opcional .rbxlx)", inPlace: "boolean (default false)", clearScripts: "boolean (default false)" },
        local: async ({ bridge, nativeStudio, args, sessionId, signal }) => {
          if (args.inPlace) {
            return bridge.dispatch("Studio", "reset_to_baseplate", { clearScripts: args.clearScripts }, { sessionId, signal });
          }
          const targetPath = path.resolve(
            args.outputPath || path.join(os.homedir(), "Documents", `Zulvako_Baseplate_${Date.now()}_${crypto.randomUUID().slice(0, 6)}.rbxlx`)
          );
          try {
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.writeFileSync(targetPath, generateCleanBaseplateRbxlx(), "utf8");
          } catch (err) {
            return { ok: false, error: `Error creando Baseplate '${targetPath}': ${err.message}` };
          }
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
          if (!args.filePath || typeof args.filePath !== "string") {
            return { ok: false, error: "Se requiere 'filePath' (.rbxl/.rbxlx)." };
          }
          try {
            const resolved = path.resolve(args.filePath);
            if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
              return { ok: false, error: `Archivo Place no encontrado: ${args.filePath}` };
            }
            return nativeStudio.launchStudio({ placeFile: resolved, waitForConnect: true });
          } catch (err) {
            return { ok: false, error: `Error verificando archivo Place: ${err.message}` };
          }
        },
      },
      save_place: {
        description: "Guarda el Place abierto en Roblox Studio igual que presionar Ctrl+S.",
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
        description: "Guarda/exporta el Place abierto en vivo (o una subruta) directamente a un archivo .rbxlx o .rbxmx en el disco local.",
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
          try {
            fs.mkdirSync(path.dirname(outFile), { recursive: true });
            fs.writeFileSync(outFile, finalXml, "utf8");
            const stat = fs.statSync(outFile);
            return { ok: true, outputPath: outFile, sizeBytes: stat.size, serializedItems: totalItems, truncated: anyTruncated };
          } catch (err) {
            return { ok: false, error: `Error guardando archivo Place '${outFile}': ${err.message}` };
          }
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
          if (!args.filePath || !fs.existsSync(args.filePath) || !fs.statSync(args.filePath).isFile()) {
            return { ok: false, error: `Archivo no encontrado: ${args.filePath}` };
          }
          const uId = String(args.universeId || "").trim();
          const pId = String(args.placeId || "").trim();
          if (!/^\d+$/.test(uId) || !/^\d+$/.test(pId)) {
            return { ok: false, error: "Se requieren 'universeId' y 'placeId' numéricos válidos." };
          }
          try {
            const versionType = args.publish ? "Published" : "Saved";
            const isXml = String(args.filePath).toLowerCase().endsWith(".rbxlx");
            const buf = fs.readFileSync(args.filePath);
            const url = `https://apis.roblox.com/universes/v1/${uId}/places/${pId}/versions?versionType=${versionType}`;
            const timeout = AbortSignal.timeout(60_000);
            const fetchSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;
            const res = await fetch(url, {
              method: "POST",
              headers: {
                "x-api-key": apiKey,
                "Content-Type": isXml ? "application/xml" : "application/octet-stream",
              },
              body: buf,
              signal: fetchSignal,
            });
            const text = await res.text();
            let data = text;
            try { data = JSON.parse(text); } catch {}
            return { ok: res.ok, status: res.status, versionType, data };
          } catch (err) {
            return { ok: false, error: `Error publicando Place en Open Cloud: ${err.message}` };
          }
        },
      },
      screen_capture: {
        description: "Captura una imagen PNG real del viewport de Roblox Studio y la guarda en disco.",
        params: { outputPath: "string (opcional .png)", cameraPosition: "[x,y,z]", lookAtPosition: "[x,y,z]", datamodelType: "Edit | Client | Server (default Edit)" },
        local: async ({ nativeStudio, args, sessionId }) =>
          nativeStudio.captureScreenToDisk({
            studioId: sessionId,
            outputPath: args.outputPath,
            cameraPosition: args.cameraPosition,
            lookAtPosition: args.lookAtPosition,
            datamodelType: args.datamodelType || args.datamodel_type,
          }),
      },
      video_capture: {
        description: "Inicia o detiene la grabación de video durante un Playtest en Roblox Studio.",
        params: { isStart: "boolean", datamodelType: "Server | Client (default Client)" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("video_capture", {
              studio_id: studioId, is_start: Boolean(args.isStart), datamodel_type: args.datamodelType || "Client",
            })
          ),
      },
      get_studio_state: {
        description: "Obtiene el estado nativo de reproducción (Edit / Play) y DataModels activos de Roblox Studio.",
        local: ({ nativeStudio, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("get_studio_state", { studio_id: studioId })
          ),
      },
      list_plugin_actions: {
        description: "Lista todas las acciones y ventanas de plugins nativos de Roblox Studio.",
        local: ({ nativeStudio, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("list_plugin_actions", { studio_id: studioId })
          ),
      },
      open_plugin: {
        description: "Abre o cierra una ventana/acción de plugin nativo de Roblox Studio.",
        params: { pluginId: "string", itemId: "string", pluginType: "string", dataModel: "string", open: "boolean" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("open_plugin", {
              studio_id: studioId, plugin_id: args.pluginId, item_id: args.itemId,
              plugin_type: args.pluginType, data_model: args.dataModel, open: args.open,
            })
          ),
      },
      list_roblox_skills: {
        description: "Lista las guías/skills oficiales internas de Roblox Studio.",
        local: ({ nativeStudio, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("list_roblox_skills", { studio_id: studioId })
          ),
      },
      get_roblox_skill: {
        description: "Carga el contenido completo de un skill oficial interno de Roblox Studio por nombre.",
        params: { skillName: "string" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("get_roblox_skill", { studio_id: studioId, skill_name: args.skillName })
          ),
      },
      save_place_prompt: { description: "Abre el diálogo PromptSaveSelection para exportar la selección actual como .rbxm." },
    },
  });
}
