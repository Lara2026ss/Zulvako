/**
 * Command Queue, Long-Poll Waiter Flushing & Dispatch for StudioBridge.
 */
import crypto from "node:crypto";
import { clampInt, sendJson } from "./http-helpers.mjs";
import { recordHistory, resolveTargetSession } from "./session-manager.mjs";

export function removeQueuedCommand(bridge, sessionId, commandId) {
  const queue = bridge.commandQueues.get(sessionId);
  if (!queue) return false;
  const idx = queue.findIndex((c) => c.commandId === commandId);
  if (idx !== -1) {
    queue.splice(idx, 1);
    return true;
  }
  return false;
}

export function drainValidCommands(bridge, sessionId) {
  const queue = bridge.commandQueues.get(sessionId);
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

export function flushWaiter(bridge, sessionId) {
  const waiter = bridge.pollWaiters.get(sessionId);
  const queue = bridge.commandQueues.get(sessionId);
  if (!waiter || !queue || queue.length === 0) return false;

  if (waiter.res.writableEnded || waiter.res.destroyed) {
    clearTimeout(waiter.timer);
    bridge.pollWaiters.delete(sessionId);
    return false;
  }

  const commands = drainValidCommands(bridge, sessionId);
  if (commands.length === 0) return false;

  clearTimeout(waiter.timer);
  bridge.pollWaiters.delete(sessionId);

  const sent = sendJson(waiter.res, 200, { ok: true, commands });
  if (!sent) {
    queue.unshift(...commands);
    return false;
  }
  return true;
}

export function resolveCommandResult(bridge, body = {}) {
  const { commandId } = body;
  const pending = bridge.pendingCommands.get(commandId);
  if (!pending) {
    return { ok: true, note: "Command already resolved or timed out" };
  }
  clearTimeout(pending.timer);
  if (pending.abortCleanup) pending.abortCleanup();
  bridge.pendingCommands.delete(commandId);

  const session = bridge.sessions.get(pending.sessionId);
  if (session) session.lastSeen = Date.now();

  const durationMs = Date.now() - pending.startedAt;
  const succeeded = body.ok !== false && !body.error;
  if (succeeded) {
    bridge.stats.commandsSucceeded++;
    recordHistory(bridge, {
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
    bridge.stats.commandsFailed++;
    recordHistory(bridge, {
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
  return { ok: true };
}

export async function dispatchLocal(bridge, { domain, operation, args = {}, sessionId, datamodelType = "Edit", timeoutMs = 30_000, signal }) {
  if (bridge.mode === "stopped") {
    return { ok: false, errorCode: "BRIDGE_STOPPED", retryable: false, error: "Bridge is stopped." };
  }

  if (datamodelType && datamodelType !== "Edit" && bridge.native?.enabled) {
    return bridge.native.dispatchZalvryxHandler(domain, operation, args, {
      sessionId,
      datamodelType,
      timeoutMs,
    });
  }

  const resolved = resolveTargetSession(bridge, sessionId);
  if (!resolved || (typeof resolved === "object" && resolved.missing)) {
    if (bridge.native?.enabled) {
      return bridge.native.dispatchZalvryxHandler(domain, operation, args, {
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
      bridgeUrl: `http://${bridge.host}:${bridge.port}`,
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
    bridge.stats.commandsCancelled++;
    return {
      ok: false,
      errorCode: "COMMAND_CANCELLED",
      retryable: false,
      error: `Command ${domain}.${operation} was cancelled before dispatch.`,
    };
  }

  bridge.stats.commandsDispatched++;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };

    const onAbort = () => {
      clearTimeout(timer);
      bridge.pendingCommands.delete(commandId);
      removeQueuedCommand(bridge, targetSessionId, commandId);
      bridge.stats.commandsCancelled++;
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
      bridge.pendingCommands.delete(commandId);
      removeQueuedCommand(bridge, targetSessionId, commandId);
      bridge.stats.commandsFailed++;
      recordHistory(bridge, {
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
    timer.unref?.();

    bridge.pendingCommands.set(commandId, {
      resolve: finish,
      timer,
      abortCleanup,
      sessionId: targetSessionId,
      startedAt: Date.now(),
      domain,
      operation,
    });

    if (!bridge.commandQueues.has(targetSessionId)) {
      bridge.commandQueues.set(targetSessionId, []);
    }
    bridge.commandQueues.get(targetSessionId).push(command);
    flushWaiter(bridge, targetSessionId);
  });
}
