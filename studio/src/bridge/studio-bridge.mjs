/**
 * ZALVRYX ROBLOX STUDIO MCP v2.0 — HTTP LONG-POLL BRIDGE
 *
 * Features:
 * - Zero-restriction localhost bridge between Node MCP server(s) and Roblox Studio.
 * - Automatic Hub / Proxy Mode with live Hub Failover Election (if the Hub exits,
 *   a Proxy automatically promotes itself to Hub and Studio reconnects seamlessly).
 * - Correct Node 20+ disconnect handling (`res.on("close")`), command expiration &
 *   queue cleanup on timeout/cancellation (zero phantom duplicate executions).
 * - Localhost Host header guard (no wildcard browser CORS) so web tabs cannot
 *   hijack localhost while Roblox Studio & Node have zero friction.
 * - Periodic `.unref()` session sweep (zero memory leaks) + Command History ring buffer.
 */
import http from "node:http";
import crypto from "node:crypto";
import { logger } from "../logger.mjs";
import { NativeStudioBridge } from "./native-studio-bridge.mjs";

const DEFAULT_PORT = Number(process.env.ROBLOX_BRIDGE_PORT || 44755);
const DEFAULT_HOST = "127.0.0.1";
const POLL_TIMEOUT_MS = 18_000;
const SESSION_STALE_MS = 60_000;
const MAX_CONSOLE_LOGS = 500;
const MAX_HISTORY = 200;
const MAX_BODY_BYTES = 50 * 1024 * 1024;

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

class HttpBodyError extends Error {
  constructor(message, statusCode) {
    super(message);
    this.statusCode = statusCode;
  }
}

function readJsonBody(req) {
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

    req.on("error", (err) => fail(err));
  });
}

