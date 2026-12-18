/**
 * ZALVRYX ROBLOX STUDIO MCP v2.0 — HTTP LONG-POLL BRIDGE (BARREL)
 * Preserves public StudioBridge API while delegating HTTP, sessions, and queues to ./studio/*.
 */
import http from "node:http";
import crypto from "node:crypto";
import { logger } from "../logger.mjs";
import { NativeStudioBridge } from "./native-studio-bridge.mjs";
import {
  DEFAULT_HOST,
  DEFAULT_PORT,
  HttpBodyError,
  MAX_CONSOLE_LOGS,
  MAX_HISTORY,
  clampInt,
  sendJson,
} from "./studio/http-helpers.mjs";
import {
  getConsoleLogsLocal,
  getHistoryLocal,
  getSessionsLocal,
  getStatusLocal,
  pruneStaleSessions,
  setActiveSessionLocal,
} from "./studio/session-manager.mjs";
import { dispatchLocal } from "./studio/command-queue.mjs";
import { handleBridgeRequest } from "./studio/http-router.mjs";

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
        handleBridgeRequest(this, req, res).catch((err) => {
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
      pruneStaleSessions(this);
    }, 30_000);
    this._sweepTimer.unref?.();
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

    for (const pending of this.pendingCommands.values()) {
      clearTimeout(pending.timer);
      if (pending.abortCleanup) pending.abortCleanup();
      pending.resolve({
        ok: false,
        errorCode: "BRIDGE_STOPPED",
        retryable: true,
        error: "Bridge shutting down",
      });
    }
    this.pendingCommands.clear();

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
      const jitter = 40 + Math.floor(Math.random() * 140);
      await new Promise((r) => {
        const t = setTimeout(r, jitter);
        t.unref?.();
      });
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
        () => dispatchLocal(this, { ...payload, signal: options.signal })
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
    return dispatchLocal(this, { ...payload, signal: options.signal });
  }

  async listSessions() {
    if (this.mode === "stopped") return { ok: false, errorCode: "BRIDGE_STOPPED", sessions: [] };
    const httpRes =
      this.mode === "proxy"
        ? await this._proxyFetch("/api/sessions", {}, () => getSessionsLocal(this))
        : getSessionsLocal(this);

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
        () => setActiveSessionLocal(this, sessionId)
      );
    }
    return setActiveSessionLocal(this, sessionId);
  }

  async getStatus() {
    if (this.mode === "stopped") return { ok: false, mode: "stopped", errorCode: "BRIDGE_STOPPED" };
    if (this.mode === "proxy") {
      return this._proxyFetch("/api/status", {}, () => getStatusLocal(this));
    }
    return getStatusLocal(this);
  }

  async getHistory(limit = 50) {
    if (this.mode === "stopped") return { ok: false, errorCode: "BRIDGE_STOPPED", history: [] };
    const n = clampInt(limit, 50, 1, MAX_HISTORY);
    if (this.mode === "proxy") {
      return this._proxyFetch(`/api/history?limit=${n}`, {}, () => getHistoryLocal(this, n));
    }
    return getHistoryLocal(this, n);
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
        getConsoleLogsLocal(this, sessionId, n, clear)
      );
    }
    const localLogs = getConsoleLogsLocal(this, sessionId, n, clear);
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
