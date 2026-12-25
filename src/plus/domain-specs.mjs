/**
 * ZULVAKO — CANONICAL DOMAIN SPECS & TOOL MODE SETS
 * Extracted from plus-kernel.mjs (Modularization Block 1).
 */

import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { PULSE_X_ACTIONS } from "./pulse-x-domain.mjs";

export const CLOUDFLARE_TOOL_NAMES = new Set(["search", "execute"]);
export const COMPACT_TOOL_NAMES = new Set(["Search", "Code", "Terminal", "Plus"]);

export const PLUS_DOMAIN_SPECS = [
  {
    name: "Workspace",
    description:
      "Percepción semántica de Windows y escritorio en 2º plano (ShunX .NET 10 / Pulse X compat: shunx.* / desktop.understand UIA+OCR, shunx_run, shunx_see, shunx_act, shunx_service, pulse_run, pulse_see, pulse_act, pulse_service, HUD 3D a 75fps con toggle libre y kill-switch Esc), edición quirúrgica de archivos (files.*), Office/PDF (docs.*) y automatización de ventanas.",
    starCapabilities: [
      "shunx.understand({ scope: 'foreground' }) / desktop.understand(...) — Mapa semántico UIA + OCR sin necesitar píxeles",
      "pulse([{ op: 'attach', window_title: '...' }, { op: 'click_text', text: '...' }]) — Ráfagas UI en 1 turno (shunx_run / pulse_run)",
      "files.{readLines,patch,multiPatch,outline,grep,tree} + docs.{wordRead,wordCreate,pdfRead,pdfCreate,excelRead,excelWrite}",
      "shunx.hud({ enabled, sound, toggle }) / desktop.hud(...) — Control en vivo del HUD 3D de ShunX",
    ],
    executeOneLiner: 'await desktop.understand({ scope: "foreground", include_ocr: true })',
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
      "Terminal PowerShell pre-calentada (default_session ~25-80ms, UTF-8 garantizado, shell:'cold' opcional), execFile directo sin shell, jobs en segundo plano, pipelines multi-paso e inspección Git/proyecto con cero fricción personal.",
    starCapabilities: [
      "sh(cmd, { cwd?, tail?, grep?, shell?: 'auto'|'cold' }) — PowerShell persistente pre-calentado",
      "sh.exec(bin, args) / sh.git(op, args) — Ejecución directa execFile ultrarrápida",
      "sh.bg(cmd) + jobs.{status,logs,stop} — Trabajos largos asincrónicos",
      "Terminal.git_inspect / project_check — Estado Git + diff y validación de proyecto en 1 llamada",
    ],
    executeOneLiner: 'await sh("git status --short")',
    hostDomains: ["Shell", "Dev", "Workflows"],
    studioSubdomains: [],
    simpleActions: Object.keys(SIMPLE_ACTIONS.Terminal).filter(
      (a) => a !== "exec_file" && a !== "list_sessions" && a !== "close_session"
    ),
  },
  {
    name: "System",
    description:
      "Telemetría del equipo Windows (CPU, RAM instalada/usable, discos, procesos, servicios), portapapeles, entorno, bóveda DPAPI, política de seguridad y ejecución PSeInt.",
    starCapabilities: [
      "sys.telemetry() / sys.processes() / sys.services(filter) — Diagnóstico vivo de Windows",
      "sys.clipboard() / sys.env() — Portapapeles y variables seguras",
      "sys.lastErrors() — Últimos fallos capturados en el Flight Recorder",
    ],
    executeOneLiner: "await sys.telemetry()",
    hostDomains: ["System", "Security", "Services"],
    studioSubdomains: [],
    simpleActions: [],
  },
  {
    name: "Web",
    description:
      "Automatización nativa de Chrome/Edge vía CDP en perfil aislado (browser.* / cdp_*), peticiones HTTP protegidas contra SSRF, diagnóstico de conectividad y resolución DNS.",
    starCapabilities: [
      "browser.launch({ browser: 'chrome' }) -> browser.open(url) -> browser.dom() -> browser.click/fill()",
      "browser.screenshot() — Captura real del viewport vía CDP con entrega _mcp_images",
      "web.fetch(url) / web.dnsResolve(host) / web.testConnection(url)",
    ],
    executeOneLiner: 'await browser.open("https://example.com")',
    hostDomains: ["Network", "Hosts"],
    studioSubdomains: [],
    simpleActions: Object.keys(SIMPLE_ACTIONS.Web),
  },
  {
    name: "Code",
    description:
      "Cloudflare Code Mode acelerado en Node.js 24: execute (sandbox node:vm con barrera real de realm, compilación cacheada, parallel/mapLimit/batch/sleep y estado de sesión), search (.d.ts indexado), describe y snippets.",
    starCapabilities: [
      "execute({ code }) — Orquesta 5-20 pasos multi-dominio en 1 sola llamada MCP",
      "parallel(tasks) / mapLimit(items, n, fn) / batch(calls) — Concurrencia controlada",
      "state.{get,set,keys} + snippets.{save,run,list} — Memoria entre turnos y macros reutilizables",
    ],
    executeOneLiner: 'await parallel([() => sys.telemetry(), () => desktop.windows()])',
    hostDomains: [],
    studioSubdomains: [],
    simpleActions: ["execute", "batch", "search", "describe", "snippet"],
  },
  {
    name: "Blender",
    description:
      "Estudio profesional Blender 5.x HD (Sakiro): pipeline obligatorio de 5 etapas con auto-refinamiento (plan -> blockout -> refine -> lookdev PBR -> auditQuality >= 85), motor componible BlenderEngine (26 ops incl. scene_diff, inspect_node_graph, world_hdri_tune, diagnostic_orbit_capture, export_roundtrip_check), bmesh hard-surface/orgánico, imagen a 3D, export GLB/FBX y contact sheet 2x2.",
    starCapabilities: [
      "blender.hdBuild(spec, { export_format: 'glb', preview: true }) — Modelo 3D HD multi-parte auditado",
      "blender.fromImage(imagePath, { mode: 'relief'|'silhouette'|'reference' }) — Imagen a 3D offline",
      "blender.{plan,blockout,refine,lookdev,auditQuality,inspect,preview,export,sceneDiff,inspectNodeGraph,worldHdriTune,diagnosticOrbitCapture,exportRoundtripCheck} — Control quirúrgico por etapa",
    ],
    executeOneLiner: 'await blender.hdBuild({ preset: "architectural_lantern" }, { export_format: "glb", preview: true })',
    hostDomains: [],
    studioSubdomains: [
      "Blender",
      "BlenderStudio",
      "BlenderHD",
      "BlenderEngine",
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
      "Estudio editorial de video y audio ($0): TimelineProject -> Remotion 4, TTS word-sync, Auto-Foley, mezcla BGM -14 LUFS, síntesis SFX/música y descargas/subtítulos multimedia con yt-dlp + FFmpeg.",
    starCapabilities: [
      "video.direct(timeline) / video.run(code) — Producción editorial MP4 con Remotion 4",
      "video.info(url) / video.subtitles(url) / video.download(url) — Ingesta multimedia yt-dlp",
      "audio.{sfx,bgm,mix,voice} — Diseño sonoro, locución y masterización a -14 LUFS",
    ],
    executeOneLiner: 'await video.info("https://www.youtube.com/watch?v=dQw4w9WgXcQ")',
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
      "Ingeniería en vivo para Roblox Studio (16 subdominios: instancias, scripts Luau, mundo, terreno, iluminación, UI, física, rigging, playtest) y pipeline directo Blender HD -> Roblox GLB/FBX.",
    starCapabilities: [
      "roblox.status() / roblox.execute(luauCode) — Inspección y ejecución Luau en Studio",
      "roblox.{listInstances,getScript,setScript,playtest} — Edición de scripts y pruebas",
      "zulvako.RobloxStudio['Pipeline.import_blender_asset'](...) — Puente Blender HD -> Roblox",
    ],
    executeOneLiner: "await roblox.status()",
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
      "Mapa vivo de los 9 Mega-Dominios, buscador tokenizado .d.ts, recetas ejecutables, diagnóstico integral de herramientas (doctor), gestión de plugins ESM y Flight Recorder de errores/trazas.",
    starCapabilities: [
      "zulvako.Guide.overview() / recipes() / doctor({ fix: true }) — Mapa completo y auto-reparación",
      "debug.diagnostics() / debug.trace(traceId) — Flight Recorder de bugs y latencias",
      "zulvako.Guide.plugins({ op: 'list'|'reload'|'scaffold' }) — Extensibilidad ESM en caliente",
    ],
    executeOneLiner: "await debug.diagnostics({ limit: 10 })",
    hostDomains: [],
    studioSubdomains: [],
    simpleActions: ["overview", "list_domains", "list_actions", "search", "explain", "doctor", "recipes", "plugins", "diagnostics"],
  },
];
