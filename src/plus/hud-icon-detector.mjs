/**
 * ZULVAKO — SMART HUD ICON & LABEL DETECTOR
 * Maps MCP tool calls and Code Mode sub-actions to the 36 embedded 3D HUD sprites.
 * Uses underscore-safe boundaries so names like `figma_use`, `gdrive_search`, `gdocs_create`,
 * `canva_edit_design`, or `gslides_export` match accurately.
 *
 * Rule: 'antigravity' is used as the agent base icon when invoked locally (!isRemote)
 * or when Antigravity is explicitly detected; remote Gemini App sessions (isRemote)
 * use 'gemini_blue' as base.
 */

import { narrateActivity, sanitizeHudLabel } from "./activity-narrator.mjs";

export function getAgentBaseIcon(isRemote = false) {
  return isRemote ? "gemini" : "antigravity";
}

function finalizeHud(raw, meta = {}) {
  const narrated = narrateActivity({
    toolName: meta.toolName || "",
    domain: meta.domain || "",
    action: meta.action || "",
    args: meta.args || {},
    icon: raw?.icon || "",
    isRemote: Boolean(meta.isRemote),
  });
  const label = sanitizeHudLabel(raw?.label || narrated.label, narrated.label || "Trabajando...");
  const past_label = sanitizeHudLabel(raw?.past_label || narrated.past_label, "Completó la tarea");
  return {
    icon: raw?.icon || narrated.icon || getAgentBaseIcon(Boolean(meta.isRemote)),
    label,
    past_label,
  };
}

