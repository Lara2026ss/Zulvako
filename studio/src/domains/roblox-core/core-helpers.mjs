/**
 * Shared File, Script Sync, Diff & NativeStudio Helpers for Roblox Core Domains.
 */
import fs from "node:fs";
import path from "node:path";

const IGNORED_DIRS = new Set([".git", "node_modules", ".vscode", ".idea", "dist", "build", "__pycache__"]);
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_SYNC_FILES = 1000;

export function readTextUtf8Clean(filePath) {
  return fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
}

export function sanitizeSegment(seg) {
  let clean = String(seg || "Unnamed").replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/[. ]+$/, "");
  if (!clean) clean = "Unnamed";
  if (WINDOWS_RESERVED.test(clean)) clean = `_${clean}`;
  return clean;
}

export function walkScriptFiles(dir, baseDir = dir, out = []) {
  if (out.length >= MAX_SYNC_FILES) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (out.length >= MAX_SYNC_FILES) break;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkScriptFiles(path.join(dir, entry.name), baseDir, out);
    } else if (/\.(lua|luau)$/i.test(entry.name)) {
      const full = path.join(dir, entry.name);
      out.push({ full, rel: path.relative(baseDir, full) });
    }
  }
  return out;
}

export function classifyScriptFile(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".server.lua") || lower.endsWith(".server.luau")) {
    return { className: "Script", name: filename.replace(/\.server\.luau?$/i, ""), isInit: lower.startsWith("init.") };
  }
  if (lower.endsWith(".client.lua") || lower.endsWith(".client.luau")) {
    return { className: "LocalScript", name: filename.replace(/\.client\.luau?$/i, ""), isInit: lower.startsWith("init.") };
  }
  return { className: "ModuleScript", name: filename.replace(/\.luau?$/i, ""), isInit: lower.startsWith("init.") };
}

export function scriptExtension(className) {
  if (className === "Script") return ".server.luau";
  if (className === "LocalScript") return ".client.luau";
  return ".luau";
}

export function computeSimpleDiff(aText, bText) {
  const aLines = String(aText || "").split(/\r?\n/);
  const bLines = String(bText || "").split(/\r?\n/);
  const max = Math.max(aLines.length, bLines.length);
  const changes = [];
  for (let i = 0; i < max; i++) {
    if (aLines[i] !== bLines[i]) {
      changes.push({
        line: i + 1,
        studio: aLines[i] ?? null,
        disk: bLines[i] ?? null,
      });
      if (changes.length >= 200) break;
    }
  }
  return {
    identical: aText === bText,
    studioLines: aLines.length,
    diskLines: bLines.length,
    changedLinesCount: changes.length,
    truncated: changes.length >= 200,
    changes,
  };
}

export async function withNativeStudio(nativeStudio, sessionId, fn) {
  const studioId = await nativeStudio?.resolveStudioId?.(sessionId);
  if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
  return fn(studioId);
}
