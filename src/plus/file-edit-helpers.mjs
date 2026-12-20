/**
 * ZALVRYX PLUS — SURGICAL FILE EDITING, STRUCTURAL READING & SEARCH HELPERS (v9.6.1)
 * Provides line-range reading with optimistic hash, project tree, structural outline,
 * readSymbol, exact patch with closest-match hints, atomic multiPatch, undoLast,
 * syntax validation, and .gitignore-aware recursive grep — enforcing validateSafePath.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateSafePath } from "../../host/src/security/guards.mjs";

const SKIP_DIRS = new Set([
  "node_modules", ".git", "bin", "obj", "artifacts", "dist", "build", ".next", "__pycache__",
]);
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const MAX_UNDO_ENTRIES = 20;

function getUndoDir() {
  const base = process.env.LOCALAPPDATA || os.tmpdir();
  const dir = path.join(base, "ZalvryxHost", "undo");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getUndoIndexPath() {
  return path.join(getUndoDir(), "index.json");
}

function readUndoIndex() {
  try {
    const p = getUndoIndexPath();
    if (!fs.existsSync(p)) return [];
    const parsed = JSON.parse(fs.readFileSync(p, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeUndoIndex(entries) {
  try {
    fs.writeFileSync(getUndoIndexPath(), JSON.stringify(entries.slice(-MAX_UNDO_ENTRIES), null, 2), "utf8");
  } catch {
    // Non-fatal undo log error
  }
}

function saveUndoSnapshot(filePath, origBuf) {
  try {
    const id = `${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const snapPath = path.join(getUndoDir(), `${id}.bak`);
    fs.writeFileSync(snapPath, origBuf);
    const list = readUndoIndex();
    list.push({ id, path: filePath, snapPath, at: new Date().toISOString(), bytes: origBuf.length });
    while (list.length > MAX_UNDO_ENTRIES) {
      const removed = list.shift();
      try { if (removed?.snapPath && fs.existsSync(removed.snapPath)) fs.unlinkSync(removed.snapPath); } catch {}
    }
    writeUndoIndex(list);
    return id;
  } catch {
    return null;
  }
}

export function undoLastEdit(params = {}) {
  const targetPath = params.path ? resolveCheckedPath(params.path) : null;
  const list = readUndoIndex();
  if (list.length === 0) return { ok: false, error: "No hay cambios previos en el historial undo." };

  let idx = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    if (!targetPath || path.resolve(list[i].path).toLowerCase() === path.resolve(targetPath).toLowerCase()) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return { ok: false, error: `No hay snapshot previo para: ${targetPath}` };

  const entry = list[idx];
  if (!entry.snapPath || !fs.existsSync(entry.snapPath)) {
    list.splice(idx, 1);
    writeUndoIndex(list);
    return { ok: false, error: "El archivo de snapshot ya no existe." };
  }
  const safePath = validateSafePath(entry.path);
  const restored = fs.readFileSync(entry.snapPath);
  fs.writeFileSync(safePath, restored);
  try { fs.unlinkSync(entry.snapPath); } catch {}
  list.splice(idx, 1);
  writeUndoIndex(list);
  return {
    ok: true,
    restored_path: safePath,
    hash_short: sha256Short(restored),
    bytes: restored.length,
    snapshot_at: entry.at,
    remaining_undo: list.length,
  };
}

function resolveCheckedPath(inputPath) {
  const raw = String(inputPath || "").trim();
  if (!raw) throw new Error("Falta el parametro 'path'.");
  return validateSafePath(raw);
}

export function sha256Short(bufOrText) {
  return crypto.createHash("sha256").update(bufOrText).digest("hex").slice(0, 12);
}

function readFileMeta(filePath) {
  const buf = fs.readFileSync(filePath);
  const bom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
  const text = buf.subarray(bom ? 3 : 0).toString("utf8");
  const usesCrlf = text.includes("\r\n");
  return {
    buf,
    bom,
    text,
    norm: text.replace(/\r\n/g, "\n"),
    eol: usesCrlf ? "CRLF" : "LF",
    usesCrlf,
    encoding: "utf8",
    hash_short: sha256Short(buf),
  };
}

function encodeFileMeta(normText, meta) {
  const body = meta.usesCrlf ? normText.replace(/\n/g, "\r\n") : normText;
  const bodyBuf = Buffer.from(body, "utf8");
  return meta.bom ? Buffer.concat([UTF8_BOM, bodyBuf]) : bodyBuf;
}

function buildCompactDiff(origNorm, nextNorm, maxLines = 120) {
  const a = origNorm.split("\n");
  const b = nextNorm.split("\n");
  const out = [];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen && out.length < maxLines; i++) {
    if (a[i] !== b[i]) {
      if (a[i] !== undefined) out.push(`-${i + 1}: ${a[i]}`);
      if (b[i] !== undefined) out.push(`+${i + 1}: ${b[i]}`);
    }
  }
  return out.join("\n");
}

function loadGitignorePatterns(rootDir) {
  const patterns = [];
  try {
    const gi = path.join(rootDir, ".gitignore");
    if (!fs.existsSync(gi)) return patterns;
    const raw = fs.readFileSync(gi, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#") || t.startsWith("!")) continue;
      const clean = t.replace(/\/+$/, "");
      if (!clean) continue;
      const esc = clean.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
      patterns.push(new RegExp(`(?:^|/)${esc}(?:$|/)`, "i"));
    }
  } catch {
    // Ignore malformed .gitignore
  }
  return patterns;
}

function isIgnored(relPosix, patterns) {
  for (const re of patterns) {
    if (re.test(relPosix)) return true;
  }
  return false;
}

export function readFileLines(params = {}) {
  const filePath = resolveCheckedPath(params.path || params.file_path || params.file);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, error: `Archivo no encontrado: ${filePath}` };
  }
  const meta = readFileMeta(filePath);
  const allLines = meta.norm.split("\n");
  const total = allLines.length;
  const start = Math.max(1, Number(params.start_line ?? params.start ?? 1) || 1);
  const defaultEnd = Math.min(total, start + 199);
  const end = Math.min(total, Math.max(start, Number(params.end_line ?? params.end ?? defaultEnd) || defaultEnd));
  const slice = allLines.slice(start - 1, end);
  const numbered = slice.map((ln, idx) => `${start + idx}: ${ln}`).join("\n");
  const fmt = String(params.format || (params.verbose ? "all" : "numbered")).toLowerCase();
  const base = {
    ok: true,
    path: filePath,
    eol: meta.eol,
    encoding: meta.encoding,
    bom: meta.bom,
    hash_short: meta.hash_short,
    total_lines: total,
    start_line: start,
    end_line: end,
  };
  if (fmt === "all") {
    return { ...base, lines: slice, lines_indexed: slice.map((text, idx) => ({ n: start + idx, text })), content: slice.join("\n"), numbered_text: numbered };
  }
  if (fmt === "lines") return { ...base, lines: slice };
  if (fmt === "lines_indexed") return { ...base, lines_indexed: slice.map((text, idx) => ({ n: start + idx, text })) };
  if (fmt === "content") return { ...base, content: slice.join("\n") };
  return { ...base, numbered_text: numbered };
}

export function fileTree(params = {}) {
  const rootDir = resolveCheckedPath(params.path || params.dir || ".");
  if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    return { ok: false, error: `Directorio no encontrado: ${rootDir}` };
  }
  const maxDepth = Math.min(Math.max(Number(params.depth ?? 3) || 3, 1), 8);
  const includeSizes = Boolean(params.include_sizes ?? params.includeSizes ?? false);
  const extraIgnore = Array.isArray(params.ignore) ? params.ignore.map((s) => String(s)) : [];
  const giPatterns = [
    ...loadGitignorePatterns(rootDir),
    ...extraIgnore.map((s) => new RegExp(`(?:^|/)${s.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}(?:$|/)`, "i")),
  ];
  const lines = [];
  let totalEntries = 0;
  let truncated = false;
  const MAX_ENTRIES = 350;

  function walk(dir, depth, prefix) {
    if (truncated || depth > maxDepth) return;
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    } catch { return; }

    for (const ent of ents) {
      if (totalEntries >= MAX_ENTRIES) { truncated = true; return; }
      const full = path.join(dir, ent.name);
      const rel = path.relative(rootDir, full).replace(/\\/g, "/");
      if (ent.isDirectory() && SKIP_DIRS.has(ent.name)) continue;
      if (isIgnored(rel, giPatterns)) continue;
      totalEntries++;
      if (ent.isDirectory()) {
        lines.push(`${prefix}${ent.name}/`);
        walk(full, depth + 1, `${prefix}  `);
      } else {
        let sizeSuffix = "";
        if (includeSizes) {
          try { sizeSuffix = ` (${fs.statSync(full).size}B)`; } catch {}
        }
        lines.push(`${prefix}${ent.name}${sizeSuffix}`);
      }
    }
  }

  walk(rootDir, 1, "");
  return {
    ok: true,
    root: rootDir,
    depth: maxDepth,
    total_entries: totalEntries,
    truncated,
    tree: lines.join("\n"),
  };
}

function estimateBlockEnd(lines, startIdx, lang) {
  if (lang === "python") {
    const baseIndent = (lines[startIdx].match(/^\s*/) || [""])[0].length;
    for (let i = startIdx + 1; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t || t.startsWith("#")) continue;
      const ind = (lines[i].match(/^\s*/) || [""])[0].length;
      if (ind <= baseIndent) return i;
    }
    return lines.length;
  }
  if (lang === "lua") {
    let depth = 1;
    for (let i = startIdx + 1; i < lines.length; i++) {
      const s = lines[i].replace(/--.*$/, "");
      if (/\b(?:function|if|for|while|repeat)\b/.test(s)) depth++;
      if (/\b(?:end|until)\b/.test(s)) depth--;
      if (depth <= 0) return i + 1;
    }
    return lines.length;
  }
  // Brace-based languages (JS/TS/C#)
  let braces = 0;
  let seenOpen = false;
  for (let i = startIdx; i < lines.length; i++) {
    const s = lines[i].replace(/\/\/.*$/, "").replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "");
    for (const ch of s) {
      if (ch === "{") { braces++; seenOpen = true; }
      else if (ch === "}") { braces--; }
    }
    if (seenOpen && braces <= 0) return i + 1;
  }
  return Math.min(lines.length, startIdx + 1);
}

