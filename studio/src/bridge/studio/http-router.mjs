/**
 * HTTP Request Router for StudioBridge.
 */
import {
  MAX_CONSOLE_LOGS,
  MAX_HISTORY,
  MAX_SESSIONS,
  POLL_TIMEOUT_MS,
  clampInt,
  isValidLocalHostHeader,
  readJsonBody,
  sendJson,
} from "./http-helpers.mjs";
import {
  getConsoleLogsLocal,
  getHistoryLocal,
  getSessionsLocal,
  getStatusLocal,
  pruneStaleSessions,
  pushConsoleLogs,
  registerSession,
  setActiveSessionLocal,
} from "./session-manager.mjs";
import {
  dispatchLocal,
  drainValidCommands,
  resolveCommandResult,
} from "./command-queue.mjs";

export async function handleBridgeRequest(bridge, req, res) {
  if (!isValidLocalHostHeader(req)) {
    return sendJson(res, 403, { ok: false, errorCode: "INVALID_HOST", error: "Host header must be localhost/127.0.0.1" });
  }

  let url;
  try {
    url = new URL(req.url || "/", `http://${bridge.host}:${bridge.port}`);
  } catch {
    return sendJson(res, 400, { ok: false, errorCode: "INVALID_URL", error: "Malformed request URL" });
  }
  const pathname = url.pathname;
  const method = req.method || "GET";

  if (method === "GET" && pathname === "/health") {
    pruneStaleSessions(bridge);
    return sendJson(res, 200, {
      ok: true,
      service: "zulvako-roblox-studio-mcp",
      version: "2.0.0",
      serverId: bridge.serverId,
      pid: process.pid,
      mode: bridge.mode,
      host: bridge.host,
      port: bridge.port,
      uptimeMs: Date.now() - bridge.startedAt,
      sessionsCount: bridge.sessions.size,
      activeSessionId: bridge.activeSessionId,
    });
  }

  if (method === "POST" && pathname === "/studio/register") {
    const body = await readJsonBody(req);
    return sendJson(res, 200, registerSession(bridge, body));
  }

  if (method === "POST" && pathname === "/studio/heartbeat") {
    const body = await readJsonBody(req);
    const session = bridge.sessions.get(body.sessionId);
    if (session) {
      session.lastSeen = Date.now();
      if (body.placeName) session.placeName = String(body.placeName);
      if (body.placeId !== undefined) session.placeId = body.placeId;
      if (body.isEdit !== undefined) session.isEdit = Boolean(body.isEdit);
      if (body.isRunning !== undefined) session.isRunning = Boolean(body.isRunning);
    }
    return sendJson(res, 200, { ok: true });
  }

  if (method === "GET" && pathname === "/studio/poll") {
    const sessionId = url.searchParams.get("sessionId");
    if (!sessionId) {
      return sendJson(res, 400, { ok: false, errorCode: "MISSING_SESSION_ID", error: "Missing sessionId" });
    }
    bridge.stats.totalPolls++;

    let session = bridge.sessions.get(sessionId);
    if (!session) {
      if (bridge.sessions.size >= MAX_SESSIONS) {
        return sendJson(res, 429, { ok: false, errorCode: "TOO_MANY_SESSIONS", error: "Maximum session limit reached" });
      }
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
      bridge.sessions.set(sessionId, session);
      bridge.commandQueues.set(sessionId, []);
      bridge.consoleLogs.set(sessionId, []);
      if (!bridge.activeSessionId || !bridge.sessions.has(bridge.activeSessionId)) {
        bridge.activeSessionId = sessionId;
      }
    } else {
      session.lastSeen = Date.now();
    }

    const pendingNow = drainValidCommands(bridge, sessionId);
    if (pendingNow.length > 0) {
      return sendJson(res, 200, { ok: true, commands: pendingNow });
    }

    const existingWaiter = bridge.pollWaiters.get(sessionId);
    if (existingWaiter) {
      clearTimeout(existingWaiter.timer);
      bridge.pollWaiters.delete(sessionId);
      sendJson(existingWaiter.res, 200, { ok: true, commands: [] });
    }

    const timeoutMs = clampInt(url.searchParams.get("timeoutMs"), POLL_TIMEOUT_MS, 1000, 30000);
    const timer = setTimeout(() => {
      if (bridge.pollWaiters.get(sessionId)?.res === res) {
        bridge.pollWaiters.delete(sessionId);
        sendJson(res, 200, { ok: true, commands: [] });
      }
    }, timeoutMs);
    timer.unref?.();

    bridge.pollWaiters.set(sessionId, { res, timer });

    res.on("close", () => {
      if (bridge.pollWaiters.get(sessionId)?.res === res) {
        clearTimeout(timer);
        bridge.pollWaiters.delete(sessionId);
      }
    });
    return;
  }

  if (method === "POST" && pathname === "/studio/result") {
    const body = await readJsonBody(req);
    return sendJson(res, 200, resolveCommandResult(bridge, body));
  }

  if (method === "POST" && pathname === "/studio/logs") {
    const body = await readJsonBody(req);
    return sendJson(res, 200, pushConsoleLogs(bridge, body));
  }

  if (method === "POST" && pathname === "/api/dispatch") {
    const body = await readJsonBody(req);
    const result = await dispatchLocal(bridge, body);
    return sendJson(res, 200, result);
  }

  if (method === "GET" && pathname === "/api/sessions") {
    return sendJson(res, 200, getSessionsLocal(bridge));
  }

  if (method === "POST" && pathname === "/api/active-session") {
    const body = await readJsonBody(req);
    return sendJson(res, 200, setActiveSessionLocal(bridge, body.sessionId));
  }

  if (method === "GET" && pathname === "/api/status") {
    return sendJson(res, 200, getStatusLocal(bridge));
  }

  if (method === "GET" && pathname === "/api/logs") {
    const sessionId = url.searchParams.get("sessionId") || undefined;
    const limit = clampInt(url.searchParams.get("limit"), 100, 1, MAX_CONSOLE_LOGS);
    const clear = url.searchParams.get("clear") === "1";
    return sendJson(res, 200, getConsoleLogsLocal(bridge, sessionId, limit, clear));
  }

  if (method === "GET" && pathname === "/api/history") {
    const limit = clampInt(url.searchParams.get("limit"), 50, 1, MAX_HISTORY);
    return sendJson(res, 200, getHistoryLocal(bridge, limit));
  }

  sendJson(res, 404, { ok: false, errorCode: "NOT_FOUND", error: `Unknown endpoint: ${method} ${pathname}` });
}
