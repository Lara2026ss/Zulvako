/** Domain 9: Orbit — Native Node 24 Async CDP Browser Engine on 127.0.0.1 with Isolated Profile & Multi-Agent Virtual Cursor. */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { redactData, redactString, validateSafePath } from "../security/index.mjs";

const CHROME_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  path.join(process.env.LOCALAPPDATA || "C:\\Temp", "Google", "Chrome", "Application", "chrome.exe"),
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
];

const BLOCKED_ORBIT_URLS = [
  /^(?:file|javascript|data|vbscript|blob):/i,
  /^(?:chrome|edge):\/\/(?:settings|password-manager|credentials|flags|signin-internals|sync-internals)/i,
  /^about:logins/i,
  /^https?:\/\/(?:169\.254\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/i,
  /^https?:\/\/(?:[^/]+\.)?(?:bbva|santander|chase|bankofamerica|wellsfargo|citibank|paypal|stripe)\./i,
  /^https?:\/\/(?:accounts\.google\.com|login\.microsoftonline\.com|github\.com\/login|discord\.com\/login)/i,
  /^https?:\/\/[^/]+\/(?:login|signin|sign-in|mfa|2fa|otp|challenge)(?:\/|\?|$)/i,
];

const BLOCKED_ORBIT_SCRIPTS = [
  /document\.cookie|\.cookie\b|localStorage|sessionStorage|indexedDB|navigator\.credentials|Authorization/i,
  /input\[type=['"]?password['"]?\]/i,
];

const BLOCKED_ORBIT_SELECTORS = [
  /password|passwd|one-time-code|otp|2fa|mfa|cc-number|cc-csc|cvv|cardnumber/i,
];

const CURSOR_PROFILES = {
  zulvako: { primary: "#0EA5E9", secondary: "#38BDF8", label: "ZULVAKO" },
  agy: { primary: "#2563EB", secondary: "#60A5FA", label: "AGY" },
  claude: { primary: "#D97757", secondary: "#F59E0B", label: "CLAUDE" },
  codex: { primary: "#10B981", secondary: "#34D399", label: "CODEX" },
};

function validateOrbitUrl(url) {
  const u = String(url || "").trim();
  if (!u || u === "about:blank") return "about:blank";
  for (const pat of BLOCKED_ORBIT_URLS) {
    if (pat.test(u)) {
      throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, `[ORBIT_GUARD] URL protegida o sensible bloqueada: '${redactString(u)}'.`);
    }
  }
  return u;
}

function validateOrbitScript(script) {
  for (const pat of BLOCKED_ORBIT_SCRIPTS) {
    if (pat.test(String(script || ""))) {
      throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "[ORBIT_GUARD] Script bloqueado por intentar acceder a cookies, storage o contraseñas.");
    }
  }
  return script;
}

function validateOrbitSelector(selector) {
  for (const pat of BLOCKED_ORBIT_SELECTORS) {
    if (pat.test(String(selector || ""))) {
      throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, `[ORBIT_GUARD] Selector sensible bloqueado: '${selector}'.`);
    }
  }
  return selector;
}

export function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function isolatedProfileDir() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const d = path.join(localApp, "ZulvakoHost", "OrbitProfile");
  fs.mkdirSync(d, { recursive: true });
  return d;
}

export async function listCdpTabs(port) {
  try {
    const resp = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
    if (!resp.ok) return [];
    const items = await resp.json();
    return items.filter((t) => t.type === "page");
  } catch {
    return [];
  }
}

export async function cdpCall(port, method, params = {}) {
  const tabs = await listCdpTabs(port);
  if (tabs.length === 0 || !tabs[0].webSocketDebuggerUrl) {
    throw new ZulvakoError(
      ErrorCode.NOT_FOUND,
      `No hay instancia aislada de Orbit activa en 127.0.0.1:${port}. Ejecuta primero Orbit.launch_isolated.`
    );
  }
  const wsUrl = tabs[0].webSocketDebuggerUrl;
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      try { ws.close(); } catch {}
    };
    const finishResolve = (val) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };
    const finishReject = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const timer = setTimeout(() => {
      finishReject(new ZulvakoError(ErrorCode.TIMEOUT, `Timeout CDP en ${method}.`));
    }, 10_000);

    ws.addEventListener("open", () => {
      try {
        ws.send(JSON.stringify({ id: 1, method, params }));
      } catch (err) {
        finishReject(new ZulvakoError(ErrorCode.EXECUTION_ERROR, `Error enviando comando CDP: ${err?.message || err}`));
      }
    });
    ws.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id === 1) {
          if (msg.error) {
            finishReject(new ZulvakoError(ErrorCode.EXECUTION_ERROR, `CDP error: ${msg.error.message}`));
          } else {
            finishResolve(msg.result || {});
          }
        }
      } catch {
        // ignore events
      }
    });
    ws.addEventListener("error", () => {
      finishReject(new ZulvakoError(ErrorCode.EXECUTION_ERROR, "Error de conexión WebSocket CDP."));
    });
    ws.addEventListener("close", () => {
      finishReject(new ZulvakoError(ErrorCode.EXECUTION_ERROR, `Conexión WebSocket CDP cerrada antes de responder a ${method}.`));
    });
  });
}