export function fileOutline(params = {}) {
  const filePath = resolveCheckedPath(params.path || params.file_path || params.file);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, error: `Archivo no encontrado: ${filePath}` };
  }
  const meta = readFileMeta(filePath);
  const lines = meta.norm.split("\n");
  const ext = path.extname(filePath).toLowerCase();
  const symbols = [];
  const imports = [];

  if (ext === ".json") {
    try {
      const obj = JSON.parse(meta.text);
      const keys = obj && typeof obj === "object" && !Array.isArray(obj) ? Object.keys(obj) : [];
      return {
        ok: true,
        path: filePath,
        language: "json",
        heuristic: false,
        hash_short: meta.hash_short,
        total_lines: lines.length,
        keys,
        symbols: keys.map((k) => ({ kind: "key", name: k, start_line: 1, end_line: 1 })),
        imports: [],
      };
    } catch (e) {
      return { ok: false, error: `JSON inválido: ${e?.message || e}` };
    }
  }

  let lang = "js";
  if (ext === ".py") lang = "python";
  else if (ext === ".cs") lang = "csharp";
  else if (ext === ".lua" || ext === ".luau") lang = "lua";

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const t = ln.trim();
    if (!t || t.startsWith("//") || t.startsWith("#") || t.startsWith("--")) continue;

    if (lang === "js") {
      if (/^import\b/.test(t)) { imports.push({ line: i + 1, text: t.slice(0, 120) }); continue; }
      let m = t.match(/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/);
      if (m) {
        symbols.push({ kind: "function", name: m[1], start_line: i + 1, end_line: estimateBlockEnd(lines, i, "js") });
        continue;
      }
      m = t.match(/^(?:export\s+(?:default\s+)?)?class\s+([A-Za-z0-9_$]+)/);
      if (m) {
        symbols.push({ kind: "class", name: m[1], start_line: i + 1, end_line: estimateBlockEnd(lines, i, "js") });
        continue;
      }
      m = t.match(/^(?:export\s+)?const\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/);
      if (m) {
        symbols.push({ kind: "arrow", name: m[1], start_line: i + 1, end_line: estimateBlockEnd(lines, i, "js") });
        continue;
      }
    } else if (lang === "python") {
      if (/^(?:import|from)\s+/.test(t)) { imports.push({ line: i + 1, text: t.slice(0, 120) }); continue; }
      let m = t.match(/^(?:async\s+)?def\s+([A-Za-z0-9_]+)/);
      if (m) { symbols.push({ kind: "function", name: m[1], start_line: i + 1, end_line: estimateBlockEnd(lines, i, "python") }); continue; }
      m = t.match(/^class\s+([A-Za-z0-9_]+)/);
      if (m) { symbols.push({ kind: "class", name: m[1], start_line: i + 1, end_line: estimateBlockEnd(lines, i, "python") }); continue; }
    } else if (lang === "csharp") {
      if (/^using\s+/.test(t)) { imports.push({ line: i + 1, text: t.slice(0, 120) }); continue; }
      let m = t.match(/(?:public|private|internal|protected|static|sealed|abstract|\s)+class\s+([A-Za-z0-9_]+)/);
      if (m) { symbols.push({ kind: "class", name: m[1], start_line: i + 1, end_line: estimateBlockEnd(lines, i, "csharp") }); continue; }
      m = t.match(/^(?:public|private|internal|protected)\s+(?:static\s+)?(?:async\s+)?[\w<>[\]?,\s]+\s+([A-Za-z0-9_]+)\s*\(/);
      if (m && !["if", "for", "while", "switch", "catch"].includes(m[1])) {
        symbols.push({ kind: "method", name: m[1], start_line: i + 1, end_line: estimateBlockEnd(lines, i, "csharp") });
      }
    } else if (lang === "lua") {
      const m = t.match(/^(?:local\s+)?function\s+([A-Za-z0-9_.:]+)/);
      if (m) { symbols.push({ kind: "function", name: m[1], start_line: i + 1, end_line: estimateBlockEnd(lines, i, "lua") }); }
    }
  }

  return {
    ok: true,
    path: filePath,
    language: lang,
    heuristic: true,
    hash_short: meta.hash_short,
    total_lines: lines.length,
    imports,
    symbols,
  };
}

