/**
 * ZULVAKO — SURGICAL FILE EDITING, STRUCTURAL READING & SEARCH HELPERS (v9.6.1)
 * Provides line-range reading with optimistic hash, project tree, structural outline,
 * readSymbol, exact patch with closest-match hints, atomic multiPatch, undoLast,
 * syntax validation, and .gitignore-aware recursive grep — enforcing validateSafePath.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateSafePath } from "../../../host/src/security/guards.mjs";
import { applyAndCheckFilesImpl, findAndReplaceBatchFilesImpl } from "./batch-ops.mjs";

export const SKIP_DIRS = new Set([
  "node_modules", ".git", "bin", "obj", "artifacts", "dist", "build", ".next", "__pycache__",
]);
export const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const MAX_UNDO_ENTRIES = 20;

function getUndoDir() {
  const base = process.env.LOCALAPPDATA || os.tmpdir();
  const dir = path.join(base, "ZulvakoHost", "undo");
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

export function saveUndoSnapshot(filePath, origBuf) {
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

export function resolveCheckedPath(inputPath) {
  const raw = String(inputPath || "").trim();
  if (!raw) throw new Error("Falta el parametro 'path'.");
  return validateSafePath(raw);
}

export function sha256Short(bufOrText) {
  return crypto.createHash("sha256").update(bufOrText).digest("hex").slice(0, 12);
}

export function readFileMeta(filePath) {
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

export function encodeFileMeta(normText, meta) {
  const body = meta.usesCrlf ? normText.replace(/\n/g, "\r\n") : normText;
  const bodyBuf = Buffer.from(body, "utf8");
  return meta.bom ? Buffer.concat([UTF8_BOM, bodyBuf]) : bodyBuf;
}

export function buildCompactDiff(origNorm, nextNorm, maxLines = 120) {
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

export function loadGitignorePatterns(rootDir) {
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

export function isIgnored(relPosix, patterns) {
  for (const re of patterns) {
    if (re.test(relPosix)) return true;
  }
  return false;
}


export function estimateBlockEnd(lines, startIdx, lang) {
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


export function findClosestRegions(normOrig, normOld) {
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