function buildVirtualCursorJs(profileKey = "zulvako") {
  const prof = CURSOR_PROFILES[profileKey] || CURSOR_PROFILES.zulvako;
  return `(() => {
    if (window.__zulvakoOrbit) return true;
    const ptr = document.createElement('div');
    ptr.id = '__zlv_cursor';
    ptr.style.cssText = 'position:fixed;left:40px;top:40px;z-index:2147483647;pointer-events:none;transition:transform 0.22s cubic-bezier(0.22,1,0.36,1);';
    ptr.innerHTML = '<svg width="26" height="30" viewBox="0 0 26 30"><path d="M2.5 2L2.5 23L8.2 18L12.8 27L16.5 25.2L11.9 16.2L20.5 16.2Z" fill="${prof.primary}" stroke="#FFF" stroke-width="1.6"/></svg><span id="__zlv_hud" style="margin-left:16px;padding:3px 9px;border-radius:999px;background:rgba(10,20,38,0.9);color:#F8FAFC;font:600 11px Segoe UI,sans-serif;border:1px solid ${prof.secondary}">${prof.label}</span>';
    document.documentElement.appendChild(ptr);
    window.__zulvakoOrbit = {
      profile: '${profileKey}',
      moveTo(x, y) { ptr.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0)'; },
      setStatus(text) { const h = document.getElementById('__zlv_hud'); if (h) h.textContent = '${prof.label} · ' + text; }
    };
    return true;
  })();`;
}

