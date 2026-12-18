/**
 * ZALVRYX PLUS v7.3.0 — AUTOMATIC TEMP ARTIFACTS GARBAGE COLLECTOR
 * Safely prunes stale staging folders in studio/scripts/motionweb/public/_zalvryx_tmp/
 * and orphaned zalvryx_* temp files in os.tmpdir() without blocking startup or leaking timers.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VideoCache, clearVideoCache } from "./video-cache.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(__dirname, "..", "..");

export function cleanStaleTempArtifacts({ maxAgeHours = 6, rootDir = DEFAULT_ROOT, tmpDir = os.tmpdir() } = {}) {
  const cutoffMs = maxAgeHours <= 0 ? Infinity : Date.now() - maxAgeHours * 3600 * 1000;
  const removedMotionweb = [];
  const removedTmp = [];
  const errors = [];

  // 1. Clean stale subfolders in studio/scripts/motionweb/public/_zalvryx_tmp/
  const stageRoot = path.join(rootDir, "studio", "scripts", "motionweb", "public", "_zalvryx_tmp");
  if (fs.existsSync(stageRoot)) {
    try {
      for (const entry of fs.readdirSync(stageRoot, { withFileTypes: true })) {
        const full = path.join(stageRoot, entry.name);
        try {
          const st = fs.statSync(full);
          if (maxAgeHours <= 0 || st.mtimeMs < cutoffMs) {
            fs.rmSync(full, { recursive: true, force: true });
            removedMotionweb.push(entry.name);
          }
        } catch (err) {
          errors.push(`stage:${entry.name}: ${err?.message || String(err)}`);
        }
      }
    } catch (err) {
      errors.push(`stageRoot: ${err?.message || String(err)}`);
    }
  }

  // 2. Clean orphaned zalvryx_* temp files/dirs in os.tmpdir()
  if (tmpDir && fs.existsSync(tmpDir)) {
    try {
      for (const entry of fs.readdirSync(tmpDir, { withFileTypes: true })) {
        if (!entry.name.startsWith("zalvryx_")) continue;
        const full = path.join(tmpDir, entry.name);
        try {
          const st = fs.statSync(full);
          if (maxAgeHours <= 0 || st.mtimeMs < cutoffMs) {
            fs.rmSync(full, { recursive: true, force: true });
            removedTmp.push(entry.name);
          }
        } catch (err) {
          errors.push(`tmp:${entry.name}: ${err?.message || String(err)}`);
        }
      }
    } catch (err) {
      errors.push(`tmpDir: ${err?.message || String(err)}`);
    }
  }

  // 3. Evict stale/oversized video cache entries (or full clear if clearCache is true)
  let videoCacheEvicted = 0;
  try {
    if (maxAgeHours <= 0 && arguments[0]?.clearVideoCache === true) {
      videoCacheEvicted = clearVideoCache().removed_entries || 0;
    } else {
      videoCacheEvicted = new VideoCache().evictIfNeeded().evicted || 0;
    }
  } catch (err) {
    errors.push(`videoCache: ${err?.message || String(err)}`);
  }

  return {
    ok: true,
    max_age_hours: maxAgeHours,
    removed_stage_count: removedMotionweb.length,
    removed_tmp_count: removedTmp.length,
    video_cache_evicted: videoCacheEvicted,
    removed_stage: removedMotionweb,
    removed_tmp: removedTmp,
    errors,
  };
}
