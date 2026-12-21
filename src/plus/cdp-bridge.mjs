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
import { ErrorCode, ZulvakoError } from "../../host/src/contracts.mjs";
import { redactData } from "../../host/src/security/redactor.mjs";

const DEFAULT_CDP_PORT = 9222;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const managedCdpPids = new Map(); // port -> pid (only Zulvako-launched isolated instances)
let lastActiveCdpPort = null;
let lastActiveTargetId = null;

function assertLoopbackHost(host = "127.0.0.1") {
  const clean = String(host || "127.0.0.1").trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(clean)) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      `[SECURITY_VIOLATION] CDP solo permite endpoints loopback (127.0.0.1/localhost). Host bloqueado: '${clean}'.`
    );
  }
  return clean === "localhost" || clean === "::1" || clean === "[::1]" ? "127.0.0.1" : clean;
}

function assertLoopbackUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl));
  } catch {
    throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "[SECURITY_VIOLATION] URL de WebSocket CDP inválida.");
  }
  assertLoopbackHost(parsed.hostname);
  return parsed.toString();
}

function resolvePort(port) {
  const p = Number(port ?? lastActiveCdpPort ?? DEFAULT_CDP_PORT);
  if (!Number.isInteger(p) || p < 1 || p > 65535) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `Puerto CDP inválido: ${port}`);
  }
  return p;
}

