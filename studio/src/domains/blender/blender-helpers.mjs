/**
 * Shared Helpers, Validation & Safe Interpolation for Blender & Pipeline Domains.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const ALLOWED_COLLISION_FIDELITIES = new Set([
  "Default",
  "Box",
  "Hull",
  "PreciseConvexDecomposition",
]);

export function openInExplorer(targetPath) {
  try {
    const resolved = path.resolve(targetPath);
    if (process.platform === "win32") {
      spawn("explorer.exe", [resolved], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [resolved], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [resolved], { detached: true, stdio: "ignore" }).unref();
    }
    return { ok: true, opened: resolved };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function normalizeObjectsList(objects) {
  if (Array.isArray(objects)) return objects.filter((x) => typeof x === "string" && x.trim().length > 0);
  if (typeof objects === "string" && objects.trim().length > 0) return [objects.trim()];
  return undefined;
}

export function sanitizeCollisionFidelity(val) {
  const s = String(val || "Hull").trim();
  return ALLOWED_COLLISION_FIDELITIES.has(s) ? s : "Hull";
}

export function safeFiniteVec3(vec, fallback = [0, 0, 0]) {
  if (!Array.isArray(vec)) return [...fallback];
  return [0, 1, 2].map((i) => {
    const n = Number(vec[i]);
    return Number.isFinite(n) ? n : fallback[i];
  });
}

export function sanitizeFileBaseName(raw, fallback = "ZalvryxAsset") {
  const cleaned = String(raw || fallback).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim();
  return cleaned || fallback;
}

export function ensureDirSafe(dirPath) {
  try {
    const resolved = path.resolve(dirPath);
    fs.mkdirSync(resolved, { recursive: true });
    return { ok: true, path: resolved };
  } catch (err) {
    return { ok: false, error: `No se pudo crear el directorio '${dirPath}': ${err.message}` };
  }
}
