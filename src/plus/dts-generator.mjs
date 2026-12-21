/**
 * ZULVAKO v7.1 — COMPACT TYPESCRIPT (.d.ts) SIGNATURE GENERATOR & TOKENIZED SEARCH ENGINE
 * - Tokenized keyword + prefix + ES/EN synonym search across all ~596 actions, helpers, and recipes.
 * - Generates minimal, token-efficient TypeScript interfaces for `search` and `describe`,
 *   with `include_dts: true` (default) and `max_chars` cap (default 3500).
 */

import { SIMPLE_ACTIONS } from "./simple-actions.mjs";
import { PULSE_X_ACTIONS } from "./pulse-x-domain.mjs";
import { SYNONYM_GROUPS, RUNTIME_HELPERS } from "./dts-synonyms.mjs";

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

  if (spec.isPlugin && plusKernel.plugins?.has(domainName)) {
    const plug = plusKernel.plugins.get(domainName);
    const act = plug.actions[actionName];
    if (act) {
      return {
        description: act.description || "",
        aliases: [],
        tags: ["plugin", domainName.toLowerCase()],
      };
    }
  }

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
  if (domainName === "Terminal" && actionName === "git_inspect") return 'await zulvako.Terminal.git_inspect({ repo_path: "." })';
  if (domainName === "Workspace" && actionName === "pulse_run") return 'await pulse([{ verb: "attach", window_title: "Bloc" }, { verb: "read" }])';
  if (domainName === "Workspace" && actionName === "pulse_see") return 'await desktop.windows()';
  if (domainName === "Workspace" && actionName === "pulse_record") return 'await desktop.record({ op: "start" })';
  if (domainName === "Video" && actionName === "direct_video") return 'await video.direct({ style: "editorial-explainer", preview: true, scenes: [...] })';
  if (domainName === "Video" && actionName === "video_run") return 'await video.run("return await video.direct(...)")';
  if (domainName === "System" && actionName === "get_telemetry") return 'await zulvako.System.get_telemetry({})';
  if (actionName.startsWith(`${domainName}.`)) {
    const inner = actionName.slice(domainName.length + 1);
    const innerAccess = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(inner) ? `.${inner}` : `[${JSON.stringify(inner)}]`;
    return `await zulvako.${domainName}${innerAccess}({})`;
  }
  const access = /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(actionName) ? `.${actionName}` : `[${JSON.stringify(actionName)}]`;
  return `await zulvako.${domainName}${access}({})`;
}

