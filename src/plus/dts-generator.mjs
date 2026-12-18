/**
 * ZALVRYX PLUS v7.1 — COMPACT TYPESCRIPT (.d.ts) SIGNATURE GENERATOR & TOKENIZED SEARCH ENGINE
 * - Tokenized keyword + prefix + ES/EN synonym search across all ~596 actions, helpers, and recipes.
 * - Generates minimal, token-efficient TypeScript interfaces for `search` and `describe`,
 *   with `include_dts: true` (default) and `max_chars` cap (default 3500).
 */

import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { PULSE_X_ACTIONS } from "./pulse-x-domain.mjs";

const SYNONYM_GROUPS = [
  ["git", "status", "diff", "commit", "branch", "repo", "repositorio", "cambios", "git_inspect", "inspect_git_repo", "terminal", "shell", "run"],
  ["pantalla", "screen", "click", "clic", "ventana", "window", "windows", "ui", "desktop", "escritorio", "automatizar", "teclado", "mouse", "pulse", "pulse_run", "pulse_see", "pulse_act", "snapshot", "capture", "captura", "ocr", "click_text", "texto"],
  ["editar", "edit", "video", "clip", "mp4", "render", "remotion", "short", "tiktok", "subtitulos", "subtitles", "srt", "audio", "foley", "bgm", "timeline", "direct_video", "video_run", "edit_patch", "quick_edit", "quick_short", "render_vector", "voz", "voice", "tts", "narracion", "voice_synthesize", "cache", "cache_stats", "cache_clear", "camara", "camera", "zoom", "screencast", "pulse_to_camera", "diff", "codigo", "code_diff", "diagrama", "flujo", "diagram_flow", "recibo", "receipt_scroll", "subtitle_burner"],
  ["archivo", "archivos", "file", "files", "leer", "read", "escribir", "write", "carpeta", "folder", "dir", "ls", "quick_read", "quick_write", "list_dir", "read_text", "write_text", "docx", "pdf", "xlsx", "excel", "word"],
  ["comando", "command", "cmd", "powershell", "pwsh", "shell", "terminal", "ejecutar", "exec", "sh", "npm", "node", "python", "dotnet", "winget", "build", "test", "run", "run_powershell", "run_cmd", "run_bg", "project_check"],
  ["blender", "3d", "modelo", "model", "escena", "scene", "material", "pbr", "mesh", "animacion", "animate", "quick_scene", "quick_model", "quick_animate", "quick_render"],
  ["roblox", "robloxstudio", "luau", "studio", "script", "scripts", "terreno", "terrain", "part", "instances", "pipeline"],
  ["sistema", "system", "ram", "cpu", "memoria", "memory", "telemetria", "telemetry", "proceso", "procesos", "process", "portapapeles", "clipboard", "get_telemetry", "list_processes", "get_clipboard"],
  ["juegos", "juego", "game", "games", "gog", "mod", "mods", "steam", "load_order"],
  ["doctor", "diagnostico", "diagnose", "salud", "health", "estado", "status", "overview", "recipes", "recetas", "pulse_service"],
  ["web", "http", "https", "dns", "red", "network", "navegador", "browser", "chrome", "edge", "cdp", "dom", "pagina", "page", "orbit", "linkedin", "conexion", "connection", "test_connection", "dns_resolve", "cdp_status", "cdp_dom", "cdp_open", "cdp_click", "cdp_fill", "cdp_eval", "cdp_screenshot"],
  ["codigo", "code", "snippet", "snippets", "macro", "batch", "describe", "search", "execute", "help", "sesion", "session", "memoria", "memory", "estado", "state"],
];