async function fetchLoopbackJson(url, { method = "GET", timeoutMs = 4000, signal = null } = {}) {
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

async function withCdpSocket(wsUrl, fn, { timeoutMs = 15_000, signal = null } = {}) {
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

async function listPageTargets({ host = "127.0.0.1", port = DEFAULT_CDP_PORT, signal = null } = {}) {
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

async function resolveTarget({ host = "127.0.0.1", port = DEFAULT_CDP_PORT, target_id = null, signal = null } = {}) {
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

function findBrowserExecutable(preferred = "edge") {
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

const SHADOW_DOM_HELPER = `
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

export async function cdpStatus(params = {}, ctx = {}) {
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  try {
    const version = await fetchLoopbackJson(`http://${host}:${port}/json/version`, { timeoutMs: 1200, signal: ctx?.signal });
    const pages = await listPageTargets({ host, port, signal: ctx?.signal });
    return {
      ok: true,
      running: true,
      host,
      port,
      browser: version?.Browser || "unknown",
      tabs_count: pages.length,
      tabs: pages.map(({ id, title, url }) => ({ id, title, url })),
    };
  } catch {
    return {
      ok: true,
      running: false,
      host,
      port,
      tabs_count: 0,
      tabs: [],
      hint: `CDP no activo en ${host}:${port}. Usa browser.launch({ browser: "chrome" }) para abrir Chrome con depuración remota, o desktop.see() / pulse() para ver y controlar ventanas existentes.`,
    };
  }
}

export async function cdpLaunch(params = {}, ctx = {}) {
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  const existing = await cdpStatus({ host, port }, ctx);
  if (existing.running) {
    return { ok: true, already_running: true, ...existing };
  }
  const exe = findBrowserExecutable(params.browser || "edge");
  if (!exe) {
    throw new ZulvakoError(ErrorCode.NOT_FOUND, "No se encontró Microsoft Edge ni Google Chrome instalado en Windows.");
  }

  // mode: "existing_window" opens URL directly in the user's running browser without waiting for port 9222
  if (String(params.mode || "").toLowerCase() === "existing_window") {
    const targetUrl = String(params.url || "about:blank");
    const child = spawn(exe, [targetUrl], { detached: true, stdio: "ignore", windowsHide: false });
    child.unref();
    return {
      ok: true,
      launched: true,
      mode: "existing_window",
      cdp_attached: false,
      executable: exe,
      url: targetUrl,
      pid: child.pid,
      hint: "URL abierta en el navegador existente (sin puerto CDP). Usa desktop.see() / desktop.ocr() para inspeccionar la pestaña.",
    };
  }

  const profileDir = params.profile_dir
    ? path.resolve(String(params.profile_dir))
    : path.join(os.tmpdir(), `zulvako_cdp_profile_${port}`);
  fs.mkdirSync(profileDir, { recursive: true });

  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-features=CalculateNativeWinOcclusion",
  ];
  if (params.url) args.push(String(params.url));

  const child = spawn(exe, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
  if (child.pid) managedCdpPids.set(port, child.pid);
  lastActiveCdpPort = port;

  for (let i = 0; i < 30; i++) {
    if (ctx?.signal?.aborted) throw new ZulvakoError(ErrorCode.CANCELLED, "Lanzamiento CDP cancelado.");
    await new Promise((r) => {
      const t = setTimeout(r, 150);
      t.unref?.();
    });
    const st = await cdpStatus({ host, port }, ctx);
    if (st.running) {
      return { ok: true, launched: true, mode: "cdp_isolated", executable: exe, profile_dir: profileDir, pid: child.pid, ...st };
    }
  }
  throw new ZulvakoError(
    ErrorCode.TIMEOUT,
    `Timeout esperando a que CDP responda en ${host}:${port}. Si Chrome ya está abierto sin depuración remota, usa browser.launch({ browser: "${params.browser || "chrome"}", mode: "existing_window", url: "..." }) o desktop.see().`
  );
}

export async function cdpCloseTab(params = {}, ctx = {}) {
  const targetId = String(params.target_id || params.id || "").trim();
  if (!targetId) throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "cdp_close_tab requiere 'target_id'.");
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  await fetchLoopbackJson(`http://${host}:${port}/json/close/${encodeURIComponent(targetId)}`, { signal: ctx?.signal }).catch(() => null);
  return { ok: true, closed: true, target_id: targetId, host, port };
}

export async function cdpStop(params = {}) {
  const port = resolvePort(params.port);
  const pid = managedCdpPids.get(port);
  if (!pid) {
    return {
      ok: true,
      stopped: false,
      port,
      reason: "Ninguna instancia CDP en este puerto fue lanzada por Zulvako (no se cierra el navegador personal).",
    };
  }
  managedCdpPids.delete(port);
  if (lastActiveCdpPort === port) {
    lastActiveCdpPort = null;
    lastActiveTargetId = null;
  }
  try {
    process.kill(pid);
    return { ok: true, stopped: true, port, pid };
  } catch {
    return { ok: true, stopped: false, port, pid, reason: "El proceso ya había finalizado." };
  }
}

export async function cdpTargets(params = {}, ctx = {}) {
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  const pages = await listPageTargets({ host, port, signal: ctx?.signal });
  return {
    ok: true,
    host,
    port,
    count: pages.length,
    targets: pages.map(({ id, title, url }) => ({ id, title, url })),
  };
}

export async function cdpOpen(params = {}, ctx = {}) {
  const url = String(params.url || "").trim();
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "cdp_open requiere 'url' http(s) válida.");
  }
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  const waitMs = Math.min(Math.max(Number(params.wait_ms ?? 3000), 100), 20_000);

  let target;
  if (params.new_tab) {
    const created = await fetchLoopbackJson(`http://${host}:${port}/json/new?${encodeURIComponent(url)}`, {
      method: "PUT",
      signal: ctx?.signal,
    }).catch(() =>
      fetchLoopbackJson(`http://${host}:${port}/json/new?${encodeURIComponent(url)}`, {
        method: "GET",
        signal: ctx?.signal,
      })
    );
    target = { id: created?.id, title: created?.title || "", url: created?.url || url, webSocketDebuggerUrl: created?.webSocketDebuggerUrl };
    lastActiveCdpPort = port;
    if (target.id) lastActiveTargetId = target.id;
    return { ok: true, target_id: target.id, url: target.url, title: target.title, port, new_tab: true };
  }

  target = await resolveTarget({ host, port, target_id: params.target_id, signal: ctx?.signal });
  return await withCdpSocket(
    target.webSocketDebuggerUrl,
    async ({ send, waitForEvent }) => {
      await send("Page.enable");
      const loadPromise = waitForEvent("Page.loadEventFired", waitMs);
      const nav = await send("Page.navigate", { url });
      await loadPromise;
      lastActiveCdpPort = port;
      if (target.id) {
        lastActiveTargetId = target.id;
        bumpDomGeneration(target.id);
      }
      return { ok: true, target_id: target.id, url: redactSensitiveUrlParams(url), port, frame_id: nav?.frameId || null };
    },
    { signal: ctx?.signal }
  );
}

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

const domGenerationByTarget = new Map();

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

