/**
 * ZULVAKO v7.4.0 — LIGHTWEIGHT CHROME/EDGE CDP BRIDGE (ZERO PLAYWRIGHT/PUPPETEER)
 * Uses only native Node.js 22+ `fetch` + global `WebSocket`.
 * Security:
 * - Strictly loopback-only (127.0.0.1 / localhost / ::1) to prevent SSRF.
 * - All results redacted via `redactData`, supports `AbortSignal`, closes all sockets & timers cleanly.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { ErrorCode, ZulvakoError } from "../../../host/src/contracts.mjs";
import { redactData } from "../../../host/src/security/redactor.mjs";

export const DEFAULT_CDP_PORT = 9222;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
export const managedCdpPids = new Map(); // port -> pid (only Zulvako-launched isolated instances)
export let lastActiveCdpPort = null;
export let lastActiveTargetId = null;

export function assertLoopbackHost(host = "127.0.0.1") {
  const clean = String(host || "127.0.0.1").trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(clean)) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      `[SECURITY_VIOLATION] CDP solo permite endpoints loopback (127.0.0.1/localhost). Host bloqueado: '${clean}'.`
    );
  }
  return clean === "localhost" || clean === "::1" || clean === "[::1]" ? "127.0.0.1" : clean;
}

export function assertLoopbackUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "[SECURITY_VIOLATION] URL de WebSocket CDP inválida.");
  }
  assertLoopbackHost(parsed.hostname);
  return parsed.toString();
}

export function resolvePort(port) {
  const p = Number(port ?? lastActiveCdpPort ?? DEFAULT_CDP_PORT);
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `Puerto CDP inválido: ${port}`);
  }
  return p;
}

export async function fetchLoopbackJson(url, { method = "GET", timeoutMs = 4000, signal = null } = {}) {
  assertLoopbackUrl(url);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error("CDP HTTP timeout")), timeoutMs);
  timer.unref?.();
  const onAbort = () => ctrl.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { method, signal: ctrl.signal });
    if (!res.ok) throw new Error(`CDP HTTP ${res.status}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

export async function withCdpSocket(wsUrl, fn, { timeoutMs = 15_000, signal = null } = {}) {
  const safeUrl = assertLoopbackUrl(wsUrl);
  const ws = new WebSocket(safeUrl);
  let nextId = 1;
  const pending = new Map();
  const eventWaiters = [];

  const cleanup = () => {
    for (const [, p] of pending.entries()) {
      clearTimeout(p.timer);
      p.reject(new Error("CDP WebSocket cerrado."));
    }
    pending.clear();
    while (eventWaiters.length > 0) {
      const w = eventWaiters.pop();
      clearTimeout(w.timer);
      w.reject(new Error("CDP WebSocket cerrado."));
    }
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {}
  };

  const onAbort = () => cleanup();
  if (signal) {
    if (signal.aborted) {
      cleanup();
      throw new ZulvakoError(ErrorCode.CANCELLED, "Operación CDP cancelada.");
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }

  try {
    await new Promise((resolve, reject) => {
      const openTimer = setTimeout(() => reject(new Error("Timeout abriendo WebSocket CDP")), Math.min(timeoutMs, 6000));
      openTimer.unref?.();
      ws.addEventListener("open", () => {
        clearTimeout(openTimer);
        resolve();
      }, { once: true });
      ws.addEventListener("error", () => {
        clearTimeout(openTimer);
        reject(new Error("Error conectando al WebSocket CDP."));
      }, { once: true });
    });

    ws.addEventListener("message", (ev) => {
      let msg;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.id && pending.has(msg.id)) {
        const entry = pending.get(msg.id);
        pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else entry.resolve(msg.result ?? {});
        return;
      }
      if (msg.method) {
        for (let i = eventWaiters.length - 1; i >= 0; i--) {
          if (eventWaiters[i].method === msg.method) {
            const w = eventWaiters.splice(i, 1)[0];
            clearTimeout(w.timer);
            w.resolve(msg.params ?? {});
          }
        }
      }
    });

    const send = (method, params = {}, cmdTimeoutMs = timeoutMs) =>
      new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) {
          reject(new Error("WebSocket CDP no está abierto."));
          return;
        }
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP timeout en ${method} (${cmdTimeoutMs}ms)`));
        }, cmdTimeoutMs);
        timer.unref?.();
        pending.set(id, { resolve, reject, timer });
        ws.send(JSON.stringify({ id, method, params }));
      });

    const waitForEvent = (method, waitMs = 5000) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = eventWaiters.findIndex((w) => w.timer === timer);
          if (idx >= 0) eventWaiters.splice(idx, 1);
          resolve({ timedOut: true });
        }, waitMs);
        timer.unref?.();
        eventWaiters.push({ method, resolve, reject, timer });
      });

    return await fn({ send, waitForEvent });
  } finally {
    if (signal) signal.removeEventListener("abort", onAbort);
    cleanup();
  }
}

export async function listPageTargets({ host = "127.0.0.1", port = DEFAULT_CDP_PORT, signal = null } = {}) {
  const safeHost = assertLoopbackHost(host);
  const safePort = resolvePort(port);
  const raw = await fetchLoopbackJson(`http://${safeHost}:${safePort}/json/list`, { signal });
  const arr = Array.isArray(raw) ? raw : [];
  return arr
    .filter((t) => t && t.type === "page")
    .map((t) => ({
      id: t.id,
      title: t.title || "",
      url: t.url || "",
      webSocketDebuggerUrl: t.webSocketDebuggerUrl || "",
    }));
}

export async function resolveTarget({ host = "127.0.0.1", port = DEFAULT_CDP_PORT, target_id = null, signal = null } = {}) {
  const pages = await listPageTargets({ host, port, signal });
  if (pages.length === 0) {
    throw new ZulvakoError(ErrorCode.NOT_FOUND, `No hay pestañas abiertas en CDP (${host}:${port}).`);
  }
  const effectiveTargetId = target_id || (port === lastActiveCdpPort ? lastActiveTargetId : null);
  if (effectiveTargetId) {
    const found = pages.find((p) => p.id === effectiveTargetId);
    if (found) return found;
    if (target_id) throw new ZulvakoError(ErrorCode.NOT_FOUND, `Pestaña CDP '${target_id}' no encontrada.`);
  }
  return pages[0];
}

export function findBrowserExecutable(preferred = "edge") {
  const pref = String(preferred || "edge").toLowerCase();
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const edgePaths = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    path.join(localApp, "Microsoft", "Edge", "Application", "msedge.exe"),
  ];
  const chromePaths = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(localApp, "Google", "Chrome", "Application", "chrome.exe"),
  ];
  const ordered = pref === "chrome" ? [...chromePaths, ...edgePaths] : [...edgePaths, ...chromePaths];
  for (const p of ordered) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export const SHADOW_DOM_HELPER = `
function __zCollectAll(root, out = []) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
  let node = walker.nextNode();
  while (node) {
    out.push(node);
    if (node.shadowRoot) __zCollectAll(node.shadowRoot, out);
    node = walker.nextNode();
  }
  return out;
}
function __zQuery(selector, root = document) {
  if (!selector) return null;
  const direct = root.querySelector(selector);
  if (direct) return direct;
  for (const el of __zCollectAll(root)) {
    if (el.shadowRoot) {
      const hit = el.shadowRoot.querySelector(selector);
      if (hit) return hit;
    }
  }
  return null;
}
`;


const SENSITIVE_URL_PARAMS = new Set([
  "access_token", "refresh_token", "id_token", "token", "code", "api_key", "apikey", "secret", "password", "auth",
]);

export function redactSensitiveUrlParams(rawUrl) {
  const s = String(rawUrl || "");
  if (!s || !s.includes("?")) return s;
  try {
    const u = new URL(s);
    let changed = false;
    for (const k of [...u.searchParams.keys()]) {
      if (SENSITIVE_URL_PARAMS.has(k.toLowerCase())) {
        u.searchParams.set(k, "[REDACTED]");
        changed = true;
      }
    }
    return changed ? u.toString() : s;
  } catch {
    return s;
  }
}

export const domGenerationByTarget = new Map();

export function bumpDomGeneration(targetId) {
  const id = String(targetId || "default");
  const next = (domGenerationByTarget.get(id) || 0) + 1;
  domGenerationByTarget.set(id, next);
  return next;
}

export function validateSnapshotRef(targetId, snapshotRef) {
  if (!snapshotRef) return { ok: true };
  const id = String(targetId || "default");
  const curGen = domGenerationByTarget.get(id) || 0;
  const m = String(snapshotRef).match(/^dom_(\d+)_/);
  if (!m) return { ok: true };
  const refGen = Number(m[1]);
  if (refGen < curGen) {
    return {
      ok: false,
      error_code: "STALE_SNAPSHOT_REF",
      error: `Referencia de snapshot obsoleta (${snapshotRef}; generación ${refGen} < actual ${curGen}) tras navegación.`,
      hint: "Vuelve a llamar browser.dom() para obtener referencias frescas.",
    };
  }
  return { ok: true };
}


export function setLastActiveTarget(port, id) { if (port) lastActiveCdpPort = port; if (id) lastActiveTargetId = id; }
export function clearLastActiveTarget(port) {
  if (lastActiveCdpPort === port) {
    lastActiveCdpPort = null;
    lastActiveTargetId = null;
  }
}