const RUNTIME_HELPERS = [
  {
    domain: "Runtime",
    action: "sh",
    description: "Atajo de primera clase en execute: ejecuta comandos en Terminal.run (soporta Promise.all).",
    tags: ["terminal", "shell", "git", "status", "npm", "node", "python", "dotnet", "pwsh", "dir", "ls", "cmd", "comando"],
    dts: "sh(command: string, opts?: { cwd?: string; shell?: 'powershell'|'cmd'; timeout_sec?: number; dry_run?: boolean }): Promise<Envelope>;",
    example: 'const res = await sh("git status --short");',
  },
  {
    domain: "Runtime",
    action: "pulse",
    description: "Atajo de primera clase en execute: ejecuta ráfagas Pulse X en 2º plano con auto-arranque transparente.",
    tags: ["pantalla", "screen", "click", "clic", "ventana", "window", "ui", "desktop", "pulse_run", "automatizar"],
    dts: "pulse(stepsOrCode: PulseStep[] | string, opts?: { task_label?: string; hud?: boolean; capture_at_end?: boolean }): Promise<Envelope>;",
    example: 'const res = await pulse([{ verb: "attach", window_title: "Bloc" }, { verb: "read" }]);',
  },
  {
    domain: "Runtime",
    action: "desktop",
    description: "SDK fluido de escritorio en 2º plano (status, windows, launch, close, captureScreen, window(sel)) con auto-arranque Pulse X.",
    tags: ["pantalla", "screen", "click", "ventana", "window", "desktop", "pulse_see", "pulse_act", "captura"],
    dts: "declare const desktop: { status(): Promise<any>; windows(filter?: string): Promise<any>; launch(exe: string, opts?: any): Promise<any>; captureScreen(opts?: any): Promise<any>; window(sel: string | number): WindowHandle };",
    example: 'const wins = await desktop.windows();',
  },
  {
    domain: "Runtime",
    action: "video",
    description: "Atajo de primera clase en execute para Video Director: video.direct(timeline), video.run(code), video.voice(opts) y video.pulseToCamera(trace, opts).",
    tags: ["editar", "video", "mp4", "render", "remotion", "direct_video", "video_run", "short", "foley", "voz", "tts", "narracion", "subtitulos", "srt", "cache", "camara", "zoom", "screencast"],
    dts: "declare const video: { direct(timeline: Record<string, unknown>): Promise<Envelope>; run(code: string, opts?: Record<string, unknown>): Promise<Envelope>; voice(opts: { text: string; provider?: 'auto'|'sapi'|'edge-tts'|'mock'; voice?: string; rate?: number; marker_words?: Record<string, string>; no_cache?: boolean }): Promise<Envelope>; pulseToCamera(trace: Record<string, unknown>, opts?: { zoom?: number; min_step_sec?: number }): Promise<Envelope> };",
    example: 'const v = await video.voice({ text: "Hola mundo", provider: "sapi", marker_words: { hi: "Hola" } });',
  },
  {
    domain: "Runtime",
    action: "files",
    description: "Atajo de primera clase en execute para archivos: files.read(p), files.write(p, content), files.list(p).",
    tags: ["archivo", "file", "files", "leer", "escribir", "read", "write", "list", "carpeta", "dir", "ls"],
    dts: "declare const files: { read(path: string, opts?: any): Promise<Envelope>; write(path: string, content: string, opts?: any): Promise<Envelope>; list(path?: string, opts?: any): Promise<Envelope> };",
    example: 'const pkg = await files.read("package.json");',
  },
  {
    domain: "Runtime",
    action: "help",
    description: "Busca acciones y firmas .d.ts directamente desde dentro del código en execute.",
    tags: ["search", "buscar", "ayuda", "help", "dts", "describe"],
    dts: "help(query: string, opts?: { limit?: number; include_dts?: boolean; max_chars?: number }): Promise<Envelope>;",
    example: 'const docs = await help("git status");',
  },
  {
    domain: "Runtime",
    action: "snippets",
    description: "Ejecuta, lista o guarda macros JS reutilizables desde execute: snippets.run(name, input), snippets.list(), snippets.save(...).",
    tags: ["snippet", "snippets", "macro", "reutilizar"],
    dts: "declare const snippets: { run(name: string, input?: Record<string, unknown>): Promise<Envelope>; list(): Promise<Envelope>; save(name: string, code: string, description?: string): Promise<Envelope> };",
    example: 'await snippets.run("health_snapshot");',
  },
  {
    domain: "Runtime",
    action: "jobs",
    description: "JobManager asíncrono para tareas largas (Remotion/Blender): jobs.start(domain, action, args, label), status(id), list(), logs(id), cancel(id).",
    tags: ["jobs", "job", "async", "cancel", "status", "logs", "background", "remotion", "blender"],
    dts: "declare const jobs: { start(domain: string, action: string, args?: Record<string, unknown>, label?: string): Promise<{ ok: boolean; job_id: string; status: string }>; status(id: string): Promise<any>; list(): Promise<any>; logs(id: string): Promise<any>; cancel(id: string): Promise<any> };",
    example: 'const j = await jobs.start("Video", "direct_video", { preview: false, scenes: [...] }, "master");',
  },
  {
    domain: "Runtime",
    action: "state",
    description: "Memoria efímera en RAM entre llamadas execute (pasando session_id; si se omite usa estado temporal de un turno): state.set/get/del/keys/clear/stats.",
    tags: ["state", "estado", "session", "sesion", "memoria", "memory", "ram", "cache"],
    dts: "declare const state: { set(key: string, value: unknown): Promise<{ ok: boolean; bytes: number }>; get<T = unknown>(key: string, fallback?: T): Promise<T>; del(key: string): Promise<{ ok: boolean; deleted: boolean }>; keys(): Promise<string[]>; clear(): Promise<{ ok: boolean }>; stats(): Promise<{ session_id: string; keys_count: number; bytes_used: number; ttl_left_sec: number; ephemeral_turn?: boolean }> };",
    example: 'await state.set("step", 1); const v = await state.get("step");',
  },
  {
    domain: "Runtime",
    action: "browser",
    description: "Conector Chrome/Edge CDP nativo sin Playwright (loopback-only): browser.status/launch/targets/open/dom/click/fill/eval/screenshot.",
    tags: ["browser", "navegador", "chrome", "edge", "cdp", "dom", "pagina", "web", "shadow", "screenshot"],
    dts: "declare const browser: { status(opts?: { port?: number }): Promise<any>; launch(opts?: { browser?: 'edge'|'chrome'; port?: number; url?: string; profile_dir?: string }): Promise<any>; targets(opts?: { port?: number }): Promise<any>; open(opts: { url: string; target_id?: string; new_tab?: boolean; wait_ms?: number; port?: number }): Promise<any>; dom(opts?: { selector?: string; max_chars?: number; target_id?: string; port?: number }): Promise<any>; click(opts: { selector?: string; text?: string; target_id?: string; port?: number }): Promise<any>; fill(opts: { selector: string; value: string; press_enter?: boolean; target_id?: string; port?: number }): Promise<any>; eval(opts: { expr: string; target_id?: string; await_promise?: boolean; port?: number }): Promise<any>; screenshot(opts?: { target_id?: string; full_page?: boolean; port?: number }): Promise<any> };",
    example: 'const d = await browser.dom({ port: 9222 });',
  },
];

