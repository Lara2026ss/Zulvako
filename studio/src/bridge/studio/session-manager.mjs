/**
 * Session, History & Console Log State Management for StudioBridge.
 */
import crypto from "node:crypto";
import { logger } from "../../logger.mjs";
import {
  MAX_CONSOLE_LOGS,
  MAX_HISTORY,
  MAX_SESSIONS,
  SESSION_STALE_MS,
  clampInt,
} from "./http-helpers.mjs";

export function recordHistory(bridge, entry) {
  bridge.history.push(entry);
  if (bridge.history.length > MAX_HISTORY) {
    bridge.history.splice(0, bridge.history.length - MAX_HISTORY);
  }
}

export function pruneStaleSessions(bridge) {
  const now = Date.now();
  for (const [id, session] of bridge.sessions.entries()) {
    if (now - session.lastSeen > SESSION_STALE_MS && !bridge.pollWaiters.has(id)) {
      bridge.sessions.delete(id);
      bridge.commandQueues.delete(id);
      bridge.consoleLogs.delete(id);

      for (const [cmdId, pending] of bridge.pendingCommands.entries()) {
        if (pending.sessionId === id) {
          clearTimeout(pending.timer);
          if (pending.abortCleanup) pending.abortCleanup();
          bridge.pendingCommands.delete(cmdId);
          bridge.stats.commandsFailed++;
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

      if (bridge.activeSessionId === id) {
        const next = bridge.sessions.keys().next();
        bridge.activeSessionId = next.done ? null : next.value;
      }
    }
  }
}

export function resolveTargetSession(bridge, requestedSessionId) {
  pruneStaleSessions(bridge);
  if (requestedSessionId) {
    if (bridge.sessions.has(requestedSessionId)) return requestedSessionId;
    return {
      missing: true,
      error: `Roblox Studio session '${requestedSessionId}' not found. Connected: ${[...bridge.sessions.keys()].join(", ") || "none"}`,
    };
  }
  if (bridge.activeSessionId && bridge.sessions.has(bridge.activeSessionId)) {
    return bridge.activeSessionId;
  }
  const first = bridge.sessions.keys().next();
  if (!first.done) {
    bridge.activeSessionId = first.value;
    return first.value;
  }
  return null;
}

export function registerSession(bridge, body = {}) {
  pruneStaleSessions(bridge);
  const sessionId =
    typeof body.sessionId === "string" && body.sessionId.trim()
      ? body.sessionId.trim()
      : `studio-${crypto.randomBytes(4).toString("hex")}`;

  if (!bridge.sessions.has(sessionId) && bridge.sessions.size >= MAX_SESSIONS) {
    const oldest = bridge.sessions.keys().next().value;
    if (oldest) {
      const waiter = bridge.pollWaiters.get(oldest);
      if (waiter) {
        clearTimeout(waiter.timer);
        bridge.pollWaiters.delete(oldest);
        try {
          waiter.res.writeHead(200, { "Content-Type": "application/json" });
          waiter.res.end(JSON.stringify({ ok: true, commands: [] }));
        } catch {}
      }
      for (const [cmdId, pending] of bridge.pendingCommands.entries()) {
        if (pending.sessionId === oldest) {
          clearTimeout(pending.timer);
          if (pending.abortCleanup) pending.abortCleanup();
          bridge.pendingCommands.delete(cmdId);
          bridge.stats.commandsFailed++;
          pending.resolve({
            ok: false,
            sessionId: oldest,
            domain: pending.domain,
            operation: pending.operation,
            errorCode: "SESSION_DISCONNECTED",
            retryable: true,
            error: `Roblox Studio session '${oldest}' evicted due to session limit.`,
          });
        }
      }
      bridge.sessions.delete(oldest);
      bridge.commandQueues.delete(oldest);
      bridge.consoleLogs.delete(oldest);
    }
  }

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
    connectedAt: bridge.sessions.get(sessionId)?.connectedAt || now,
    lastSeen: now,
  };
  bridge.sessions.set(sessionId, session);
  if (!bridge.commandQueues.has(sessionId)) bridge.commandQueues.set(sessionId, []);
  if (!bridge.consoleLogs.has(sessionId)) bridge.consoleLogs.set(sessionId, []);
  if (!bridge.activeSessionId || !bridge.sessions.has(bridge.activeSessionId)) {
    bridge.activeSessionId = sessionId;
  }
  logger.info("Roblox Studio session registered", {
    sessionId,
    placeName: session.placeName,
    placeId: session.placeId,
  });
  return {
    ok: true,
    sessionId,
    activeSessionId: bridge.activeSessionId,
    serverVersion: "2.0.0",
  };
}

export function pushConsoleLogs(bridge, body = {}) {
  const sessionId = body.sessionId || bridge.activeSessionId;
  if (sessionId && bridge.sessions.has(sessionId)) {
    if (!bridge.consoleLogs.has(sessionId)) bridge.consoleLogs.set(sessionId, []);
    const buf = bridge.consoleLogs.get(sessionId);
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
  return { ok: true };
}

export function getSessionsLocal(bridge) {
  pruneStaleSessions(bridge);
  const sessions = [...bridge.sessions.values()].map((s) => ({
    ...s,
    isActive: s.sessionId === bridge.activeSessionId,
    pollingConnected: bridge.pollWaiters.has(s.sessionId),
    lastSeenAgoMs: Date.now() - s.lastSeen,
  }));
  return {
    ok: true,
    mode: bridge.mode,
    activeSessionId: bridge.activeSessionId,
    count: sessions.length,
    sessions,
  };
}

export function setActiveSessionLocal(bridge, sessionId) {
  pruneStaleSessions(bridge);
  if (!sessionId || !bridge.sessions.has(sessionId)) {
    return {
      ok: false,
      errorCode: "SESSION_NOT_FOUND",
      error: `Session '${sessionId}' is not connected.`,
      available: [...bridge.sessions.keys()],
    };
  }
  bridge.activeSessionId = sessionId;
  return { ok: true, activeSessionId: sessionId, session: bridge.sessions.get(sessionId) };
}

export function getStatusLocal(bridge) {
  pruneStaleSessions(bridge);
  return {
    ok: true,
    mode: bridge.mode,
    serverId: bridge.serverId,
    pid: process.pid,
    url: `http://${bridge.host}:${bridge.port}`,
    uptimeMs: Date.now() - bridge.startedAt,
    sessionsCount: bridge.sessions.size,
    activeSessionId: bridge.activeSessionId,
    pendingCommandsCount: bridge.pendingCommands.size,
    stats: { ...bridge.stats },
  };
}

export function getHistoryLocal(bridge, limit = 50) {
  const n = clampInt(limit, 50, 1, MAX_HISTORY);
  const items = bridge.history.slice(-n);
  return { ok: true, count: items.length, history: items };
}

export function getConsoleLogsLocal(bridge, requestedSessionId, limit = 100, clear = false) {
  const n = clampInt(limit, 100, 1, MAX_CONSOLE_LOGS);
  let sessionId = requestedSessionId;
  if (!sessionId) {
    const resolved = resolveTargetSession(bridge, undefined);
    sessionId = typeof resolved === "string" ? resolved : null;
  }
  if (!sessionId) {
    return { ok: true, sessionId: null, count: 0, logs: [] };
  }
  const buf = bridge.consoleLogs.get(sessionId) || [];
  const slice = buf.slice(-n);
  if (clear) buf.length = 0;
  return { ok: true, sessionId, count: slice.length, logs: slice };
}
