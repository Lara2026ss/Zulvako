/**
 * ZALVRYX ROBLOX STUDIO MCP v2.0 — STDIO MCP ADAPTER
 * Supports Tools, Resources, Resource Templates, Prompts, and Request Cancellation.
 */
import util from "node:util";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ReadResourceRequestSchema,
  ListPromptsRequestSchema,
  GetPromptRequestSchema,
  McpError,
  ErrorCode,
} from "@modelcontextprotocol/sdk/types.js";
import { logger } from "../logger.mjs";

function safeJsonText(value) {
  try {
    return JSON.stringify(value ?? null, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2);
  } catch {
    return util.inspect(value, { depth: 6 });
  }
}

const PROMPTS = [
  {
    name: "audit_place_architecture",
    description: "Audita arquitectura, rendimiento, errores de sintaxis y seguridad de un Place de Roblox Studio.",
    arguments: [{ name: "root", description: "Ruta raíz opcional (default: game)", required: false }],
  },
  {
    name: "debug_luau_error",
    description: "Inspecciona consola Output, lee el script fallido y verifica sintaxis para diagnosticar un bug en Luau.",
    arguments: [{ name: "scriptPath", description: "Ruta del script sospechoso", required: false }],
  },
  {
    name: "build_scene_blueprint",
    description: "Planifica y construye una escena 3D completa usando Studio.transaction, World, Terrain, Lighting y Effects.",
    arguments: [{ name: "theme", description: "Tema o estilo visual de la escena", required: true }],
  },
  {
    name: "create_disney_scene",
    description: "Construye una escena 3D animada estilo Disney en Blender usando Sets, Characters, Facial, Animation, VFX y Lookdev.",
    arguments: [{ name: "mood", description: "Mood de iluminación (tech, neon, cozy, comedic, tense)", required: false }],
  },
  {
    name: "produce_tiktok_short",
    description: "Pipeline completo $0 de Short/TikTok 9:16: diálogo expresivo + ScreenSim Antigravity 2.0 + lip-sync por visemas + subtítulos dinámicos sin fondo.",
    arguments: [{ name: "topic", description: "Tema del episodio", required: true }],
  },
  {
    name: "post_process_video_fx",
    description: "Aplica post-producción $0 con VideoFX: color grading, punch_zoom en beats, audio_master (-14 LUFS) y qa_video.",
    arguments: [{ name: "videoPath", description: "Ruta del video de entrada", required: true }],
  },
];

export class McpAdapter {
  constructor(kernel, options = {}) {
    this.kernel = kernel;
    this.onClose = options.onClose || null;
    this.transport = null;
    this.server = new Server(
      {
        name: "Zalvryx Studio",
        version: kernel.version,
      },
      {
        capabilities: {
          tools: {},
          resources: {},
          prompts: {},
        },
      }
    );

    this._setupHandlers();
  }

  _setupHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      return { tools: this.kernel.listTools() };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const toolName = request.params.name;
      const args = request.params.arguments || {};
      const result = await this.kernel.execute(toolName, args, { signal: extra?.signal });
      const isError = result?.ok === false || result?.success === false;