function sendJson(res, statusCode, payload) {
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

export class StudioBridge {
  constructor(options = {}) {
    this.rootDir = options.rootDir;
    this.host = options.host || DEFAULT_HOST;
    this.port = clampInt(options.port ?? DEFAULT_PORT, DEFAULT_PORT, 1024, 65535);
    this.native = new NativeStudioBridge({
      rootDir: this.rootDir,
      enabled: options.enableNative !== false,
    });
    this.serverId = `hub-${process.pid}-${crypto.randomBytes(3).toString("hex")}`;
    this.mode = "stopped"; // "hub" | "proxy" | "stopped"
    this.startedAt = Date.now();
    this.server = null;
    this._sweepTimer = null;
    this._promotionPromise = null;

    // Hub state
    this.sessions = new Map();
    this.activeSessionId = null;
    this.commandQueues = new Map();
    this.pollWaiters = new Map();
    this.pendingCommands = new Map();
    this.consoleLogs = new Map();
    this.history = [];
    this.stats = {
      commandsDispatched: 0,
      commandsSucceeded: 0,
      commandsFailed: 0,
      commandsCancelled: 0,
      totalPolls: 0,
      failovers: 0,
    };
  }

  async _probeExistingHub() {
    try {
      const res = await fetch(`http://${this.host}:${this.port}/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) return false;
      const data = await res.json();
      return data?.ok === true && data?.service === "zalvryx-roblox-studio-mcp";
    } catch {
      return false;
    }
  }

  async start() {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        this._handleRequest(req, res).catch((err) => {
          const code = err instanceof HttpBodyError ? err.statusCode : 500;
          if (code >= 500) logger.error("HTTP bridge request error", { error: err.message });
          sendJson(res, code, { ok: false, errorCode: "HTTP_ERROR", error: err.message });
        });
      });

      const onListenError = (err) => {
        if (err.code === "EADDRINUSE") {
          this._probeExistingHub().then((isZalvryxHub) => {
            if (isZalvryxHub) {
              this.mode = "proxy";
              logger.info(`Port ${this.port} already hosted by Zalvryx Hub — entering Proxy Mode.`);
              resolve({ mode: "proxy", host: this.host, port: this.port });
            } else {
              reject(
                new Error(
                  `Port ${this.port} is already in use by another non-Zalvryx process. Set ROBLOX_BRIDGE_PORT to a free port.`
                )
              );
            }
          });
        } else {
          reject(err);
        }
      };

      server.once("error", onListenError);

      server.listen(this.port, this.host, () => {
        server.off("error", onListenError);
        server.on("error", (err) => {
          logger.error("HTTP bridge runtime error", { error: err.message });
        });

        this.server = server;
        this.mode = "hub";
        this.startedAt = Date.now();
        this._startSweepTimer();
        logger.info(`Studio HTTP Bridge listening on http://${this.host}:${this.port} (Hub Mode, pid=${process.pid})`);
        resolve({ mode: "hub", host: this.host, port: this.port });
      });
    });
  }

  _startSweepTimer() {
    if (this._sweepTimer) clearInterval(this._sweepTimer);
    this._sweepTimer = setInterval(() => {
      this._pruneStaleSessions();
    }, 30_000);
    if (typeof this._sweepTimer.unref === "function") this._sweepTimer.unref();
  }

  async stop() {
    if (this._sweepTimer) {
      clearInterval(this._sweepTimer);
      this._sweepTimer = null;
    }

    for (const [, waiter] of this.pollWaiters.entries()) {
      clearTimeout(waiter.timer);
      sendJson(waiter.res, 200, { ok: true, commands: [] });
    }
    this.pollWaiters.clear();

    for (const [cmdId, pending] of this.pendingCommands.entries()) {
      clearTimeout(pending.timer);
      if (pending.abortCleanup) pending.abortCleanup();
      pending.resolve({
        ok: false,
        errorCode: "BRIDGE_STOPPED",
        retryable: true,
        error: "Bridge shutting down",
      });
      this.pendingCommands.delete(cmdId);
    }

    if (this.server) {
      const srv = this.server;
      this.server = null;
      if (typeof srv.closeAllConnections === "function") srv.closeAllConnections();
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    if (this.native) {
      await this.native.stop();
    }
    this.mode = "stopped";
  }

  async _attemptHubFailover() {
    if (this._promotionPromise) return this._promotionPromise;
    this._promotionPromise = (async () => {
      // Small jitter so multiple proxies don't stampede simultaneously
      const jitter = 40 + Math.floor(Math.random() * 140);
      await new Promise((r) => setTimeout(r, jitter));
      if (this.mode !== "proxy") return this.mode;
      try {
        const res = await this.start();
        this.stats.failovers++;
        logger.info(`Proxy failover complete -> now in ${res.mode} mode`);
        return res.mode;
      } catch (err) {
        logger.warn("Proxy failover attempt failed", { error: err.message });
        return this.mode;
      } finally {
        this._promotionPromise = null;
      }
    })();
    return this._promotionPromise;
  }

  _recordHistory(entry) {
    this.history.push(entry);
    if (this.history.length > MAX_HISTORY) {
      this.history.splice(0, this.history.length - MAX_HISTORY);
    }
  }

  _removeQueuedCommand(sessionId, commandId) {
    const queue = this.commandQueues.get(sessionId);
    if (!queue) return false;
    const idx = queue.findIndex((c) => c.commandId === commandId);
    if (idx !== -1) {
      queue.splice(idx, 1);
      return true;
    }
    return false;
  }

  _drainValidCommands(sessionId) {
    const queue = this.commandQueues.get(sessionId);
    if (!queue || queue.length === 0) return [];
    const now = Date.now();
    const valid = [];
    while (queue.length > 0) {
      const cmd = queue.shift();
      if (!cmd.expiresAt || cmd.expiresAt > now) {
        valid.push(cmd);
      }
    }
    return valid;
  }

  _pruneStaleSessions() {
    const now = Date.now();
    for (const [id, session] of this.sessions.entries()) {
      if (now - session.lastSeen > SESSION_STALE_MS && !this.pollWaiters.has(id)) {
        this.sessions.delete(id);
        this.commandQueues.delete(id);
        this.consoleLogs.delete(id);

        // Fail any pending commands awaiting this dead session
        for (const [cmdId, pending] of this.pendingCommands.entries()) {
          if (pending.sessionId === id) {
            clearTimeout(pending.timer);
            if (pending.abortCleanup) pending.abortCleanup();
            this.pendingCommands.delete(cmdId);
            this.stats.commandsFailed++;
            pending.resolve({
              ok: false,
              sessionId: id,
              domain: pending.domain,
              operation: pending.operation,
              errorCode: "SESSION_DISCONNECTED",
              retryable: true,
              error: `Roblox Studio session '${id}' disconnected before returning a result.`,
            });
          }
        }

        if (this.activeSessionId === id) {
          const next = this.sessions.keys().next();
          this.activeSessionId = next.done ? null : next.value;
        }
      }
    }
  }

  _resolveTargetSession(requestedSessionId) {
    this._pruneStaleSessions();
    if (requestedSessionId) {
      if (this.sessions.has(requestedSessionId)) return requestedSessionId;
      return {
        missing: true,
        error: `Roblox Studio session '${requestedSessionId}' not found. Connected: ${[...this.sessions.keys()].join(", ") || "none"}`,
      };
    }
    if (this.activeSessionId && this.sessions.has(this.activeSessionId)) {
      return this.activeSessionId;
    }
    const first = this.sessions.keys().next();
    if (!first.done) {
      this.activeSessionId = first.value;
      return first.value;
    }
    return null;
  }

  _flushWaiter(sessionId) {
    const waiter = this.pollWaiters.get(sessionId);
    const queue = this.commandQueues.get(sessionId);
    if (!waiter || !queue || queue.length === 0) return false;

    if (waiter.res.writableEnded || waiter.res.destroyed) {
      clearTimeout(waiter.timer);
      this.pollWaiters.delete(sessionId);
      return false;
    }

    const commands = this._drainValidCommands(sessionId);
    if (commands.length === 0) return false;

    clearTimeout(waiter.timer);
    this.pollWaiters.delete(sessionId);

    const sent = sendJson(waiter.res, 200, { ok: true, commands });
    if (!sent) {
      // Restore commands to front of queue if socket broke mid-write
      queue.unshift(...commands);
      return false;
    }
    return true;
  }

  _isValidLocalHostHeader(req) {
    const hostHeader = String(req.headers.host || "").toLowerCase();
    if (!hostHeader) return true;
    const hostname = hostHeader.split(":")[0];
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]";
  }

  async _handleRequest(req, res) {
    if (!this._isValidLocalHostHeader(req)) {
      return sendJson(res, 403, { ok: false, errorCode: "INVALID_HOST", error: "Host header must be localhost/127.0.0.1" });
    }

    const url = new URL(req.url || "/", `http://${this.host}:${this.port}`);
    const pathname = url.pathname;
    const method = req.method || "GET";

    // 1. Health
    if (method === "GET" && pathname === "/health") {
      this._pruneStaleSessions();
      return sendJson(res, 200, {
        ok: true,
        service: "zalvryx-roblox-studio-mcp",
        version: "2.0.0",
        serverId: this.serverId,
        pid: process.pid,
        mode: this.mode,
        host: this.host,
        port: this.port,
        uptimeMs: Date.now() - this.startedAt,
        sessionsCount: this.sessions.size,
        activeSessionId: this.activeSessionId,
      });
    }

    // 2. Studio Register
    if (method === "POST" && pathname === "/studio/register") {
      const body = await readJsonBody(req);
      const sessionId =
        typeof body.sessionId === "string" && body.sessionId.trim()
          ? body.sessionId.trim()
          : `studio-${crypto.randomBytes(4).toString("hex")}`;
      const now = Date.now();
      const session = {
        sessionId,
        placeId: body.placeId ?? 0,
        placeName: String(body.placeName || "Untitled Place"),
        gameId: body.gameId ?? 0,
        creatorId: body.creatorId ?? 0,
        studioVersion: String(body.studioVersion || "unknown"),
        pluginVersion: String(body.pluginVersion || "2.0.0"),
        isEdit: body.isEdit ?? true,
        isRunning: body.isRunning ?? false,
        isClient: body.isClient ?? false,
        isServer: body.isServer ?? false,
        connectedAt: this.sessions.get(sessionId)?.connectedAt || now,
        lastSeen: now,
      };
      this.sessions.set(sessionId, session);
      if (!this.commandQueues.has(sessionId)) this.commandQueues.set(sessionId, []);
      if (!this.consoleLogs.has(sessionId)) this.consoleLogs.set(sessionId, []);
      if (!this.activeSessionId || !this.sessions.has(this.activeSessionId)) {
        this.activeSessionId = sessionId;
      }
      logger.info("Roblox Studio session registered", {
        sessionId,
        placeName: session.placeName,
        placeId: session.placeId,
      });
      return sendJson(res, 200, {
        ok: true,
        sessionId,
        activeSessionId: this.activeSessionId,
        serverVersion: "2.0.0",
      });
    }

    // 3. Studio Heartbeat
    if (method === "POST" && pathname === "/studio/heartbeat") {
      const body = await readJsonBody(req);
      const session = this.sessions.get(body.sessionId);
      if (session) {
        session.lastSeen = Date.now();
        if (body.placeName) session.placeName = String(body.placeName);
        if (body.placeId !== undefined) session.placeId = body.placeId;
        if (body.isEdit !== undefined) session.isEdit = Boolean(body.isEdit);
        if (body.isRunning !== undefined) session.isRunning = Boolean(body.isRunning);
      }
      return sendJson(res, 200, { ok: true });
    }

    // 4. Studio Long-Poll
    if (method === "GET" && pathname === "/studio/poll") {
      const sessionId = url.searchParams.get("sessionId");
      if (!sessionId) {
        return sendJson(res, 400, { ok: false, errorCode: "MISSING_SESSION_ID", error: "Missing sessionId" });
      }
      this.stats.totalPolls++;

      let session = this.sessions.get(sessionId);
      if (!session) {
        const now = Date.now();
        session = {
          sessionId,
          placeId: 0,
          placeName: "Reconnected Place",
          gameId: 0,
          creatorId: 0,
          studioVersion: "unknown",
          pluginVersion: "2.0.0",
          isEdit: true,
          isRunning: false,
          isClient: false,
          isServer: false,
          connectedAt: now,
          lastSeen: now,
        };
        this.sessions.set(sessionId, session);
        this.commandQueues.set(sessionId, []);
        this.consoleLogs.set(sessionId, []);
        if (!this.activeSessionId || !this.sessions.has(this.activeSessionId)) {
          this.activeSessionId = sessionId;
        }
      } else {
        session.lastSeen = Date.now();
      }

      const pendingNow = this._drainValidCommands(sessionId);
      if (pendingNow.length > 0) {
        return sendJson(res, 200, { ok: true, commands: pendingNow });
      }

      // Close any stale previous poll waiter for this session
      const existingWaiter = this.pollWaiters.get(sessionId);
      if (existingWaiter) {
        clearTimeout(existingWaiter.timer);
        this.pollWaiters.delete(sessionId);
        sendJson(existingWaiter.res, 200, { ok: true, commands: [] });
      }

      const timeoutMs = clampInt(url.searchParams.get("timeoutMs"), POLL_TIMEOUT_MS, 1000, 30000);

      const timer = setTimeout(() => {
        if (this.pollWaiters.get(sessionId)?.res === res) {
          this.pollWaiters.delete(sessionId);
          sendJson(res, 200, { ok: true, commands: [] });
        }
      }, timeoutMs);

      this.pollWaiters.set(sessionId, { res, timer });

      // CRITICAL Node 20+ fix: listen on `res`, NOT `req`!
      res.on("close", () => {
        if (this.pollWaiters.get(sessionId)?.res === res) {
          clearTimeout(timer);
          this.pollWaiters.delete(sessionId);
        }
      });
      return;
    }

    // 5. Studio Command Result
    if (method === "POST" && pathname === "/studio/result") {
      const body = await readJsonBody(req);
      const { commandId } = body;
      const pending = this.pendingCommands.get(commandId);
      if (!pending) {
        return sendJson(res, 200, { ok: true, note: "Command already resolved or timed out" });
      }
      clearTimeout(pending.timer);
      if (pending.abortCleanup) pending.abortCleanup();
      this.pendingCommands.delete(commandId);

      const session = this.sessions.get(pending.sessionId);
      if (session) session.lastSeen = Date.now();

      const durationMs = Date.now() - pending.startedAt;
      const succeeded = body.ok !== false && !body.error;
      if (succeeded) {
        this.stats.commandsSucceeded++;
        this._recordHistory({
          commandId,
          sessionId: pending.sessionId,
          domain: pending.domain,
          operation: pending.operation,
          ok: true,
          durationMs,
          timestamp: new Date().toISOString(),
        });
        pending.resolve({
          ok: true,
          sessionId: pending.sessionId,
          domain: pending.domain,
          operation: pending.operation,
          durationMs,
          data: body.data ?? null,
          logs: Array.isArray(body.logs) ? body.logs : [],
        });
      } else {
        this.stats.commandsFailed++;
        this._recordHistory({
          commandId,
          sessionId: pending.sessionId,
          domain: pending.domain,
          operation: pending.operation,
          ok: false,
          errorCode: "STUDIO_EXECUTION_ERROR",
          error: String(body.error || "Unknown Studio error").slice(0, 200),
          durationMs,
          timestamp: new Date().toISOString(),
        });
        pending.resolve({
          ok: false,
          errorCode: "STUDIO_EXECUTION_ERROR",
          retryable: false,
          sessionId: pending.sessionId,
          domain: pending.domain,
          operation: pending.operation,
          durationMs,
          error: String(body.error || "Unknown error inside Roblox Studio"),
          logs: Array.isArray(body.logs) ? body.logs : [],
        });
      }
      return sendJson(res, 200, { ok: true });
    }

    // 6. Studio Console Logs Push
    if (method === "POST" && pathname === "/studio/logs") {
      const body = await readJsonBody(req);
      const sessionId = body.sessionId || this.activeSessionId;
      if (sessionId) {
        if (!this.consoleLogs.has(sessionId)) this.consoleLogs.set(sessionId, []);
        const buf = this.consoleLogs.get(sessionId);
        const entries = Array.isArray(body.entries) ? body.entries : [body];
        for (const entry of entries) {
          if (!entry || typeof entry !== "object") continue;
          buf.push({
            timestamp: entry.timestamp || new Date().toISOString(),
            type: String(entry.type || "MessageOutput"),
            message: String(entry.message ?? ""),
          });
        }
        if (buf.length > MAX_CONSOLE_LOGS) {
          buf.splice(0, buf.length - MAX_CONSOLE_LOGS);
        }
      }
      return sendJson(res, 200, { ok: true });
    }

    // 7. Proxy API: Dispatch
    if (method === "POST" && pathname === "/api/dispatch") {
      const body = await readJsonBody(req);
      const result = await this._dispatchLocal(body);
      return sendJson(res, 200, result);
    }

    // 8. Proxy API: Sessions
    if (method === "GET" && pathname === "/api/sessions") {
      return sendJson(res, 200, this._getSessionsLocal());
    }

    // 9. Proxy API: Active Session
    if (method === "POST" && pathname === "/api/active-session") {
      const body = await readJsonBody(req);
      return sendJson(res, 200, this._setActiveSessionLocal(body.sessionId));
    }

    // 10. Proxy API: Status
    if (method === "GET" && pathname === "/api/status") {
      return sendJson(res, 200, this._getStatusLocal());
    }

    // 11. Proxy API: Console Logs
    if (method === "GET" && pathname === "/api/logs") {
      const sessionId = url.searchParams.get("sessionId") || undefined;
      const limit = clampInt(url.searchParams.get("limit"), 100, 1, MAX_CONSOLE_LOGS);
      const clear = url.searchParams.get("clear") === "1";
      return sendJson(res, 200, this._getConsoleLogsLocal(sessionId, limit, clear));
    }

    // 12. Proxy API: Command History
    if (method === "GET" && pathname === "/api/history") {
      const limit = clampInt(url.searchParams.get("limit"), 50, 1, MAX_HISTORY);
      return sendJson(res, 200, this._getHistoryLocal(limit));
    }

    sendJson(res, 404, { ok: false, errorCode: "NOT_FOUND", error: `Unknown endpoint: ${method} ${pathname}` });
  }

  _getSessionsLocal() {
    this._pruneStaleSessions();
    const sessions = [...this.sessions.values()].map((s) => ({
      ...s,
      isActive: s.sessionId === this.activeSessionId,
      pollingConnected: this.pollWaiters.has(s.sessionId),
      lastSeenAgoMs: Date.now() - s.lastSeen,
    }));
    return {
      ok: true,
      mode: this.mode,
      activeSessionId: this.activeSessionId,
      count: sessions.length,
      sessions,
    };
  }

  _setActiveSessionLocal(sessionId) {
    this._pruneStaleSessions();
    if (!sessionId || !this.sessions.has(sessionId)) {
      return {
        ok: false,
        errorCode: "SESSION_NOT_FOUND",
        error: `Session '${sessionId}' is not connected.`,
        available: [...this.sessions.keys()],
      };
    }
    this.activeSessionId = sessionId;
    return { ok: true, activeSessionId: sessionId, session: this.sessions.get(sessionId) };
  }

  _getStatusLocal() {
    this._pruneStaleSessions();
    return {
      ok: true,
      mode: this.mode,
      serverId: this.serverId,
      pid: process.pid,
      url: `http://${this.host}:${this.port}`,
      uptimeMs: Date.now() - this.startedAt,
      sessionsCount: this.sessions.size,
      activeSessionId: this.activeSessionId,
      pendingCommandsCount: this.pendingCommands.size,
      stats: { ...this.stats },
    };
  }

  _getHistoryLocal(limit = 50) {
    const n = clampInt(limit, 50, 1, MAX_HISTORY);
    const items = this.history.slice(-n);
    return { ok: true, count: items.length, history: items };
  }

  _getConsoleLogsLocal(requestedSessionId, limit = 100, clear = false) {
    const n = clampInt(limit, 100, 1, MAX_CONSOLE_LOGS);
    let sessionId = requestedSessionId;
    if (!sessionId) {
      const resolved = this._resolveTargetSession(undefined);
      sessionId = typeof resolved === "string" ? resolved : null;
    }
    if (!sessionId) {
      return { ok: true, sessionId: null, count: 0, logs: [] };
    }
    const buf = this.consoleLogs.get(sessionId) || [];
    const slice = buf.slice(-n);
    if (clear) buf.length = 0;
    return { ok: true, sessionId, count: slice.length, logs: slice };
  }

  async _dispatchLocal({ domain, operation, args = {}, sessionId, datamodelType = "Edit", timeoutMs = 30_000, signal }) {
    if (this.mode === "stopped") {
      return { ok: false, errorCode: "BRIDGE_STOPPED", retryable: false, error: "Bridge is stopped." };
    }

    // If targeting Server or Client playtest DataModel, route through NativeStudioBridge C++ engine!
    if (datamodelType && datamodelType !== "Edit" && this.native?.enabled) {
      return this.native.dispatchZalvryxHandler(domain, operation, args, {
        sessionId,
        datamodelType,
        timeoutMs,
      });
    }

    const resolved = this._resolveTargetSession(sessionId);
    if (!resolved || (typeof resolved === "object" && resolved.missing)) {
      // Automatic Hybrid Fallback to Roblox's official C++ StudioMCP.exe engine (ZERO HTTP permissions needed!)
      if (this.native?.enabled) {
        return this.native.dispatchZalvryxHandler(domain, operation, args, {
          sessionId,
          datamodelType: datamodelType || "Edit",
          timeoutMs,
        });
      }
      if (resolved && typeof resolved === "object" && resolved.missing) {
        return {
          ok: false,
          errorCode: "SESSION_NOT_FOUND",
          retryable: false,
          error: resolved.error,
        };
      }
      return {
        ok: false,
        errorCode: "NO_STUDIO_SESSION",
        retryable: true,
        error:
          "No hay ninguna instancia de Roblox Studio conectada. Usa Studio(operation='open_new_baseplate') o abre un Place en Roblox Studio.",
        bridgeUrl: `http://${this.host}:${this.port}`,
      };
    }

    const targetSessionId = resolved;
    const safeTimeout = clampInt(timeoutMs, 30_000, 500, 300_000);
    const commandId = `cmd-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    const command = {
      commandId,
      domain,
      operation,
      args,
      createdAt: Date.now(),
      expiresAt: Date.now() + safeTimeout,
    };

    if (signal?.aborted) {
      this.stats.commandsCancelled++;
      return {
        ok: false,
        errorCode: "COMMAND_CANCELLED",
        retryable: false,
        error: `Command ${domain}.${operation} was cancelled before dispatch.`,
      };
    }

    this.stats.commandsDispatched++;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (payload) => {
        if (settled) return;
        settled = true;
        resolve(payload);
      };

      const onAbort = () => {
        clearTimeout(timer);
        this.pendingCommands.delete(commandId);
        this._removeQueuedCommand(targetSessionId, commandId);
        this.stats.commandsCancelled++;
        finish({
          ok: false,
          errorCode: "COMMAND_CANCELLED",
          retryable: false,
          sessionId: targetSessionId,
          domain,
          operation,
          error: `Command ${domain}.${operation} cancelled by MCP client.`,
        });
      };

      let abortCleanup = null;
      if (signal) {
        signal.addEventListener("abort", onAbort, { once: true });
        abortCleanup = () => signal.removeEventListener("abort", onAbort);
      }

      const timer = setTimeout(() => {
        if (abortCleanup) abortCleanup();
        this.pendingCommands.delete(commandId);
        this._removeQueuedCommand(targetSessionId, commandId);
        this.stats.commandsFailed++;
        this._recordHistory({
          commandId,
          sessionId: targetSessionId,
          domain,
          operation,
          ok: false,
          errorCode: "STUDIO_TIMEOUT",
          durationMs: safeTimeout,
          timestamp: new Date().toISOString(),
        });
        finish({
          ok: false,
          errorCode: "STUDIO_TIMEOUT",
          retryable: true,
          sessionId: targetSessionId,
          domain,
          operation,
          error: `Timeout (${safeTimeout}ms) esperando respuesta de Roblox Studio para ${domain}.${operation}.`,
        });
      }, safeTimeout);

      this.pendingCommands.set(commandId, {
        resolve: finish,
        timer,
        abortCleanup,
        sessionId: targetSessionId,
        startedAt: Date.now(),
        domain,
        operation,
      });

      if (!this.commandQueues.has(targetSessionId)) {
        this.commandQueues.set(targetSessionId, []);
      }
      this.commandQueues.get(targetSessionId).push(command);
      this._flushWaiter(targetSessionId);
    });
  }

  async _proxyFetch(pathname, options = {}, localFallback = null) {
    if (this.mode === "stopped") {
      return { ok: false, errorCode: "BRIDGE_STOPPED", retryable: false, error: "Bridge is stopped." };
    }

    const fetchTimeout = clampInt(options.timeoutMs, 30_000, 1000, 300_000) + 5_000;
    const url = `http://${this.host}:${this.port}${pathname}`;

    const doFetch = async () => {
      const signals = [AbortSignal.timeout(fetchTimeout)];
      if (options.signal) signals.push(options.signal);
      const combinedSignal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];

      const res = await fetch(url, {
        method: options.method || "GET",
        headers: { "Content-Type": "application/json" },
        body: options.body
          ? JSON.stringify(options.body, (_k, v) => (typeof v === "bigint" ? v.toString() : v))
          : undefined,
        signal: combinedSignal,
      });
      const text = await res.text();
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return {
          ok: false,
          errorCode: "HUB_INVALID_RESPONSE",
          retryable: true,
          error: `Hub returned non-JSON HTTP ${res.status}: ${text.slice(0, 160)}`,
        };
      }
      if (!res.ok && parsed.ok !== false) {
        return {
          ok: false,
          errorCode: "HUB_HTTP_ERROR",
          retryable: res.status >= 500,
          error: parsed.error || `Hub HTTP ${res.status}`,
        };
      }
      return parsed;
    };

    try {
      return await doFetch();
    } catch (err) {
      if (options.signal?.aborted) {
        return { ok: false, errorCode: "COMMAND_CANCELLED", retryable: false, error: "Request cancelled." };
      }

      // Hub died! Attempt automatic failover election to become the new Hub.
      logger.warn(`Proxy fetch to ${pathname} failed (${err.message}); attempting Hub failover...`);
      const newMode = await this._attemptHubFailover();
      if (newMode === "hub" && typeof localFallback === "function") {
        return localFallback();
      }
      if (newMode === "proxy") {
        try {
          return await doFetch();
        } catch (retryErr) {
          return {
            ok: false,
            errorCode: "HUB_UNREACHABLE",
            retryable: true,
            error: `Hub unreachable after failover retry: ${retryErr.message}`,
          };
        }
      }
      return {
        ok: false,
        errorCode: "HUB_UNREACHABLE",
        retryable: true,
        error: `Hub unreachable: ${err.message}`,
      };
    }
  }

  // Public API (transparently works in Hub Mode and Proxy Mode with automatic failover)
  async dispatch(domain, operation, args = {}, options = {}) {
    if (this.mode === "stopped") {
      return { ok: false, errorCode: "BRIDGE_STOPPED", retryable: false, error: "Bridge is stopped." };
    }
    const timeoutMs = clampInt(options.timeoutMs ?? args?.timeoutMs, 30_000, 500, 300_000);
    const payload = {
      domain,
      operation,
      args,
      sessionId: options.sessionId || args?.sessionId,
      datamodelType: options.datamodelType || args?.datamodelType || "Edit",
      timeoutMs,
    };
    if (this.mode === "proxy") {
      const proxyRes = await this._proxyFetch(
        "/api/dispatch",
        { method: "POST", body: payload, timeoutMs, signal: options.signal },
        () => this._dispatchLocal({ ...payload, signal: options.signal })
      );
      if (proxyRes?.errorCode === "NO_STUDIO_SESSION" && this.native?.enabled) {
        return this.native.dispatchZalvryxHandler(domain, operation, args, {
          sessionId: payload.sessionId,
          datamodelType: payload.datamodelType,
          timeoutMs,
        });
      }
      return proxyRes;
    }
    return this._dispatchLocal({ ...payload, signal: options.signal });
  }

  async listSessions() {
    if (this.mode === "stopped") return { ok: false, errorCode: "BRIDGE_STOPPED", sessions: [] };
    const httpRes =
      this.mode === "proxy"
        ? await this._proxyFetch("/api/sessions", {}, () => this._getSessionsLocal())
        : this._getSessionsLocal();

    if (this.native?.enabled) {
      const nativeRes = await this.native.listStudios({ waitIfEmpty: (httpRes.sessions?.length || 0) === 0 });
      const nativeStudios = (nativeRes.studios || []).map((s) => ({
        sessionId: s.id,
        studioId: s.id,
        transport: "native_studiomcp",
        placeId: s.placeId,
        universeId: s.universeId,
        placeName: s.name,
        mode: s.mode,
        persistedToCloud: s.persistedToCloud,
        state: s.state,
        isActive: s.id === nativeRes.activeStudioId,
      }));
      const merged = [...(httpRes.sessions || []), ...nativeStudios];
      return {
        ok: true,
        mode: this.mode,
        studioProcessRunning: nativeRes.studioProcessRunning,
        activeSessionId: httpRes.activeSessionId || nativeRes.activeStudioId || null,
        count: merged.length,
        httpSessionsCount: httpRes.sessions?.length || 0,
        nativeStudiosCount: nativeStudios.length,
        sessions: merged,
      };
    }
    return httpRes;
  }

  async setActiveSession(sessionId) {
    if (this.mode === "stopped") return { ok: false, errorCode: "BRIDGE_STOPPED" };
    if (this.mode === "proxy") {
      return this._proxyFetch(
        "/api/active-session",
        { method: "POST", body: { sessionId } },
        () => this._setActiveSessionLocal(sessionId)
      );
    }
    return this._setActiveSessionLocal(sessionId);
  }

  async getStatus() {
    if (this.mode === "stopped") return { ok: false, mode: "stopped", errorCode: "BRIDGE_STOPPED" };
    if (this.mode === "proxy") {
      return this._proxyFetch("/api/status", {}, () => this._getStatusLocal());
    }
    return this._getStatusLocal();
  }

  async getHistory(limit = 50) {
    if (this.mode === "stopped") return { ok: false, errorCode: "BRIDGE_STOPPED", history: [] };
    const n = clampInt(limit, 50, 1, MAX_HISTORY);
    if (this.mode === "proxy") {
      return this._proxyFetch(`/api/history?limit=${n}`, {}, () => this._getHistoryLocal(n));
    }
    return this._getHistoryLocal(n);
  }

  async getConsoleLogs(sessionId, limit = 100, clear = false) {
    if (this.mode === "stopped") return { ok: false, errorCode: "BRIDGE_STOPPED", logs: [] };
    const n = clampInt(limit, 100, 1, MAX_CONSOLE_LOGS);
    if (this.mode === "proxy") {
      const qs = new URLSearchParams();
      if (sessionId) qs.set("sessionId", sessionId);
      qs.set("limit", String(n));
      if (clear) qs.set("clear", "1");
      return this._proxyFetch(`/api/logs?${qs.toString()}`, {}, () =>
        this._getConsoleLogsLocal(sessionId, n, clear)
      );
    }
    const localLogs = this._getConsoleLogsLocal(sessionId, n, clear);
    if (localLogs.count === 0 && this.native?.enabled) {
      const studioId = await this.native.resolveStudioId(sessionId);
      if (studioId) {
        const natLogs = await this.native.callNativeTool("get_console_output", { studio_id: studioId }, 15_000);
        if (natLogs.ok) {
          return {
            ok: true,
            transport: "native_studiomcp",
            sessionId: studioId,
            output: natLogs.data,
          };
        }
      }
    }
    return localLogs;
  }
}
