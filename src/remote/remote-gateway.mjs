/**
 * ZULVAKO — REMOTE MCP STREAMABLE HTTP GATEWAY (v8.2 Core)
 * Hosts OAuth 2.1 + StreamableHTTPServerTransport on 127.0.0.1:<port> (default 8765).
 */

import crypto from "node:crypto";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { PlusKernel } from "../plus/plus-kernel.mjs";
import { createZulvakoMcpServer } from "../../server.mjs";
import { OAuthStore } from "./oauth-store.mjs";
import { OAuthBodyError, createOAuthRouter, readBoundedBody } from "./oauth-router.mjs";
import { getRemotePolicy, isTunneledRequest } from "./remote-policy.mjs";
import { readRecentAuditEvents, renderLocalDashboardHtml } from "./local-dashboard.mjs";
import { LiveStreamAuthManager, handleLiveStreamRequest } from "./live-stream-routes.mjs";
import { applyPulseConfigLive, loadPulseConfig, notifyHudStateBestEffort } from "../plus/pulse-x-domain.mjs";
import { getDiagnostics } from "../plus/diagnostics.mjs";
import { VERSION } from "../../host/src/version.mjs";

const __remoteDir = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__remoteDir, "..", "..");
const MAX_MCP_BODY_BYTES = 4 * 1024 * 1024;
const SESSION_IDLE_TTL_MS = 30 * 60_000;