export function readFileSymbol(params = {}) {
  const filePath = resolveCheckedPath(params.path || params.file_path || params.file);
  const name = String(params.name || params.symbol || "").trim();
  const context = Math.min(Math.max(Number(params.context ?? 0) || 0, 0), 40);
  if (!name) return { ok: false, error: "Falta 'name' (nombre de función, clase o método)." };
  const outline = fileOutline({ path: filePath });
  if (!outline.ok) return outline;
  const hit = (outline.symbols || []).find((s) => s.name === name)
    || (outline.symbols || []).find((s) => s.name.toLowerCase() === name.toLowerCase());
  if (!hit) {
    return {
      ok: false,
      error: `Símbolo '${name}' no encontrado en ${path.basename(filePath)}.`,
      available: (outline.symbols || []).slice(0, 20).map((s) => s.name),
    };
  }
  const start = Math.max(1, hit.start_line - context);
  const end = Math.min(outline.total_lines, hit.end_line + context);
  const res = readFileLines({ path: filePath, start_line: start, end_line: end, format: "all" });
  return { ...res, symbol: hit };
}

function findClosestRegions(normOrig, normOld) {
  const targetLines = normOld.split("\n").map((l) => l.trim()).filter(Boolean);
  if (targetLines.length === 0) return [];
  const anchor = targetLines[0];
  const origLines = normOrig.split("\n");
  const scored = [];
  for (let i = 0; i < origLines.length; i++) {
    const tr = origLines[i].trim();
    if (!tr) continue;
    let score = 0;
    if (tr === anchor) score = 1.0;
    else if (tr.includes(anchor) || anchor.includes(tr)) score = 0.78;
    else {
      const aw = new Set(anchor.split(/[^a-z0-9_]+/i).filter(Boolean));
      const bw = tr.split(/[^a-z0-9_]+/i).filter(Boolean);
      const hits = bw.filter((w) => aw.has(w)).length;
      if (aw.size > 0 && hits > 0) score = hits / Math.max(aw.size, bw.length);
    }
    if (score >= 0.45) {
      scored.push({
        line: i + 1,
        score: Number(score.toFixed(2)),
        snippet: origLines.slice(i, Math.min(origLines.length, i + 3)).join("\n").slice(0, 200),
      });
    }
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, 3);
}

