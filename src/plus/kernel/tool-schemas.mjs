import { CLOUDFLARE_TOOL_NAMES, COMPACT_TOOL_NAMES } from "../domain-specs.mjs";
import { getSecurityProfile } from "../../../host/src/security/index.mjs";

export function collectActionsForSpec(kernel, spec) {
    const actions = new Set(spec.simpleActions || []);
    for (const hName of spec.hostDomains || []) {
      const hd = kernel.hostEngine.domains.get(hName);
      if (!hd) continue;
      for (const op of hd.operations.keys()) {
        if ((spec.name === "Web" || spec.name === "Workspace") && hName === "Orbit") actions.add(`orbit_${op}`);
        else if ((spec.name === "Web" || spec.name === "Workspace") && hName === "LinkedIn") actions.add(`linkedin_${op}`);
        else if (spec.name === "Video" && hName === "Creative") actions.add(`creative_${op}`);
        else actions.add(op);
      }
    }
    for (const sName of spec.studioSubdomains || []) {
      const sd = kernel.studioKernel.subdomains.get(sName);
      if (!sd) continue;
      for (const op of sd.opsList) {
        actions.add(`${sName}.${op}`);
      }
    }
    return [...actions];
  }

export function buildToolsList(kernel, options = {}) {
    const mode = String(options.mode || process.env.ZULVAKO_TOOL_MODE || "cloudflare").toLowerCase();

    if (mode === "cloudflare") {
      return [
        {
          name: "search",
          description: "Busca en ~615 acciones de los 9 Mega-Dominios (desktop.understand UIA+OCR, Pulse X 3D, terminal caliente, edición de archivos, Office/PDF, Chrome CDP, Blender HD 5 etapas, Video Remotion/yt-dlp, Roblox Studio) y devuelve firmas .d.ts.",
          inputSchema: {
            type: "object",
            properties: {
              query: { type: "string", description: "Palabras clave ES/EN (ej. 'understand windows', 'blender hd', 'editar video')." },
              limit: { type: "number" },
              include_dts: { type: "boolean" },
              max_chars: { type: "number" },
            },
          },
        },
        {
          name: "execute",
          description: "Ejecuta JS async con los 9 Mega-Dominios: desktop.understand()/see()/hud()/pastePrompt(), pulse(steps), sh() (PowerShell caliente), files.*, docs.*, browser.* (CDP), blender.hdBuild()/fromImage(), video.direct()/download(), audio.*, roblox.*, sys.*, web.*, debug.*, batch(), parallel(), state.*, jobs.*.",
          inputSchema: {
            type: "object",
            required: ["code"],
            properties: {
              code: { type: "string", description: "Bloque JS async a ejecutar." },
              session_id: { type: "string" },
              timeout_ms: { type: "number" },
              max_calls: { type: "number" },
              max_output_chars: { type: "number" },
              compact: { type: "boolean" },
            },
          },
        },
      ];
    }

    if (mode === "compact") {
      return [
        {
          name: "Search",
          description: "Búsqueda tokenizada ES/EN + firmas .d.ts compactas + ejemplos sobre todas las acciones de los 9 Mega-Dominios, helpers y recetas.",
          inputSchema: {
            type: "object",
            properties: {
              query: { type: "string", description: "Palabras clave ES/EN (ej. 'understand windows', 'blender hd', 'editar video')." },
              limit: { type: "number" },
              include_dts: { type: "boolean" },
              max_chars: { type: "number" },
            },
          },
        },
        {
          name: "Code",
          description: "Ejecución JS async en sandbox node:vm blindado (deliverInVm, AbortSignal, batch() paralelo) con atajos sh, pulse, desktop.*, video.*, blender.*, files.*, docs.*, browser.*, debug.*, state.*, jobs.*.",
          inputSchema: {
            type: "object",
            required: ["code"],
            properties: {
              code: { type: "string", description: "Bloque JS async a ejecutar." },
              timeout_ms: { type: "number" },
              max_calls: { type: "number" },
              max_output_chars: { type: "number" },
              session_id: { type: "string" },
            },
          },
        },
        {
          name: "Terminal",
          description: "Terminal Windows local (PowerShell pre-calentada / cmd / jobs). Usala para el PC del usuario; si la tarea es aislada en tu propio sandbox Linux, puedes usar tu terminal nativa.",
          inputSchema: {
            type: "object",
            properties: {
              action: {
                type: "string",
                enum: ["run", "exec_file", "session", "bg", "list_sessions", "close_session", "job_status", "job_logs", "job_kill"],
              },
              cmd: { type: "string", description: "Comando a ejecutar en Windows." },
              args: { type: "array", items: { type: "string" } },
              cwd: { type: "string" },
              session_id: { type: "string" },
              shell: { type: "string", description: "'auto' | 'cold' | 'pwsh' | 'powershell' | 'cmd'." },
              tail: { type: "number" },
              timeout_ms: { type: "number" },
              dry_run: { type: "boolean" },
            },
          },
        },
        {
          name: "Plus",
          description: "Despachador directo a cualquiera de los 9 Mega-Dominios (Workspace, Terminal, System, Web, Code, Blender, Video, RobloxStudio, Guide) sin envolverlo en JS de Code.",
          inputSchema: {
            type: "object",
            required: ["domain", "action"],
            properties: {
              domain: { type: "string", description: "Workspace | Terminal | System | Web | Code | Blender | Video | RobloxStudio | Guide." },
              action: { type: "string", description: "Acción exacta dentro del dominio." },
              args: { type: "object", additionalProperties: true },
              dry_run: { type: "boolean" },
            },
          },
        },
      ];
    }

    const allSpecs = [...kernel.domains.values()];
    const specs = allSpecs;

    return specs.map((spec) => {

      const allActions = collectActionsForSpec(kernel, spec);
      const sample = allActions.slice(0, 18).join(", ");
      const properties = {
        action: {
          type: "string",
          description: `Acción a ejecutar en ${spec.name} (${allActions.length} disponibles). Ejemplos: ${sample}${allActions.length > 18 ? "..." : ""}. Usa Guide(action='list_actions', domain='${spec.name}') para ver todas.`,
        },
        operation: {
          type: "string",
          description: "Alias de interoperabilidad para 'action'.",
        },
        subtool: {
          type: "string",
          description: `Opcional: sub-dominio específico dentro de ${spec.name} (${[...(spec.hostDomains || []), ...(spec.studioSubdomains || [])].join(", ")}).`,
        },
        args: {
          type: "object",
          additionalProperties: true,
          description: "Parámetros de la acción (también se aceptan parámetros planos en el nivel raíz).",
        },
        dry_run: {
          type: "boolean",
          default: false,
          description: "Opcional: simula la acción sin mutar el sistema (aplica a dominios de Host).",
        },
      };

      if (spec.includeStudioRoutingParams) {
        properties.sessionId = { type: "string", description: "Opcional: ID de sesión Roblox Studio." };
        properties.datamodelType = { type: "string", enum: ["Edit", "Server", "Client"] };
        properties.timeoutMs = { type: "number", description: "Timeout personalizado en ms." };
      }

      return {
        name: spec.name,
        description: `${spec.description} (${allActions.length} acciones).`,
        inputSchema: {
          type: "object",
          additionalProperties: true,
          properties,
        },
      };
    });
  }

