/**
 * ZALVRYX PLUS — FILE EDIT BATCH OPERATIONS (v9.8.0)
 * Extracted from src/plus/file-edit-helpers.mjs.
 * Provides atomic multi-file apply+syntax-check and controlled find/replace batch edits.
 */

import fs from "node:fs";
import path from "node:path";

/**
 * High-level multi-file edit + syntax verification in 1 MCP call (atomic rollback on any error).
 */
export function applyAndCheckFilesImpl(params = {}, deps) {
  const { multiPatchFiles, checkFilesSyntax, undoLastEdit } = deps;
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
export function findAndReplaceBatchFilesImpl(params = {}, deps) {
  const { validateSafePath, multiPatchFiles, sha256Short } = deps;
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