export async function cdpDom(params = {}, ctx = {}) {
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  const maxChars = Math.min(Math.max(Number(params.max_chars || 8000), 400), 32_000);
  const selector = params.selector ? String(params.selector) : "";
  const target = await resolveTarget({ host, port, target_id: params.target_id, signal: ctx?.signal });
  if (params.snapshot_ref) {
    const chk = validateSnapshotRef(target.id, params.snapshot_ref);
    if (!chk.ok) return chk;
  }

  const expr = `(() => {
    ${SHADOW_DOM_HELPER}
    const root = ${selector ? `__zQuery(${JSON.stringify(selector)}) || document.body` : "document.body || document.documentElement"};
    const all = __zCollectAll(root);
    const interactive = [];
    for (const el of all) {
      const tag = (el.tagName || "").toLowerCase();
      if (!["a","button","input","textarea","select"].includes(tag) && el.getAttribute("role") !== "button") continue;
      const sel = el.id ? "#" + el.id : el.getAttribute("name") ? tag + '[name="' + el.getAttribute("name") + '"]' : tag;
      interactive.push({
        tag,
        selector: sel,
        text: (el.innerText || el.value || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 80),
        href: tag === "a" ? (el.getAttribute("href") || "") : undefined,
        type: tag === "input" ? (el.getAttribute("type") || "text") : undefined
      });
      if (interactive.length >= 80) break;
    }
    const text = (root.innerText || root.textContent || "").replace(/\\s+/g, " ").trim().slice(0, ${maxChars});
    return { title: document.title, url: location.href, interactive_count: interactive.length, interactive, text };
  })()`;

  return await withCdpSocket(
    target.webSocketDebuggerUrl,
    async ({ send }) => {
      const res = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: false });
      const val = redactData(res?.result?.value || {});
      if (val && typeof val === "object" && typeof val.url === "string") {
        val.url = redactSensitiveUrlParams(val.url);
      }
      const gen = domGenerationByTarget.get(String(target.id || "default")) || 0;
      return { ok: true, target_id: target.id, snapshot_ref: `dom_${gen}_${Date.now().toString(36)}`, ...val };
    },
    { signal: ctx?.signal }
  );
}

export async function cdpClick(params = {}, ctx = {}) {
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  const selector = params.selector ? String(params.selector) : "";
  const text = params.text ? String(params.text) : "";
  if (!selector && !text) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "cdp_click requiere 'selector' o 'text'.");
  }
  const target = await resolveTarget({ host, port, target_id: params.target_id, signal: ctx?.signal });

  const expr = `(() => {
    ${SHADOW_DOM_HELPER}
    let el = ${selector ? `__zQuery(${JSON.stringify(selector)})` : "null"};
    if (!el && ${JSON.stringify(text)}) {
      const needle = ${JSON.stringify(text.toLowerCase())};
      for (const n of __zCollectAll(document)) {
        const t = (n.innerText || n.textContent || n.getAttribute?.("aria-label") || "").trim().toLowerCase();
        if (t === needle || (t.includes(needle) && ["A","BUTTON","INPUT"].includes(n.tagName))) { el = n; break; }
      }
    }
    if (!el) return { clicked: false, error: "Elemento no encontrado" };
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    const hasRect = r && r.width > 0 && r.height > 0;
    if (!hasRect) el.click();
    return {
      clicked: true,
      hasRect,
      cx: hasRect ? Math.round(r.left + r.width / 2) : 0,
      cy: hasRect ? Math.round(r.top + r.height / 2) : 0,
      tag: (el.tagName || "").toLowerCase(),
      text: (el.innerText || el.value || "").trim().slice(0, 80)
    };
  })()`;

  return await withCdpSocket(
    target.webSocketDebuggerUrl,
    async ({ send }) => {
      const res = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
      const val = res?.result?.value || { clicked: false };
      if (val.clicked && val.hasRect) {
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: val.cx, y: val.cy });
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x: val.cx, y: val.cy, button: "left", clickCount: 1 });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: val.cx, y: val.cy, button: "left", clickCount: 1 });
      }
      return { ok: Boolean(val.clicked), clicked: Boolean(val.clicked), target_id: target.id, tag: val.tag, text: val.text, error: val.error };
    },
    { signal: ctx?.signal }
  );
}

export async function cdpFill(params = {}, ctx = {}) {
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  const selector = String(params.selector || "").trim();
  if (!selector) throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "cdp_fill requiere 'selector'.");
  const value = String(params.value ?? "");
  const pressEnter = Boolean(params.press_enter);
  const target = await resolveTarget({ host, port, target_id: params.target_id, signal: ctx?.signal });

  const clearFirst = params.clear !== false;
  const expr = `(() => {
    ${SHADOW_DOM_HELPER}
    const el = __zQuery(${JSON.stringify(selector)});
    if (!el) return { found: false, error: "Selector no encontrado: " + ${JSON.stringify(selector)} };
    el.scrollIntoView({ block: "center", inline: "center" });
    el.focus();
    if (${JSON.stringify(clearFirst)}) {
      if (el.isContentEditable) {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand("delete", false);
      } else if ("value" in el) {
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(el, "");
        else el.value = "";
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    return { found: true, useInputInsertText: true, isContentEditable: Boolean(el.isContentEditable) };
  })()`;

  return await withCdpSocket(
    target.webSocketDebuggerUrl,
    async ({ send }) => {
      const res = await send("Runtime.evaluate", { expression: expr, returnByValue: true });
      const val = res?.result?.value || { found: false };
      if (val.filled) {
        return { ok: true, filled: true, target_id: target.id, selector, length: value.length };
      }
      if (!val.found) return { ok: false, filled: false, target_id: target.id, error: val.error || "Selector no encontrado" };
      if (value.length > 0 && val.useInputInsertText) {
        await send("Input.insertText", { text: value });
      }
      if (pressEnter && val.useInputInsertText) {
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
      }
      return { ok: true, filled: true, target_id: target.id, selector, length: value.length };
    },
    { signal: ctx?.signal }
  );
}

