/**
 * ZULVAKO — AUTHENTICATED LIVE SCREEN STREAM ROUTES
 * Provides ephemeral token-protected MJPEG (/stream/screen.mjpg) and SSE (/stream/events)
 * endpoints for real-time screen observation. Loopback-only by default with strict Origin checks.
 */

import crypto from "node:crypto";

const DEFAULT_TOKEN_TTL_MS = 10 * 60_000;

export class LiveStreamAuthManager {
  constructor({ ttlMs = DEFAULT_TOKEN_TTL_MS, enabled = null } = {}) {
    this.ttlMs = Math.max(5_000, Number(ttlMs) || DEFAULT_TOKEN_TTL_MS);
    const envMode = String(process.env.ZULVAKO_LIVE_STREAM || "auto").trim().toLowerCase();
    this.enabled = enabled !== null ? Boolean(enabled) : envMode !== "off" && envMode !== "0" && envMode !== "false";
    this.tokens = new Map(); // token -> { createdAt, expiresAt, revoked, label }
    this.activeStreams = new Set();
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
    if (!this.enabled) {
      this.revokeAll();
      this.closeAllStreams();
    }
    return this.enabled;
  }

  issueToken({ label = "viewer", ttlMs = null } = {}) {
    this.prune();
    const token = crypto.randomBytes(32).toString("hex");
    const now = Date.now();
    const expiresAt = now + Math.max(1_000, Number(ttlMs) || this.ttlMs);
    this.tokens.set(token, { createdAt: now, expiresAt, revoked: false, label: String(label || "viewer") });
    return { token, expiresAt, ttlMs: expiresAt - now };
  }

  revokeToken(token) {
    if (!token) return false;
    const entry = this.tokens.get(String(token));
    if (!entry) return false;
    entry.revoked = true;
    this.tokens.delete(String(token));
    return true;
  }

  revokeAll() {
    this.tokens.clear();
  }

  prune() {
    const now = Date.now();
    for (const [k, v] of this.tokens.entries()) {
      if (v.revoked || v.expiresAt <= now) this.tokens.delete(k);
    }
  }

  validateToken(provided) {
    this.prune();
    if (!provided || typeof provided !== "string") return false;
    const clean = provided.trim();
    if (clean.length < 32) return false;
    for (const [tok, meta] of this.tokens.entries()) {
      if (meta.revoked || meta.expiresAt <= Date.now()) continue;
      if (tok.length !== clean.length) continue;
      try {
        if (crypto.timingSafeEqual(Buffer.from(tok, "utf8"), Buffer.from(clean, "utf8"))) {
          return true;
        }
      } catch {
        // ignore length mismatch
      }
    }
    return false;
  }

  isOriginAllowed(req, port, publicUrl = null) {
    const origin = req.headers?.origin;
    if (!origin) return true; // non-browser / direct client
    const o = String(origin).trim().toLowerCase().replace(/\/+$/, "");
    const allowed = new Set([
      `http://127.0.0.1:${port}`,
      `http://localhost:${port}`,
    ]);
    if (publicUrl) {
      try { allowed.add(new URL(publicUrl).origin.toLowerCase()); } catch {}
    }
    return allowed.has(o);
  }

  extractToken(req, urlObj) {
    const header = req.headers?.["x-zulvako-stream-token"];
    if (typeof header === "string" && header.trim()) return header.trim();
    const auth = String(req.headers?.authorization || "");
    if (/^bearer\s+/i.test(auth)) return auth.replace(/^bearer\s+/i, "").trim();
    if (urlObj?.searchParams) {
      const q = urlObj.searchParams.get("token");
      if (q && q.trim()) return q.trim();
    }
    return "";
  }

  registerStream(closer) {
    this.activeStreams.add(closer);
    return () => this.activeStreams.delete(closer);
  }

  closeAllStreams() {
    for (const fn of [...this.activeStreams]) {
      try { fn(); } catch {}
    }
    this.activeStreams.clear();
  }

  getStatus() {
    this.prune();
    return {
      enabled: this.enabled,
      active_tokens: this.tokens.size,
      active_streams: this.activeStreams.size,
      token_required: true,
    };
  }
}