export function checkFilesSyntax(params = {}) {
  const rawPaths = Array.isArray(params.paths) ? params.paths : (params.path ? [params.path] : []);
  if (rawPaths.length === 0) return { ok: false, error: "Falta 'paths' (array de archivos)." };
  const results = [];
  for (const p of rawPaths) {
    const filePath = resolveCheckedPath(p);
    const ext = path.extname(filePath).toLowerCase();
    if (!fs.existsSync(filePath)) {
      results.push({ path: filePath, ok: false, error: "Archivo no encontrado." });
      continue;
    }
    try {
      if (ext === ".mjs" || ext === ".js" || ext === ".cjs") {
        execFileSync(process.execPath, ["--check", filePath], { stdio: "pipe", timeout: 10_000, windowsHide: true });
        results.push({ path: filePath, ok: true, checker: "node --check" });
      } else if (ext === ".json") {
        JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
        results.push({ path: filePath, ok: true, checker: "JSON.parse" });
      } else if (ext === ".py") {
        execFileSync("python", ["-m", "py_compile", filePath], { stdio: "pipe", timeout: 10_000, windowsHide: true });
        results.push({ path: filePath, ok: true, checker: "py_compile" });
      } else {
        results.push({ path: filePath, ok: true, checker: "skipped" });
      }
    } catch (e) {
      const stderr = String(e?.stderr || e?.message || e).trim().slice(0, 400);
      results.push({ path: filePath, ok: false, error: stderr });
    }
  }
  const allOk = results.every((r) => r.ok);
  return { ok: allOk, checked: results.length, results };
}

export function patchFileText(params = {}) {
  const filePath = resolveCheckedPath(params.path || params.file_path || params.file);
  const oldText = params.old_text ?? params.oldText ?? params.find;
  const newText = params.new_text ?? params.newText ?? params.replace;
  const replaceAll = Boolean(params.replace_all ?? params.replaceAll ?? false);
  const dryRun = Boolean(params.dry_run ?? params.dryRun ?? false);
  const expectedHash = params.expected_hash ?? params.expectedHash ?? null;
  const verifySyntax = Boolean(params.verify_syntax ?? params.verifySyntax ?? false);

  if (typeof oldText !== "string" || oldText.length === 0) {
    return { ok: false, error: "Falta 'old_text' (string no vacio)." };
  }
  if (typeof newText !== "string") {
    return { ok: false, error: "Falta 'new_text' (string)." };
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, error: `Archivo no encontrado: ${filePath}` };
  }

  const meta = readFileMeta(filePath);
  if (expectedHash && meta.hash_short !== String(expectedHash).trim()) {
    return {
      ok: false,
      code: "STALE_FILE",
      error: `Hash desactualizado: esperado '${expectedHash}', actual '${meta.hash_short}'.`,
      expected_hash: expectedHash,
      actual_hash: meta.hash_short,
      path: filePath,
    };
  }

  const normOld = oldText.replace(/\r\n/g, "\n");
  const normNew = newText.replace(/\r\n/g, "\n");
  const occurrences = meta.norm.split(normOld).length - 1;
  if (occurrences === 0) {
    const hints = findClosestRegions(meta.norm, normOld);
    const eolMismatch = oldText.includes("\r\n") !== meta.usesCrlf;
    return {
      ok: false,
      code: "PATCH_NOT_FOUND",
      error: "No se encontro 'old_text' en el archivo.",
      path: filePath,
      eol: meta.eol,
      eol_mismatch: eolMismatch,
      closest_regions: hints,
      hint: "Revisa indentación/espacios o usa files.readLines() en la línea sugerida.",
    };
  }
  if (occurrences > 1 && !replaceAll) {
    return {
      ok: false,
      code: "PATCH_AMBIGUOUS",
      error: `'old_text' aparece ${occurrences} veces; especifica mas contexto o usa replace_all: true.`,
      occurrences,
      path: filePath,
    };
  }

  const updatedNorm = replaceAll ? meta.norm.split(normOld).join(normNew) : meta.norm.replace(normOld, normNew);
  const finalBuf = encodeFileMeta(updatedNorm, meta);
  const diff = buildCompactDiff(meta.norm, updatedNorm);
  let syntaxCheck = null;

  if (!dryRun) {
    saveUndoSnapshot(filePath, meta.buf);
    fs.writeFileSync(filePath, finalBuf);
    if (verifySyntax) {
      syntaxCheck = checkFilesSyntax({ paths: [filePath] });
      if (!syntaxCheck.ok) {
        fs.writeFileSync(filePath, meta.buf);
        return {
          ok: false,
          code: "SYNTAX_CHECK_FAILED",
          error: "Validación de sintaxis falló; cambio revertido automáticamente.",
          path: filePath,
          syntax: syntaxCheck,
        };
      }
    }
  }

  return {
    ok: true,
    path: filePath,
    dry_run: dryRun,
    eol: meta.eol,
    bom: meta.bom,
    replacements: replaceAll ? occurrences : 1,
    lines_before: meta.norm.split("\n").length,
    lines_after: updatedNorm.split("\n").length,
    hash_short: sha256Short(finalBuf),
    diff_text: diff,
    ...(syntaxCheck ? { syntax: syntaxCheck } : {}),
  };
}

