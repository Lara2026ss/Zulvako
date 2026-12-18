/**
 * ZALVRYX PLUS v7.3.0 — AUTOMATIC TEMP ARTIFACTS GARBAGE COLLECTOR
 * Safely prunes stale staging folders in studio/scripts/motionweb/public/_zalvryx_tmp/
 * and orphaned zalvryx_* temp files in os.tmpdir() without blocking startup or leaking timers.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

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

  return {
    ok: true,
    max_age_hours: maxAgeHours,
    removed_stage_count: removedMotionweb.length,
    removed_tmp_count: removedTmp.length,
    removed_stage: removedMotionweb,
    removed_tmp: removedTmp,
    errors,
  };
}