export function buildActionDtsLine(plusKernel, domainName, actionName) {
  const spec = plusKernel.domains.get(domainName);
  if (!spec) return null;

  if (spec.isPlugin && plusKernel.plugins?.has(domainName)) {
    const plug = plusKernel.plugins.get(domainName);
    const act = plug.actions[actionName];
    if (act) {
      const entries = Object.entries(act.params || {});
      const fields = entries.map(([k, pDef]) => {
        const t = typeof pDef === "object" && pDef ? (pDef.type || "unknown") : "unknown";
        const opt = typeof pDef === "object" && pDef?.required ? "" : "?";
        return `${k}${opt}: ${t}`;
      });
      const sig = fields.length > 0 ? `args: { ${fields.join("; ")} }` : "args?: Record<string, unknown>";
      return `/** [plugin:${plug.name}@${plug.version} ${act.risk}] ${act.description.slice(0, 110)} */\n${safeIdent(actionName)}(${sig}): Promise<Envelope>;`;
    }
  }

  if (domainName === "Workspace" && PULSE_X_ACTIONS[actionName]) {
    const sigMap = {
      pulse_run: "(args: { code?: string; steps?: Array<{ verb?: 'launch'|'attach'|'find'|'click'|'click_text'|'double_click'|'right_click'|'fill'|'type'|'paste_prompt'|'hotkey'|'scroll'|'wait_until'|'assert'|'read'|'close'; [k: string]: unknown }>; window_title?: string; hwnd?: number; hud?: boolean; capture_at_end?: boolean; screenshot_on_fail?: boolean; timeout_ms?: number }) => Promise<PulseRunResult>",
      pulse_see: "(args?: { what?: 'windows'|'snapshot'|'text'|'ocr'|'capture'|'scene_map'|'find_color_blobs'|'capture_diff'|'all'; fallback_map?: boolean; window_title?: string; hwnd?: number; monitor?: 'primary'|'virtual'|'window'|number; monitor_index?: number; compact?: boolean; query?: string; format?: 'png'|'jpeg'; max_width?: number; quality?: number }) => Promise<Envelope>",
      pulse_act: "(args: { do?: 'click'|'click_text'|'double_click'|'right_click'|'type'|'fill'|'paste_prompt'|'hotkey'|'scroll'|'wait'|'launch'|'close'; ref?: string; target?: string; x?: number; y?: number; text?: string; keys?: string|string[]; window_title?: string; hwnd?: number; submit?: boolean; submit_key?: 'enter'|'ctrl_enter'; restore_clipboard?: boolean; hud?: boolean }) => Promise<Envelope>",
      pulse_record: "(args?: { op?: 'start'|'stop'|'status'; include_hotkeys?: boolean; redact_passwords?: boolean; max_duration_sec?: number }) => Promise<Envelope>",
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

  if (domainName === "Guide" && actionName === "plugins") {
    return `/** Administra plugins ESM de usuario (list, reload en caliente, scaffold). */\nplugins(args?: { op?: 'list'|'reload'|'scaffold'; name?: string; target_dir?: string; overwrite?: boolean }): Promise<Envelope>;`;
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
  if (plusKernel._cachedSearchIndex && plusKernel._cachedSearchIndex.entries) {
    return plusKernel._cachedSearchIndex;
  }
  const entries = [];
  const tokenIndex = new Map();

  const indexToken = (tok, idx) => {
    let list = tokenIndex.get(tok);
    if (!list) {
      list = [idx];
      tokenIndex.set(tok, list);
    } else if (list[list.length - 1] !== idx) {
      list.push(idx);
    }
  };

  const pushEntry = (entry) => {
    const idx = entries.length;
    entry.actNorm = normalizeText(entry.action);
    entry.fullNorm = normalizeText(`${entry.domain}.${entry.action}`);
    entry.domLow = normalizeText(entry.domain);
    entry.actLow = entry.actNorm;
    entry.nameTokenArr = [...entry.nameTokens];
    entry.bodyTokenArr = [...entry.bodyTokens];
    entries.push(entry);
    for (const tok of entry.nameTokenArr) indexToken(tok, idx);
    for (const tok of entry.bodyTokenArr) indexToken(tok, idx);
  };

  for (const helper of RUNTIME_HELPERS) {
    pushEntry({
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
      pushEntry({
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

  const compiled = { entries, tokenIndex };
  plusKernel._cachedSearchIndex = compiled;
  return compiled;
}

function collectCandidateIndices(compiled, rawNorm, tokens, expanded) {
  if (!rawNorm) return null; // scan all when empty query
  const candidates = new Set();
  for (const tok of tokens) {
    const exact = compiled.tokenIndex.get(tok);
    if (exact) {
      for (let i = 0; i < exact.length; i++) candidates.add(exact[i]);
    }
  }
  for (const syn of expanded) {
    const exact = compiled.tokenIndex.get(syn);
    if (exact) {
      for (let i = 0; i < exact.length; i++) candidates.add(exact[i]);
    }
  }
  // If few exact hits (e.g. partial prefix query), fall back to full scan
  return candidates.size >= 3 ? candidates : null;
}

function scoreEntry(entry, rawNorm, tokens, expanded, flags) {
  if (!rawNorm) return entry.kind === "helper" ? 20 : entry.kind === "simple" ? 15 : 5;

  let score = 0;
  const actNorm = entry.actNorm;
  const fullNorm = entry.fullNorm;

  if (actNorm === rawNorm || fullNorm === rawNorm) score += 120;
  else if (actNorm.includes(rawNorm) || fullNorm.includes(rawNorm)) score += 70;
  else if (entry.searchName.includes(rawNorm)) score += 55;
  else if (entry.searchBody.includes(rawNorm)) score += 30;

  let directTokenHits = 0;
  for (const tok of tokens) {
    if (entry.nameTokens.has(tok)) {
      score += 36;
      directTokenHits++;
    } else if (entry.nameTokenArr.some((nt) => nt.startsWith(tok) || (tok.length >= 4 && nt.includes(tok)))) {
      score += 24;
      directTokenHits++;
    } else if (entry.bodyTokens.has(tok)) {
      score += 18;
      directTokenHits++;
    } else if (entry.bodyTokenArr.some((bt) => bt.startsWith(tok))) {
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
    if (entry.kind === "helper") score += 12;
    else if (entry.kind === "simple") score += 10;

    const actLow = entry.actLow;
    const domLow = entry.domLow;

    if ((actLow.includes("cache_clear") || actLow.includes("cache_stats")) && !flags.wantsCache) score -= 34;
    if (actLow.startsWith("pulse_") && !flags.wantsPulse) score -= 32;
    if (actLow.includes("pdf_merge") && !flags.wantsPdf) score -= 40;
    if ((actLow.includes("voice_synthesize") || actLow.includes("build_tiktok_short")) && !flags.wantsVoiceOrTiktok) score -= 40;
    if (domLow === "robloxstudio" && !flags.wantsRoblox) score -= 35;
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
  const maxChars = Math.max(400, Math.min(Number(opts.max_chars) || 12000, 24000));

  const flags = {
    wantsCache: rawNorm.includes("cache"),
    wantsPulse: rawNorm.includes("pulse") || rawNorm.includes("pantalla") || rawNorm.includes("click") || rawNorm.includes("screen"),
    wantsPdf: rawNorm.includes("pdf"),
    wantsRoblox: rawNorm.includes("roblox") || rawNorm.includes("luau") || rawNorm.includes("studio"),
    wantsVoiceOrTiktok: rawNorm.includes("voz") || rawNorm.includes("voice") || rawNorm.includes("tts") || rawNorm.includes("tiktok") || rawNorm.includes("short"),
  };

  const compiled = buildSearchIndex(plusKernel);
  const candidateIdxs = collectCandidateIndices(compiled, rawNorm, tokens, expanded);
  const scored = [];
  if (candidateIdxs) {
    for (const idx of candidateIdxs) {
      const entry = compiled.entries[idx];
      const score = scoreEntry(entry, rawNorm, tokens, expanded, flags);
      if (score > 0) scored.push({ entry, score });
    }
  } else {
    for (const entry of compiled.entries) {
      const score = scoreEntry(entry, rawNorm, tokens, expanded, flags);
      if (score > 0) scored.push({ entry, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.entry.domain.localeCompare(b.entry.domain) || a.entry.action.localeCompare(b.entry.action));

  const top = scored.slice(0, cap);
  const matches = top.map(({ entry, score }) => ({
    domain: entry.domain,
    action: entry.action,
    call: entry.action.startsWith(`${entry.domain}.`) ? `zulvako.${entry.action}` : `${entry.domain}.${entry.action}`,
    kind: entry.kind,
    score,
    description: entry.description,
    example: entry.example,
  }));

  let dts = "";
  let dtsTruncated = false;
  if (includeDts) {
    const lines = ["// Runtime execute(): sh(), pulse(), desktop.*, video.*, files.*, help(), snippets.*, debug.*, zulvako.<Domain>.<action>(args)"];
    let chars = lines[0].length;
    const dtsCap = opts.dts_limit ? Number(opts.dts_limit) : (maxChars <= 3600 ? 4 : 8);
    for (const { entry } of top.slice(0, dtsCap)) {
      const sig = entry.staticDts || buildActionDtsLine(plusKernel, entry.domain, entry.action);
      if (!sig) continue;
      const compactSig = sig.replace(/\n/g, " ");
      const displayName = entry.action.startsWith(`${entry.domain}.`)
        ? entry.action
        : `${entry.domain}.${entry.action}`;
      const block = `// ${displayName}  Ex: ${entry.example}\n${compactSig}`;
      if (chars + block.length + 1 > maxChars && lines.length > 1) {
        if (block.length > maxChars * 0.45 && lines.length >= 3) {
          continue;
        }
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
    total_indexed: compiled.entries.length,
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
          `declare namespace zulvako.${spec.name} {`,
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
        ? `declare namespace zulvako.${domName} {\n  ${line.replace(/\n/g, "\n  ")}\n}`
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

  // 0. User plugin explicit required params
  if (spec.isPlugin && plusKernel.plugins?.has(domainName)) {
    const act = plusKernel.plugins.get(domainName).actions[actionName];
    if (act && act.params && typeof act.params === "object") {
      const missing = [];
      for (const [k, pDef] of Object.entries(act.params)) {
        if (typeof pDef === "object" && pDef?.required && (obj[k] === undefined || obj[k] === "")) {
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
    }
    return { ok: true };
  }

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