function normalizeForDetect(text) {
  return String(text || "")
    .replace(/[a-z]:\\[^"'\s]+/gi, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function hasAny(norm, patterns) {
  for (const re of patterns) {
    if (re.test(norm)) return true;
  }
  return false;
}

const TK = (expr) => new RegExp(`(?:^|[^a-z0-9])(?:${expr})(?:$|[^a-z0-9])`, "i");

const CODE_EXT_RE = /\.(?:m?js|cjs|tsx?|jsx?|cs|py|luau?|json|css|scss|html?|xml|ya?ml|ps1|sh|bat|cmd|sql|rs|go|java|cpp|c|h|toml|ini|env)(?:$|[^a-z0-9])/i;
const DOC_EXT_RE = /\.(?:docx?|pdf|odt|rtf)(?:$|[^a-z0-9])/i;

function isCodeEditSignal(text) {
  const s = String(text || "");
  if (!s) return false;
  if (DOC_EXT_RE.test(s) || /docs\.google\.com\/document|google\s+docs/i.test(s)) return false;
  return CODE_EXT_RE.test(s) || /\b(script|codigo|code|editar\s+codigo|edit_file|write_file|files\.(?:patch|editLines|insertLines|deleteLines|write))\b/i.test(s);
}

const SIGNAL_RULES = [
  {
    icon: "youtube",
    label: "Usando YouTube...",
    patterns: [/youtube\.com|youtu\.be|yt-dlp/, TK("youtube")],
  },
  {
    icon: "meet",
    label: "En Google Meet...",
    patterns: [/meet\.google\.com|google\s+meet/, TK("gmeet")],
  },
  {
    icon: "gmail",
    label: "Revisando Gmail...",
    patterns: [/mail\.google\.com/, TK("gmail|correo|email|inbox|bandeja")],
  },
  {
    icon: "calendar",
    label: "Revisando Calendar...",
    patterns: [/calendar\.google\.com|google\s+calendar/, TK("gcal|calendar|calendario")],
  },
  {
    icon: "slides",
    label: "Editando presentación...",
    patterns: [
      /docs\.google\.com\/presentation|google\s+slides/,
      TK("gslides|slides|presentacion|presentaciones|diapositiva|diapositivas|powerpoint|pptx|ppt"),
    ],
  },
  {
    icon: "sheets",
    label: "Editando hoja...",
    patterns: [
      /docs\.google\.com\/spreadsheets|google\s+sheets|hojas?\s+de\s+calculo/,
      TK("gsheets|sheets|spreadsheet|spreadsheets|excel|xlsx|xls|csv"),
    ],
  },
  {
    icon: "docs",
    label: "Editando documento...",
    patterns: [
      /docs\.google\.com\/document|google\s+docs|crear\s+documento|editar\s+documento/,
      TK("gdocs|documento|documentos|docx|doc|pdf|odt|rtf|word_read|word_create|pdf_read|pdf_create|office"),
    ],
  },
  {
    icon: "drive",
    label: "Revisando Drive...",
    patterns: [
      /drive\.google\.com|google\s+drive|onedrive_vault/,
      TK("gdrive"),
    ],
  },
  {
    icon: "figma",
    label: "Usando Figma...",
    patterns: [
      /figma\.com|use_figma|get_design_context|figma_/,
      TK("figma|figjam|codeconnect"),
    ],
  },
  {
    icon: "canva",
    label: "Usando Canva...",
    patterns: [
      /canva\.com|canva_|autofill-design|brand-check/,
      TK("canva"),
    ],
  },
  {
    icon: "github",
    label: "Usando Git / GitHub...",
    patterns: [
      /github\.com|git_inspect|git\s+(?:status|diff|log|add|commit|push|pull|checkout|branch|clone|merge|rebase)|gh\s+(?:pr|issue|repo|api)/,
      TK("github|git"),
    ],
  },
  {
    icon: "notebook",
    label: "En NotebookLM...",
    patterns: [/notebooklm/, TK("notebook")],
  },
  {
    icon: "photos",
    label: "Viendo imágenes...",
    patterns: [
      /photos\.google\.com|google\s+photos|google\s+fotos/,
      TK("png|jpg|jpeg|webp|gif|imagenes|imagen|fotos|pictures"),
    ],
  },
  {
    icon: "translate",
    label: "Traduciendo...",
    patterns: [/translate\.google/, TK("translate|traducir|traductor|traduccion")],
  },
  {
    icon: "wallet",
    label: "Abriendo Wallet...",
    patterns: [/wallet\.google|google\s+wallet/, TK("wallet")],
  },
  {
    icon: "tasks",
    label: "Gestionando tareas...",
    patterns: [/tasks\.google|google_tasks|google\s+tasks/, TK("gtasks")],
  },
  {
    icon: "swarm",
    label: "Orquestando agentes...",
    patterns: [TK("swarm|subagent|subagents|multiagente")],
  },
  {
    icon: "game",
    label: "Juegos",
    patterns: [
      /robloxplayerbeta|roblox\.com|build\s+a\s+boat|fishstrap|minecraft|steamapps/,
      /mode\s*[:=]\s*["']game["']/i,
      TK("roblox|minecraft|desktop\\.game|camera\\.rotate|mouse_move_relative|raw_input"),
    ],
  },
  {
    icon: "compass",
    label: "Revisando coordenadas...",
    patterns: [
      /cursor_position|mouse\.position|find_target|findTarget|coord_space|window_rect|client_bounds/,
      TK("coordenadas|coordinates|coords|compass|brujula"),
    ],
  },
  {
    icon: "antigravity",
    label: "Usando Antigravity...",
    patterns: [TK("antigravity|agy|invoke_subagent|manage_subagents")],
  },
];

function detectBySignalText(text, isRemote = false) {
  const norm = normalizeForDetect(text);
  if (!norm) return null;

  for (const rule of SIGNAL_RULES) {
    if (rule.icon === "antigravity" && isRemote) continue;
    if (hasAny(norm, rule.patterns)) {
      return { icon: rule.icon, label: rule.label };
    }
  }
  return null;
}

export function detectHudForToolCall({ name = "", args = {}, isRemote = false } = {}) {
  const toolName = String(name || "");
  const action = String(args?.action || args?.operation || "");
  const raw = detectHudForToolCallRaw({ name, args, isRemote });
  return finalizeHud(raw, { toolName, action, args, isRemote });
}

function detectHudForToolCallRaw({ name = "", args = {}, isRemote = false } = {}) {
  const toolName = String(name || "");
  const baseIcon = getAgentBaseIcon(isRemote);

  if (toolName === "search") {
    const q = String(args?.query || "").trim().slice(0, 20);
    const qSig = detectBySignalText(q, isRemote);
    if (qSig) return { icon: qSig.icon, label: q ? `Buscando ${q}` : qSig.label };
    return { icon: "search", label: q ? `Buscando ${q}` : "Buscando acciones" };
  }

  const codeHint = String(args?.code || args?.script || "");
  const cmdHint = String(args?.command || args?.cmd || "");
  const pathHint = String(args?.path || args?.file_path || args?.file || "");
  const urlHint = String(args?.url || "");
  const winHint = String(args?.window_title || args?.window || "");
  const action = String(args?.action || args?.operation || "");
  const combined = [toolName, action, winHint, urlHint, pathHint, cmdHint, codeHint].filter(Boolean).join(" ");

  if (toolName === "execute") {
    if (/\b(desktop\.record|pulse_record)\b/.test(codeHint)) {
      return { icon: "rec", label: "Grabando acciones..." };
    }
    if (/\b(desktop\.watch|burst)\b/.test(codeHint)) {
      return { icon: "camera_live", label: "Capturando en vivo..." };
    }
    if (/\b(browser\.screenshot|desktop\.captureScreen|what:\s*["']capture["']|what:\s*["']screenshot["'])/i.test(codeHint)) {
      return { icon: "camera", label: "Tomando captura..." };
    }
    if (/\b(desktop\.understand|what:\s*["'](?:understand|semantic)["']|mode:\s*["']semantic["'])/i.test(codeHint)) {
      return { icon: "vision", label: "Comprendiendo Windows..." };
    }
    if (/\b(desktop\.hud|hud_config)\b/i.test(codeHint)) {
      return { icon: "settings", label: "Configurando Pulse X..." };
    }
    if (/\b(what:\s*["']ocr["']|what:\s*["']image["']|desktop\.ocr|desktop\.viewImage|desktop\.inspectImage|files\.viewImage|click_text)\b/i.test(codeHint)) {
      return { icon: "vision", label: "Inspeccionando pantalla..." };
    }
    if (/\b(desktop\.mouse\.position|cursor_position|findTarget|find_target|coord_space)\b/i.test(codeHint)) {
      return { icon: "compass", label: "Revisando coordenadas..." };
    }
    if (/\b(desktop\.game\.|camera\.rotate|mouse_move_relative|mode:\s*["']game["'])/i.test(codeHint)) {
      return { icon: "game", label: "Juegos" };
    }
    if (/\b(desktop\.scanRegions|scan_regions|hudRead)\b/i.test(codeHint)) {
      return { icon: "vision", label: "Analizando regiones..." };
    }
    if (/\b(desktop\.mouse\.(?!position)|desktop\.keys\.|desktop\.typeInstant|desktop\.sendKeys)\b/i.test(codeHint)) {
      const specificMouse = detectBySignalText(combined, isRemote);
      if (specificMouse && specificMouse.icon !== "terminal") return specificMouse;
      return { icon: "terminal", label: "Usando mouse/teclado..." };
    }
    if (/\b(desktop\.pastePrompt|paste_prompt)\b/.test(codeHint)) {
      const targetAg = /antigravity/i.test(codeHint);
      return { icon: targetAg && !isRemote ? "antigravity" : "message", label: "Escribiendo en el chat..." };
    }
    if (/\b(update_steps|plan|planear|roadmap)\b/i.test(codeHint) && !/\b(files\.|sh\()/.test(codeHint)) {
      return { icon: "plan", label: "Planeando..." };
    }

    if (/\b(files\.(patch|multiPatch|applyAndCheck|findAndReplaceBatch|editLines|insertLines|deleteLines|write|diff|grep|outline|readSymbol|checkSyntax|undoLast)|quick_write|write_text)\b/.test(codeHint)) {
      if (DOC_EXT_RE.test(codeHint) || DOC_EXT_RE.test(pathHint)) {
        return { icon: "docs", label: "Editando documento..." };
      }
      if (/\.(?:xlsx?|csv)(?:$|[^a-z0-9])/i.test(codeHint) || /\.(?:xlsx?|csv)(?:$|[^a-z0-9])/i.test(pathHint)) {
        return { icon: "sheets", label: "Editando hoja..." };
      }
      if (/\.(?:pptx?|ppt)(?:$|[^a-z0-9])/i.test(codeHint) || /\.(?:pptx?|ppt)(?:$|[^a-z0-9])/i.test(pathHint)) {
        return { icon: "slides", label: "Editando presentación..." };
      }
      const isReadOnly = /\bfiles\.(diff|grep|outline|readSymbol|checkSyntax)\b/.test(codeHint) && !/\bfiles\.(patch|multiPatch|applyAndCheck|findAndReplaceBatch|editLines|insertLines|deleteLines|write|undoLast)\b/.test(codeHint);
      return { icon: isReadOnly ? (isRemote ? "gemini" : "pencil") : "pencil", label: isReadOnly ? "Leyendo código..." : "Editando código..." };
    }
    if (/\b(files\.(read|readLines|readBatch|list|exists|tree)|quick_read|list_dir)\b/.test(codeHint)) {
      if (DOC_EXT_RE.test(codeHint) || DOC_EXT_RE.test(pathHint)) {
        return { icon: "docs", label: "Leyendo documento..." };
      }
      if (/\.(?:xlsx?|csv)(?:$|[^a-z0-9])/i.test(codeHint) || /\.(?:xlsx?|csv)(?:$|[^a-z0-9])/i.test(pathHint)) {
        return { icon: "sheets", label: "Leyendo hoja..." };
      }
      if (CODE_EXT_RE.test(codeHint) || CODE_EXT_RE.test(pathHint)) {
        return { icon: isRemote ? "gemini" : "pencil", label: "Leyendo código..." };
      }
      return { icon: "files", label: "Gestionando archivos..." };
    }
    const specific = detectBySignalText(combined, isRemote);
    if (specific) return specific;

    if (/\b(browser\.|Web\.|start\s+chrome|start\s+msedge|https?:\/\/)/i.test(codeHint)) {
      return { icon: "browser", label: "Usando Chrome..." };
    }
    if (/\b(video\.|Video\.)/.test(codeHint)) {
      return { icon: "camera_live", label: "Produciendo video..." };
    }
    if (/\b(jobs\.start)\b/.test(codeHint)) {
      return { icon: "swarm", label: "Ejecutando job..." };
    }
    if (/\b(sh\(|Terminal\.)/.test(codeHint)) {
      return { icon: "terminal", label: "Ejecutando terminal..." };
    }
    if (/\b(files\.(patch|editLines|insertLines|deleteLines|write)|quick_write|write_text)\b/.test(codeHint)) {
      if (DOC_EXT_RE.test(codeHint) || DOC_EXT_RE.test(pathHint)) {
        return { icon: "docs", label: "Editando documento..." };
      }
      return { icon: "pencil", label: "Editando código..." };
    }
    if (/\b(files\.(read|readLines|readBatch|list|grep|diff|exists)|quick_read|list_dir)\b/.test(codeHint)) {
      if (DOC_EXT_RE.test(codeHint) || DOC_EXT_RE.test(pathHint)) {
        return { icon: "docs", label: "Leyendo documento..." };
      }
      return { icon: isRemote ? "gemini" : "pencil", label: "Leyendo código..." };
    }
    if (isCodeEditSignal(codeHint) && /\b(edit|editar|modificar|patch|script|codigo|refactor)\b/i.test(codeHint)) {
      return { icon: "pencil", label: "Editando código..." };
    }
    if (/\b(desktop\.see|pulse_see)\b/.test(codeHint)) {
      return { icon: "vision", label: "Inspeccionando pantalla..." };
    }
    if (/\b(pulse\(|desktop\.|pulse_run|pulse_act)\b/.test(codeHint)) {
      return { icon: baseIcon, label: "Controlando escritorio..." };
    }
    if (/\b(blender\.|Blender\.|BlenderHD)/i.test(codeHint)) {
      return { icon: "tool", label: "Blender" };
    }
    if (/\b(roblox\.|RobloxStudio\.)/.test(codeHint)) {
      return { icon: "game", label: "Juegos" };
    }
    if (/\b(audio\.|music\.|MusicStudio\.)/.test(codeHint)) {
      return { icon: "audio_music", label: "Procesando audio..." };
    }
    if (/\b(Security\.|vault|approval_mode)\b/i.test(codeHint)) {
      return { icon: "security_shield", label: "Verificando seguridad..." };
    }
    if (/\b(sys\.|System\.)/.test(codeHint)) {
      return { icon: "system", label: "Inspeccionando sistema..." };
    }
    if (/\b(debug\.|Guide\.|help\()/.test(codeHint)) {
      return { icon: "search", label: "Diagnosticando / buscando..." };
    }
    if (/\b(plugins\.|snippets\.)/.test(codeHint)) {
      return { icon: "settings", label: "Usando herramienta..." };
    }
    return { icon: baseIcon, label: "Ejecutando..." };
  }

  // Direct Mega-Domain / plugin calls (compact / full mode, e.g. Antigravity calling plugins)
  const specific = detectBySignalText(combined, isRemote);
  if (specific) return specific;

  if (toolName === "Terminal") {
    return { icon: "terminal", label: action ? `Terminal (${action})...` : "Ejecutando terminal..." };
  }
  if (toolName === "Web") {
    return { icon: "browser", label: action ? `Web (${action})...` : "Usando navegador..." };
  }
  if (toolName === "Video") {
    return { icon: "camera_live", label: action ? `Video (${action})...` : "Editando video..." };
  }
  if (toolName === "Workspace") {
    if (/ocr/i.test(action) || args?.what === "ocr") return { icon: "vision", label: "Leyendo pantalla..." };
    if (/capture|screenshot/i.test(action) || args?.what === "capture") return { icon: "camera", label: "Tomando captura..." };
    if (/record/i.test(action)) return { icon: "rec", label: "Grabando acciones..." };
    return { icon: "docs", label: action ? `Workspace (${action})...` : "Gestionando archivos..." };
  }
  if (toolName === "Code") {
    return { icon: baseIcon, label: action === "search" ? "Buscando acciones..." : "Ejecutando código..." };
  }
  if (toolName === "Blender") {
    return { icon: "blender_3d", label: action ? `Blender (${action})...` : "Modelando en Blender 3D..." };
  }
  if (toolName === "RobloxStudio") {
    return { icon: "roblox", label: action ? `Roblox (${action})...` : "Operando Roblox Studio..." };
  }
  if (toolName === "System") {
    if (/security|vault|challenge|policy/i.test(action)) return { icon: "security_shield", label: `Seguridad (${action})...` };
    return { icon: "system", label: action ? `Sistema (${action})...` : "Inspeccionando sistema..." };
  }
  if (toolName === "Guide") {
    return { icon: "search", label: action ? `Guía (${action})...` : "Consultando catálogo..." };
  }
  return { icon: baseIcon, label: action ? `${toolName}.${action}` : toolName || "Trabajando..." };
}

export function detectHudForSubAction({ kind = "", domain = "", action = "", args = {}, isRemote = false } = {}) {
  const raw = detectHudForSubActionRaw({ kind, domain, action, args, isRemote });
  return finalizeHud(raw, { toolName: kind, domain, action, args, isRemote });
}

function detectHudForSubActionRaw({ kind = "", domain = "", action = "", args = {}, isRemote = false } = {}) {
  const k = String(kind || "");
  const dom = String(domain || "");
  const act = String(action || "");
  const baseIcon = getAgentBaseIcon(isRemote);

  if (k === "shortcut") {
    if (act === "sh") {
      const cmd = String(args?.command || args?.cmd || "");
      const specific = detectBySignalText(cmd, isRemote);
      if (specific) return specific;
      if (/\b(start\s+chrome|start\s+msedge|https?:\/\/)/i.test(cmd)) {
        return { icon: "browser", label: "Abriendo navegador..." };
      }
      return { icon: "terminal", label: "Ejecutando PowerShell..." };
    }
    if (act === "pulse") {
      const lbl = String(args?.task_label || "");
      const specific = detectBySignalText(lbl, isRemote);
      if (specific) return { icon: specific.icon, label: lbl || specific.label };
      return { icon: baseIcon, label: lbl || "Controlando escritorio..." };
    }
    if (act.startsWith("video.")) {
      const u = String(args?.url || args?.source || "");
      const yt = /youtube\.com|youtu\.be|yt-dlp/i.test(u);
      if (act === "video.download") return { icon: yt ? "youtube" : "camera_live", label: yt ? "Descargando de YouTube..." : "Descargando video..." };
      if (act === "video.info") return { icon: yt ? "youtube" : "camera_live", label: yt ? "Leyendo info de YouTube..." : "Leyendo info de video..." };
      if (act === "video.subtitles") return { icon: yt ? "youtube" : "camera_live", label: "Extrayendo subtítulos..." };
      return { icon: "camera_live", label: "Produciendo video..." };
    }
    if (act.startsWith("files.")) {
      const p = String(args?.path || "");
      const specific = detectBySignalText(p, isRemote);
      if (specific) return specific;
      const isDoc = DOC_EXT_RE.test(p);
      const isEdit = act === "files.patch" || act === "files.multiPatch" || act === "files.applyAndCheck" || act === "files.findAndReplaceBatch" || act === "files.editLines" || act === "files.insertLines" || act === "files.deleteLines" || act === "files.write";
      if (isDoc) {
        return { icon: "docs", label: isEdit ? "Editando documento..." : "Leyendo documento..." };
      }
      const opLabel =
        isEdit ? "Editando código..."
        : act === "files.grep" ? "Buscando en código..."
        : act === "files.list" ? "Listando carpeta..."
        : act === "files.exists" ? "Comprobando archivo..."
        : "Leyendo código...";
      return { icon: "pencil", label: opLabel };
    }
    if (act.startsWith("blender.")) {
      return { icon: "blender_3d", label: act === "blender.hdBuild" ? "Construyendo modelo 3D HD..." : `Blender (${act.slice(8)})...` };
    }
    if (act.startsWith("debug.")) {
      return { icon: "search", label: "Diagnosticando trazas..." };
    }
    if (act === "help" || act === "snippets") {
      return { icon: act === "help" ? "search" : "settings", label: act === "help" ? "Buscando acciones..." : "Ejecutando snippet..." };
    }
  }

  if (k === "browser") {
    const url = String(args?.url || args?.expr || args?.selector || "");
    if (act === "screenshot") return { icon: "camera", label: "Captura de Chrome..." };
    const specific = detectBySignalText(url, isRemote);
    if (specific) return specific;
    return { icon: "browser", label: `Chrome (${act})...` };
  }

  if (k === "desktop") {
    if (act === "understand") return { icon: "vision", label: "Comprendiendo Windows..." };
    if (act === "hud") return { icon: "settings", label: "Configurando Pulse X..." };
    if (act === "watch") return { icon: "camera_live", label: "Capturando en vivo..." };
    if (act === "captureScreen") return { icon: "camera", label: "Tomando captura..." };
    if (act === "viewImage" || act === "inspectImage") return { icon: "vision", label: "Revisando imagen..." };
    if (act === "record") return { icon: "rec", label: "Grabando acciones..." };
    if (act === "ocr" || act === "scanRegions") return { icon: "vision", label: act === "scanRegions" ? "Analizando regiones..." : "Leyendo pantalla..." };
    if (act === "findTarget") return { icon: "compass", label: "Buscando coordenadas..." };
    if (act === "typeInstant" || act === "sendKeys") {
      if (args?.mode === "game") return { icon: "game", label: "Controlando juego..." };
      return { icon: "terminal", label: "Usando teclado..." };
    }
    if (act === "mouse") {
      const mOp = String(args?.op || "");
      if (mOp === "cursor_position") return { icon: "compass", label: "Revisando coordenadas..." };
      if (args?.mode === "game" || mOp === "camera_rotate" || mOp === "mouse_move_relative") {
        return { icon: "game", label: "Controlando juego..." };
      }
      return { icon: "terminal", label: "Controlando mouse..." };
    }
    if (act === "keys") {
      if (args?.mode === "game") return { icon: "game", label: "Manteniendo tecla..." };
      return { icon: "terminal", label: "Usando teclado..." };
    }
    if (act === "see") {
      const win = String(args?.window_title || args?.window || "");
      const specific = detectBySignalText(win, isRemote);
      if (specific) return specific;
      return { icon: "vision", label: "Inspeccionando pantalla..." };
    }
    if (act === "pastePrompt") {
      const win = String(args?.window || args?.window_title || "");
      const isAg = /antigravity/i.test(win);
      return { icon: isAg && !isRemote ? "antigravity" : "message", label: "Escribiendo en el chat..." };
    }
    const win = String(args?.window_title || args?.window || args?.exe || "");
    const specific = detectBySignalText(win, isRemote);
    if (specific) return specific;
    return { icon: baseIcon, label: `Escritorio (${act})...` };
  }

  if (k === "jobs") {
    return { icon: "swarm", label: act === "start" ? "Iniciando job..." : `Job (${act})...` };
  }

  if (k === "plugin") {
    const specific = detectBySignalText(`${dom} ${act}`, isRemote);
    if (specific) return specific;
    return { icon: "tool", label: `Plugin ${dom}.${act}` };
  }

  // zulvako.<Domain>.<action>
  const combined = [dom, act, args?.path, args?.url, args?.command, args?.window_title, args?.what]
    .filter(Boolean)
    .join(" ");
  const specific = detectBySignalText(combined, isRemote);
  if (specific) return specific;

  if (dom === "Terminal") return { icon: "terminal", label: "Ejecutando terminal..." };
  if (dom === "Blender") return { icon: "blender_3d", label: `Blender (${act})...` };
  if (dom === "RobloxStudio") return { icon: "roblox", label: `Roblox (${act})...` };
  if (dom === "System") return /security|vault|policy/i.test(act) ? { icon: "security_shield", label: `Seguridad (${act})...` } : { icon: "system", label: `Sistema (${act})...` };
  if (dom === "Guide") return { icon: "search", label: `Guía (${act})...` };
  if (dom === "Web") return { icon: "browser", label: `Navegando (${act})...` };
  if (dom === "Video") return /music|sfx|audio|mix/i.test(act) ? { icon: "audio_music", label: `Audio (${act})...` } : { icon: "video", label: `Video (${act})...` };
  if (dom === "Workspace") {
    if (args?.what === "understand" || args?.what === "semantic") return { icon: "vision", label: "Comprendiendo Windows..." };
    if (args?.what === "ocr" || /ocr/i.test(act)) return { icon: "vision", label: "Leyendo pantalla..." };
    if (args?.what === "capture" || args?.what === "screenshot") return { icon: "camera", label: "Tomando captura..." };
    if (act === "pulse_record") return { icon: "rec", label: "Grabando acciones..." };
    if (act.startsWith("pulse_")) return { icon: baseIcon, label: "Controlando escritorio..." };
    return { icon: "docs", label: `Archivos (${act})...` };
  }
  return { icon: "tool", label: `${dom}.${act}` };
}
