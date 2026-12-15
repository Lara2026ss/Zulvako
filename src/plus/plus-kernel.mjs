/**
 * ZALVRYX PLUS v5.0.0 — UNIFIED KERNEL
 * Compresses 20 Host + Studio tools into 8 clean, ergonomic Mega-Domains:
 *   Workspace, Terminal, System, Web, Blender, Video, RobloxStudio, Guide
 */

import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { ExecutionEngine } from "../../host/src/engine.mjs";
import { registerAllDomains as registerHostDomains } from "../../host/src/domains/index.mjs";
import { RobloxKernel } from "../../studio/src/kernel/roblox-kernel.mjs";
import { registerAllDomains as registerStudioDomains } from "../../studio/src/domains/index.mjs";
import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { runCodeMode, runBatchMode } from "./code-mode.mjs";
import { PULSE_X_ACTIONS, PULSE_X_LEGACY_ALIASES } from "./pulse-x-domain.mjs";

const execFileAsync = promisify(execFile);

export const PLUS_VERSION = "6.0.0";
export const PLUS_PRODUCT_NAME = "Zalvryx Plus";
export const PLUS_SERVER_ID = "zalvryx-plus";

const PLUS_DOMAIN_SPECS = [
  {
    name: "Workspace",
    description:
      "Gemini Workspace unificado + Motor Pulse X (4 acciones ultrarrápidas en segundo plano: pulse_run, pulse_see, pulse_act, pulse_service — UIA COM filtrado <45ms, árbol compacto + diff, launch/close nativo, sin mover tu mouse ni robar foco, kill-switch Esc), Files, Documents, Orbit, LinkedIn, WindowControl y Shortcuts.",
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
      "Cloudflare Code Mode para MCP: ejecuta scripts JS async en sandbox con SDK 'zalvryx.<Dominio>.<accion>(args)' para encadenar múltiples herramientas en 1 llamada, batch paralelo/secuencial y búsqueda de catálogo.",
    hostDomains: [],
    studioSubdomains: [],
    simpleActions: ["execute", "batch", "search"],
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
      "Suite unificada de Video, Motion Graphics y Edición Humana $0: Video Code Mode en 1 llamada (video_run), render vectorial SVG/iconos/tarjetas en ~3ms (render_vector), overlays animados 60fps (animate_overlay), escenas motion-graphics en 1 pase (compose_scene), edición quirúrgica por timestamp/fotograma (edit_patch, video_project), cortes humanos (j_l_cut), etalonaje natural (human_grade), mezcla vocal sidechain (human_audio_craft), acciones rápidas (quick_short, quick_edit, quick_inspect) y subdominios avanzados.",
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
  pulse_x_background_workflow: {
    title: "Automatizar una app Windows en segundo plano en 1 llamada con Pulse X",
    steps: [
      {
        tool: "Workspace",
        action: "pulse_run",
        args: {
          code: "const app = await desktop.launch('calc.exe', { waitTitle: 'Calc' }); const w = app.win; await w.click('Siete'); await w.click('Multiplicar'); await w.click('Seis'); await w.click('Igual'); const snap = await w.snapshot(); await w.close(); return { ms: snap.snapshot_ms, tree: snap.compact_tree };",
        },
      },
    ],
  },
  video_motion_code_mode: {
    title: "Crear iconos vectoriales, tarjetas y escena animada 60fps en 1 llamada (video_run)",
    steps: [
      {
        tool: "Video",
        action: "video_run",
        args: {
          code: "const scene = await video.composeScene({ width: 1280, height: 720, fps: 60, duration_sec: 4, bg: '#0B0F1A', layers: [{ card: { eyebrow: 'ACT 2', title: 'Diseno Humano Real', subtitle: 'Iconos vectoriales + curvas spring en 1 pase', icon: 'bolt', theme: 'afterimage_crimson' }, anim: 'pop_spring', start_sec: 0.2, end_sec: 3.8, x: '(W-w)/2', y: '(H-h)/2' }] }); return scene;",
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
    title: "Crear y renderizar un modelo 3D comercial en Blender",
    steps: [
      { tool: "Blender", action: "quick_scene", args: { clear_scene: true, mood: "tech", backdrop: true } },
      { tool: "Blender", action: "quick_model", args: { preset: "phone", material: { base_color: [0.1, 0.12, 0.16, 1], metallic: 0.9, roughness: 0.2 } } },
      { tool: "Blender", action: "quick_render", args: { mode: "preview" } },
    ],
  },
  terminal_project_check: {
    title: "Inspeccionar Git y correr pruebas/linter de un proyecto",
    steps: [
      { tool: "Terminal", action: "git_inspect", args: { repo_path: "." } },
      { tool: "Terminal", action: "project_check", args: { project_path: "." } },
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

  listTools() {
    return PLUS_DOMAIN_SPECS.map((spec) => {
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
      return { ok: true, success: true, domain: "Guide", action: act, data: { product: PLUS_PRODUCT_NAME, version: PLUS_VERSION, domains }, error: null };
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
      if (!blenderInfo.available && typeof this.studioKernel.blender?.resolveBlenderPath === "function") {
        const found = this.studioKernel.blender.resolveBlenderPath();
        if (found) blenderInfo = await checkBin(found, ["--version"]);
      }
      const blender = blenderInfo;
      const cuStatus = await PULSE_X_ACTIONS.pulse_service.handler({ mode: "status", auto_start: false });
      return {
        ok: true,
        success: true,
        domain: "Guide",
        action: act,
        data: {
          product: PLUS_PRODUCT_NAME,
          version: PLUS_VERSION,
          node: process.version,
          host_domains: this.hostEngine.domains.size,
          studio_subdomains: this.studioKernel.subdomains.size,
          compressed_domains: PLUS_DOMAIN_SPECS.length,
          tools: { python, ffmpeg, git, blender },
          pulse_x: cuStatus.data,
          roblox_bridge: {
            initialized: this._studioInited,
            mode: this.studioKernel.bridge?.mode || "inactive",
            port: this.studioKernel.bridge?.port || null,
            error: this._studioBridgeInitError || null,
          },
        },
        error: null,
      };
    }
    // Explain Plus simple actions (Pulse X, Video Craft, Terminal, Blender, Web) before Studio/Host fallback
    if (act === "explain" || params.operation || params.action_name || params.topic) {
      const opQuery = String(params.operation || params.action_name || params.topic || "").trim();
      const normalized = PULSE_X_LEGACY_ALIASES[opQuery] || opQuery;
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

  async execute(toolName, rawArgs = {}, ctx = {}) {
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
      if (act === "execute" || act === "run_code") return runCodeMode(this, mergedParams);
      if (act === "batch") return runBatchMode(this, mergedParams);
      if (act === "search") return this._executeGuide("search", mergedParams);
      return {
        ok: false,
        success: false,
        domain: "Code",
        action: act,
        error: { code: "NOT_FOUND", message: `Acción desconocida '${act}' en Code. Usa: execute, batch, search.` },
      };
    }

    if (toolName === "Workspace") {
      const pulseAct = PULSE_X_LEGACY_ALIASES[resolvedAction] || resolvedAction;
      if (PULSE_X_ACTIONS[pulseAct]) {
        return PULSE_X_ACTIONS[pulseAct].handler(mergedParams);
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

    // 1. Check Simple Actions first
    const simpleMap = SIMPLE_ACTIONS[toolName];
    if (simpleMap && simpleMap[resolvedAction]) {
      return simpleMap[resolvedAction].handler(
        { hostEngine: this.hostEngine, studioKernel: this.studioKernel, plusKernel: this },
        mergedParams,
        { ...ctx, hostMeta, studioMeta }
      );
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

    // 4. Route to Studio Kernel
    if (spec.studioSubdomains.length > 0) {
      // Ensure studio bridge is initialized if RobloxStudio or Pipeline is called
      if (toolName === "RobloxStudio" && !this._studioInited) {
        await this.init({ lazyRobloxBridge: false });
      }
      const opString = targetSub ? `${targetSub}.${targetOp}` : targetOp;
      const targetMega = spec.studioMega || (targetSub === "TikTokPipeline" || targetSub === "ScreenSim" || targetSub === "MotionWeb" ? "StudioPipeline" : "VideoEditor");
      return this.studioKernel.execute(
        targetMega,
        { operation: opString, subtool: targetSub || undefined, args: mergedParams, ...studioMeta },
        ctx
      );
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
