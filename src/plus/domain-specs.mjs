/**
 * ZALVRYX PLUS — CANONICAL DOMAIN SPECS & TOOL MODE SETS
 * Extracted from plus-kernel.mjs (Modularization Block 1).
 */

import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { PULSE_X_ACTIONS } from "./pulse-x-domain.mjs";

export const CLOUDFLARE_TOOL_NAMES = new Set(["search", "execute"]);
export const COMPACT_TOOL_NAMES = new Set(["Code", "Workspace", "Video", "Guide"]);

export const PLUS_DOMAIN_SPECS = [
  {
    name: "Workspace",
    description:
      "Gemini Workspace unificado + Motor Pulse X v7 (pulse_run, pulse_see, pulse_act, pulse_service: ráfagas en 1 llamada con attach/launch/find/fill/click/click_text/wait_until/assert/read/close, Barra Dinámica top-center sin robar foco + WDA_EXCLUDEFROMCAPTURE, live_summary, auth local 256-bit y kill-switch Esc), Files, Documents, Orbit, LinkedIn, WindowControl y Shortcuts.",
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
    simpleActions: Object.keys(SIMPLE_ACTIONS.Terminal).filter(
      (a) => a !== "exec_file" && a !== "list_sessions" && a !== "close_session"
    ),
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
      "Red, Conexiones, Chrome/Edge CDP nativo (cdp_*) y Hosts/MCP (Network + Hosts + test_connection).",
    hostDomains: ["Network", "Hosts"],
    studioSubdomains: [],
    simpleActions: Object.keys(SIMPLE_ACTIONS.Web),
  },
  {
    name: "Code",
    description:
      "Cloudflare Code Mode: execute (JS async en VM aislado con zalvryx.*, desktop.*, browser.*, state.*, jobs.*), search (.d.ts), describe (.d.ts granular), snippet (macros) y batch.",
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
      "BlenderHD",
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
      "Motor de Video Estudio ($0): TimelineProjectV7 + Remotion 4 (11 primitivas) + TTS word-sync + caché SHA-256 + pulse_to_camera + Auto-Foley + BGM -14 LUFS + edición quirúrgica.",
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
      "Guía unificada, buscador de acciones, diagnóstico/auto-reparación (doctor), plugins y recetas listas para usar.",
    hostDomains: [],
    studioSubdomains: [],
    simpleActions: ["overview", "list_domains", "list_actions", "search", "explain", "doctor", "recipes", "plugins", "diagnostics"],
  },
];