export function multiPatchFiles(params = {}) {
  const edits = Array.isArray(params.edits) ? params.edits : [];
  const dryRun = Boolean(params.dry_run ?? params.dryRun ?? false);
  const atomic = params.atomic !== false;
  const verifySyntax = Boolean(params.verify_syntax ?? params.verifySyntax ?? false);

  if (edits.length === 0) return { ok: false, error: "Falta 'edits' (array de parches)." };

  const backups = new Map(); // filePath -> original Buffer
  const results = [];
  const touched = [];

  const rollbackAll = () => {
    for (const [fp, buf] of backups.entries()) {
      try { fs.writeFileSync(fp, buf); } catch {}
    }
  };

  for (let i = 0; i < edits.length; i++) {
    const ed = edits[i] || {};
    let filePath;
    try {
      filePath = resolveCheckedPath(ed.path || ed.file_path || ed.file);
    } catch (e) {
      if (atomic && !dryRun) rollbackAll();
      return { ok: false, failed_index: i, error: e?.message || String(e), rolled_back: atomic && !dryRun, results };
    }
    if (!dryRun && !backups.has(filePath) && fs.existsSync(filePath)) {
      const origBuf = fs.readFileSync(filePath);
      backups.set(filePath, origBuf);
      saveUndoSnapshot(filePath, origBuf);
    }
    const r = patchFileText({ ...ed, dry_run: dryRun, verify_syntax: false });
    results.push({ index: i, ...r });
    if (!r.ok) {
      if (atomic && !dryRun) rollbackAll();
      return {
        ok: false,
        failed_index: i,
        error: `multiPatch falló en edit #${i}: ${r.error}`,
        rolled_back: atomic && !dryRun,
        results,
      };
    }
    if (!touched.includes(filePath)) touched.push(filePath);
  }

  let syntax = null;
  if (!dryRun && verifySyntax && touched.length > 0) {
    syntax = checkFilesSyntax({ paths: touched });
    if (!syntax.ok) {
      if (atomic) rollbackAll();
      return {
        ok: false,
        code: "SYNTAX_CHECK_FAILED",
        error: "Validación de sintaxis falló en multiPatch; todos los archivos revertidos.",
        rolled_back: atomic,
        syntax,
        results,
      };
    }
  }

  return {
    ok: true,
    dry_run: dryRun,
    atomic,
    files_touched: touched.length,
    edits_applied: results.length,
    results,
    ...(syntax ? { syntax } : {}),
  };
}

export function editFileLines(params = {}) {
  const filePath = resolveCheckedPath(params.path || params.file_path || params.file);
  const edits = Array.isArray(params.edits) ? params.edits : [];
  const dryRun = Boolean(params.dry_run ?? params.dryRun ?? false);
  const expectedHash = params.expected_hash ?? params.expectedHash ?? null;

  if (edits.length === 0) {
    return { ok: false, error: "Falta 'edits' (array de { start, end, content })." };
  }
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, error: `Archivo no encontrado: ${filePath}` };
  }

  const meta = readFileMeta(filePath);
  if (expectedHash && meta.hash_short !== String(expectedHash).trim()) {
    return { ok: false, code: "STALE_FILE", error: `Hash desactualizado: esperado '${expectedHash}', actual '${meta.hash_short}'.`, path: filePath };
  }
  const lines = meta.norm.split("\n");
  const linesBefore = lines.length;

  const normalized = edits.map((e, idx) => {
    const start = Number(e?.start ?? e?.start_line);
    const end = Number(e?.end ?? e?.end_line ?? start);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > linesBefore) {
      throw new Error(`Edit #${idx} fuera de rango (1..${linesBefore}): start=${start}, end=${end}`);
    }
    const content = String(e?.content ?? "");
    return { start, end, replacementLines: content === "" ? [] : content.replace(/\r\n/g, "\n").split("\n") };
  });

  normalized.sort((a, b) => b.start - a.start);
  for (let i = 1; i < normalized.length; i++) {
    if (normalized[i].end >= normalized[i - 1].start) {
      return { ok: false, error: "Los rangos en 'edits' se solapan." };
    }
  }

  for (const ed of normalized) {
    lines.splice(ed.start - 1, ed.end - ed.start + 1, ...ed.replacementLines);
  }

  const nextNorm = lines.join("\n");
  const finalBuf = encodeFileMeta(nextNorm, meta);
  if (!dryRun) {
    saveUndoSnapshot(filePath, meta.buf);
    fs.writeFileSync(filePath, finalBuf);
  }

  return {
    ok: true,
    path: filePath,
    dry_run: dryRun,
    edits_applied: normalized.length,
    lines_before: linesBefore,
    lines_after: lines.length,
    hash_short: sha256Short(finalBuf),
    diff_text: buildCompactDiff(meta.norm, nextNorm),
  };
}

