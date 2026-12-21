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

import { UTF8_BOM, undoLastEdit, saveUndoSnapshot, resolveCheckedPath, sha256Short, readFileMeta, encodeFileMeta, buildCompactDiff, findClosestRegions } from "./undo-and-meta.mjs";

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
    diff,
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
  return applyAndCheckFilesImpl(params, { multiPatchFiles, checkFilesSyntax, undoLastEdit });
}

/**
 * Controlled batch find-and-replace across a directory (defaults to dry_run: true).
 */
export function findAndReplaceBatchFiles(params = {}) {
  return findAndReplaceBatchFilesImpl(params, { validateSafePath, multiPatchFiles, sha256Short });
}

/**
 * Safely deletes a temporary directory inside os.tmpdir() whose basename starts with 'zulvako_'.
 * Refuses os.tmpdir() root, paths outside os.tmpdir(), non-zulvako_ prefixes, and symlinks escaping tmpdir.
 */
export function removeTempDir(params = {}) {
  const raw = typeof params === "string" ? params : (params.path || params.dir || params.dir_path || "");
  const targetStr = String(raw || "").trim();
  if (!targetStr) {
    return { ok: false, error: "Se requiere 'path' (directorio temporal zulvako_* dentro de os.tmpdir())." };
  }
  const tmpBase = path.resolve(os.tmpdir());
  const tmpReal = fs.existsSync(tmpBase) ? fs.realpathSync(tmpBase) : tmpBase;
  const resolved = path.resolve(targetStr);
  const rel = path.relative(tmpBase, resolved);
  const isChildOfTmp = rel && !rel.startsWith("..") && !path.isAbsolute(rel);
  const baseName = path.basename(resolved);

  if (!isChildOfTmp || resolved.toLowerCase() === tmpBase.toLowerCase()) {
    return {
      ok: false,
      code: "SECURITY_VIOLATION",
      error: `removeTempDir bloqueado: la ruta '${resolved}' debe ser un subdirectorio dentro de os.tmpdir().`,
    };
  }
  if (!baseName.toLowerCase().startsWith("zulvako_")) {
    return {
      ok: false,
      code: "SECURITY_VIOLATION",
      error: `removeTempDir bloqueado: el nombre del directorio '${baseName}' debe iniciar con 'zulvako_'.`,
    };
  }
  if (!fs.existsSync(resolved)) {
    return { ok: true, removed: false, existed: false, path: resolved };
  }
  const stat = fs.lstatSync(resolved);
  if (stat.isSymbolicLink()) {
    return {
      ok: false,
      code: "SECURITY_VIOLATION",
      error: "removeTempDir bloqueado: no se permite eliminar symlinks directamente.",
    };
  }
  if (!stat.isDirectory()) {
    return { ok: false, code: "INVALID_ARGUMENT", error: `La ruta no es un directorio: '${resolved}'.` };
  }
  const targetReal = fs.realpathSync(resolved);
  const realRel = path.relative(tmpReal, targetReal);
  if (!realRel || realRel.startsWith("..") || path.isAbsolute(realRel)) {
    return {
      ok: false,
      code: "SECURITY_VIOLATION",
      error: "removeTempDir bloqueado: la ruta real resuelve fuera de os.tmpdir().",
    };
  }
  fs.rmSync(targetReal, { recursive: true, force: true });
  return { ok: true, removed: true, existed: true, path: targetReal };
}
