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

import { SKIP_DIRS, resolveCheckedPath, readFileMeta, encodeFileMeta, loadGitignorePatterns, isIgnored, estimateBlockEnd } from "./undo-and-meta.mjs";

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