export async function cdpEval(params = {}, ctx = {}) {
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  const expr = String(params.expr || params.expression || "").trim();
  if (!expr) throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "cdp_eval requiere 'expr'.");
  const awaitPromise = params.await_promise !== false;
  const target = await resolveTarget({ host, port, target_id: params.target_id, signal: ctx?.signal });

  return await withCdpSocket(
    target.webSocketDebuggerUrl,
    async ({ send }) => {
      const res = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise });
      if (res?.exceptionDetails) {
        return {
          ok: false,
          target_id: target.id,
          error: res.exceptionDetails.text || "Error en Runtime.evaluate",
        };
      }
      return { ok: true, target_id: target.id, value: redactData(res?.result?.value ?? null) };
    },
    { signal: ctx?.signal }
  );
}

export async function cdpScreenshot(params = {}, ctx = {}) {
  const host = assertLoopbackHost(params.host);
  const port = resolvePort(params.port);
  const fullPage = Boolean(params.full_page);
  const useJpeg = params.format === "jpeg" || (ctx?.isRemote && params.format !== "png");
  const format = useJpeg ? "jpeg" : "png";
  const quality = useJpeg ? Math.min(Math.max(Number(params.quality || 75), 1), 100) : undefined;
  const target = await resolveTarget({ host, port, target_id: params.target_id, signal: ctx?.signal });

  return await withCdpSocket(
    target.webSocketDebuggerUrl,
    async ({ send }) => {
      const res = await send("Page.captureScreenshot", {
        format,
        ...(quality !== undefined ? { quality } : {}),
        ...(fullPage ? { captureBeyondViewport: true } : {}),
      });
      const b64 = String(res?.data || "");
      if (!b64) return { ok: false, target_id: target.id, error: "Page.captureScreenshot devolvió vacío." };
      return {
        ok: true,
        target_id: target.id,
        full_page: fullPage,
        format,
        bytes: Buffer.from(b64, "base64").length,
        _mcp_images: [{ data: b64, mimeType: useJpeg ? "image/jpeg" : "image/png" }],
      };
    },
    { signal: ctx?.signal }
  );
}

export const CDP_ACTIONS = {
  cdp_status: {
    description: "Detecta si Chrome/Edge responde en el puerto CDP loopback y lista pestañas sin lanzar nada.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_status", data: await cdpStatus(params, ctx), error: null }),
  },
  cdp_launch: {
    description: "Lanza Edge o Chrome en Windows con --remote-debugging-port y perfil temporal aislado.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_launch", data: await cdpLaunch(params, ctx), error: null }),
  },
  cdp_targets: {
    description: "Lista pestañas abiertas de tipo 'page' en el navegador CDP local.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_targets", data: await cdpTargets(params, ctx), error: null }),
  },
  cdp_open: {
    description: "Navega a una URL http(s) en la pestaña CDP objetivo (o abre nueva pestaña).",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_open", data: await cdpOpen(params, ctx), error: null }),
  },
  cdp_dom: {
    description: "Extrae resumen compacto del DOM (incluyendo Shadow DOM abierto) y elementos interactivos.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_dom", data: await cdpDom(params, ctx), error: null }),
  },
  cdp_click: {
    description: "Hace clic en un elemento del DOM (incluyendo Shadow DOM) por selector CSS o texto.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_click", data: await cdpClick(params, ctx), error: null }),
  },
  cdp_fill: {
    description: "Rellena un input/textarea (incluyendo Shadow DOM) y opcionalmente pulsa Enter.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_fill", data: await cdpFill(params, ctx), error: null }),
  },
  cdp_eval: {
    description: "Evalúa una expresión JS en la página CDP y devuelve el resultado redactado.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_eval", data: await cdpEval(params, ctx), error: null }),
  },
  cdp_screenshot: {
    description: "Captura pantalla PNG vía CDP (Page.captureScreenshot) y la adjunta en _mcp_images.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_screenshot", data: await cdpScreenshot(params, ctx), error: null }),
  },
  cdp_closeTab: {
    description: "Cierra una pestaña CDP específica por target_id sin tocar otras pestañas.",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_closeTab", data: await cdpCloseTab(params, ctx), error: null }),
  },
  cdp_stop: {
    description: "Detiene únicamente instancias de Chrome/Edge lanzadas por Zulvako CDP (nunca cierra el Chrome personal del usuario).",
    handler: async (_engines, params, ctx) => ({ ok: true, success: true, domain: "Web", action: "cdp_stop", data: await cdpStop(params, ctx), error: null }),
  },
};
