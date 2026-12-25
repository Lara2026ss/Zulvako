/**
 * ZULVAKO — SHA-256 CONTENT-ADDRESSED VIDEO CACHE
 * Namespaces: "voice" | "foley" | "render"
 * Features: canonical SHA-256 hashing, external file fingerprint (mtime/size),
 * automatic LRU eviction (default 500 MB cap + max age), and clearVideoCache().
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_MAX_BYTES = 500 * 1024 * 1024;
const DEFAULT_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

export function getVideoCacheDir() {
  if (process.env.ZULVAKO_VIDEO_CACHE_DIR) {
    return path.resolve(process.env.ZULVAKO_VIDEO_CACHE_DIR);
  }
  const localApp = process.env.LOCALAPPDATA;
  if (localApp) {
    return path.join(localApp, "ZulvakoHost", "cache", "video");
  }
  return path.join(os.tmpdir(), "zulvako_video_cache");
}

function canonicalStringify(val) {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalStringify).join(",")}]`;
  const keys = Object.keys(val).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(val[k])}`).join(",")}}`;
}

export function fingerprintFile(filePath) {
  if (!filePath || typeof filePath !== "string") return null;
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) return { path: abs, missing: true };
  try {
    const st = fs.statSync(abs);
    return { path: abs, size: st.size, mtimeMs: Math.round(st.mtimeMs) };
  } catch {
    return { path: abs, missing: true };
  }
}

export function computeCacheKey(namespace, payload, externalFiles = []) {
  const fileFps = (externalFiles || []).filter(Boolean).map(fingerprintFile);
  const canonical = canonicalStringify({ namespace, payload, files: fileFps });
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex").slice(0, 32);
}

export class VideoCache {
  constructor({ cacheDir = null, maxBytes = DEFAULT_MAX_BYTES, maxAgeMs = DEFAULT_MAX_AGE_MS } = {}) {
    this.cacheDir = cacheDir ? path.resolve(cacheDir) : getVideoCacheDir();
    this.maxBytes = Math.max(1024 * 1024, Number(maxBytes) || DEFAULT_MAX_BYTES);
    this.maxAgeMs = Math.max(60_000, Number(maxAgeMs) || DEFAULT_MAX_AGE_MS);
  }

  _entryDir(namespace, key) {
    const safeNs = String(namespace || "render");
    const safeKey = String(key || "");
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(safeNs) || !/^[a-zA-Z0-9_-]{1,128}$/.test(safeKey)) {
      throw new Error(`Identificador de caché inválido: ${safeNs}/${safeKey}`);
    }
    const dir = path.resolve(this.cacheDir, safeNs, safeKey);
    const rel = path.relative(this.cacheDir, dir);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error("Ruta de caché fuera de cacheDir.");
    }
    return dir;
  }

  get(namespace, key) {
    const dir = this._entryDir(namespace, key);
    const metaPath = path.join(dir, "meta.json");
    if (!fs.existsSync(metaPath)) return null;
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (meta.artifact_file) {
        const artPath = path.join(dir, meta.artifact_file);
        if (!fs.existsSync(artPath)) return null;
        meta.artifact_path = artPath;
      }
      if (meta.srt_file) {
        const srtPath = path.join(dir, meta.srt_file);
        if (fs.existsSync(srtPath)) meta.srt_path = srtPath;
      }
      // Touch mtime for LRU
      const now = new Date();
      try { fs.utimesSync(metaPath, now, now); } catch {}
      return meta;
    } catch {
      return null;
    }
  }

  put(namespace, key, { artifactPath = null, srtPath = null, meta = {} } = {}) {
    const dir = this._entryDir(namespace, key);
    fs.mkdirSync(dir, { recursive: true });
    const stored = { ...meta, namespace, key, cached_at: new Date().toISOString() };

    if (artifactPath && fs.existsSync(artifactPath)) {
      const base = `artifact${path.extname(artifactPath) || ".bin"}`;
      const dest = path.join(dir, base);
      if (path.resolve(artifactPath) !== path.resolve(dest)) {
        fs.copyFileSync(path.resolve(artifactPath), dest);
      }
      stored.artifact_file = base;
      stored.artifact_path = dest;
      stored.bytes = fs.statSync(dest).size;
    }
    if (srtPath && fs.existsSync(srtPath)) {
      const srtBase = "subtitles.srt";
      const srtDest = path.join(dir, srtBase);
      if (path.resolve(srtPath) !== path.resolve(srtDest)) {
        fs.copyFileSync(path.resolve(srtPath), srtDest);
      }
      stored.srt_file = srtBase;
      stored.srt_path = srtDest;
    }

    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(stored, null, 2), "utf8");
    this.evictIfNeeded();
    return stored;
  }

  _listEntries() {
    const entries = [];
    if (!fs.existsSync(this.cacheDir)) return entries;
    for (const ns of fs.readdirSync(this.cacheDir, { withFileTypes: true })) {
      if (!ns.isDirectory()) continue;
      const nsDir = path.join(this.cacheDir, ns.name);
      for (const item of fs.readdirSync(nsDir, { withFileTypes: true })) {
        if (!item.isDirectory()) continue;
        const eDir = path.join(nsDir, item.name);
        const metaPath = path.join(eDir, "meta.json");
        let mtimeMs = 0;
        let bytes = 0;
        try {
          const st = fs.existsSync(metaPath) ? fs.statSync(metaPath) : fs.statSync(eDir);
          mtimeMs = st.mtimeMs;
          for (const f of fs.readdirSync(eDir)) {
            try { bytes += fs.statSync(path.join(eDir, f)).size; } catch {}
          }
        } catch {}
        entries.push({ namespace: ns.name, key: item.name, dir: eDir, mtimeMs, bytes });
      }
    }
    return entries;
  }

  evictIfNeeded() {
    const now = Date.now();
    const entries = this._listEntries().sort((a, b) => a.mtimeMs - b.mtimeMs);
    let totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
    let evicted = 0;

    for (const e of entries) {
      const tooOld = now - e.mtimeMs > this.maxAgeMs;
      const overCap = totalBytes > this.maxBytes;
      if (tooOld || overCap) {
        try {
          fs.rmSync(e.dir, { recursive: true, force: true });
          totalBytes -= e.bytes;
          evicted++;
        } catch {}
      }
    }
    return { evicted, remaining_bytes: Math.max(0, totalBytes) };
  }

  stats() {
    const entries = this._listEntries();
    const byNamespace = {};
    let totalBytes = 0;
    for (const e of entries) {
      totalBytes += e.bytes;
      byNamespace[e.namespace] = (byNamespace[e.namespace] || 0) + 1;
    }
    return {
      ok: true,
      cache_dir: this.cacheDir,
      entries_count: entries.length,
      by_namespace: byNamespace,
      total_bytes: totalBytes,
      max_bytes: this.maxBytes,
    };
  }
}

export function clearVideoCache({ cacheDir = null, namespace = null } = {}) {
  const dir = cacheDir ? path.resolve(cacheDir) : getVideoCacheDir();
  if (namespace !== null && namespace !== undefined && namespace !== "") {
    const safeNs = String(namespace);
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(safeNs)) {
      throw new Error(`Namespace de caché inválido: ${safeNs}`);
    }
  }
  const target = namespace ? path.resolve(dir, String(namespace)) : dir;
  const rel = path.relative(dir, target);
  if (rel && (rel.startsWith("..") || path.isAbsolute(rel))) {
    throw new Error("Namespace de caché fuera de cacheDir.");
  }
  if (!fs.existsSync(target)) {
    return { ok: true, cleared: false, cache_dir: target, removed_entries: 0 };
  }
  const cache = new VideoCache({ cacheDir: dir });
  const before = cache.stats().entries_count;
  fs.rmSync(target, { recursive: true, force: true });
  return { ok: true, cleared: true, cache_dir: target, removed_entries: before };
}
