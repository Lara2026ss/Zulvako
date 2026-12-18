/**
 * ZALVRYX PLUS v7.1.0 — UNIFIED KERNEL
 * Pure Cloudflare Code Mode by default (ZALVRYX_TOOL_MODE=cloudflare: 2 tools `search` + `execute`,
 * ~192 tokens, 93.6% smaller tools/list), with opt-in `compact` (4 tools) and `full` (9 Mega-Domains):
 *   Workspace, Terminal, System, Web, Code, Blender, Video, RobloxStudio, Guide
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ExecutionEngine } from "../../host/src/engine.mjs";
import { RiskLevel, createErrorEnvelope } from "../../host/src/contracts.mjs";
import { getSecurityProfile } from "../../host/src/security/index.mjs";
import { registerAllDomains as registerHostDomains } from "../../host/src/domains/index.mjs";
import { RobloxKernel } from "../../studio/src/kernel/roblox-kernel.mjs";
import { registerAllDomains as registerStudioDomains } from "../../studio/src/domains/index.mjs";
import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { runCodeMode, runBatchMode, runCodeSearch, runCodeDescribe, runCodeSnippet } from "./code-mode.mjs";
import { PULSE_X_ACTIONS, PULSE_X_LEGACY_ALIASES } from "./pulse-x-domain.mjs";
import { JobManager } from "./job-manager.mjs";
import { SessionStore } from "./session-store.mjs";
import { getSnippetsDir } from "./snippet-store.mjs";
import { cleanStaleTempArtifacts } from "./temp-gc.mjs";

const execFileAsync = promisify(execFile);
const __plusDir = path.dirname(fileURLToPath(import.meta.url));
const PKG_VERSION = (() => {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__plusDir, "..", "..", "package.json"), "utf8"));
    return String(pkg.version || "7.5.0");
  } catch {
    return "7.5.0";
  }
})();

export const PLUS_VERSION = PKG_VERSION;
export const PLUS_PRODUCT_NAME = "Zalvryx Plus";
export const PLUS_SERVER_ID = "zalvryx-plus";
export const CLOUDFLARE_TOOL_NAMES = new Set(["search", "execute"]);
export const COMPACT_TOOL_NAMES = new Set(["Code", "Workspace", "Video", "Guide"]);

const PLUS_DOMAIN_SPECS = [
  {
    name: "Workspace",
    description:
      "Gemini Workspace unificado + Motor Pulse X v7 (pulse_run, pulse_see, pulse_act, pulse_service: ráfagas en 1 llamada con attach/launch/find/fill/click/wait_until/assert/read/close, Barra Dinámica top-center sin robar foco + WDA_EXCLUDEFROMCAPTURE, live_summary para Antigravity Live, auth local 256-bit y kill-switch Esc), Files, Documents, Orbit, LinkedIn, WindowControl y Shortcuts.",
    hostDomains: ["Files", "Documents", "Orbit", "LinkedIn", "WindowControl", "Shortcuts"],
    studioSubdomains: [],
    simpleActions: [...Object.keys(SIMPLE_ACTIONS.Workspace), ...Object.keys(PULSE_X_ACTIONS)],
    prefixMap: {
      orbit_: "Orbit",
      linkedin_: "LinkedIn",
    },
  },
  {
    name: "Terminal",
    description:
      "Terminal, Dev y Workflows unificados (Shell + Dev + Workflows): acciones simples (run, run_bg, job_status, job_stop, run_pipeline, git_inspect, project_check) y avanzadas (PowerShell, CMD, workflows, tareas programadas).",
    hostDomains: ["Shell", "Dev", "Workflows"],
    studioSubdomains: [],
    simpleActions: Object.keys(SIMPLE_ACTIONS.Terminal),
  },
  {
    name: "System",
    description:
      "Sistema Windows, Portapapeles, Seguridad/Vault y PSeInt (System + Security + Services).",
    hostDomains: ["System", "Security", "Services"],
    studioSubdomains: [],
    simpleActions: [],
  },
  {
    name: "Web",
    description:
      "Red, Conexiones y Hosts/MCP (Network + Hosts + test_connection).",
    hostDomains: ["Network", "Hosts"],
    studioSubdomains: [],
    simpleActions: Object.keys(SIMPLE_ACTIONS.Web),
  },
  {
    name: "Code",
    description:
      "Cloudflare Code Mode: execute (JS async en VM aislado con zalvryx.* y desktop.*), search (.d.ts), describe (.d.ts granular), snippet (macros) y batch. Úsalo para operar cualquier dominio (Terminal, Blender, RobloxStudio, System, Web).",
    hostDomains: [],
    studioSubdomains: [],
    simpleActions: ["execute", "batch", "search", "describe", "snippet"],
  },
  {
    name: "Blender",
    description:
      "Suite completa Blender 3D: acciones simples (quick_scene, quick_model, quick_animate, quick_render) y avanzadas en 11 subdominios (Blender, BlenderStudio, Animation, Facial, Characters, Sets, VFX, Lookdev, MeshEdit, Interact, Commercial3D).",
    hostDomains: [],
    studioSubdomains: [
      "Blender",
      "BlenderStudio",
      "Animation",
      "Facial",
      "Characters",
      "Sets",
      "VFX",
      "Lookdev",
      "MeshEdit",
      "Interact",
      "Commercial3D",
    ],
    studioMega: "Blender",
    simpleActions: Object.keys(SIMPLE_ACTIONS.Blender),
  },
  {
    name: "Video",
    description:
      "Motor de Video Multi-Estilo v7 ($0): TimelineProjectV7 + Remotion 4 + Auto-Foley + BGM -14 LUFS (direct_video con 5 estilos: editorial-explainer, kinetic-short, dev-screencast-pro, documentary-clean, product-showcase; preview 720p24 + contact sheet), Video Code Mode (video_run), render SVG ~3ms (render_vector), overlays 60fps (animate_overlay), escenas 1-pase (compose_scene), edición quirúrgica (edit_patch, video_project), j_l_cut, human_grade, human_audio_craft y subdominios avanzados.",
    hostDomains: ["Creative"],
    studioSubdomains: ["VideoEditor", "VideoFX", "MusicStudio", "TikTokPipeline", "ScreenSim", "MotionWeb"],
    simpleActions: Object.keys(SIMPLE_ACTIONS.Video),
    prefixMap: {
      creative_: "Creative",
    },
  },
  {
    name: "RobloxStudio",
    description:
      "Control unificado de Roblox Studio (15 subdominios) + Pipeline Blender ↔ Roblox Studio (export/import/validate).",
    hostDomains: [],
    studioSubdomains: [
      "Studio",
      "Instances",
      "Properties",
      "Scripts",
      "Luau",
      "World",
      "Terrain",
      "Lighting",
      "UI",
      "Assets",
      "Physics",
      "Selection",
      "Playtest",
      "Effects",
      "Rig",
      "Pipeline",
    ],
    studioMega: "RobloxStudio",
    includeStudioRoutingParams: true,
    simpleActions: [],
  },
  {
    name: "Guide",
    description:
      "Guía unificada, buscador de acciones, diagnóstico (doctor) y recetas listas para usar (Blender, Video, Terminal, Workspace, RobloxStudio).",
    hostDomains: ["Guide"],
    studioSubdomains: ["Guide"],
    simpleActions: ["overview", "list_domains", "list_actions", "search", "explain", "doctor", "recipes"],
  },
];

const RECIPES = {
  pulse_x_burst_skydive: {
    title: "Pulse X v7: Ráfaga determinista en 1 llamada (find, fill, wait_until, assert, read, live_summary)",
    notes:
      "Opera 100 % en segundo plano sin mover el cursor físico ni robar foco. Muestra Barra Dinámica top-center (WDA_EXCLUDEFROMCAPTURE), devuelve diff compacto + live_summary y captura automática si algún paso falla.",
    steps: [
      {
        tool: "Workspace",
        action: "pulse_run",
        args: {
          task_label: "Cálculo 7×6 en segundo plano",
          hud: true,
          screenshot_on_fail: true,
          steps: [
            { verb: "launch", app: "calc.exe", wait_title: "Calc", label: "Abrir Calculadora" },
            { verb: "find", query: "Siete", label: "Buscar botón 7" },
            { verb: "click", target: "Siete", label: "Pulsar 7" },
            { verb: "click", target: "Multiplicar", label: "Multiplicar" },
            { verb: "click", target: "Seis", label: "Pulsar 6" },
            { verb: "click", target: "Igual", label: "Calcular" },
            { verb: "wait_until", contains: "42", timeout_ms: 2500, label: "Esperar 42" },
            { verb: "assert", contains: "42", label: "Verificar 42" },
            { verb: "read", label: "Leer resultado" },
            { verb: "close", label: "Cerrar" },
          ],
        },
      },
    ],
    fill_example: {
      tool: "Workspace",
      action: "pulse_run",
      args: {
        task_label: "Escribir nota rápida",
        hud: true,
        screenshot_on_fail: true,
        steps: [
          { verb: "launch", app: "notepad.exe", wait_title: "Bloc", label: "Abrir Bloc de notas" },
          { verb: "fill", target: "Editor", text: "Resumen generado por Pulse X v7.", label: "Escribir texto" },
          { verb: "assert", contains: "Pulse X v7", label: "Validar contenido" },
          { verb: "read", label: "Leer texto" },
        ],
      },
    },
  },
  video_editorial_director: {
    title: "Video Multi-Estilo v7: editorial-explainer con CameraRig, at_marker, preview contact sheet y Auto-Foley",
    notes:
      "Paso 1: renderiza preview: true (720p24 + contact sheet PNG en _mcp_images) para validar visualmente. Paso 2: cambia preview: false para el master 1080p60 con BGM y ducking a -14 LUFS.",
    steps: [
      {
        tool: "Video",
        action: "direct_video",
        args: {
          title: "Explicador Editorial v7",
          style: "editorial-explainer",
          duration_sec: 6,
          preview: true,
          markers: { intro: 0.0, demo: 1.5, metric: 3.4, stamp: 4.8 },
          audio: { auto_foley: true, bgm_mood: "editorial_pulse", target_lufs: -14 },
          scenes: [
            {
              type: "chapter_card",
              at_marker: "intro",
              duration_sec: 1.5,
              chapter_number: "01",
              title: "Arquitectura en 1 Llamada",
              subtitle: "Motion graphics + Auto-Foley sincronizado",
              foley: "whoosh",
            },
            {
              type: "wireframe_app",
              at_marker: "demo",
              duration_sec: 2.0,
              app_kind: "terminal",
              title: "zalvryx-plus v7.0",
              lines: ["$ npm run smoke", "✔ compact tools: 4 (-86.4%)", "✔ Pulse X .NET 10 ready"],
              camera_keyframes: [
                { at_sec: 0.0, scale: 1.0, x: 0, y: 0 },
                { at_sec: 0.8, scale: 1.65, x: -120, y: -40 },
                { at_sec: 1.7, scale: 1.0, x: 0, y: 0 },
              ],
              foley: "click",
            },
            {
              type: "odometer_counter",
              at_marker: "metric",
              duration_sec: 1.5,
              label: "Reducción de tokens",
              from: 0,
              to: 86,
              suffix: "%",
              foley: "pop",
            },
            {
              type: "stamp_badge",
              at_marker: "stamp",
              duration_sec: 1.2,
              text: "LISTO EN 60 FPS",
              impact_shake: true,
              foley: "thud",
            },
          ],
        },
      },
    ],
    code_mode_variant: {
      tool: "Video",
      action: "video_run",
      args: {
        code: "return await video.direct({ title: 'Demo Rápida', style: 'editorial-explainer', duration_sec: 4, preview: true, scenes: [{ type: 'chapter_card', at_sec: 0, duration_sec: 2, chapter_number: '01', title: 'Video Code Mode', foley: 'whoosh' }, { type: 'waffle_chart', at_sec: 2, duration_sec: 2, title: 'Eficiencia', filled: 86, label: '86% menos tokens', foley: 'pop' }] });",
      },
    },
  },
  code_mode_progressive_v7: {
    title: "Cloudflare Code Mode v7: search → describe (.d.ts) → execute → snippet",
    notes:
      "En modo compact (por defecto), los 9 dominios son 100 % operables desde Code con descubrimiento progresivo en TypeScript (.d.ts) y barrera real de VM.",
    steps: [
      { tool: "Code", action: "search", args: { query: "git" } },
      { tool: "Code", action: "describe", args: { targets: ["Terminal.git_inspect", "Workspace.pulse_run", "Video.direct_video"] } },
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "const git = await zalvryx.Terminal.git_inspect({ repo_path: '.' }); const doc = await zalvryx.Guide.doctor({}); return { branch: git?.data?.branch, remotion: doc?.data?.tools?.remotion };",
        },
      },
      {
        tool: "Code",
        action: "snippet",
        args: {
          op: "save",
          name: "health_snapshot",
          description: "Resumen rápido de Git + Doctor",
          code: "const doc = await zalvryx.Guide.doctor({}); return { version: doc?.data?.version, tools: doc?.data?.tools };",
        },
      },
    ],
  },
  video_surgical_patch: {
    title: "Edición quirúrgica de un segmento exacto sin re-renderizar todo",
    steps: [
      { tool: "Video", action: "edit_patch", args: { video_path: "video.mp4", patch_type: "preview_range", start_sec: 12.0, end_sec: 15.0 } },
      { tool: "Video", action: "edit_patch", args: { video_path: "video.mp4", patch_type: "micro_zoom", start_sec: 12.5, end_sec: 14.5, zoom: 1.08 } },
    ],
  },
  blender_product_render: {
    title: "Crear y renderizar un modelo 3D comercial en Blender (vía Code.execute en modo compact)",
    steps: [
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "await zalvryx.Blender.quick_scene({ clear_scene: true, mood: 'tech', backdrop: true }); await zalvryx.Blender.quick_model({ preset: 'phone', material: { base_color: [0.1, 0.12, 0.16, 1], metallic: 0.9, roughness: 0.2 } }); return await zalvryx.Blender.quick_render({ mode: 'preview' });",
        },
      },
    ],
  },
  terminal_project_check: {
    title: "Inspeccionar Git y correr pruebas/linter de un proyecto (vía Code.execute en modo compact)",
    steps: [
      {
        tool: "Code",
        action: "execute",
        args: {
          code: "const git = await zalvryx.Terminal.git_inspect({ repo_path: '.' }); const chk = await zalvryx.Terminal.project_check({ project_path: '.' }); return { git: git?.data, check: chk?.data };",
        },
      },
    ],
  },
};

export class PlusKernel {
  constructor(options = {}) {
    this.rootDir = options.rootDir || process.cwd();
    this.hostEngine = new ExecutionEngine(options.hostOpts || {});
    registerHostDomains(this.hostEngine);

    this.studioKernel = new RobloxKernel({
      rootDir: path.join(this.rootDir, "studio"),
      port: options.port,
      host: options.host,
      enableNative: options.enableNative !== false,
    });
    registerStudioDomains(this.studioKernel);

    this.domains = new Map();
    for (const spec of PLUS_DOMAIN_SPECS) {
      this.domains.set(spec.name, spec);
    }
    this.jobManager = new JobManager();
    this.sessionStore = new SessionStore(options.sessionOpts || {});
    this._studioInited = false;
  }

  async init({ lazyRobloxBridge = false } = {}) {
    if (!lazyRobloxBridge && !this._studioInited) {
      try {
        await this.studioKernel.init();
        this._studioInited = true;
      } catch (err) {
        // Non-fatal: Roblox Bridge port may already be bound by another instance
        this._studioBridgeInitError = err.message;
      }
    }
  }

  async shutdown() {
    this.jobManager?.shutdown();
    this.sessionStore?.shutdown();
    if (this._studioInited) {
      await this.studioKernel.shutdown();
    }
  }

  _collectActionsForSpec(spec) {
    const actions = new Set(spec.simpleActions || []);
    for (const hName of spec.hostDomains) {
      const hd = this.hostEngine.domains.get(hName);
      if (!hd) continue;
      for (const op of hd.operations.keys()) {
        if ((spec.name === "Web" || spec.name === "Workspace") && hName === "Orbit") actions.add(`orbit_${op}`);
        else if ((spec.name === "Web" || spec.name === "Workspace") && hName === "LinkedIn") actions.add(`linkedin_${op}`);
        else if (spec.name === "Video" && hName === "Creative") actions.add(`creative_${op}`);
        else actions.add(op);
      }
    }
    for (const sName of spec.studioSubdomains) {
      const sd = this.studioKernel.subdomains.get(sName);
      if (!sd) continue;
      for (const op of sd.opsList) {
        actions.add(`${sName}.${op}`);
      }
    }
    return [...actions];
  }

  listTools(options = {}) {
    const mode = String(options.mode || process.env.ZALVRYX_TOOL_MODE || "cloudflare").toLowerCase();

    if (mode === "cloudflare") {
      return [
        {
          name: "search",
          description: "Busca en ~596 acciones de los 9 dominios + helpers y devuelve firmas .d.ts y ejemplos.",
          inputSchema: {
            type: "object",
            properties: {
              query: { type: "string", description: "Palabras clave ES/EN (ej. 'git status', 'pantalla', 'editar video')." },
              limit: { type: "number" },
              include_dts: { type: "boolean" },
              max_chars: { type: "number" },
            },
          },
        },
        {
          name: "execute",
          description: "Ejecuta JS async en sandbox con sh(), pulse(), desktop.*, browser.*, state.*, video.*, files.*, jobs.*, help(), snippets.* y zalvryx.<Dominio>.<accion>().",
          inputSchema: {
            type: "object",
            required: ["code"],
            properties: {
              code: { type: "string", description: "Bloque JS async a ejecutar." },
              session_id: { type: "string" },
              timeout_ms: { type: "number" },
              max_calls: { type: "number" },
              max_output_chars: { type: "number" },
            },
          },
        },
      ];
    }

    const isCompact = mode === "compact";
    const specs = isCompact
      ? PLUS_DOMAIN_SPECS.filter((s) => COMPACT_TOOL_NAMES.has(s.name))
      : PLUS_DOMAIN_SPECS;

    return specs.map((spec) => {
      if (isCompact) {
        const compactDesc = {
          Code: "Code Mode (execute, search, describe, snippet, batch). Opera los 9 dominios (Terminal, Blender, RobloxStudio, System, Web, Workspace, Video, Guide) con firmas .d.ts.",
          Workspace: "Pulse X en 2º plano (pulse_run, pulse_see, pulse_act, pulse_service) + quick_read/quick_write + Orbit/LinkedIn.",
          Video: "Video Director v7 (direct_video, video_run, render_vector, animate_overlay, compose_scene, edit_patch, j_l_cut, human_grade, human_audio_craft).",
          Guide: "Catálogo, recetas, explain y doctor de Zalvryx Plus.",
        }[spec.name] || spec.name;

        return {
          name: spec.name,
          description: compactDesc,
          inputSchema: {
            type: "object",
            additionalProperties: true,
            properties: {
              action: { type: "string", description: `Acción (${spec.simpleActions.slice(0, 8).join(", ")}${spec.simpleActions.length > 8 ? "..." : ""}).` },
              args: { type: "object", additionalProperties: true },
            },
          },
        };
      }

      const allActions = this._collectActionsForSpec(spec);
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
          description: `Opcional: sub-dominio específico dentro de ${spec.name} (${[...spec.hostDomains, ...spec.studioSubdomains].join(", ")}).`,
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

  _extractActionAndParams(rawArgs = {}) {
    const {
      action,
      operation,
      subtool,
      args: nestedArgs,
      dry_run,
      challenge_id,
      verification_code,
      remember_for_session,
      sessionId,
      datamodelType,
      timeoutMs,
      ...flatRest
    } = rawArgs || {};

    const resolvedAction = String(action || operation || "").trim();
    const mergedParams = {
      ...(flatRest || {}),
      ...(action && operation ? { operation } : {}),
      ...(nestedArgs && typeof nestedArgs === "object" ? nestedArgs : {}),
    };
    const hostMeta = {};
    if (dry_run !== undefined) hostMeta.dry_run = dry_run;
    if (challenge_id !== undefined) hostMeta.challenge_id = challenge_id;
    if (verification_code !== undefined) hostMeta.verification_code = verification_code;
    if (remember_for_session !== undefined) hostMeta.remember_for_session = remember_for_session;

    const studioMeta = {};
    if (sessionId !== undefined) studioMeta.sessionId = sessionId;
    if (datamodelType !== undefined) studioMeta.datamodelType = datamodelType;
    if (timeoutMs !== undefined) studioMeta.timeoutMs = timeoutMs;

    return { resolvedAction, subtool, mergedParams, hostMeta, studioMeta };
  }

  async _executeGuide(action, params) {
    const act = action || "overview";
    if (act === "overview" || act === "list_domains") {
      const domains = PLUS_DOMAIN_SPECS.map((s) => ({
        name: s.name,
        description: s.description,
        total_actions: this._collectActionsForSpec(s).length,
        simple_actions: s.simpleActions,
        subdomains: [...s.hostDomains, ...s.studioSubdomains],
      }));
      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: act,
        data: {
          product: PLUS_PRODUCT_NAME,
          version: PLUS_VERSION,
          tool_mode_default: "cloudflare",
          cloudflare_tools: [...CLOUDFLARE_TOOL_NAMES],
          compact_tools: [...COMPACT_TOOL_NAMES],
          tool_modes: ["cloudflare", "compact", "full"],
          security_profile: getSecurityProfile(),
          full_mode_env: "ZALVRYX_TOOL_MODE=full",
          pillars_v7: {
            code_mode: "Cloudflare Code Mode puro (2 tools: search + execute, ~192 tokens, 93.6% menos en tools/list; búsqueda tokenizada ES/EN + .d.ts y helpers sh/pulse/desktop/video/files/help/snippets).",
            security_profile: "Perfil personal por defecto (ZALVRYX_SECURITY_PROFILE=personal): cero fricción en comandos cotidianos/dev; código humano de 6 caracteres exclusivo para CRITICAL_RISK (strict opt-in).",
            pulse_x: "Motor nativo .NET 10 en 2º plano con auto-arranque transparente desde execute/desktop/pulse (ráfagas steps, Barra Dinámica top-center WDA_EXCLUDEFROMCAPTURE, live_summary, auth 256-bit, kill-switch Esc).",
            video_director: "TimelineProjectV7 + Remotion 4 + 5 presets editoriales + Auto-Foley + BGM -14 LUFS + preview 720p24 con contact sheet.",
          },
          domains,
        },
        error: null,
      };
    }
    if (act === "list_actions") {
      const target = params.domain || params.target;
      if (target && this.domains.has(target)) {
        const spec = this.domains.get(target);
        return {
          ok: true,
          success: true,
          domain: "Guide",
          action: act,
          data: { domain: target, simple_actions: spec.simpleActions, all_actions: this._collectActionsForSpec(spec) },
          error: null,
        };
      }
      const all = {};
      for (const s of PLUS_DOMAIN_SPECS) all[s.name] = this._collectActionsForSpec(s);
      return { ok: true, success: true, domain: "Guide", action: act, data: { actions_by_domain: all }, error: null };
    }
    if (act === "search") {
      const q = String(params.query || params.q || "").toLowerCase();
      const matches = [];
      for (const s of PLUS_DOMAIN_SPECS) {
        for (const a of this._collectActionsForSpec(s)) {
          if (!q || a.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)) {
            matches.push({ domain: s.name, action: a });
          }
        }
      }
      return { ok: true, success: true, domain: "Guide", action: act, data: { query: q, count: matches.length, matches: matches.slice(0, 60) }, error: null };
    }
    if (act === "recipes") {
      return { ok: true, success: true, domain: "Guide", action: act, data: { recipes: RECIPES }, error: null };
    }
    if (act === "doctor") {
      const checkBin = async (cmd, args = ["--version"]) => {
        try {
          const { stdout } = await execFileAsync(cmd, args, { timeout: 3000, windowsHide: true });
          return { available: true, version: String(stdout || "").trim().split(/\r?\n/)[0] };
        } catch (err) {
          return { available: false, error: err.code || err.message };
        }
      };
      const [python, ffmpeg, git] = await Promise.all([
        checkBin("python", ["--version"]),
        checkBin("ffmpeg", ["-version"]),
        checkBin("git", ["--version"]),
      ]);
      let blenderInfo = await checkBin("blender", ["--version"]);
      if ((!blenderInfo.available || !blenderInfo.version) && typeof this.studioKernel.blender?.findExecutable === "function") {
        const foundObj = this.studioKernel.blender.findExecutable();
        if (foundObj?.path) {
          const ver = typeof this.studioKernel.blender.getVersion === "function"
            ? this.studioKernel.blender.getVersion(foundObj)
            : null;
          if (ver) {
            blenderInfo = { available: true, version: ver, source: foundObj.source };
          } else {
            blenderInfo = await checkBin(foundObj.path, ["--version"]);
          }
        }
      }
      const blender = blenderInfo;
      const motionwebDir = path.join(this.rootDir, "studio", "scripts", "motionweb");
      const remotionInstalled = fs.existsSync(path.join(motionwebDir, "node_modules", "remotion"));
      const remotionBrowserDir = path.join(motionwebDir, "node_modules", ".remotion", "chrome-headless-shell");
      const chromiumReady = fs.existsSync(remotionBrowserDir) && fs.readdirSync(remotionBrowserDir).length > 0;
      const cuStatus = await PULSE_X_ACTIONS.pulse_service.handler({ mode: "status", auto_start: false });
      const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
      const robloxPluginsDir = path.join(localApp, "Roblox", "Plugins");
      const robloxPluginInstalled =
        fs.existsSync(path.join(robloxPluginsDir, "ZalvryxStudioBridge.lua")) ||
        fs.existsSync(path.join(robloxPluginsDir, "ZalvryxStudioBridge.rbxmx")) ||
        (fs.existsSync(robloxPluginsDir) &&
          fs.readdirSync(robloxPluginsDir).some((f) => /zalvryx/i.test(f)));

      const actionsTaken = [];
      const repairCommands = [];
      if (!remotionInstalled) {
        repairCommands.push("npm --prefix studio/scripts/motionweb install");
      }
      if (!chromiumReady) {
        repairCommands.push("npx --prefix studio/scripts/motionweb remotion browser ensure");
      }
      if (!cuStatus.data?.service_exe_exists) {
        repairCommands.push("dotnet publish services/pulse-x-service -c Release -r win-x64 --self-contained true -o services/pulse-x-service/bin/publish");
      }

      if (params.fix === true) {
        const gc = cleanStaleTempArtifacts({ maxAgeHours: 0, rootDir: this.rootDir });
        actionsTaken.push({
          action: "clean_stale_temp_artifacts",
          removed_stage_count: gc.removed_stage_count,
          removed_tmp_count: gc.removed_tmp_count,
        });
        const snippetsDir = getSnippetsDir();
        if (!fs.existsSync(snippetsDir)) {
          fs.mkdirSync(snippetsDir, { recursive: true });
          actionsTaken.push({ action: "create_snippets_dir", path: snippetsDir });
        }
        const auditDir = path.dirname(this.hostEngine.audit.logPath);
        if (!fs.existsSync(auditDir)) {
          fs.mkdirSync(auditDir, { recursive: true });
          actionsTaken.push({ action: "create_audit_dir", path: auditDir });
        }
      }

      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: act,
        data: {
          product: PLUS_PRODUCT_NAME,
          version: PLUS_VERSION,
          node: process.version,
          security_profile: getSecurityProfile(),
          tool_mode_default: process.env.ZALVRYX_TOOL_MODE || "cloudflare",
          host_domains: this.hostEngine.domains.size,
          studio_subdomains: this.studioKernel.subdomains.size,
          compressed_domains: PLUS_DOMAIN_SPECS.length,
          tools: {
            python,
            ffmpeg,
            git,
            blender,
            remotion: { available: remotionInstalled, chromium_headless_ready: chromiumReady },
          },
          pulse_x: cuStatus.data,
          roblox_bridge: {
            initialized: this._studioInited,
            mode: this.studioKernel.bridge?.mode || "inactive",
            port: this.studioKernel.bridge?.port || 44755,
            plugin_installed: robloxPluginInstalled,
            plugins_dir: robloxPluginsDir,
            error: this._studioBridgeInitError || null,
          },
          fix_applied: params.fix === true,
          actions_taken: actionsTaken,
          repair_commands: repairCommands,
        },
        error: null,
      };
    }
    // Explain Plus simple actions (Pulse X, Code Mode v7, Video Director, Terminal, Blender, Web) before Studio/Host fallback
    if (act === "explain" || params.operation || params.action_name || params.topic) {
      const opQuery = String(params.operation || params.action_name || params.topic || "").trim();
      const normalized = PULSE_X_LEGACY_ALIASES[opQuery] || opQuery;
      const v7Topics = {
        execute: { domain: "Code", action: "execute", description: "Ejecuta JS async en sandbox node:vm con barrera real de realm, timeout síncrono/asíncrono, max_calls, _mcp_images y helpers nativos: sh(), pulse(), desktop.* (con auto-arranque Pulse X), video.direct()/video.run(), files.read()/write()/list(), help(), snippets.* y zalvryx.<Dominio>.<accion>()." },
        search: { domain: "Code", action: "search", description: "Busca de forma tokenizada (palabras clave + prefijos + sinónimos ES/EN) en ~596 acciones, helpers y recetas, devolviendo firmas .d.ts (include_dts: true, max_chars: 3500) y ejemplos mínimos en 1 llamada." },
        describe: { domain: "Code", action: "describe", description: "Devuelve firmas TypeScript (.d.ts) granulares para un target ('Dominio', 'Dominio.accion') o lista targets[] con límite max_chars." },
        snippet: { domain: "Code", action: "snippet", description: "Administra macros JS reutilizables (op: 'save' | 'list' | 'get' | 'run' | 'delete') en %LOCALAPPDATA%\\ZalvryxHost\\snippets." },
        batch: { domain: "Code", action: "batch", description: "Ejecuta un arreglo de llamadas { domain, action, args } secuencialmente con stop_on_error opcional." },
        pulse_x: { domain: "Workspace", action: "pulse_run", description: "Motor nativo Windows .NET 10 de automatización en 2º plano con auto-arranque transparente sin mover cursor físico ni robar foco. Usa pulse() o pulse_run con steps[] (attach, launch, find, fill, click, double_click, right_click, type, hotkey, scroll, wait_until, assert, read, close), Barra Dinámica top-center (WDA_EXCLUDEFROMCAPTURE), live_summary y kill-switch Esc." },
        video_director: { domain: "Video", action: "direct_video", description: "Compilador TimelineProjectV7 → Remotion 4 + Auto-Foley + BGM -14 LUFS. Soporta 5 estilos (editorial-explainer, kinetic-short, dev-screencast-pro, documentary-clean, product-showcase), at_marker/srt_path, CameraRig y preview: true (720p24 + contact sheet)." },
        code_mode: { domain: "Code", action: "execute", description: "Cloudflare Code Mode v7.1 puro: modo cloudflare por defecto (2 herramientas: search + execute; ~192 tokens, -93.6% chars frente a full; compact y full como opt-in). Flujo: search → execute con sh(), pulse(), desktop.*, video.*, files.*, help(), snippets.* y zalvryx.*." },
        security_profile: { domain: "System", action: "get_environment_info", description: "Política Personal de Terminal por defecto (ZALVRYX_SECURITY_PROFILE=personal): comandos cotidianos/dev sin fricción; código humano de 6 caracteres (requires_user_confirmation + warning_for_user + challenge_code) exclusivo para CRITICAL_RISK. Usa ZALVRYX_SECURITY_PROFILE=strict para el modo estricto opt-in." },
        antigravity_live: { domain: "Workspace", action: "pulse_run", description: "Integración manos libres con Antigravity Live: pulse_run devuelve live_summary en lenguaje natural, emite notifications/progress por paso y oculta la Barra Dinámica de las capturas vía WDA_EXCLUDEFROMCAPTURE." },
      };
      if (v7Topics[normalized.toLowerCase()]) {
        return {
          ok: true,
          success: true,
          domain: "Guide",
          action: "explain",
          data: { version: PLUS_VERSION, ...v7Topics[normalized.toLowerCase()] },
          error: null,
        };
      }
      if (PULSE_X_ACTIONS[normalized]) {
        return {
          ok: true,
          success: true,
          domain: "Guide",
          action: "explain",
          data: { domain: "Workspace", action: normalized, engine: "pulse-x", description: PULSE_X_ACTIONS[normalized].description },
          error: null,
        };
      }
      for (const [domName, actionMap] of Object.entries(SIMPLE_ACTIONS)) {
        if (actionMap[normalized]) {
          return {
            ok: true,
            success: true,
            domain: "Guide",
            action: "explain",
            data: { domain: domName, action: normalized, description: actionMap[normalized].description },
            error: null,
          };
        }
      }
      if (opQuery) {
        const studioRes = await this.studioKernel.execute("StudioPipeline", { operation: "Guide.describe_op", args: { operation: opQuery } });
        if (studioRes?.ok !== false && studioRes?.data) return studioRes;
        return this.hostEngine.execute("Guide", { operation: "explain", args: { topic: opQuery } });
      }
    }
    return this.hostEngine.execute("Guide", { operation: "list_domains", args: params });
  }

  async _runWithSecurity(domain, action, risk, mergedParams, hostMeta, fn) {
    try {
      this.hostEngine.humanGate.rejectSpoofArguments(mergedParams);
      await this.hostEngine.humanGate.verifyOrChallenge({
        domain,
        operation: action,
        risk,
        cleanArgs: mergedParams,
        challengeId: hostMeta.challenge_id,
        verificationCode: hostMeta.verification_code,
        rememberForSession: Boolean(hostMeta.remember_for_session),
      });
      const res = await fn();
      this.hostEngine.audit.record({
        domain,
        operation: action,
        risk,
        outcome: res?.ok === false ? "error" : "ok",
        details: { action, args: mergedParams },
      });
      return res;
    } catch (err) {
      this.hostEngine.audit.record({
        domain,
        operation: action,
        risk,
        outcome: "blocked_or_error",
        details: { action, error: err?.message || String(err) },
      });
      if (err?.code) {
        return createErrorEnvelope({
          domain,
          operation: action,
          risk,
          durationMs: 0,
          auditId: null,
          code: err.code,
          message: err.safeMessage || err.message || String(err),
          challenge: err.challenge || null,
        });
      }
      return {
        ok: false,
        success: false,
        domain,
        action,
        error: { code: err?.code || "SECURITY_OR_EXECUTION_ERROR", message: err?.message || String(err) },
      };
    }
  }

  async execute(toolName, rawArgs = {}, ctx = {}) {
    // Pure Cloudflare Code Mode top-level tools: `search` and `execute`
    if (toolName === "search" || toolName === "execute") {
      const { mergedParams, hostMeta } = this._extractActionAndParams(rawArgs);
      if (toolName === "search") {
        return this._runWithSecurity("Code", "search", RiskLevel.READ, mergedParams, hostMeta, () => runCodeSearch(this, mergedParams));
      }
      return this._runWithSecurity("Code", "execute", RiskLevel.WRITE, mergedParams, hostMeta, () => runCodeMode(this, mergedParams, ctx));
    }

    const spec = this.domains.get(toolName);
    if (!spec) {
      return {
        ok: false,
        success: false,
        domain: toolName,
        error: { code: "NOT_FOUND", message: `Dominio desconocido '${toolName}'. Usa: ${PLUS_DOMAIN_SPECS.map((d) => d.name).join(", ")}` },
      };
    }

    const { resolvedAction, subtool, mergedParams, hostMeta, studioMeta } = this._extractActionAndParams(rawArgs);

    if (toolName === "Guide") {
      return this._executeGuide(resolvedAction, mergedParams);
    }

    if (toolName === "Code") {
      const act = resolvedAction || "execute";
      if (act === "search") return this._runWithSecurity("Code", act, RiskLevel.READ, mergedParams, hostMeta, () => runCodeSearch(this, mergedParams));
      if (act === "describe") return this._runWithSecurity("Code", act, RiskLevel.READ, mergedParams, hostMeta, () => runCodeDescribe(this, mergedParams));
      if (act === "snippet") {
        const snOp = String(mergedParams.op || "list").toLowerCase();
        const snRisk = snOp === "list" || snOp === "get" ? RiskLevel.READ : RiskLevel.WRITE;
        return this._runWithSecurity("Code", `snippet.${snOp}`, snRisk, mergedParams, hostMeta, () => runCodeSnippet(this, mergedParams, ctx));
      }
      if (act === "execute" || act === "run_code") return this._runWithSecurity("Code", "execute", RiskLevel.WRITE, mergedParams, hostMeta, () => runCodeMode(this, mergedParams, ctx));
      if (act === "batch") return this._runWithSecurity("Code", "batch", RiskLevel.WRITE, mergedParams, hostMeta, () => runBatchMode(this, mergedParams, ctx));
      return {
        ok: false,
        success: false,
        domain: "Code",
        action: act,
        error: { code: "NOT_FOUND", message: `Acción desconocida '${act}' en Code. Usa: execute, batch, search, describe, snippet.` },
      };
    }

    if (toolName === "Workspace") {
      const pulseAct = PULSE_X_LEGACY_ALIASES[resolvedAction] || resolvedAction;
      if (PULSE_X_ACTIONS[pulseAct]) {
        const svcMode = String(mergedParams.mode || "status").toLowerCase();
        const actDo = String(mergedParams.do || mergedParams.act || "click").toLowerCase();
        const isSensitive = (pulseAct === "pulse_service" && (svcMode === "stop" || svcMode === "launch_vdd")) || (pulseAct === "pulse_act" && actDo === "close" && mergedParams.force === true);
        const risk = pulseAct === "pulse_see" || (pulseAct === "pulse_service" && !isSensitive) ? RiskLevel.READ : isSensitive ? RiskLevel.SENSITIVE : RiskLevel.WRITE;
        return this._runWithSecurity("Workspace", pulseAct, risk, mergedParams, hostMeta, () => PULSE_X_ACTIONS[pulseAct].handler(mergedParams, ctx));
      }
    }

    if (!resolvedAction) {
      return {
        ok: false,
        success: false,
        domain: toolName,
        error: {
          code: "INVALID_ARGUMENT",
          message: `Falta 'action' (o 'operation') en ${toolName}. Usa Guide(action='list_actions', domain='${toolName}') para ver acciones disponibles.`,
        },
      };
    }

    // 1. Check Simple Actions first (audited via _runWithSecurity for Video/Blender/etc.)
    const simpleMap = SIMPLE_ACTIONS[toolName];
    if (simpleMap && simpleMap[resolvedAction]) {
      const simpleRisk =
        resolvedAction === "quick_inspect" ||
        resolvedAction === "render_vector" ||
        resolvedAction === "cdp_status" ||
        resolvedAction === "cdp_targets" ||
        resolvedAction === "cdp_dom" ||
        resolvedAction === "cdp_screenshot"
          ? RiskLevel.READ
          : RiskLevel.WRITE;
      const runSimple = () =>
        simpleMap[resolvedAction].handler(
          { hostEngine: this.hostEngine, studioKernel: this.studioKernel, plusKernel: this },
          mergedParams,
          { ...ctx, hostMeta, studioMeta }
        );
      if (toolName === "Video" || toolName === "Blender" || toolName === "Web") {
        return this._runWithSecurity(toolName, resolvedAction, simpleRisk, mergedParams, hostMeta, runSimple);
      }
      return runSimple();
    }

    // 2. Parse Subdomain.op if dotted
    let targetSub = subtool || null;
    let targetOp = resolvedAction;
    if (resolvedAction.includes(".")) {
      const [prefix, ...rest] = resolvedAction.split(".");
      targetSub = prefix;
      targetOp = rest.join(".");
    } else if (spec.prefixMap) {
      for (const [pfx, mappedSub] of Object.entries(spec.prefixMap)) {
        if (resolvedAction.startsWith(pfx)) {
          targetSub = mappedSub;
          targetOp = resolvedAction.slice(pfx.length);
          break;
        }
      }
    }

    // 3. Route to Host Engine if targetSub is a Host domain or targetOp matches one of spec.hostDomains
    if (targetSub && spec.hostDomains.includes(targetSub)) {
      return this.hostEngine.execute(targetSub, { operation: targetOp, args: mergedParams, ...hostMeta });
    }
    if (!targetSub) {
      for (const hName of spec.hostDomains) {
        const hd = this.hostEngine.domains.get(hName);
        if (hd && hd.operations.has(targetOp)) {
          return this.hostEngine.execute(hName, { operation: targetOp, args: mergedParams, ...hostMeta });
        }
      }
    }

    // 4. Route to Studio Kernel (audited & gated via _runWithSecurity)
    if (spec.studioSubdomains.length > 0) {
      const opString = targetSub ? `${targetSub}.${targetOp}` : targetOp;
      const isReadOnlyStudio = /(?:^|\.)(?:get_|list_|inspect_|read_|status|overview|search|describe_op|doctor|qa_video|check_)/i.test(opString);
      const studioRisk = isReadOnlyStudio ? RiskLevel.READ : RiskLevel.WRITE;
      return this._runWithSecurity(toolName, opString, studioRisk, mergedParams, hostMeta, async () => {
        if (toolName === "RobloxStudio" && !this._studioInited) {
          await this.init({ lazyRobloxBridge: false });
        }
        const targetMega =
          spec.studioMega ||
          (targetSub === "MusicStudio"
            ? "VideoEditor"
            : targetSub === "TikTokPipeline" || targetSub === "ScreenSim" || targetSub === "MotionWeb"
            ? "StudioPipeline"
            : "VideoEditor");
        return this.studioKernel.execute(
          targetMega,
          { operation: opString, subtool: targetSub || undefined, args: mergedParams, ...studioMeta },
          ctx
        );
      });
    }

    return {
      ok: false,
      success: false,
      domain: toolName,
      action: resolvedAction,
      error: {
        code: "NOT_FOUND",
        message: `Acción '${resolvedAction}' no encontrada en ${toolName}. Usa Guide(action='list_actions', domain='${toolName}') para ver opciones.`,
      },
    };
  }
}
