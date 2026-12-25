/**
 * ZULVAKO — Minecraft Flight Recorder & Deterministic Frame Replay
 * Records only Minecraft-scoped actions (never logs other apps or unrelated text).
 */

export class MinecraftFlightRecorder {
  constructor(maxEntries = 200) {
    this.maxEntries = maxEntries;
    this.entries = [];
  }

  record(evt = {}) {
    const winTitle = String(evt.window_title || "");
    if (winTitle && !/minecraft|forge|fabric|neoforge|curseforge/i.test(winTitle)) {
      return null; // Privacy boundary: never log non-Minecraft apps
    }
    const entry = {
      id: `rec_${this.entries.length + 1}`,
      ts: Date.now(),
      action: evt.action || "unknown",
      params: evt.params || {},
      window_title: winTitle || "Minecraft",
      coords: evt.coords || null,
      duration_ms: evt.duration_ms ?? null,
      backend: evt.backend || "pulse_x",
      ok: Boolean(evt.ok),
      frame_before: evt.frame_before || null,
      frame_after: evt.frame_after || null,
      error_code: evt.error_code || null,
      error: evt.error || null,
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.shift();
    return entry;
  }

  exportCompact({ limit = 30, failures_only = false } = {}) {
    const list = failures_only ? this.entries.filter((e) => !e.ok) : this.entries;
    return {
      ok: true,
      total: this.entries.length,
      shown: Math.min(limit, list.length),
      entries: list.slice(-limit),
    };
  }

  clear() {
    this.entries = [];
    return { ok: true, cleared: true };
  }

  /**
   * Replays a sequence of saved frame snapshots + classifiers without a live game.
   */
  replayFrames(frames = [], classifierFn) {
    const out = [];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i] || {};
      const state = typeof classifierFn === "function" ? classifierFn(f) : null;
      out.push({
        index: i,
        frame_id: f.frame_id || `replay_${i}`,
        ui_state: state?.ui_state || f.ui_state || "unknown",
        confidence: state?.confidence ?? null,
        changed: i === 0 ? true : Boolean(f.hash !== frames[i - 1]?.hash),
      });
    }
    return { ok: true, replayed: out.length, timeline: out };
  }
}

export const globalFlightRecorder = new MinecraftFlightRecorder();