export function createOrbitDomain() {
  const state = { cursorProfile: "zulvako" };
  const dom = new DomainDefinition(
    "Orbit",
    "Automatización web CDP en 127.0.0.1 sobre perfil aislado (OrbitProfile), cursor virtual multi-agente y bloqueo de credenciales."
  );

  dom.register({
    name: "status",
    description: "Consulta estado de Orbit, navegador Chromium detectado, pestañas abiertas y perfil aislado.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ port: z.number().int().min(1024).max(65535).default(9222) }).strict(),
    handler: async (args) => {
      const chrome = findChrome();
      const tabs = await listCdpTabs(args.port);
      return {
        host: "127.0.0.1",
        port: args.port,
        connected: tabs.length > 0,
        tabs_count: tabs.length,
        chrome_installed: chrome !== null,
        chrome_path: chrome,
        isolated_profile_dir: isolatedProfileDir(),
        reuses_personal_profile: false,
        cursor_profile: state.cursorProfile,
        available_profiles: Object.keys(CURSOR_PROFILES),
      };
    },
  });

  dom.register({
    name: "list_tabs",
    description: "Lista pestañas activas de la instancia aislada Orbit (título y URL sanitizada).",
    risk: RiskLevel.READ,
    inputSchema: z.object({ port: z.number().int().min(1024).max(65535).default(9222) }).strict(),
    handler: async (args) => {
      const tabs = await listCdpTabs(args.port);
      return {
        port: args.port,
        count: tabs.length,
        tabs: tabs.map((t) => ({ id: t.id, title: redactString(t.title || ""), url: redactString(t.url || "") })),
      };
    },
  });

  dom.register({
    name: "set_cursor_profile",
    description: "Configura el perfil visual del cursor virtual (zulvako, agy, claude, codex).",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({ profile: z.enum(["zulvako", "agy", "claude", "codex"]) }).strict(),
    handler: async (args) => {
      state.cursorProfile = args.profile;
      return { cursor_profile: state.cursorProfile, theme: CURSOR_PROFILES[args.profile] };
    },
  });

  dom.register({
    name: "launch_isolated",
    description: "Inicia una instancia aislada de Chrome/Edge en 127.0.0.1 sin tocar el perfil personal.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({
      port: z.number().int().min(1024).max(65535).default(9222),
      url: z.string().default("about:blank"),
      cursor_profile: z.enum(["zulvako", "agy", "claude", "codex"]).default("zulvako"),
    }).strict(),
    handler: async (args) => {
      const chrome = findChrome();
      if (!chrome) throw new ZulvakoError(ErrorCode.NOT_FOUND, "No se encontró Google Chrome ni Microsoft Edge.");
      const safeUrl = validateOrbitUrl(args.url);
      const profDir = isolatedProfileDir();
      state.cursorProfile = args.cursor_profile;
      const child = spawn(
        chrome,
        [
          `--remote-debugging-port=${args.port}`,
          "--remote-debugging-address=127.0.0.1",
          `--user-data-dir=${profDir}`,
          "--no-first-run",
          "--no-default-browser-check",
          safeUrl,
        ],
        { detached: true, stdio: "ignore" }
      );
      child.on("error", () => {});
      child.unref();
      return { launched: true, pid: child.pid, host: "127.0.0.1", port: args.port, isolated_profile: profDir };
    },
  });

  dom.register({
    name: "navigate",
    description: "Navega a una URL permitida e inyecta el cursor virtual activo.",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      url: z.string().min(1),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const safeUrl = validateOrbitUrl(args.url);
      const res = await cdpCall(args.port, "Page.navigate", { url: safeUrl });
      await cdpCall(args.port, "Runtime.evaluate", { expression: buildVirtualCursorJs(state.cursorProfile) });
      return { navigated: true, url: redactString(safeUrl), frame_id: res.frameId || null };
    },
  });

  dom.register({
    name: "click_element",
    description: "Mueve el cursor virtual al selector y ejecuta clic seguro (bloquea campos de contraseña).",
    risk: RiskLevel.WRITE,
    inputSchema: z.object({
      selector: z.string().min(1),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const sel = validateOrbitSelector(args.selector);
      await cdpCall(args.port, "Runtime.evaluate", { expression: buildVirtualCursorJs(state.cursorProfile) });
      const expr = `(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return { found: false };
        if ((el.type || '').toLowerCase() === 'password') return { blocked: true };
        const r = el.getBoundingClientRect();
        const cx = Math.round(r.left + r.width / 2);
        const cy = Math.round(r.top + r.height / 2);
        if (window.__zulvakoOrbit) { window.__zulvakoOrbit.moveTo(cx, cy); window.__zulvakoOrbit.setStatus('Click'); }
        el.click();
        return { found: true, x: cx, y: cy, tag: el.tagName };
      })()`;
      const res = await cdpCall(args.port, "Runtime.evaluate", { expression: expr, returnByValue: true });
      const val = res.result?.value || {};
      if (val.blocked) throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "[ORBIT_GUARD] Interacción bloqueada sobre campo de contraseña.");
      if (!val.found) throw new ZulvakoError(ErrorCode.NOT_FOUND, `Elemento no encontrado: '${sel}'.`);
      return { clicked: true, ...val };
    },
  });

  dom.register({
    name: "type_safe",
    description: "Escribe texto en un campo no sensible bloqueando contraseñas, pagos y 2FA.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({
      selector: z.string().min(1),
      text: z.string().max(4000),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const sel = validateOrbitSelector(args.selector);
      const expr = `(() => {
        const el = document.querySelector(${JSON.stringify(sel)});
        if (!el) return { found: false };
        const t = ((el.type || '') + ' ' + (el.autocomplete || '') + ' ' + (el.name || '')).toLowerCase();
        if (/password|passwd|otp|one-time-code|cc-|cvv|cvc/.test(t)) return { blocked: true };
        el.focus();
        el.value = ${JSON.stringify(args.text)};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { found: true, tag: el.tagName, length: el.value.length };
      })()`;
      const res = await cdpCall(args.port, "Runtime.evaluate", { expression: expr, returnByValue: true });
      const val = res.result?.value || {};
      if (val.blocked) throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "[ORBIT_GUARD] Prohibido escribir en campos de credenciales o pagos.");
      if (!val.found) throw new ZulvakoError(ErrorCode.NOT_FOUND, `Campo no encontrado: '${sel}'.`);
      return { typed: true, ...val };
    },
  });

  dom.register({
    name: "inspect_dom",
    description: "Extrae texto limpio de un selector DOM no sensible.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      selector: z.string().default("body"),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const sel = validateOrbitSelector(args.selector);
      const expr = `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; return { tag: el.tagName, text: (el.innerText || '').slice(0, 4000) }; })()`;
      const res = await cdpCall(args.port, "Runtime.evaluate", { expression: expr, returnByValue: true });
      return { selector: sel, node: redactData(res.result?.value ?? null) };
    },
  });

  dom.register({
    name: "evaluate_safe",
    description: "Ejecuta una expresión DOM de lectura validada por OrbitGuard.",
    risk: RiskLevel.SENSITIVE,
    inputSchema: z.object({
      expression: z.string().min(1),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const expr = validateOrbitScript(args.expression);
      const res = await cdpCall(args.port, "Runtime.evaluate", { expression: expr, returnByValue: true });
      return { value: redactData(res.result?.value ?? null) };
    },
  });

  dom.register({
    name: "capture_tab",
    description: "Captura un screenshot PNG de la pestaña aislada activa.",
    risk: RiskLevel.READ,
    inputSchema: z.object({
      output_path: z.string().optional(),
      port: z.number().int().min(1024).max(65535).default(9222),
    }).strict(),
    handler: async (args) => {
      const res = await cdpCall(args.port, "Page.captureScreenshot", { format: "png" });
      const raw = Buffer.from(res.data, "base64");
      const out = args.output_path
        ? validateSafePath(args.output_path)
        : path.join(path.dirname(isolatedProfileDir()), "captures", "orbit_tab.png");
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, raw);
      return { path: out, size_bytes: raw.length };
    },
  });

  return dom;
}
