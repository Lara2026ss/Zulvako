/**
 * HTTP & Validation Helpers for Roblox Studio Bridge.
 */

export const DEFAULT_PORT = Number(process.env.ROBLOX_BRIDGE_PORT || 44755);
export const DEFAULT_HOST = "127.0.0.1";
export const POLL_TIMEOUT_MS = 18_000;
export const SESSION_STALE_MS = 60_000;
export const MAX_CONSOLE_LOGS = 500;
export const MAX_HISTORY = 200;
export const MAX_SESSIONS = 64;
export const MAX_BODY_BYTES = 50 * 1024 * 1024;

export function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

export class HttpBodyError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        req.destroy();
        fail(new HttpBodyError("Payload too large (>50MB)", 413));
        return;
      }
      chunks.push(chunk);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) return resolve({});
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
          return reject(new HttpBodyError("JSON body must be an object", 400));
        }
        resolve(parsed);
      } catch (err) {
        reject(new HttpBodyError(`Invalid JSON body: ${err.message}`, 400));
      }
    });

    req.on("aborted", () => fail(new HttpBodyError("Request aborted by client", 400)));
    req.on("error", (err) => fail(err));
  });
}

export function sendJson(res, statusCode, payload) {
  if (!res || res.writableEnded || res.destroyed) return false;
  let body;
  try {
    body = JSON.stringify(payload, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  } catch (err) {
    statusCode = 500;
    body = JSON.stringify({ ok: false, errorCode: "SERIALIZATION_ERROR", error: err.message });
  }
  try {
    res.writeHead(statusCode, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-store",
    });
    res.end(body);
    return true;
  } catch {
    return false;
  }
}

export function isValidLocalHostHeader(req) {
  const hostHeader = String(req.headers.host || "").trim().toLowerCase();
  if (!hostHeader) return true;
  let hostname;
  if (hostHeader.startsWith("[")) {
    const closeIdx = hostHeader.indexOf("]");
    hostname = closeIdx !== -1 ? hostHeader.slice(0, closeIdx + 1) : hostHeader;
  } else {
    hostname = hostHeader.split(":")[0];
  }
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
}
