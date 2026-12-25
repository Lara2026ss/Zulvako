/**
 * ZULVAKO — ACTIVITY NARRATOR & CLASSIFIER (Gemini App / Pulse X HUD)
 * Natural, concise Spanish action phrases (2–5 words):
 *   - Base/fallback: "Trabajando..." (present) / "Completó la tarea" (past)
 *   - ZERO "Pensando", "Pensamiento", "Pensamientos"
 *   - ZERO colons (":") in any emitted label
 */

const DEFAULT_PRESENT = "Trabajando...";
const DEFAULT_PAST = "Completó la tarea";
const FORBIDDEN_THINKING_RE = /\bpensamientos?\b/gi;
const FORBIDDEN_PENSANDO_RE = /\bpensando\b/gi;
const CODE_EXT_RE = /\.(?:m?js|cjs|tsx?|jsx?|cs|py|luau?|json|css|scss|html?|xml|ya?ml|ps1|sh|bat|cmd|sql|rs|go|java|cpp|c|h|toml|ini|env)(?:$|[^a-z0-9])/i;
const DOC_EXT_RE = /\.(?:docx?|pdf|odt|rtf)(?:$|[^a-z0-9])/i;
const SHEET_EXT_RE = /\.(?:xlsx?|xls|csv|ods)(?:$|[^a-z0-9])/i;
const SLIDE_EXT_RE = /\.(?:pptx?|ppt|odp)(?:$|[^a-z0-9])/i;