export function grepFiles(params = {}) {
  const targetPath = resolveCheckedPath(params.path || params.dir || ".");
  const pattern = String(params.pattern || params.query || "").trim();
  if (!pattern) return { ok: false, error: "Falta 'pattern'." };

  const ignoreCase = params.ignore_case ?? params.ignoreCase ?? true;
  const literal = Boolean(params.literal ?? false);
  const filesOnly = Boolean(params.files_only ?? params.filesOnly ?? false);
  const countOnly = Boolean(params.count_only ?? params.countOnly ?? false);
  const contextLines = Math.min(Math.max(Number(params.context ?? 0) || 0, 0), 6);
  const maxMatches = Math.min(Math.max(Number(params.max_matches ?? params.maxMatches ?? 80) || 80, 1), 300);
  const extFilter = params.ext ? String(params.ext).toLowerCase().split(",").map((s) => s.trim()) : null;

  let regex;
  if (literal) {
    const escaped = pattern.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
    regex = new RegExp(escaped, ignoreCase ? "i" : "");
  } else {
    try {
      regex = new RegExp(pattern, ignoreCase ? "i" : "");
    } catch {
      const escaped = pattern.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
      regex = new RegExp(escaped, ignoreCase ? "i" : "");
    }
  }

  const stRoot = fs.existsSync(targetPath) ? fs.statSync(targetPath) : null;
  if (!stRoot) return { ok: false, error: `Ruta no encontrada: ${targetPath}` };
  const giPatterns = stRoot.isDirectory() ? loadGitignorePatterns(targetPath) : [];

  const matches = [];
  const fileSet = new Set();
  const counts = {};
  let totalMatches = 0;
  let truncated = false;

  function scanFile(fp) {
    if (truncated) return;
    if (extFilter) {
      const ext = path.extname(fp).toLowerCase();
      if (!extFilter.includes(ext)) return;
    }
    try {
      const st = fs.statSync(fp);
      if (st.size > 2 * 1024 * 1024) return;
      const content = fs.readFileSync(fp, "utf8");
      if (content.includes("\u0000")) return;
      const rel = (path.relative(targetPath, fp) || path.basename(fp)).replace(/\\/g, "/");
      const lines = content.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const m = regex.exec(lines[i]);
        if (m) {
          totalMatches++;
          fileSet.add(rel);
          counts[rel] = (counts[rel] || 0) + 1;
          if (!filesOnly && !countOnly) {
            const entry = {
              file: rel,
              line: i + 1,
              col: m.index + 1,
              text: lines[i].slice(0, 220),
            };
            if (contextLines > 0) {
              entry.before = lines.slice(Math.max(0, i - contextLines), i).map((s) => s.slice(0, 180));
              entry.after = lines.slice(i + 1, Math.min(lines.length, i + 1 + contextLines)).map((s) => s.slice(0, 180));
            }
            matches.push(entry);
            if (matches.length >= maxMatches) { truncated = true; return; }
          }
        }
      }
    } catch {
      // ignore unreadable files
    }
  }

  function walk(dir, depth = 0) {
    if (truncated || depth > 12) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (truncated) return;
      const full = path.join(dir, ent.name);
      const rel = path.relative(targetPath, full).replace(/\\/g, "/");
      if (ent.isDirectory()) {
        if (SKIP_DIRS.has(ent.name) || isIgnored(rel, giPatterns)) continue;
        walk(full, depth + 1);
      } else if (ent.isFile() && !isIgnored(rel, giPatterns)) {
        scanFile(full);
      }
    }
  }

  if (stRoot.isFile()) scanFile(targetPath);
  else walk(targetPath, 0);

  if (filesOnly) return { ok: true, root: targetPath, pattern, total_matches: totalMatches, files: [...fileSet] };
  if (countOnly) return { ok: true, root: targetPath, pattern, total_matches: totalMatches, counts };
  return { ok: true, root: targetPath, pattern, total_matches: matches.length, truncated, matches };
}