function normalizeText(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function tokenize(str) {
  return normalizeText(str)
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

function expandTokens(tokens) {
  const expanded = new Set();
  for (const tok of tokens) {
    for (const group of SYNONYM_GROUPS) {
      if (group.some((g) => g === tok || (tok.length >= 3 && (g.startsWith(tok) || tok.startsWith(g))))) {
        for (const syn of group) expanded.add(syn);
      }
    }
  }
  return expanded;
}

function zodTypeToTs(schema) {
  if (!schema || !schema._def) return "unknown";
  const def = schema._def;
  switch (def.typeName) {
    case "ZodDefault":
    case "ZodOptional":
    case "ZodNullable":
      return zodTypeToTs(def.innerType);
    case "ZodString":
      return "string";
    case "ZodNumber":
      return "number";
    case "ZodBoolean":
      return "boolean";
    case "ZodEnum":
      return (def.values || []).map((v) => JSON.stringify(v)).join(" | ") || "string";
    case "ZodArray":
      return `${zodTypeToTs(def.type)}[]`;
    case "ZodRecord":
      return "Record<string, unknown>";
    case "ZodObject": {
      const shape = typeof def.shape === "function" ? def.shape() : def.shape;
      const fields = Object.entries(shape || {}).map(([k, v]) => {
        const vn = v?._def?.typeName;
        const opt = vn === "ZodOptional" || vn === "ZodDefault" || vn === "ZodNullable" ? "?" : "";
        return `${k}${opt}: ${zodTypeToTs(v)}`;
      });
      return `{ ${fields.join("; ")} }`;
    }
    default:
      return "unknown";
  }
}

function studioParamsToTs(params) {
  if (!params || typeof params !== "object") return "args?: Record<string, unknown>";
  const entries = Object.entries(params);
  if (entries.length === 0) return "args?: Record<string, unknown>";
  const fields = entries.map(([k, desc]) => {
    const d = String(desc || "").toLowerCase();
    const tsType = d.includes("number") ? "number" : d.includes("boolean") ? "boolean" : d.includes("array") || d.includes("[]") ? "unknown[]" : d.includes("object") ? "Record<string, unknown>" : "string";
    const opt = d.includes("requerido") || d.includes("required") ? "" : "?";
    return `${k}${opt}: ${tsType}`;
  });
  return `args: { ${fields.join("; ")} }`;
}

function safeIdent(name) {
  return /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
}

function getActionMeta(plusKernel, domainName, actionName) {
  const spec = plusKernel.domains.get(domainName);
  if (!spec) return { description: "", aliases: [], tags: [] };

  if (domainName === "Workspace" && PULSE_X_ACTIONS[actionName]) {
    return {
      description: PULSE_X_ACTIONS[actionName].description || "",
      aliases: [actionName.replace(/^pulse_/, "desktop_")],
      tags: ["pulse", "desktop", "pantalla", "screen", "window", "ventana", "click", "click_text", "ocr", "ui", "background"],
    };
  }

  const simpleMap = SIMPLE_ACTIONS[domainName];
  if (simpleMap && simpleMap[actionName]) {
    const extraTags = [];
    if (domainName === "Terminal" && actionName === "run") extraTags.push("shell", "powershell", "cmd", "git", "status", "npm", "node", "sh");
    if (domainName === "Terminal" && actionName === "git_inspect") extraTags.push("git", "status", "diff", "branch", "repo");
    if (domainName === "Video" && (actionName === "direct_video" || actionName === "video_run")) extraTags.push("editar", "video", "remotion", "mp4", "foley");
    if (domainName === "Workspace" && (actionName === "quick_read" || actionName === "quick_write")) extraTags.push("files", "archivo", "leer", "escribir");
    return {
      description: simpleMap[actionName].description || "",
      aliases: [],
      tags: extraTags,
    };
  }

  // Host domains
  let hostSub = null;
  let hostOp = actionName;
  if (spec.prefixMap) {
    for (const [pfx, mapped] of Object.entries(spec.prefixMap)) {
      if (actionName.startsWith(pfx)) {
        hostSub = mapped;
        hostOp = actionName.slice(pfx.length);
        break;
      }
    }
  }
  const candidateHosts = hostSub ? [hostSub] : spec.hostDomains;
  for (const hName of candidateHosts) {
    const hd = plusKernel.hostEngine.domains.get(hName);
    const opDef = hd?.operations.get(hostOp);
    if (opDef) {
      return {
        description: String(opDef.description || ""),
        aliases: [hostOp, `${hName}.${hostOp}`],
        tags: [hName.toLowerCase()],
      };
    }
  }

  // Studio subdomains
  let sName = null;
  let sOp = actionName;
  if (actionName.includes(".")) {
    const [p, ...rest] = actionName.split(".");
    sName = p;
    sOp = rest.join(".");
  }
  const candidateStudios = sName ? [sName] : spec.studioSubdomains;
  for (const sub of candidateStudios) {
    const sd = plusKernel.studioKernel.subdomains.get(sub);
    const opDef = sd?.operations?.[sOp];
    if (opDef) {
      return {
        description: String(opDef.description || ""),
        aliases: [sOp],
        tags: [sub.toLowerCase()],
      };
    }
  }

  return { description: spec.description || "", aliases: [], tags: [] };
}

function buildUsageExample(domainName, actionName) {
  if (domainName === "Terminal" && actionName === "run") return 'await sh("git status --short")';
  if (domainName === "Terminal" && actionName === "git_inspect") return 'await zalvryx.Terminal.git_inspect({ repo_path: "." })';
  if (domainName === "Workspace" && actionName === "pulse_run") return 'await pulse([{ verb: "attach", window_title: "Bloc" }, { verb: "read" }])';
  if (domainName === "Workspace" && actionName === "pulse_see") return 'await desktop.windows()';
  if (domainName === "Video" && actionName === "direct_video") return 'await video.direct({ style: "editorial-explainer", preview: true, scenes: [...] })';
  if (domainName === "Video" && actionName === "video_run") return 'await video.run("return await video.direct(...)")';
  if (domainName === "System" && actionName === "get_telemetry") return 'await zalvryx.System.get_telemetry({})';
  const access = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(actionName) ? `.${actionName}` : `[${JSON.stringify(actionName)}]`;
  return `await zalvryx.${domainName}${access}({})`;
}

export function buildActionDtsLine(plusKernel, domainName, actionName) {
  const spec = plusKernel.domains.get(domainName);
  if (!spec) return null;

  if (domainName === "Workspace" && PULSE_X_ACTIONS[actionName]) {
    const sigMap = {
      pulse_run: "(args: { code?: string; steps?: Array<{ verb?: 'launch'|'attach'|'find'|'click'|'click_text'|'double_click'|'right_click'|'fill'|'type'|'hotkey'|'scroll'|'wait_until'|'assert'|'read'|'close'; [k: string]: unknown }>; window_title?: string; hwnd?: number; hud?: boolean; capture_at_end?: boolean; screenshot_on_fail?: boolean; timeout_ms?: number }) => Promise<PulseRunResult>",
      pulse_see: "(args?: { what?: 'windows'|'snapshot'|'text'|'ocr'|'capture'|'all'; window_title?: string; hwnd?: number; compact?: boolean; query?: string }) => Promise<Envelope>",
      pulse_act: "(args: { do?: 'click'|'click_text'|'double_click'|'right_click'|'type'|'fill'|'hotkey'|'scroll'|'wait'|'launch'|'close'; ref?: string; target?: string; x?: number; y?: number; text?: string; keys?: string|string[]; window_title?: string; hwnd?: number; hud?: boolean }) => Promise<Envelope>",
      pulse_service: "(args?: { mode?: 'status'|'displays'|'launch_vdd'|'stop'; auto_start?: boolean }) => Promise<Envelope>",
    };
    return `/** ${PULSE_X_ACTIONS[actionName].description.slice(0, 120)} */\n${safeIdent(actionName)}${sigMap[actionName] || "(args?: Record<string, unknown>) => Promise<Envelope>"};`;
  }

  const simpleMap = SIMPLE_ACTIONS[domainName];
  if (simpleMap && simpleMap[actionName]) {
    if (domainName === "Video" && actionName === "direct_video") {
      return `/** Compila TimelineProjectV7 -> Remotion 1080p60/preview + TTS word-sync + Auto-Foley + -14 LUFS + 11 primitivas (incl. code_diff, diagram_flow, receipt_scroll, subtitle_burner) */\ndirect_video(args: { style?: 'editorial-explainer'|'kinetic-short'|'dev-screencast-pro'|'documentary-clean'|'product-showcase'; preview?: boolean; no_cache?: boolean; contact_sheet?: boolean; output_path?: string; markers?: Record<string, number>; srt_path?: string; audio?: { voice_path?: string; voice_script?: string | { text: string; provider?: 'auto'|'sapi'|'edge-tts'|'mock'; voice?: string; rate?: number; marker_words?: Record<string, string> }; subtitles?: boolean; music_mood?: string; auto_foley?: boolean; target_lufs?: number }; scenes: Array<{ id?: string; type?: 'chapter_card'|'wireframe_app'|'odometer_counter'|'waffle_chart'|'bar_chart'|'callout_chip'|'stamp_badge'|'cutaway_frame'|'code_diff'|'diagram_flow'|'receipt_scroll'|'subtitle_burner'; duration_sec: number; chapter_card?: { number: string; title: string; subtitle?: string }; camera_keyframes?: Array<{ at_sec: number; zoom?: number; x?: number; y?: number }>; elements?: Array<{ kind: 'chapter_card'|'wireframe_app'|'odometer'|'waffle_chart'|'bar_chart'|'callout_chip'|'stamp'|'cutaway_frame'|'code_diff'|'diagram_flow'|'receipt_scroll'|'subtitle_burner'|'svg'|'screencast'; at_sec?: number; at_marker?: string; dur_sec?: number; sfx?: string; x?: number; y?: number; props?: Record<string, unknown> }> }> }): Promise<Envelope>;`;
    }
    return `/** ${simpleMap[actionName].description.slice(0, 120)} */\n${safeIdent(actionName)}(args?: Record<string, unknown>): Promise<Envelope>;`;
  }

  if (domainName === "Code") {
    const codeSigs = {
      execute: "(args: { code: string; timeout_ms?: number; max_calls?: number; max_output_chars?: number }) => Promise<Envelope>",
      batch: "(args: { calls: Array<{ tool: string; action: string; args?: Record<string, unknown> }>; parallel?: boolean; stop_on_error?: boolean }) => Promise<Envelope>",
      search: "(args: { query: string; limit?: number; include_dts?: boolean; max_chars?: number }) => Promise<Envelope>",
      describe: "(args: { target: string | string[]; max_chars?: number }) => Promise<Envelope>",
      snippet: "(args: { op: 'save'|'list'|'get'|'run'|'delete'; name?: string; code?: string; description?: string }) => Promise<Envelope>",
    };
    if (codeSigs[actionName]) return `${actionName}${codeSigs[actionName]};`;
  }

  // Host domains
  let hostSub = null;
  let hostOp = actionName;
  if (spec.prefixMap) {
    for (const [pfx, mapped] of Object.entries(spec.prefixMap)) {
      if (actionName.startsWith(pfx)) {
        hostSub = mapped;
        hostOp = actionName.slice(pfx.length);
        break;
      }
    }
  }
  const candidateHosts = hostSub ? [hostSub] : spec.hostDomains;
  for (const hName of candidateHosts) {
    const hd = plusKernel.hostEngine.domains.get(hName);
    const opDef = hd?.operations.get(hostOp);
    if (opDef) {
      const argType = opDef.inputSchema ? zodTypeToTs(opDef.inputSchema) : "Record<string, unknown>";
      const opt = argType === "{  }" ? "?" : "";
      return `/** [${opDef.risk}] ${String(opDef.description || "").slice(0, 110)} */\n${safeIdent(actionName)}(args${opt}: ${argType === "{  }" ? "Record<string, unknown>" : argType}): Promise<Envelope>;`;
    }
  }

  // Studio subdomains (Subdomain.op or op)
  let sName = null;
  let sOp = actionName;
  if (actionName.includes(".")) {
    const [p, ...rest] = actionName.split(".");
    sName = p;
    sOp = rest.join(".");
  }
  const candidateStudios = sName ? [sName] : spec.studioSubdomains;
  for (const sub of candidateStudios) {
    const sd = plusKernel.studioKernel.subdomains.get(sub);
    const opDef = sd?.operations?.[sOp];
    if (opDef) {
      const sig = studioParamsToTs(opDef.params);
      return `/** ${String(opDef.description || "").slice(0, 110)} */\n${safeIdent(actionName)}(${sig}): Promise<Envelope>;`;
    }
  }

  return null;
}

function buildSearchIndex(plusKernel) {
  if (plusKernel._cachedSearchIndex) return plusKernel._cachedSearchIndex;
  const entries = [];

  for (const helper of RUNTIME_HELPERS) {
    entries.push({
      kind: "helper",
      domain: helper.domain,
      action: helper.action,
      description: helper.description,
      aliases: [],
      tags: helper.tags,
      example: helper.example,
      staticDts: helper.dts,
      searchName: normalizeText(`${helper.domain} ${helper.action}`),
      searchBody: normalizeText(`${helper.description} ${helper.tags.join(" ")}`),
      nameTokens: new Set(tokenize(`${helper.domain} ${helper.action}`)),
      bodyTokens: new Set(tokenize(`${helper.description} ${helper.tags.join(" ")}`)),
    });
  }

  for (const spec of plusKernel.domains.values()) {
    const actions = plusKernel._collectActionsForSpec(spec);
    const simpleSet = new Set(spec.simpleActions || []);
    for (const act of actions) {
      const meta = getActionMeta(plusKernel, spec.name, act);
      const nameStr = `${spec.name} ${act} ${meta.aliases.join(" ")}`;
      const bodyStr = `${meta.description} ${meta.tags.join(" ")}`;
      entries.push({
        kind: simpleSet.has(act) ? "simple" : "action",
        domain: spec.name,
        action: act,
        description: meta.description.slice(0, 140),
        aliases: meta.aliases,
        tags: meta.tags,
        example: buildUsageExample(spec.name, act),
        staticDts: null,
        searchName: normalizeText(nameStr),
        searchBody: normalizeText(bodyStr),
        nameTokens: new Set(tokenize(nameStr)),
        bodyTokens: new Set(tokenize(bodyStr)),
      });
    }
  }

  plusKernel._cachedSearchIndex = entries;
  return entries;
}

function scoreEntry(entry, rawNorm, tokens, expanded) {
  if (!rawNorm) return entry.kind === "helper" ? 20 : entry.kind === "simple" ? 15 : 5;

  let score = 0;
  const actNorm = normalizeText(entry.action);
  const fullNorm = normalizeText(`${entry.domain}.${entry.action}`);

  if (actNorm === rawNorm || fullNorm === rawNorm) score += 120;
  else if (actNorm.includes(rawNorm) || fullNorm.includes(rawNorm)) score += 70;
  else if (entry.searchName.includes(rawNorm)) score += 55;
  else if (entry.searchBody.includes(rawNorm)) score += 30;

  let directTokenHits = 0;
  for (const tok of tokens) {
    if (entry.nameTokens.has(tok)) {
      score += 36;
      directTokenHits++;
    } else if ([...entry.nameTokens].some((nt) => nt.startsWith(tok) || (tok.length >= 4 && nt.includes(tok)))) {
      score += 24;
      directTokenHits++;
    } else if (entry.bodyTokens.has(tok)) {
      score += 18;
      directTokenHits++;
    } else if ([...entry.bodyTokens].some((bt) => bt.startsWith(tok))) {
      score += 12;
      directTokenHits++;
    }
  }

  if (tokens.length > 1 && directTokenHits === tokens.length) {
    score += 35;
  }

  // Synonym expansion score (capped so direct matches always win)
  let synHits = 0;
  for (const syn of expanded) {
    if (tokens.includes(syn)) continue;
    if (entry.nameTokens.has(syn)) {
      score += 14;
      synHits++;
    } else if (entry.bodyTokens.has(syn)) {
      score += 6;
      synHits++;
    }
    if (synHits >= 4) break;
  }

  if (score > 0) {
    if (entry.kind === "simple") score += 10;
    else if (entry.kind === "helper") score += 8;
  }

  return score;
}

export function searchCatalogDts(plusKernel, query = "", optionsOrLimit = 25) {
  const opts = typeof optionsOrLimit === "number" ? { limit: optionsOrLimit } : (optionsOrLimit || {});
  const rawQuery = String(query || "").trim();
  const rawNorm = normalizeText(rawQuery);
  const tokens = tokenize(rawQuery);
  const expanded = expandTokens(tokens);
  const cap = Math.max(1, Math.min(Number(opts.limit) || 15, 60));
  const includeDts = opts.include_dts !== false;
  const maxChars = Math.max(400, Math.min(Number(opts.max_chars) || 3500, 12000));

  const index = buildSearchIndex(plusKernel);
  const scored = [];
  for (const entry of index) {
    const score = scoreEntry(entry, rawNorm, tokens, expanded);
    if (score > 0) {
      scored.push({ entry, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.entry.domain.localeCompare(b.entry.domain) || a.entry.action.localeCompare(b.entry.action));

  const top = scored.slice(0, cap);
  const matches = top.map(({ entry, score }) => ({
    domain: entry.domain,
    action: entry.action,
    kind: entry.kind,
    score,
    description: entry.description,
    example: entry.example,
  }));

  let dts = "";
  let dtsTruncated = false;
  if (includeDts) {
    const lines = ["// Runtime execute(): sh(), pulse(), desktop.*, video.*, files.*, help(), snippets.*, zalvryx.<Domain>.<action>(args)"];
    let chars = lines[0].length;
    for (const { entry } of top) {
      const sig = entry.staticDts || buildActionDtsLine(plusKernel, entry.domain, entry.action);
      if (!sig) continue;
      const compactSig = sig.replace(/\n/g, " ");
      const block = `// ${entry.domain}.${entry.action}  Ex: ${entry.example}\n${compactSig}`;
      if (chars + block.length + 1 > maxChars && lines.length > 1) {
        dtsTruncated = true;
        break;
      }
      lines.push(block);
      chars += block.length + 1;
    }
    dts = lines.join("\n");
  }

  return {
    query: rawQuery,
    total_indexed: index.length,
    total_matches: scored.length,
    shown: matches.length,
    include_dts: includeDts,
    dts_truncated: dtsTruncated,
    matches,
    ...(includeDts ? { dts } : {}),
  };
}

export function describeTargetsDts(plusKernel, targetInput, { maxChars = 6000 } = {}) {
  const cap = Math.max(800, Math.min(Number(maxChars) || 6000, 16000));
  const targets = Array.isArray(targetInput)
    ? targetInput.map((t) => String(t).trim()).filter(Boolean)
    : [String(targetInput || "").trim()].filter(Boolean);

  if (targets.length === 0) {
    return { ok: false, error: "Proporciona 'target' (ej. 'Workspace', 'Workspace.pulse_run' o ['Video.video_run', 'Terminal.run'])." };
  }

  const blocks = [];
  let totalChars = 0;
  let truncated = false;

  for (const rawTarget of targets) {
    const dotIdx = rawTarget.indexOf(".");
    if (dotIdx === -1) {
      const spec = plusKernel.domains.get(rawTarget);
      if (spec) {
        const all = plusKernel._collectActionsForSpec(spec);
        const simple = spec.simpleActions || [];
        const previewActions = (simple.length > 0 ? simple : all).slice(0, 16);
        const lines = previewActions
          .map((a) => buildActionDtsLine(plusKernel, spec.name, a))
          .filter(Boolean)
          .map((l) => `  ${l.replace(/\n/g, "\n  ")}`);
        const subs = [...spec.hostDomains, ...spec.studioSubdomains];
        const block = [
          `declare namespace zalvryx.${spec.name} {`,
          `  // Total actions: ${all.length} | Subdomains: ${subs.join(", ") || "none"}`,
          ...lines,
          all.length > previewActions.length
            ? `  // ... ${all.length - previewActions.length} more. Call search({ query: "${spec.name} ..." }).`
            : "",
          `}`,
        ]
          .filter(Boolean)
          .join("\n");
        if (totalChars + block.length > cap && blocks.length > 0) {
          truncated = true;
          break;
        }
        blocks.push(block.slice(0, cap - totalChars));
        totalChars += block.length;
        continue;
      }

      const sd = plusKernel.studioKernel.subdomains.get(rawTarget);
      if (sd) {
        const parent = [...plusKernel.domains.values()].find((s) => s.studioSubdomains.includes(rawTarget));
        const ops = sd.opsList.slice(0, 20).map((op) => {
          const line = buildActionDtsLine(plusKernel, parent?.name || "RobloxStudio", `${rawTarget}.${op}`);
          return line ? `  ${line.replace(/\n/g, "\n  ")}` : `  "${rawTarget}.${op}"(args?: Record<string, unknown>): Promise<Envelope>;`;
        });
        const block = `// Subdomain ${rawTarget} (${sd.opsList.length} ops) in ${parent?.name}\n${ops.join("\n")}`;
        if (totalChars + block.length > cap && blocks.length > 0) {
          truncated = true;
          break;
        }
        blocks.push(block.slice(0, cap - totalChars));
        totalChars += block.length;
        continue;
      }

      blocks.push(`// Unknown target '${rawTarget}'. Available domains: ${[...plusKernel.domains.keys()].join(", ")}`);
    } else {
      const domName = rawTarget.slice(0, dotIdx);
      const actName = rawTarget.slice(dotIdx + 1);
      const line = buildActionDtsLine(plusKernel, domName, actName);
      const block = line
        ? `declare namespace zalvryx.${domName} {\n  ${line.replace(/\n/g, "\n  ")}\n}`
        : `// Action '${actName}' not found in '${domName}'.`;
      if (totalChars + block.length > cap && blocks.length > 0) {
        truncated = true;
        break;
      }
      blocks.push(block);
      totalChars += block.length;
    }
  }

  return {
    ok: true,
    targets,
    truncated,
    char_count: blocks.join("\n\n").length,
    dts: blocks.join("\n\n"),
  };
}

const KNOWN_REQUIRED_ALIASES = {
  "Workspace.quick_read": [["path", "file_path", "file"]],
  "Workspace.quick_write": [["path", "file_path", "file"]],
  "Terminal.run": [["command", "cmd", "script"]],
  "Terminal.run_bg": [["command", "cmd"]],
  "Terminal.job_stop": [["job_id", "id"]],
  "Terminal.run_pipeline": [["steps"]],
  "Code.execute": [["code", "script"]],
  "Web.cdp_open": [["url"]],
  "Web.cdp_fill": [["selector"]],
  "Web.cdp_eval": [["expr", "expression"]],
};

export function validateActionArgs(plusKernel, domainName, actionName, args) {
  if (args !== undefined && (args === null || typeof args !== "object" || Array.isArray(args))) {
    const dts = buildActionDtsLine(plusKernel, domainName, actionName) || "";
    return {
      ok: false,
      error: {
        code: "INVALID_ARGUMENT",
        message: `Los argumentos de ${domainName}.${actionName} deben ser un objeto JSON.`,
        dts,
        hint: `Usa: ${buildUsageExample(domainName, actionName)}`,
      },
    };
  }
  const obj = args || {};
  const spec = plusKernel.domains.get(domainName);
  if (!spec) return { ok: true };

  // 1. Known simple-action required groups (any alias in each group satisfies it)
  const knownGroups = KNOWN_REQUIRED_ALIASES[`${domainName}.${actionName}`];
  if (knownGroups) {
    const missing = [];
    for (const group of knownGroups) {
      if (!group.some((k) => obj[k] !== undefined && obj[k] !== "")) {
        missing.push(group[0]);
      }
    }
    if (missing.length > 0) {
      return {
        ok: false,
        error: {
          code: "INVALID_ARGUMENT",
          message: `Faltan parámetros requeridos en ${domainName}.${actionName}: ${missing.join(", ")}.`,
          missing_fields: missing,
          dts: buildActionDtsLine(plusKernel, domainName, actionName) || "",
          hint: `Usa: ${buildUsageExample(domainName, actionName)}`,
        },
      };
    }
    return { ok: true };
  }

  // 2. Host Zod schema required fields
  let hostSub = null;
  let hostOp = actionName;
  if (spec.prefixMap) {
    for (const [pfx, mapped] of Object.entries(spec.prefixMap)) {
      if (actionName.startsWith(pfx)) {
        hostSub = mapped;
        hostOp = actionName.slice(pfx.length);
        break;
      }
    }
  }
  const candidateHosts = hostSub ? [hostSub] : spec.hostDomains;
  for (const hName of candidateHosts) {
    const hd = plusKernel.hostEngine.domains.get(hName);
    const opDef = hd?.operations.get(hostOp);
    if (opDef?.inputSchema?._def?.typeName === "ZodObject") {
      const shape = typeof opDef.inputSchema._def.shape === "function" ? opDef.inputSchema._def.shape() : opDef.inputSchema._def.shape;
      const missing = [];
      for (const [k, v] of Object.entries(shape || {})) {
        const tn = v?._def?.typeName;
        const isOpt = tn === "ZodOptional" || tn === "ZodDefault" || tn === "ZodNullable";
        if (!isOpt && obj[k] === undefined) {
          missing.push(k);
        }
      }
      if (missing.length > 0) {
        return {
          ok: false,
          error: {
            code: "INVALID_ARGUMENT",
            message: `Faltan parámetros requeridos en ${domainName}.${actionName}: ${missing.join(", ")}.`,
            missing_fields: missing,
            dts: buildActionDtsLine(plusKernel, domainName, actionName) || "",
            hint: `Usa: ${buildUsageExample(domainName, actionName)}`,
          },
        };
      }
      return { ok: true };
    }
  }

  return { ok: true };
}