function normalizeText(text) {
  return String(text || "")
    .replace(/[a-z]:\\[^"'\s]+/gi, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function cleanRaw(value) {
  return String(value || "")
    .replace(/[:：]+/g, " ")
    .replace(FORBIDDEN_PENSANDO_RE, "trabajando")
    .replace(FORBIDDEN_THINKING_RE, "actividad")
    .replace(/\s+/g, " ")
    .trim();
}

function clampLabel(text, maxLen = 42) {
  const s = String(text || "").trim();
  if (s.length <= maxLen) return s;
  const sliced = s.slice(0, maxLen).trimEnd();
  const lastSpace = sliced.lastIndexOf(" ");
  return lastSpace > 14 ? sliced.slice(0, lastSpace).trimEnd() : sliced;
}

/** Strips colons, replaces forbidden thinking terms, collapses whitespace, and clamps (<= 42 chars). */
export function sanitizeHudLabel(text, fallback = DEFAULT_PRESENT) {
  const safeFallback = cleanRaw(fallback) || DEFAULT_PRESENT;
  const cleaned = cleanRaw(text);
  return clampLabel(cleaned || safeFallback, 42);
}

const e = (icon, category, label_key, present, past) => ({ icon, category, label_key, present, past });

const SIGNAL_MAPPINGS = [
  [/youtube\.com|youtu\.be|yt-dlp|\byoutube\b/i, e("youtube", "media", "youtube", "Consultando YouTube", "Consultó YouTube")],
  [/meet\.google\.com|google\s+meet|\bgmeet\b/i, e("meet", "google", "meet", "En Google Meet", "Usó Google Meet")],
  [/mail\.google\.com|\b(?:gmail|correo|email|inbox|bandeja)\b/i, e("gmail", "google", "gmail", "Revisando Gmail", "Revisó Gmail")],
  [/calendar\.google\.com|google\s+calendar|\b(?:gcal|calendar|calendario)\b/i, e("calendar", "google", "calendar", "Revisando el calendario", "Revisó el calendario")],
  [/docs\.google\.com\/presentation|google\s+slides|\b(?:gslides|slides|presentacion(?:es)?|diapositivas?|powerpoint|pptx?)\b/i, e("slides", "docs", "slides", "Editando presentación", "Editó presentación")],
  [/docs\.google\.com\/spreadsheets|google\s+sheets|hojas?\s+de\s+calculo|\b(?:gsheets|sheets|spreadsheets?|excel|xlsx?|csv)\b/i, e("sheets", "docs", "sheets", "Editando hoja de cálculo", "Editó hoja de cálculo")],
  [/docs\.google\.com\/document|google\s+docs|crear\s+documento|editar\s+documento|\b(?:gdocs|documentos?|docx?|pdf|odt|rtf|word_read|word_create|pdf_read|pdf_create)\b/i, e("docs", "docs", "docs", "Editando el documento", "Editó el documento")],
  [/drive\.google\.com|google\s+drive|onedrive_vault|\bgdrive\b/i, e("drive", "google", "drive", "Revisando Drive", "Revisó Drive")],
  [/figma\.com|use_figma|get_design_context|figma_|\b(?:figma|figjam|codeconnect)\b/i, e("figma", "design", "figma", "Diseñando en Figma", "Editó en Figma")],
  [/canva\.com|canva_|autofill-design|brand-check|\bcanva\b/i, e("canva", "design", "canva", "Editando en Canva", "Editó en Canva")],
  [/github\.com|git_inspect|git\s+(?:status|diff|log|add|commit|push|pull|checkout|branch|clone|merge|rebase)|gh\s+(?:pr|issue|repo|api)|\b(?:github|git)\b/i, e("github", "code", "github", "Revisando el repositorio", "Actualizó el repositorio")],
  [/\bnotebooklm\b|\bnotebook\b/i, e("notebook", "google", "notebooklm", "Consultando NotebookLM", "Consultó NotebookLM")],
  [/photos\.google\.com|google\s+(?:photos|fotos)|\b(?:png|jpg|jpeg|webp|gif|imagenes|imagen|fotos|pictures)\b/i, e("photos", "media", "photos", "Revisando imágenes", "Revisó imágenes")],
  [/translate\.google|\b(?:translate|traducir|traductor|traduccion)\b/i, e("translate", "google", "translate", "Traduciendo texto", "Tradujo el texto")],
  [/wallet\.google|google\s+wallet|\bwallet\b/i, e("wallet", "google", "wallet", "Revisando Wallet", "Revisó Wallet")],
  [/tasks\.google|google_tasks|google\s+tasks|\bgtasks\b/i, e("tasks", "google", "tasks", "Gestionando tareas", "Actualizó las tareas")],
];

function classifySignal(rawText, isRemote) {
  const norm = normalizeText(rawText);
  if (!norm) return null;
  for (const [re, meta] of SIGNAL_MAPPINGS) {
    if (re.test(norm)) return meta;
  }
  if (/\b(?:swarm|subagent|subagents|multiagente|invoke_subagent|manage_subagents)\b/i.test(norm)) {
    return e("swarm", "orchestration", "delegate", "Delegando subagentes", "Delegó subagentes");
  }
  if (/\b(?:blender|bpy|cycles|eevee|blenderhd)\b/i.test(norm)) {
    return e("blender_3d", "blender", "blender_model", "Modelando en Blender", "Modeló en Blender");
  }
  if (/\b(?:roblox|robloxplayerbeta|robloxstudio|luau)\b/i.test(norm)) {
    return e("roblox", "roblox", "roblox_edit", "Editando en Roblox", "Actualizó Roblox Studio");
  }
  if (!isRemote && /\b(?:antigravity|agy)\b/i.test(norm)) {
    return e("antigravity", "orchestration", "antigravity", "Coordinando el equipo", "Coordinó el equipo");
  }
  return null;
}

function classifyByAction({ toolName, domain, action, args, icon, isSubagent, role, isRemote }) {
  const dom = String(domain || "");
  const act = String(action || "");
  const tName = String(toolName || "");
  const roleStr = String(role || "");
  const codeHint = String(args?.code || args?.script || "");
  const cmdHint = String(args?.command || args?.cmd || "");
  const pathHint = String(args?.path || args?.file_path || args?.file || "");
  const urlHint = String(args?.url || args?.source || "");
  const winHint = String(args?.window_title || args?.window || args?.exe || "");
  const whatHint = String(args?.what || "");
  const combined = [tName, dom, act, winHint, urlHint, pathHint, cmdHint, codeHint, whatHint, roleStr].filter(Boolean).join(" ");
  const norm = normalizeText(combined);

  if (isSubagent || /\b(?:subagent|swarm|coordinat|delegat|equipo)\b/i.test(`${act} ${roleStr}`)) {
    return /\b(?:coord|orquest|team|equipo|swarm)\b/i.test(`${act} ${roleStr}`)
      ? e("swarm", "orchestration", "coordinate", "Coordinando el equipo", "Coordinó el equipo")
      : e("swarm", "orchestration", "delegate", "Delegando subagentes", "Delegó subagentes");
  }

  if (/\b(?:audit|auditor|security_audit|audit_quality|sharp_edges)\b/i.test(norm) && dom !== "Blender") {
    return e("security_shield", "audit", "audit", "Auditando el proyecto", "Realizó una auditoría");
  }
  if (/\b(?:npm\s+test|vitest|jest|pytest|cargo\s+test|dotnet\s+test|check_syntax|checksyntax|run_tests|unit_test|e2e)\b/i.test(norm)) {
    return e("terminal", "testing", "tests", "Ejecutando pruebas", "Ejecutó pruebas");
  }
  if (/\b(?:verify|verif|validate|health|audit-actions)\b/i.test(act)) {
    return e("search", "testing", "verify", "Verificando el sistema", "Verificó el sistema");
  }
  if (/\b(?:review|revis|inspect|diff|lint)\b/i.test(act) && (CODE_EXT_RE.test(pathHint) || dom === "Code" || /\bcode|codigo|script\b/i.test(norm))) {
    return e("pencil", "audit", "review_code", "Revisando el código", "Revisó el código");
  }

  if (dom === "Blender" || act.startsWith("blender.") || /\b(?:blender|BlenderHD)\b/i.test(combined)) {
    if (/\b(?:render|preview|lookdev|camera|animate)\b/i.test(act)) return e("blender_3d", "blender", "blender_render", "Renderizando la vista", "Renderizó la vista");
    if (/\b(?:hdBuild|hd_build|build|blockout|scene|reconstruct|plan)\b/i.test(act)) return e("blender_3d", "blender", "blender_scene", "Construyendo escena 3D", "Construyó escena 3D");
    return e("blender_3d", "blender", "blender_model", "Modelando en Blender", "Modeló en Blender");
  }

  if (dom === "RobloxStudio" || act.startsWith("roblox.")) {
    return /\b(?:play|test|run|simulat)\b/i.test(act)
      ? e("roblox", "roblox", "roblox_test", "Probando en Roblox", "Probó en Roblox Studio")
      : e("roblox", "roblox", "roblox_edit", "Editando en Roblox", "Actualizó Roblox Studio");
  }

  if (dom === "Video" || act.startsWith("video.")) {
    if (/\b(?:download|descarg)\b/i.test(act)) {
      const isYt = /youtube\.com|youtu\.be|yt-dlp/i.test(urlHint);
      return e(isYt ? "youtube" : "camera_live", "media", "video_download", "Descargando el video", "Descargó el video");
    }
    if (/\b(?:music|sfx|audio|voice|mix)\b/i.test(act)) return e("audio_music", "media", "audio", "Procesando el audio", "Procesó el audio");
    return e("camera_live", "media", "video_produce", "Produciendo el video", "Produjo el video");
  }

  if (act === "captureScreen" || act === "capture" || whatHint === "capture" || whatHint === "screenshot" || act === "screenshot") {
    return e("camera", "desktop", "capture_screen", "Capturando la pantalla", "Capturó la pantalla");
  }
  if (act === "understand" || whatHint === "understand" || whatHint === "semantic" || act === "ocr" || act === "scanRegions" || act === "see" || act === "viewImage" || act === "inspectImage" || whatHint === "ocr") {
    return e("vision", "desktop", "inspect_screen", "Inspeccionando la pantalla", "Inspeccionó la pantalla");
  }
  if (act === "pulse" || act.startsWith("pulse_") || /^(?:focus|launch|close|mouse|keys|typeInstant|sendKeys)$/.test(act)) {
    if (args?.mode === "game") return e("game", "desktop", "game_control", "Controlando el juego", "Interactuó con el juego");
    return classifySignal(winHint, isRemote) || e(icon || "antigravity", "desktop", "window_control", "Controlando ventana", "Interactuó con escritorio");
  }

  if (dom === "Web" || tName === "Web" || act.startsWith("cdp_") || /\b(?:browser|chrome|msedge)\b/i.test(act)) {
    const sig = classifySignal(`${urlHint} ${winHint}`, isRemote);
    if (sig) return sig;
    return /\b(?:search|query|fetch|http|crawl|scrape)\b/i.test(act)
      ? e("browser", "web", "web_consult", "Consultando la web", "Consultó la web")
      : e("browser", "web", "chrome_nav", "Navegando en Chrome", "Navegó en Chrome");
  }

  if (dom === "Workspace" || act.startsWith("files.") || tName === "Workspace") {
    const sig = classifySignal(`${pathHint} ${urlHint}`, isRemote);
    if (sig && sig.category !== "code") return sig;
    const isEdit = /(?:patch|multiPatch|applyAndCheck|findAndReplaceBatch|editLines|insertLines|deleteLines|write|create|save)/i.test(act);
    const isRead = /(?:read|list|exists|tree|outline|readSymbol|grep|diff|open)/i.test(act);
    if (DOC_EXT_RE.test(pathHint)) return e("docs", "docs", isEdit ? "doc_edit" : "doc_read", isEdit ? "Editando el documento" : "Leyendo el documento", isEdit ? "Editó el documento" : "Leyó el documento");
    if (SHEET_EXT_RE.test(pathHint)) return e("sheets", "docs", isEdit ? "sheet_edit" : "sheet_read", isEdit ? "Editando hoja de cálculo" : "Leyendo hoja de cálculo", isEdit ? "Editó hoja de cálculo" : "Leyó hoja de cálculo");
    if (SLIDE_EXT_RE.test(pathHint)) return e("slides", "docs", isEdit ? "slide_edit" : "slide_read", isEdit ? "Editando presentación" : "Leyendo presentación", isEdit ? "Editó presentación" : "Leyó presentación");
    if (CODE_EXT_RE.test(pathHint) || isEdit) {
      if (/\b(?:server|host|api|daemon|backend)\b/i.test(pathHint)) return e("pencil", "code", "server_update", "Actualizando el servidor", "Actualizó el servidor");
      if (/\b(?:fix|bug|patch|repair|correg)\b/i.test(`${act} ${cmdHint}`)) return e("pencil", "code", "module_fix", "Corrigiendo el módulo", "Corrigió el módulo");
      return isRead && !isEdit
        ? e("pencil", "code", "code_read", "Revisando el código", "Revisó el código")
        : e("pencil", "code", "code_edit", "Editando el código", "Editó el código");
    }
    return e("files", "docs", "files_manage", "Gestionando archivos", "Gestionó archivos");
  }

  if (dom === "Guide" || tName === "search" || act === "search" || act === "help" || act.startsWith("debug.")) {
    return /\b(?:diag|trace|error|bug|debug)\b/i.test(`${act} ${dom}`)
      ? e("search", "diagnostics", "diagnose", "Diagnosticando errores", "Diagnosticó errores")
      : e("search", "search", "search_actions", "Buscando acciones", "Buscó acciones");
  }

  if (dom === "Terminal" || tName === "Terminal" || act === "sh" || act.startsWith("sh.")) {
    return classifySignal(cmdHint, isRemote) || (/\b(?:config|setup|install|env|build|dotnet|npm\s+install)\b/i.test(cmdHint)
      ? e("settings", "terminal", "env_config", "Configurando el entorno", "Configuró el entorno")
      : e("terminal", "terminal", "terminal_ops", "Operando en terminal", "Ejecutó comandos"));
  }
  if (dom === "System" || tName === "System") {
    return /security|vault|policy|challenge/i.test(act)
      ? e("security_shield", "system", "security_check", "Verificando el sistema", "Verificó el sistema")
      : e("system", "system", "env_config", "Configurando el entorno", "Configuró el entorno");
  }

  if (/\b(?:arquitect|architecture|roadmap|design|plan)\b/i.test(norm)) return e("plan", "analysis", "architecture", "Analizando la arquitectura", "Analizó la arquitectura");
  if (/\b(?:explor|scan|discover|bootstrap|list_dir)\b/i.test(norm)) return e("search", "analysis", "explore", "Explorando el proyecto", "Exploró el proyecto");
  return classifySignal(combined, isRemote) || e(icon || (isRemote ? "gemini" : "antigravity"), "general", "working", DEFAULT_PRESENT, DEFAULT_PAST);
}

/**
 * Dynamically narrates a tool/agent activity into natural, colon-free Spanish.
 * @returns {{ icon: string, label: string, past_label: string, category: string, label_key: string }}
 */
export function narrateActivity({
  toolName = "",
  domain = "",
  action = "",
  args = {},
  icon = "",
  isSubagent = false,
  role = "",
  tense = "present",
  isRemote = false,
} = {}) {
  const result = classifyByAction({
    toolName,
    domain,
    action,
    args: args && typeof args === "object" ? args : {},
    icon,
    isSubagent: Boolean(isSubagent),
    role,
    isRemote: Boolean(isRemote),
  });
  const safePresent = sanitizeHudLabel(result.present, DEFAULT_PRESENT);
  const safePast = sanitizeHudLabel(result.past, DEFAULT_PAST);
  return {
    icon: icon || result.icon || (isRemote ? "gemini" : "antigravity"),
    label: tense === "past" ? safePast : safePresent,
    past_label: safePast,
    category: result.category,
    label_key: result.label_key,
  };
}