export function insertFileLines(params = {}) {
  const filePath = resolveCheckedPath(params.path || params.file_path || params.file);
  const content = params.content ?? params.text;
  const dryRun = Boolean(params.dry_run ?? params.dryRun ?? false);
  const expectedHash = params.expected_hash ?? params.expectedHash ?? null;
  if (typeof content !== "string") return { ok: false, error: "Falta 'content' (string)." };
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, error: `Archivo no encontrado: ${filePath}` };
  }

  const meta = readFileMeta(filePath);
  if (expectedHash && meta.hash_short !== String(expectedHash).trim()) {
    return { ok: false, code: "STALE_FILE", error: `Hash desactualizado: esperado '${expectedHash}', actual '${meta.hash_short}'.`, path: filePath };
  }
  const lines = meta.norm.split("\n");
  const linesBefore = lines.length;
  const line = Number(params.line ?? params.at ?? linesBefore + 1);
  if (!Number.isInteger(line) || line < 1 || line > linesBefore + 1) {
    return { ok: false, error: `Linea fuera de rango (1..${linesBefore + 1}): ${line}` };
  }

  const inserted = content === "" ? [""] : content.replace(/\r\n/g, "\n").split("\n");
  lines.splice(line - 1, 0, ...inserted);
  const nextNorm = lines.join("\n");
  const finalBuf = encodeFileMeta(nextNorm, meta);
  if (!dryRun) {
    saveUndoSnapshot(filePath, meta.buf);
    fs.writeFileSync(filePath, finalBuf);
  }

  const previewStart = Math.max(1, line - 2);
  const previewEnd = Math.min(lines.length, line + inserted.length + 1);
  const preview = lines.slice(previewStart - 1, previewEnd).map((ln, idx) => `${previewStart + idx}: ${ln}`).join("\n");

  return {
    ok: true,
    path: filePath,
    dry_run: dryRun,
    at_line: line,
    inserted_lines: inserted.length,
    lines_before: linesBefore,
    lines_after: lines.length,
    hash_short: sha256Short(finalBuf),
    diff_text: buildCompactDiff(meta.norm, nextNorm),
    preview,
  };
}

export function deleteFileLines(params = {}) {
  const filePath = resolveCheckedPath(params.path || params.file_path || params.file);
  const dryRun = Boolean(params.dry_run ?? params.dryRun ?? false);
  const expectedHash = params.expected_hash ?? params.expectedHash ?? null;
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, error: `Archivo no encontrado: ${filePath}` };
  }

  const meta = readFileMeta(filePath);
  if (expectedHash && meta.hash_short !== String(expectedHash).trim()) {
    return { ok: false, code: "STALE_FILE", error: `Hash desactualizado: esperado '${expectedHash}', actual '${meta.hash_short}'.`, path: filePath };
  }
  const lines = meta.norm.split("\n");
  const linesBefore = lines.length;
  const start = Number(params.start ?? params.start_line ?? params.line);
  const end = Number(params.end ?? params.end_line ?? start);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > linesBefore) {
    return { ok: false, error: `Rango fuera de limites (1..${linesBefore}): start=${start}, end=${end}` };
  }

  const deletedCount = end - start + 1;
  lines.splice(start - 1, deletedCount);
  const nextNorm = lines.join("\n");
  const finalBuf = encodeFileMeta(nextNorm, meta);
  if (!dryRun) {
    saveUndoSnapshot(filePath, meta.buf);
    fs.writeFileSync(filePath, finalBuf);
  }

  const previewStart = Math.max(1, start - 2);
  const previewEnd = Math.min(lines.length, start + 2);
  const preview = lines.slice(previewStart - 1, previewEnd).map((ln, idx) => `${previewStart + idx}: ${ln}`).join("\n");

  return {
    ok: true,
    path: filePath,
    dry_run: dryRun,
    deleted_lines: deletedCount,
    lines_before: linesBefore,
    lines_after: lines.length,
    hash_short: sha256Short(finalBuf),
    diff_text: buildCompactDiff(meta.norm, nextNorm),
    preview,
  };
}

export function diffFileLines(params = {}) {
  const filePath = resolveCheckedPath(params.path || params.file_path || params.file);
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return { ok: false, error: `Archivo no encontrado: ${filePath}` };
  }
  const meta = readFileMeta(filePath);
  const origLines = meta.norm.split("\n");

  let nextText = meta.norm;
  if (typeof params.old_text === "string" && typeof params.new_text === "string") {
    const res = patchFileText({ ...params, dry_run: true });
    if (!res.ok) return res;
    const normOld = params.old_text.replace(/\r\n/g, "\n");
    const normNew = params.new_text.replace(/\r\n/g, "\n");
    nextText = params.replace_all ? meta.norm.split(normOld).join(normNew) : meta.norm.replace(normOld, normNew);
  } else if (Array.isArray(params.edits)) {
    const copy = [...origLines];
    const norm = params.edits.map((e, i) => {
      const s = Number(e?.start ?? e?.start_line);
      const en = Number(e?.end ?? e?.end_line ?? s);
      if (!Number.isInteger(s) || !Number.isInteger(en) || s < 1 || en < s || en > origLines.length) {
        throw new Error(`Edit #${i} fuera de rango (1..${origLines.length})`);
      }
      const c = String(e?.content ?? "");
      return { s, en, repl: c === "" ? [] : c.replace(/\r\n/g, "\n").split("\n") };
    }).sort((a, b) => b.s - a.s);
    for (const ed of norm) copy.splice(ed.s - 1, ed.en - ed.s + 1, ...ed.repl);
    nextText = copy.join("\n");
  } else if (typeof params.new_content === "string") {
    nextText = params.new_content.replace(/\r\n/g, "\n");
  }

  const diffText = buildCompactDiff(meta.norm, nextText, 120);
  const diffLines = diffText ? diffText.split("\n").length : 0;
  return {
    ok: true,
    path: filePath,
    changed: diffLines > 0,
    hash_short: meta.hash_short,
    lines_before: origLines.length,
    lines_after: nextText.split("\n").length,
    diff_lines: diffLines,
    diff_text: diffText,
  };
}