function sendJson(res, status, payload, extraHeaders = {}) {
  if (!res || res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

export class RemoteGateway {
  constructor(options = {}) {
    this.host = "127.0.0.1";
    this.port = options.port !== undefined ? Number(options.port) : Number(process.env.ZULVAKO_REMOTE_PORT || 8765);
    this.publicUrlOverride = options.publicUrl ? String(options.publicUrl).replace(/\/+$/, "") : null;
    this.remotePolicy = getRemotePolicy(options.remotePolicy);
    this.toolMode = options.toolMode || null;
    this.forceNewPin = Boolean(options.forceNewPin);
    this.verbose = Boolean(options.verbose);
    this.onLog = typeof options.onLog === "function" ? options.onLog : null;
    this.onPinIssued = typeof options.onPinIssued === "function" ? options.onPinIssued : null;
    this._notifyHud = typeof options.notifyHud === "function" ? options.notifyHud : notifyHudStateBestEffort;
    this.maxSessions = options.maxSessions || 20;
    this.paused = Boolean(options.paused);
    this.kernel = options.kernel || new PlusKernel({ rootDir: ROOT_DIR, ...options.kernelOpts });
    this._ownsKernel = !options.kernel;
    this.store = new OAuthStore({ vaultDir: options.vaultDir || null });
    this.sessions = new Map(); // sessionId -> { transport, server, lastUsedAt }
    this.adminToken = crypto.randomBytes(32).toString("hex");
    this.streamAuth = new LiveStreamAuthManager({ enabled: options.liveStreamEnabled ?? null });
    this.server = null;
    this._sweepTimer = null;
    this.startedAt = Date.now();
    this.tunnelProvider = "none";
    this.tunnelState = "local";
    this.pulseXAlive = false;
    this.stats = {
      callsTotal: 0,
      callsError: 0,
      totalLatencyMs: 0,
      lastToolLabel: "",
      lastToolAt: 0,
      recentLatencies: [],
    };
  }

  getPublicBaseUrl() {
    if (this.publicUrlOverride) return this.publicUrlOverride;
    return `http://${this.host}:${this.port}`;
  }

  _buildAllowedHosts() {
    const hosts = new Set([
      `127.0.0.1:${this.port}`,
      `localhost:${this.port}`,
      "127.0.0.1",
      "localhost",
    ]);
    if (this.publicUrlOverride) {
      try {
        hosts.add(new URL(this.publicUrlOverride).host);
      } catch {}
    }
    return [...hosts];
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    return this.paused;
  }

  async start() {
    if (this._ownsKernel) {
      await this.kernel.init({ lazyRobloxBridge: true });
    }
    const paired = this.store.getPairedStats();
    const pinInfo = paired.clientsCount === 0 || this.forceNewPin
      ? this.store.issuePin()
      : { pin: null, expiresInSec: 0 };
    const oauthHandler = createOAuthRouter({
      store: this.store,
      getPublicBaseUrl: () => this.getPublicBaseUrl(),
      onPinIssued: (p) => this.onPinIssued?.(p),
      onLog: (m) => this.onLog?.(m),
    });

    this.server = http.createServer((req, res) => {
      if (this.verbose) {
        const t0 = Date.now();
        const pth = String(req.url || "").split("?")[0];
        res.once("finish", () => {
          if (pth === "/ui" || pth.startsWith("/admin/")) return;
          const ua = String(req.headers["user-agent"] || "-").slice(0, 40);
          const rpc = req.headers["mcp-session-id"] ? " sid" : "";
          this.onLog?.(`${new Date().toLocaleTimeString()} ${req.method} ${pth} -> ${res.statusCode} (${Date.now() - t0}ms)${rpc} [${ua}]`);
        });
      }
      this._handleRequest(req, res, oauthHandler).catch((err) => {
        const status = err instanceof OAuthBodyError ? err.status : 500;
        if (!res.headersSent) {
          sendJson(res, status, { ok: false, error: err?.message || String(err) });
        } else if (!res.writableEnded && !res.destroyed) {
          try { res.end(); } catch {}
        }
      });
    });

    // Keep-alive tuning prevents premature socket resets behind Tailscale / Cloudflare tunnels
    this.server.keepAliveTimeout = 65_000;
    this.server.headersTimeout = 70_000;
    this.server.requestTimeout = 130_000;

    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.port, this.host, () => {
        this.server.off("error", reject);
        const addr = this.server.address();
        if (addr && typeof addr === "object") this.port = addr.port;
        resolve();
      });
    });

    this._sweepTimer = setInterval(() => this._pruneIdleSessions(), 60_000);
    this._sweepTimer.unref?.();

    return {
      host: this.host,
      port: this.port,
      publicUrl: this.getPublicBaseUrl(),
      mcpUrl: `${this.getPublicBaseUrl()}/mcp`,
      localUiUrl: `http://${this.host}:${this.port}/ui`,
      pin: pinInfo.pin,
      pinExpiresInSec: pinInfo.expiresInSec,
      pairedClients: paired.clientsCount,
      remotePolicy: this.remotePolicy,
      adminToken: this.adminToken,
    };
  }

  async stop() {
    if (this._sweepTimer) {
      clearInterval(this._sweepTimer);
      this._sweepTimer = null;
    }
    this.streamAuth?.closeAllStreams();
    this.streamAuth?.revokeAll();
    for (const [, entry] of this.sessions.entries()) {
      try { await entry.transport.close(); } catch {}
      try { await entry.server.close(); } catch {}
    }
    this.sessions.clear();
    if (this.server) {
      const srv = this.server;
      this.server = null;
      if (typeof srv.closeAllConnections === "function") srv.closeAllConnections();
      await new Promise((resolve) => srv.close(() => resolve()));
    }
    this._notifyHud("idle", "", { isRemote: true }).catch(() => {});
    if (this._ownsKernel) {
      await this.kernel.shutdown();
    }
  }

  _pruneIdleSessions() {
    const now = Date.now();
    for (const [sid, entry] of this.sessions.entries()) {
      if (now - entry.lastUsedAt > SESSION_IDLE_TTL_MS) {
        this.sessions.delete(sid);
        Promise.resolve(entry.transport.close()).catch(() => {});
        Promise.resolve(entry.server.close()).catch(() => {});
      }
    }
  }

  _isAllowedOrigin(req) {
    const origin = req.headers.origin;
    if (origin === undefined) return true; // Non-browser / native HTTP clients omit Origin
    let parsed;
    try {
      parsed = new URL(String(origin));
    } catch {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]" || hostname === "::1") {
      return true;
    }
    if (this.publicUrlOverride) {
      try {
        if (parsed.origin === new URL(this.publicUrlOverride).origin) return true;
      } catch {}
    }
    return false;
  }

  _applyCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (origin && this._isAllowedOrigin(req)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID");
    res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id");
    res.setHeader("X-Accel-Buffering", "no");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
  }

  _isValidAdminRequest(req) {
    if (isTunneledRequest(req)) return false;
    const origin = req.headers.origin;
    if (origin !== undefined) {
      const allowedOrigins = new Set([`http://127.0.0.1:${this.port}`, `http://localhost:${this.port}`]);
      if (!allowedOrigins.has(String(origin))) return false;
    }
    const provided = String(req.headers["x-zulvako-admin-token"] || "");
    if (!provided || provided.length !== this.adminToken.length) return false;
    try {
      return crypto.timingSafeEqual(Buffer.from(provided, "utf8"), Buffer.from(this.adminToken, "utf8"));
    } catch {
      return false;
    }
  }

  _detectClientSource(req, clientName = "") {
    const combined = `${clientName || ""} ${req?.headers?.["user-agent"] || ""} ${req?.headers?.origin || ""}`.toLowerCase();
    if (/gemini|google-ai|googlebot|google/.test(combined)) return "gemini_app";
    if (/antigravity|agy/.test(combined)) return "antigravity";
    return "unknown";
  }

  _buildAdminStatus() {
    const rawPin = this.store.getActivePinInfo();
    const pinInfo = rawPin?.active
      ? { ...rawPin, expiresAt: Date.now() + Number(rawPin.expiresInSec || 0) * 1000 }
      : { ...rawPin, expiresAt: 0 };
    const avgLatencyMs = this.stats.callsTotal > 0 ? Math.round(this.stats.totalLatencyMs / this.stats.callsTotal) : 0;
    const now = Date.now();
    const sessionSummaries = [...this.sessions.entries()].map(([sid, entry]) => ({
      id: `${String(sid).slice(0, 8)}...`,
      source: entry.source || "unknown",
      idleSec: Math.max(0, Math.floor((now - Number(entry.lastUsedAt || now)) / 1000)),
    }));
    return {
      ok: true,
      service: "zulvako-remote",
      version: VERSION,
      toolMode: this.toolMode || process.env.ZULVAKO_REMOTE_TOOL_MODE || process.env.ZULVAKO_TOOL_MODE || "compact",
      publicUrl: this.getPublicBaseUrl(),
      tunnelProvider: this.tunnelProvider,
      tunnelState: this.tunnelState,
      uptimeSec: Math.max(0, Math.floor((now - this.startedAt) / 1000)),
      paused: this.paused,
      remotePolicy: this.remotePolicy,
      activeSessions: this.sessions.size,
      sessions: sessionSummaries,
      capabilities: {
        pulseX: Boolean(this.pulseXAlive),
        yt_dlp: Boolean(this.kernel?._cachedDoctor?.tools?.yt_dlp?.available ?? true),
        blender: Boolean(this.kernel?._cachedDoctor?.tools?.blender?.available ?? true),
        cdp: true,
      },
      stats: {
        callsTotal: this.stats.callsTotal,
        callsError: this.stats.callsError,
        avgLatencyMs,
        lastToolLabel: this.stats.lastToolLabel,
        lastToolAt: this.stats.lastToolAt,
        recentLatencies: this.stats.recentLatencies.slice(-8),
      },
      diagnostics: (() => {
        try {
          const d = getDiagnostics({ only_errors: true, limit: 6 });
          return { count: d?.count || 0, recent_errors: d?.entries || [] };
        } catch {
          return { count: 0, recent_errors: [] };
        }
      })(),
      pulseX: { alive: Boolean(this.pulseXAlive), config: loadPulseConfig() },
      liveStream: this.streamAuth ? this.streamAuth.getStatus() : { enabled: false, active_tokens: 0, active_streams: 0, token_required: true },
      clients: typeof this.store.listClients === "function" ? this.store.listClients() : [],
      pinInfo,
      auditEvents: readRecentAuditEvents(20),
    };
  }

  async _handleRequest(req, res, oauthHandler) {
    const url = new URL(req.url || "/", `http://${this.host}:${this.port}`);
    const pathname = url.pathname;
    const method = req.method || "GET";

    if (pathname === "/mcp" || pathname.startsWith("/.well-known/") || pathname === "/authorize" || pathname === "/token" || pathname === "/register" || pathname === "/revoke") {
      if (req.headers.origin !== undefined && !this._isAllowedOrigin(req)) {
        return sendJson(res, 403, {
          ok: false,
          error: "FORBIDDEN_ORIGIN: Origin no autorizado para este servidor MCP loopback.",
        });
      }
      this._applyCorsHeaders(req, res);
      if (method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }
    }

    // Strict local-only guard for /ui and /admin/*
    if (pathname === "/ui" || pathname.startsWith("/admin/")) {
      if (isTunneledRequest(req)) {
        return sendJson(res, 403, {
          ok: false,
          error: "FORBIDDEN_TUNNEL_ACCESS: /ui y /admin/* solo son accesibles localmente desde 127.0.0.1.",
        });
      }
      if (pathname === "/ui" && method === "GET") {
        const status = this._buildAdminStatus();
        const html = renderLocalDashboardHtml({
          port: this.port,
          publicUrl: this.getPublicBaseUrl(),
          adminToken: this.adminToken,
          paused: status.paused,
          remotePolicy: status.remotePolicy,
          activeSessions: status.activeSessions,
          pinInfo: status.pinInfo,
          auditEvents: status.auditEvents,
          version: status.version,
          toolMode: status.toolMode,
          tunnelProvider: status.tunnelProvider,
          tunnelState: status.tunnelState,
          uptimeSec: status.uptimeSec,
          stats: status.stats,
          pulseX: status.pulseX,
        });
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "X-Frame-Options": "DENY",
          "Referrer-Policy": "no-referrer",
        });
        res.end(html);
        return;
      }

      if (pathname.startsWith("/admin/")) {
        if (!this._isValidAdminRequest(req)) {
          return sendJson(res, 403, {
            ok: false,
            error: "FORBIDDEN_ADMIN_CSRF: Se requiere X-Zulvako-Admin-Token válido y Origin local.",
          });
        }
        if (pathname === "/admin/status" && method === "GET") {
          return sendJson(res, 200, this._buildAdminStatus());
        }
        if (pathname === "/admin/pause" && method === "POST") {
          this.setPaused(true);
          notifyHudStateBestEffort("idle", "", { isRemote: true }).catch(() => {});
          return sendJson(res, 200, { ok: true, paused: true });
        }
        if (pathname === "/admin/resume" && method === "POST") {
          this.setPaused(false);
          return sendJson(res, 200, { ok: true, paused: false });
        }
        if (pathname === "/admin/rotate-pin" && method === "POST") {
          const pin = this.store.issuePin();
          return sendJson(res, 200, { ok: true, pin: pin.pin, expiresInSec: pin.expiresInSec });
        }
        if (pathname === "/admin/revoke-all" && method === "POST") {
          this.store.revokeAllTokens();
          for (const [, entry] of this.sessions.entries()) {
            Promise.resolve(entry.transport.close()).catch(() => {});
            Promise.resolve(entry.server.close()).catch(() => {});
          }
          this.sessions.clear();
          return sendJson(res, 200, { ok: true, revoked_all: true });
        }
        if (pathname === "/admin/revoke-client" && method === "POST") {
          const raw = await readBoundedBody(req, 4 * 1024);
          let body = {};
          try { body = raw.trim() ? JSON.parse(raw) : {}; } catch { return sendJson(res, 400, { ok: false, error: "INVALID_JSON" }); }
          const cid = String(body.client_id || body.id || "").trim();
          if (!cid) return sendJson(res, 400, { ok: false, error: "MISSING_CLIENT_ID" });
          const r = this.store.revokeClient(cid);
          return sendJson(res, 200, r);
        }
        if (pathname === "/admin/policy" && method === "POST") {
          const raw = await readBoundedBody(req, 8 * 1024);
          let body = {};
          try {
            body = raw.trim() ? JSON.parse(raw) : {};
          } catch {
            return sendJson(res, 400, { ok: false, error: "INVALID_JSON" });
          }
          const nextPolicy = String(body.policy || "").trim().toLowerCase();
          if (!["readonly", "balanced", "full"].includes(nextPolicy)) {
            return sendJson(res, 400, { ok: false, error: "INVALID_POLICY: usa readonly | balanced | full." });
          }
          this.remotePolicy = nextPolicy;
          return sendJson(res, 200, { ok: true, remotePolicy: this.remotePolicy });
        }
        if (pathname === "/admin/pulse/toggle" && method === "POST") {
          const raw = await readBoundedBody(req, 8 * 1024);
          let body = {};
          try {
            body = raw.trim() ? JSON.parse(raw) : {};
          } catch {
            return sendJson(res, 400, { ok: false, error: "INVALID_JSON" });
          }
          const applied = await applyPulseConfigLive(body, {
            stopDaemonWhenDisabled: Boolean(body.stop_daemon),
            startDaemonWhenEnabled: Boolean(body.start_daemon),
          });
          this.pulseXAlive = Boolean(applied.daemon_running);
          return sendJson(res, 200, applied);
        }
        if (pathname === "/admin/stream/status" && method === "GET") {
          return sendJson(res, 200, { ok: true, ...this.streamAuth.getStatus() });
        }
        if (pathname === "/admin/stream/token" && method === "POST") {
          const raw = await readBoundedBody(req, 4 * 1024);
          let body = {};
          try { body = raw.trim() ? JSON.parse(raw) : {}; } catch { return sendJson(res, 400, { ok: false, error: "INVALID_JSON" }); }
          const issued = this.streamAuth.issueToken({ label: body.label || "ui", ttlMs: body.ttl_ms });
          return sendJson(res, 200, { ok: true, ...issued, mjpeg_url: `/stream/screen.mjpg?token=${issued.token}`, events_url: `/stream/events?token=${issued.token}` });
        }
        if (pathname === "/admin/stream/toggle" && method === "POST") {
          const raw = await readBoundedBody(req, 4 * 1024);
          let body = {};
          try { body = raw.trim() ? JSON.parse(raw) : {}; } catch { return sendJson(res, 400, { ok: false, error: "INVALID_JSON" }); }
          const next = typeof body.enabled === "boolean" ? body.enabled : !this.streamAuth.enabled;
          this.streamAuth.setEnabled(next);
          return sendJson(res, 200, { ok: true, ...this.streamAuth.getStatus() });
        }
      }
    }

    const handledStream = await handleLiveStreamRequest({
      req,
      res,
      url,
      port: this.port,
      publicUrl: this.publicUrlOverride,
      streamAuth: this.streamAuth,
      sendJson,
      fetchFrame: async (opts) => {
        const r = await this.kernel.execute("Workspace", { action: "pulse_see", args: { what: "live_frame", ...opts } }, { isRemote: true });
        return r?.data || r;
      },
    });
    if (handledStream) return;

    const handledOauth = await oauthHandler(req, res, url);
    if (handledOauth !== false) return;

    if (pathname === "/" && (method === "GET" || method === "HEAD")) {
      return sendJson(res, 200, { ok: true, service: "zulvako-remote", mcp: "/mcp" });
    }

    if (pathname === "/mcp") {
      return this._handleMcp(req, res);
    }

    sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
  }

  async _handleMcp(req, res) {
    const authHeader = String(req.headers.authorization || "");
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const token = bearerMatch ? bearerMatch[1].trim() : "";
    const tokenRecord = token ? this.store.verifyAccessToken(token) : null;

    if (!tokenRecord) {
      const resourceMetadata = `${this.getPublicBaseUrl()}/.well-known/oauth-protected-resource/mcp`;
      return sendJson(
        res,
        401,
        { error: "unauthorized", error_description: "Bearer token requerido o inválido." },
        { "WWW-Authenticate": `Bearer realm="zulvako", resource_metadata="${resourceMetadata}"` }
      );
    }

    if (this.paused) {
      return sendJson(res, 503, {
        error: "remote_paused",
        error_description: "El conector remoto de Zulvako está pausado por el kill-switch local.",
      });
    }

    const sessionId = req.headers["mcp-session-id"] ? String(req.headers["mcp-session-id"]) : null;
    const shortSid = sessionId ? `${sessionId.slice(0, 8)}...` : "-";

    // Track abrupt client disconnects (e.g. mobile Wi-Fi <-> cellular handoff or sleep)
    let clientAborted = false;
    const onAborted = () => {
      clientAborted = true;
      this.onLog?.(`[mcp] Client aborted ${req.method} /mcp (sid=${shortSid})`);
    };
    const onClose = () => {
      if (!res.writableEnded && !clientAborted) {
        clientAborted = true;
      }
    };
    req.once("aborted", onAborted);
    res.once("close", onClose);
    const cleanupSocketListeners = () => {
      req.removeListener("aborted", onAborted);
      res.removeListener("close", onClose);
    };

    try {
      if (sessionId && this.sessions.has(sessionId)) {
        const entry = this.sessions.get(sessionId);
        entry.lastUsedAt = Date.now();
        let parsedBody;
        if (req.method === "POST") {
          const raw = await readBoundedBody(req, MAX_MCP_BODY_BYTES);
          if (clientAborted) return;
          try {
            parsedBody = raw.trim() ? JSON.parse(raw) : undefined;
          } catch {
            return sendJson(res, 400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null });
          }
        }
        try {
          const reqT0 = Date.now();
          await entry.transport.handleRequest(req, res, parsedBody);
          if (req.method === "DELETE") {
            this.onLog?.(`[mcp] DELETE /mcp (sid=${shortSid}) -> ${res.statusCode}`);
          } else if (req.method === "POST" && parsedBody?.method === "tools/call") {
            const dt = Date.now() - reqT0;
            this.stats.callsTotal += 1;
            this.stats.totalLatencyMs += dt;
            if (res.statusCode >= 400) this.stats.callsError += 1;
            const tName = String(parsedBody?.params?.name || "tool");
            this.stats.lastToolLabel = tName;
            this.stats.lastToolAt = Date.now();
            this.stats.recentLatencies.push({ tool: tName, ms: dt, ok: res.statusCode < 400, at: Date.now() });
            if (this.stats.recentLatencies.length > 24) this.stats.recentLatencies.shift();
          }
        } catch (err) {
          if (clientAborted || res.destroyed) return;
          this.stats.callsError += 1;
          this.onLog?.(`[ERR] handleRequest session ${shortSid}: ${err?.message || err}`);
          if (!res.headersSent) {
            sendJson(res, 500, { jsonrpc: "2.0", error: { code: -32603, message: err?.message || "Internal MCP error" }, id: parsedBody?.id ?? null });
          }
        }
        return;
      }

      if (req.method === "POST") {
        const raw = await readBoundedBody(req, MAX_MCP_BODY_BYTES);
        if (clientAborted) return;
        let parsedBody;
        try {
          parsedBody = raw.trim() ? JSON.parse(raw) : undefined;
        } catch {
          return sendJson(res, 400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null });
        }

        if (!sessionId && isInitializeRequest(parsedBody)) {
          if (this.sessions.size >= this.maxSessions) {
            this._pruneIdleSessions();
            if (this.sessions.size >= this.maxSessions) {
              const oldestKey = this.sessions.keys().next().value;
              const oldest = this.sessions.get(oldestKey);
              this.sessions.delete(oldestKey);
              Promise.resolve(oldest?.transport?.close()).catch(() => {});
              Promise.resolve(oldest?.server?.close()).catch(() => {});
            }
          }

          let activeSessionId = null;
          const reqSource = this._detectClientSource(req, String(parsedBody?.params?.clientInfo?.name || ""));
          const mcpServer = createZulvakoMcpServer(this.kernel, {
            isRemote: true,
            source: reqSource,
            toolMode: this.toolMode || undefined,
            remotePolicy: () => this.remotePolicy,
            isPaused: () => this.paused,
            defaultSessionId: () => activeSessionId,
          });

          const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => crypto.randomUUID(),
            enableDnsRebindingProtection: true,
            allowedHosts: this._buildAllowedHosts(),
            onsessioninitialized: (sid) => {
              activeSessionId = sid;
              this.sessions.set(sid, { transport, server: mcpServer, source: reqSource, lastUsedAt: Date.now() });
              this.onLog?.(`[mcp] initialize (sid=${sid.slice(0, 8)}..., source=${reqSource})`);
            },
            onsessionclosed: (sid) => {
              this.kernel?.sessionStore?.clear?.(sid);
              const had = this.sessions.delete(sid);
              if (had && this.sessions.size === 0) {
                this._notifyHud("idle", "", { isRemote: true }).catch(() => {});
              }
            },
          });
          transport.onclose = () => {
            if (transport.sessionId) {
              this.kernel?.sessionStore?.clear?.(transport.sessionId);
              const had = this.sessions.delete(transport.sessionId);
              if (had && this.sessions.size === 0) {
                this._notifyHud("idle", "", { isRemote: true }).catch(() => {});
              }
            }
          };

          await mcpServer.connect(transport);
          await transport.handleRequest(req, res, parsedBody);
          this._notifyHud("standby", "", {
            isRemote: true,
            source: reqSource || "gemini_app",
            icon: "gemini",
            ttlMs: 45000,
            pillHidden: true,
            stayStandby: true,
            standbyMs: 40000,
            ensureRunning: true,
          }).catch(() => {});
          return;
        }
      }

      if (sessionId) {
        this.onLog?.(`[mcp] Expired or unknown session ${req.method} /mcp (sid=${shortSid})`);
      }
      return sendJson(res, sessionId ? 404 : 400, {
        jsonrpc: "2.0",
        error: {
          code: sessionId ? -32001 : -32000,
          message: sessionId
            ? "Session not found or expired. Re-initialize with a fresh initialize handshake."
            : "Bad Request: missing or invalid Mcp-Session-Id",
        },
        id: null,
      });
    } finally {
      cleanupSocketListeners();
    }
  }
}