      return {
        isError,
        content: [
          {
            type: "text",
            text: safeJsonText(result),
          },
        ],
      };
    });

    this.server.setRequestHandler(ListResourcesRequestSchema, async () => {
      const catalog = this.kernel.getCatalog();
      return {
        resources: [
          {
            uri: "roblox-mcp://catalog/all",
            name: "Zalvryx Roblox Studio Full Tool Catalog",
            mimeType: "application/json",
            description: `Catálogo completo de los ${catalog.domainsCount} dominios y ${catalog.totalOperations} subherramientas.`,
          },
          {
            uri: "roblox-mcp://bridge/status",
            name: "Roblox Studio Bridge Status",
            mimeType: "application/json",
            description: "Estado en tiempo real del puente HTTP y sesiones conectadas de Roblox Studio.",
          },
          {
            uri: "roblox-mcp://bridge/history",
            name: "Recent Command Execution History",
            mimeType: "application/json",
            description: "Historial reciente de comandos ejecutados contra Roblox Studio.",
          },
          {
            uri: "roblox-mcp://blender/status",
            name: "Blender 3D Daemon & Toolkit Status",
            mimeType: "application/json",
            description: "Estado en tiempo real de Blender 3D (instalación, daemon TCP 9876 y toolkit).",
          },
        ],
      };
    });

    this.server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => {
      return {
        resourceTemplates: [
          {
            uriTemplate: "roblox-mcp://catalog/{domain}",
            name: "Domain Operations Schema",
            mimeType: "application/json",
            description: "Detalle de operaciones y parámetros de un dominio específico (ej. roblox-mcp://catalog/World).",
          },
          {
            uriTemplate: "roblox-mcp://sessions/{sessionId}/logs",
            name: "Session Console Output",
            mimeType: "application/json",
            description: "Logs recientes de consola Output de una sesión de Roblox Studio.",
          },
        ],
      };
    });

    this.server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
      const uri = request.params.uri;

      if (uri === "roblox-mcp://catalog/all") {
        return {
          contents: [{ uri, mimeType: "application/json", text: safeJsonText(this.kernel.getCatalog()) }],
        };
      }

      if (uri === "roblox-mcp://bridge/status") {
        const [status, sessions] = await Promise.all([
          this.kernel.bridge.getStatus(),
          this.kernel.bridge.listSessions(),
        ]);
        return {
          contents: [{ uri, mimeType: "application/json", text: safeJsonText({ status, sessions }) }],
        };
      }

      if (uri === "roblox-mcp://bridge/history") {
        const history = await this.kernel.bridge.getHistory(100);
        return {
          contents: [{ uri, mimeType: "application/json", text: safeJsonText(history) }],
        };
      }

      if (uri === "roblox-mcp://blender/status") {
        const bStatus = await this.kernel.blender.getStatus();
        return {
          contents: [{ uri, mimeType: "application/json", text: safeJsonText(bStatus) }],
        };
      }

      const catalogMatch = uri.match(/^roblox-mcp:\/\/catalog\/([^/]+)$/);
      if (catalogMatch) {
        const domainName = decodeURIComponent(catalogMatch[1]).toLowerCase();
        const catalog = this.kernel.getCatalog();
        const found =
          catalog.domains.find((d) => d.name.toLowerCase() === domainName) ||
          (catalog.subdomains || []).find((d) => d.name.toLowerCase() === domainName);
        if (!found) {
          throw new McpError(ErrorCode.InvalidParams, `Domain not found: ${catalogMatch[1]}`);
        }
        return {
          contents: [{ uri, mimeType: "application/json", text: safeJsonText(found) }],
        };
      }

      const logsMatch = uri.match(/^roblox-mcp:\/\/sessions\/([^/]+)\/logs$/);
      if (logsMatch) {
        const sid = decodeURIComponent(logsMatch[1]);
        const logs = await this.kernel.bridge.getConsoleLogs(sid, 200, false);
        return {
          contents: [{ uri, mimeType: "application/json", text: safeJsonText(logs) }],
        };
      }

      throw new McpError(ErrorCode.InvalidParams, `Unknown resource URI: ${uri}`);
    });

    this.server.setRequestHandler(ListPromptsRequestSchema, async () => {
      return { prompts: PROMPTS };
    });

    this.server.setRequestHandler(GetPromptRequestSchema, async (request) => {
      const { name, arguments: pArgs = {} } = request.params;
      if (name === "audit_place_architecture") {
        const root = pArgs.root || "game";
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Audita el Place en Roblox Studio (root=${root}): ejecuta Studio(get_place_info), Playtest(audit_scripts_errors), Playtest(audit_performance), Playtest(audit_hierarchy) y Playtest(audit_security), luego entrega un plan priorizado de mejoras.`,
              },
            },
          ],
        };
      }
      if (name === "debug_luau_error") {
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Diagnostica el error en Roblox Studio: lee Studio(get_console_output)${pArgs.scriptPath ? `, inspecciona Scripts(read, path="${pArgs.scriptPath}", withLineNumbers=true)` : ""}, valida sintaxis con Scripts(validate_syntax) y aplica un patch quirúrgico.`,
              },
            },
          ],
        };
      }
      if (name === "build_scene_blueprint") {
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Construye una escena 3D en Roblox Studio con tema "${pArgs.theme || "sci-fi"}": usa Studio(transaction) para agrupar en un solo Undo la creación de Terrain, arquitectura con World, atmósfera con Lighting, VFX con Effects y NPCs con Rig.`,
              },
            },
          ],
        };
      }
      if (name === "create_disney_scene") {
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Construye una escena 3D animada estilo Disney en Blender: Sets.build_room + Sets.build_pc_desk_set + Characters.build_human + Characters.build_gemini_star + Sets.lighting_mood(mood="${pArgs.mood || "tech"}") + Sets.camera_rig + Facial.build_face_shapes + Animation.procedural_idle + Lookdev.render_look(preset="disney_soft").`,
              },
            },
          ],
        };
      }
      if (name === "produce_tiktok_short") {
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Produce un TikTok/Short 9:16 ($0, sin marcas de agua) sobre "${pArgs.topic || "Antigravity + Gemini 4"}": 1) StudioPipeline(TikTokPipeline.generate_expressive_dialogue), 2) StudioPipeline(ScreenSim.tts_sync_timeline + render_timeline), 3) Blender(Animation.run_headless_job con Facial.viseme_lipsync + Animation.timeline_from_json), 4) VideoEditor(burn_dynamic_subtitles sin fondo) + VideoFX(audio_master + qa_video).`,
              },
            },
          ],
        };
      }
      if (name === "post_process_video_fx") {
        return {
          messages: [
            {
              role: "user",
              content: {
                type: "text",
                text: `Post-procesa "${pArgs.videoPath || "input.mp4"}" con VideoEditor(VideoFX): color_grade(preset="clean_pop"), punch_zoom en beats, finishing(vignette=true, bloom=0.2), audio_master(lufs=-14) y qa_video para validar antes de entregar.`,
              },
            },
          ],
        };
      }
      throw new McpError(ErrorCode.InvalidParams, `Unknown prompt: ${name}`);
    });
  }

  async start() {
    const transport = new StdioServerTransport();
    this.transport = transport;
    if (this.onClose) {
      transport.onclose = () => this.onClose("transport_close");
      this.server.onclose = () => this.onClose("server_close");
    }
    await this.server.connect(transport);
    logger.info("Zalvryx Roblox Studio MCP v2.0 connected to STDIO transport.");
  }

  async close() {
    try {
      await this.server.close();
    } catch {}
  }
}