/**
 * High-level multi-file edit + syntax verification in 1 MCP call (atomic rollback on any error).
 */
export function applyAndCheckFiles(params = {}) {
  const edits = Array.isArray(params.edits) ? params.edits : [];
  if (edits.length === 0) {
    return { ok: false, error: "edits debe ser un arreglo no vacío de { path, old_text, new_text }." };
  }
  const dryRun = params.dry_run === true;
  const atomic = params.atomic !== false;
  const verifySyntax = params.verify_syntax !== false;

  const patchRes = multiPatchFiles({ edits, dry_run: dryRun, atomic, verify_syntax: verifySyntax });
  if (!patchRes || patchRes.ok === false) {
    return {
      ok: false,
      rolled_back: Boolean(patchRes?.rolled_back ?? atomic),
      error: patchRes?.error || "multiPatch falló",
      details: patchRes,
    };
  }

  const changedFiles = (patchRes.results || patchRes.files || [])
    .map((r) => r.path)
    .filter(Boolean);
  const uniqueFiles = [...new Set(changedFiles)];
  const syntaxRes = (!dryRun && verifySyntax && uniqueFiles.length > 0)
    ? checkFilesSyntax({ paths: uniqueFiles })
    : { ok: true, results: [] };

  if (syntaxRes && syntaxRes.ok === false && atomic && !dryRun) {
    for (const f of uniqueFiles) {
      try { undoLastEdit({ path: f }); } catch {}
    }
    return {
      ok: false,
      rolled_back: true,
      changed_files: [],
      syntax_checks: syntaxRes.results || [],
      error: "Falló checkSyntax tras aplicar los cambios; se revirtieron todos los archivos.",
    };
  }

  return {
    ok: true,
    dry_run: dryRun,
    changed_files: uniqueFiles,
    diff_summary: (patchRes.results || []).map((r) => ({ path: r.path, replacements: r.replacements ?? 1, hash_short: r.hash_after || r.hash_short })),
    syntax_checks: syntaxRes.results || [],
    undo_available: !dryRun && uniqueFiles.length > 0,
    hashes: Object.fromEntries((patchRes.results || []).map((r) => [r.path, r.hash_after || r.hash_short || null])),
  };
}

/**
 * Controlled batch find-and-replace across a directory (defaults to dry_run: true).
 */
export function findAndReplaceBatchFiles(params = {}) {
  const rawDir = String(params.dir || params.path || ".").trim();
  const safeDir = validateSafePath(rawDir, { mustExist: true });
  const findStr = String(params.find ?? "");
  if (!findStr) return { ok: false, error: "Parámetro 'find' requerido." };
  const replaceStr = String(params.replace ?? "");
  const dryRun = params.dry_run !== false; // dry_run: true by default!
  const isRegex = params.regex === true;
  const maxFiles = Math.max(1, Math.min(Number(params.max_files) || 50, 200));
  const extFilter = params.ext
    ? String(params.ext).toLowerCase().split(",").map((s) => s.trim().replace(/^\.?/, ".")).filter(Boolean)
    : null;

  let rx;
  try {
    rx = isRegex ? new RegExp(findStr, "g") : new RegExp(findStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g");
  } catch (err) {
    return { ok: false, error: `Expresión regular inválida: ${err.message}` };
  }

  const ignored = new Set(["node_modules", ".git", "bin", "obj", ".remotion", "dist", "artifacts", ".zalvryx_backups"]);
  const matchedFiles = [];

  function walk(dir) {
    if (matchedFiles.length >= maxFiles) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (matchedFiles.length >= maxFiles) break;
      if (ignored.has(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        if (extFilter && !extFilter.includes(path.extname(ent.name).toLowerCase())) continue;
        let text;
        try {
          const stat = fs.statSync(full);
          if (stat.size > 1_500_000) continue;
          text = fs.readFileSync(full, "utf8");
        } catch { continue; }
        if (text.includes("\0")) continue;
        const hits = text.match(rx);
        if (hits && hits.length > 0) {
          matchedFiles.push({
            path: full,
            matches: hits.length,
            next_text: text.replace(rx, replaceStr),
            hash_short: sha256Short(text),
          });
        }
      }
    }
  }

  walk(safeDir);

  if (dryRun) {
    return {
      ok: true,
      dry_run: true,
      total_files: matchedFiles.length,
      total_matches: matchedFiles.reduce((a, b) => a + b.matches, 0),
      files: matchedFiles.map((f) => ({ path: f.path, matches: f.matches, hash_short: f.hash_short })),
    };
  }

  const edits = matchedFiles.map((f) => ({
    path: f.path,
    old_text: fs.readFileSync(f.path, "utf8"),
    new_text: f.next_text,
    expected_hash: f.hash_short,
  }));
  const applied = edits.length > 0 ? multiPatchFiles({ edits, dry_run: false, atomic: true, verify_syntax: false }) : { ok: true, results: [] };
  return {
    ok: Boolean(applied.ok),
    dry_run: false,
    total_files: matchedFiles.length,
    total_matches: matchedFiles.reduce((a, b) => a + b.matches, 0),
    changed_files: matchedFiles.map((f) => f.path),
    undo_available: matchedFiles.length > 0 && Boolean(applied.ok),
    error: applied.ok ? null : applied.error,
  };
}
