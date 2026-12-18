/**
 * ZALVRYX PLUS v7.4.0 — EPHEMERAL IN-RAM CODE MODE SESSION STORE
 * - Sliding TTL (default 10 min, configurable for tests)
 * - LRU cap (max 50 sessions)
 * - Serialized payload cap (max 2 MB per session)
 * - Lazy cleanup + .unref() periodic sweep (never blocks Node exit)
 */

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const DEFAULT_MAX_SESSIONS = 50;
const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;
const SESSION_ID_RE = /^[a-zA-Z0-9_.:-]{1,64}$/;

export class SessionStore {
  constructor({
    ttlMs = DEFAULT_TTL_MS,
    maxSessions = DEFAULT_MAX_SESSIONS,
    maxBytesPerSession = DEFAULT_MAX_BYTES,
  } = {}) {
    this.ttlMs = Math.max(50, Number(ttlMs) || DEFAULT_TTL_MS);
    this.maxSessions = Math.max(1, Number(maxSessions) || DEFAULT_MAX_SESSIONS);
    this.maxBytesPerSession = Math.max(256, Number(maxBytesPerSession) || DEFAULT_MAX_BYTES);
    this._sessions = new Map();
    this._sweepTimer = setInterval(() => this._purgeExpired(), Math.min(60_000, Math.max(1000, this.ttlMs)));
    this._sweepTimer.unref?.();
  }

  _normalizeId(sessionId) {
    const clean = String(sessionId || "").trim();
    if (!SESSION_ID_RE.test(clean)) {
      throw new Error(`session_id inválido '${clean}'. Usa [a-zA-Z0-9_.:-] (1-64 chars).`);
    }
    return clean;
  }

  _purgeExpired() {
    const now = Date.now();
    for (const [id, sess] of this._sessions.entries()) {
      if (now >= sess.expiresAt) {
        this._sessions.delete(id);
      }
    }
  }

  _touch(id, create = false) {
    this._purgeExpired();
    const now = Date.now();
    let sess = this._sessions.get(id);
    if (sess && now >= sess.expiresAt) {
      this._sessions.delete(id);
      sess = null;
    }
    if (!sess) {
      if (!create) return null;
      while (this._sessions.size >= this.maxSessions) {
        const oldestKey = this._sessions.keys().next().value;
        if (oldestKey === undefined) break;
        this._sessions.delete(oldestKey);
      }
      sess = {
        id,
        entries: new Map(), // key -> { json: string, bytes: number }
        totalBytes: 0,
        createdAt: now,
        updatedAt: now,
        expiresAt: now + this.ttlMs,
      };
      this._sessions.set(id, sess);
      return sess;
    }
    // LRU refresh: move to end of Map
    this._sessions.delete(id);
    sess.updatedAt = now;
    sess.expiresAt = now + this.ttlMs;
    this._sessions.set(id, sess);
    return sess;
  }

  set(sessionId, key, value) {
    const id = this._normalizeId(sessionId);
    const k = String(key ?? "").trim();
    if (!k || k.length > 128) {
      throw new Error("Clave de estado inválida (1-128 chars).");
    }
    const json = JSON.stringify(value === undefined ? null : value);
    if (typeof json !== "string") {
      throw new Error("El valor de estado debe ser serializable a JSON.");
    }
    const bytes = Buffer.byteLength(json, "utf8");
    const sess = this._touch(id, true);
    const prevBytes = sess.entries.get(k)?.bytes || 0;
    const nextTotal = sess.totalBytes - prevBytes + bytes;
    if (nextTotal > this.maxBytesPerSession) {
      throw new Error(
        `SESSION_QUOTA_EXCEEDED: la sesión '${id}' supera el límite de ${this.maxBytesPerSession} bytes (intentó ${nextTotal} bytes).`
      );
    }
    sess.entries.set(k, { json, bytes });
    sess.totalBytes = nextTotal;
    return { ok: true, key: k, bytes, total_bytes: sess.totalBytes };
  }

  getJson(sessionId, key, fallbackJson = "null") {
    const id = this._normalizeId(sessionId);
    const k = String(key ?? "").trim();
    const sess = this._touch(id, false);
    if (!sess || !sess.entries.has(k)) {
      return fallbackJson;
    }
    return sess.entries.get(k).json;
  }

  get(sessionId, key, fallback = null) {
    const raw = this.getJson(sessionId, key, "__ZLV_MISSING__");
    if (raw === "__ZLV_MISSING__") return fallback;
    return JSON.parse(raw);
  }

  del(sessionId, key) {
    const id = this._normalizeId(sessionId);
    const k = String(key ?? "").trim();
    const sess = this._touch(id, false);
    if (!sess || !sess.entries.has(k)) return { ok: true, deleted: false };
    const prev = sess.entries.get(k);
    sess.entries.delete(k);
    sess.totalBytes = Math.max(0, sess.totalBytes - (prev?.bytes || 0));
    return { ok: true, deleted: true, total_bytes: sess.totalBytes };
  }

  keys(sessionId) {
    const id = this._normalizeId(sessionId);
    const sess = this._touch(id, false);
    return sess ? [...sess.entries.keys()] : [];
  }

  clear(sessionId) {
    const id = this._normalizeId(sessionId);
    const existed = this._sessions.delete(id);
    return { ok: true, cleared: existed };
  }

  stats(sessionId) {
    const id = this._normalizeId(sessionId);
    const sess = this._touch(id, false);
    if (!sess) {
      return {
        session_id: id,
        active: false,
        keys_count: 0,
        bytes_used: 0,
        max_bytes: this.maxBytesPerSession,
        ttl_left_sec: 0,
      };
    }
    return {
      session_id: id,
      active: true,
      keys_count: sess.entries.size,
      bytes_used: sess.totalBytes,
      max_bytes: this.maxBytesPerSession,
      ttl_left_sec: Math.max(0, Math.ceil((sess.expiresAt - Date.now()) / 1000)),
    };
  }

  listActiveMetadata() {
    this._purgeExpired();
    const now = Date.now();
    const sessions = [];
    for (const sess of this._sessions.values()) {
      sessions.push({
        session_id: sess.id,
        keys_count: sess.entries.size,
        bytes_used: sess.totalBytes,
        ttl_left_sec: Math.max(0, Math.ceil((sess.expiresAt - now) / 1000)),
      });
    }
    return {
      ok: true,
      count: sessions.length,
      max_sessions: this.maxSessions,
      max_bytes_per_session: this.maxBytesPerSession,
      sessions,
    };
  }

  shutdown() {
    clearInterval(this._sweepTimer);
    this._sessions.clear();
  }
}