export async function handleLiveStreamRequest({
  req,
  res,
  url,
  port,
  publicUrl = null,
  streamAuth,
  fetchFrame,
  sendJson,
}) {
  const pathname = url.pathname;
  if (pathname !== "/stream/screen.mjpg" && pathname !== "/stream/events") return false;

  if (!streamAuth || !streamAuth.enabled) {
    sendJson(res, 503, { ok: false, error_code: "STREAM_DISABLED", error: "Live stream desactivado (ZULVAKO_LIVE_STREAM=off)." });
    return true;
  }

  if (!streamAuth.isOriginAllowed(req, port, publicUrl)) {
    sendJson(res, 403, { ok: false, error_code: "FORBIDDEN_ORIGIN", error: "Origin no autorizado para stream de pantalla." });
    return true;
  }

  const token = streamAuth.extractToken(req, url);
  if (!streamAuth.validateToken(token)) {
    sendJson(res, 401, { ok: false, error_code: "UNAUTHORIZED_STREAM", error: "Token efímero de stream inválido, expirado o ausente." });
    return true;
  }

  const intervalMs = Math.max(120, Math.min(2000, Number(url.searchParams.get("interval_ms") || 250)));

  if (pathname === "/stream/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write(`: connected\n\n`);
    let lastSeq = 0;
    let closed = false;
    let inFlight = false;
    const stop = () => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      unregister();
      try { if (!res.writableEnded) res.end(); } catch {}
    };
    const unregister = streamAuth.registerStream(stop);
    const timer = setInterval(async () => {
      if (closed || res.writableEnded || res.destroyed) return stop();
      if (inFlight) return;
      inFlight = true;
      try {
        const frame = await fetchFrame({ since_seq: lastSeq, return_image: false });
        if (closed || res.writableEnded || res.destroyed) return stop();
        if (!frame || frame.ok === false || frame.unchanged) return;
        lastSeq = Number(frame.seq || lastSeq);
        const payload = {
          frame_id: frame.frame_id,
          seq: frame.seq,
          ts_ms: frame.ts_ms,
          width: frame.width,
          height: frame.height,
          delta_ratio: frame.delta_ratio,
          changed_boxes: frame.changed_boxes || [],
        };
        res.write(`event: frame\ndata: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // ignore transient pulse read errors
      } finally {
        inFlight = false;
      }
    }, intervalMs);
    timer.unref?.();
    req.on("close", stop);
    req.on("aborted", stop);
    return true;
  }

  // MJPEG stream
  const boundary = "zulvakoframe";
  res.writeHead(200, {
    "Content-Type": `multipart/x-mixed-replace; boundary=${boundary}`,
    "Cache-Control": "no-store, no-cache",
    Connection: "close",
    "X-Accel-Buffering": "no",
  });
  let lastSeq = 0;
  let closed = false;
  let inFlight = false;
  const stop = () => {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    unregister();
    try { if (!res.writableEnded) res.end(); } catch {}
  };
  const unregister = streamAuth.registerStream(stop);
  const timer = setInterval(async () => {
    if (closed || res.writableEnded || res.destroyed) return stop();
    if (inFlight) return;
    inFlight = true;
    try {
      const frame = await fetchFrame({ since_seq: lastSeq, return_image: true, format: "jpeg" });
      if (closed || res.writableEnded || res.destroyed) return stop();
      if (!frame || frame.ok === false || frame.unchanged || !frame.image_base64) return;
      lastSeq = Number(frame.seq || lastSeq);
      const buf = Buffer.from(frame.image_base64, "base64");
      res.write(`--${boundary}\r\nContent-Type: image/jpeg\r\nContent-Length: ${buf.length}\r\n\r\n`);
      res.write(buf);
      res.write("\r\n");
    } catch {
      // ignore transient pulse read errors
    } finally {
      inFlight = false;
    }
  }, intervalMs);
  timer.unref?.();
  req.on("close", stop);
  req.on("aborted", stop);
  return true;
}
