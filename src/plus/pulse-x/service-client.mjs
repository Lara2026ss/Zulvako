/**
 * ZULVAKO v7.0 — PULSE X DOMAIN (SKYDIVE-STYLE BACKGROUND DESKTOP ENGINE)
 * Compresses all desktop automation into 4 fast, zero-bloat actions inside Workspace:
 *   1. pulse_run     — Burst pipeline (`steps`: attach/launch/find/click/fill/type/hotkey/scroll/wait_until/assert/read/close) OR JS `code` with short-circuit + automatic compact `snapshot_diff`
 *   2. pulse_see     — Unified perception (<45ms UIA TTL cache): windows, compact snapshot (+ diff), text, PrintWindow/DXGI capture, or all
 *   3. pulse_act     — Single background action (`click`, `double_click`, `right_click`, `fill`, `type`, `hotkey`, `scroll`, `wait`, `find`, `attach`, `launch`, `close`)
 *   4. pulse_service — Headless Pulse X daemon status/stop & Virtual Display (VDD) topology
 */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runPulseXScript } from "../pulse-x-engine.mjs";
import { enrichScanRegionsResult } from "../minecraft-f3-parser.mjs";
import {
  buildSemanticSnapshot,
  computeSemanticDelta,
  findInSemanticSnapshot,
  projectSemanticSnapshot,
  globalSemanticStore,
} from "../semantic-perception.mjs";
import { validateSafePath } from "../../../host/src/security/guards.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUS_ROOT = path.resolve(__dirname, "..", "..", "..");
export const SHUNX_EXE = path.join(
  PLUS_ROOT,
  "services",
  "shunx-service",
  "bin",
  "publish",
  "SakiroShunX.exe"
);
const LEGACY_PULSE_X_EXE = path.join(
  PLUS_ROOT,
  "services",
  "pulse-x-service",
  "bin",
  "publish",
  "ZulvakoPulseX.exe"
);
export function resolveServiceExe() {
  return fs.existsSync(SHUNX_EXE) ? SHUNX_EXE : LEGACY_PULSE_X_EXE;
}
export const PULSE_X_EXE = resolveServiceExe();
export const PULSE_X_PORT = Number(
  process.env.SAKIRO_SHUNX_PORT ||
  process.env.ZULVAKO_PULSE_X_PORT ||
  process.env.ZULVAKO_BG_SERVICE_PORT ||
  44767
);
export const SHUNX_PORT = PULSE_X_PORT;
export const PULSE_X_URL = `http://127.0.0.1:${PULSE_X_PORT}`;
export const SHUNX_URL = PULSE_X_URL;

function getTokenPaths() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return [
    path.join(localApp, "SakiroHost", "security", `shunx_${PULSE_X_PORT}.token`),
    path.join(localApp, "ZulvakoHost", "security", `pulsex_${PULSE_X_PORT}.token`),
  ];
}

function buildAuthHeaders(token, extra = {}) {
  return {
    ...extra,
    "X-ShunX-Token": token,
    "X-Pulse-Token": token,
  };
}

function getLegacyPulseConfigPath() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "ZulvakoHost", "pulse-config.json");
}

export function getPulseConfigPath() {
  const envPath = process.env.SAKIRO_SHUNX_CONFIG_PATH || process.env.ZULVAKO_PULSE_CONFIG_PATH;
  if (envPath && envPath.trim()) {
    return path.resolve(envPath.trim());
  }
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "SakiroHost", "shunx-config.json");
}

export function loadPulseConfig() {
  const defaults = {
    pulse_x_enabled: true,
    hud_enabled: true,
    hud_sound_enabled: true,
    hud_animation_quality: "ultra",
    hud_hotkey: "Ctrl+Alt+Shift+P",
    updated_at: null,
  };
  const hudEnv = String(process.env.SAKIRO_SHUNX_HUD || process.env.ZULVAKO_PULSE_HUD || "").trim().toLowerCase();
  if (hudEnv === "off" || hudEnv === "0" || hudEnv === "false") defaults.hud_enabled = false;
  if (String(process.env.ZULVAKO_PULSE_HUD_MUTE || "").trim() === "1") defaults.hud_sound_enabled = false;

  const p = getPulseConfigPath();
  const readPath = fs.existsSync(p) ? p : getLegacyPulseConfigPath();
  try {
    if (fs.existsSync(readPath)) {
      const raw = JSON.parse(fs.readFileSync(readPath, "utf8"));
      return {
        pulse_x_enabled: typeof raw.pulse_x_enabled === "boolean" ? raw.pulse_x_enabled : defaults.pulse_x_enabled,
        hud_enabled: typeof raw.hud_enabled === "boolean" ? raw.hud_enabled : defaults.hud_enabled,
        hud_sound_enabled: typeof raw.hud_sound_enabled === "boolean" ? raw.hud_sound_enabled : defaults.hud_sound_enabled,
        hud_animation_quality: raw.hud_animation_quality === "balanced" ? "balanced" : "ultra",
        hud_hotkey: typeof raw.hud_hotkey === "string" && raw.hud_hotkey.trim() ? raw.hud_hotkey.trim() : defaults.hud_hotkey,
        updated_at: raw.updated_at || null,
        config_path: p,
      };
    }
  } catch {
    // ignore corrupted config and use safe defaults
  }
  return { ...defaults, config_path: p };
}

export function savePulseConfig(patch = {}) {
  const cur = loadPulseConfig();
  const next = {
    pulse_x_enabled: cur.pulse_x_enabled,
    hud_enabled: cur.hud_enabled,
    hud_sound_enabled: cur.hud_sound_enabled,
    hud_animation_quality: cur.hud_animation_quality,
    hud_hotkey: cur.hud_hotkey,
    updated_at: new Date().toISOString(),
  };

  if (patch.toggle === true) next.hud_enabled = !next.hud_enabled;
  if (patch.toggle_pulse === true) next.pulse_x_enabled = !next.pulse_x_enabled;
  if (patch.toggle_sound === true) next.hud_sound_enabled = !next.hud_sound_enabled;

  const mode = String(patch.op || patch.state || "").trim().toLowerCase();
  if (mode === "on") {
    next.pulse_x_enabled = true;
    next.hud_enabled = true;
  } else if (mode === "off") {
    next.hud_enabled = false;
  } else if (mode === "toggle") {
    next.hud_enabled = !next.hud_enabled;
  }

  if (typeof patch.pulse_x_enabled === "boolean") next.pulse_x_enabled = patch.pulse_x_enabled;
  if (typeof patch.enabled === "boolean" && typeof patch.hud_enabled !== "boolean" && typeof patch.pulse_x_enabled !== "boolean") {
    next.hud_enabled = patch.enabled;
    if (patch.enabled) next.pulse_x_enabled = true;
  }
  if (typeof patch.hud_enabled === "boolean") next.hud_enabled = patch.hud_enabled;
  if (typeof patch.hud_sound_enabled === "boolean") next.hud_sound_enabled = patch.hud_sound_enabled;
  if (typeof patch.sound === "boolean") next.hud_sound_enabled = patch.sound;
  const q = String(patch.hud_animation_quality || patch.quality || "").trim().toLowerCase();
  if (q === "ultra" || q === "balanced") next.hud_animation_quality = q;
  if (typeof patch.hud_hotkey === "string" && patch.hud_hotkey.trim()) next.hud_hotkey = patch.hud_hotkey.trim();

  const p = getPulseConfigPath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
  fs.renameSync(tmp, p);
  return { ...next, config_path: p };
}

export async function applyPulseConfigLive(patch = {}, { stopDaemonWhenDisabled = false, startDaemonWhenEnabled = false } = {}) {
  const saved = savePulseConfig(patch);
  if (!saved.pulse_x_enabled && stopDaemonWhenDisabled) {
    const alive = await pingPulseX(250);
    if (alive) {
      await fetch(`${PULSE_X_URL}/shutdown`, {
        method: "POST",
        headers: buildAuthHeaders(readPulseToken()),
      }).catch(() => {});
    }
    return { ok: true, daemon_running: false, config: saved };
  }
  if (saved.pulse_x_enabled && startDaemonWhenEnabled) {
    await ensurePulseXService().catch(() => null);
  }
  const alive = await pingPulseX(250);
  if (alive) {
    const token = readPulseToken();
    await fetch(`${PULSE_X_URL}/config`, {
      method: "POST",
      headers: buildAuthHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({
        pulse_x_enabled: saved.pulse_x_enabled,
        hud_enabled: saved.hud_enabled,
        hud_sound_enabled: saved.hud_sound_enabled,
        hud_animation_quality: saved.hud_animation_quality,
        hud_hotkey: saved.hud_hotkey,
        show_feedback: Boolean(patch.show_feedback),
      }),
    }).catch(() => {});
  }
  return { ok: true, daemon_running: Boolean(alive), config: saved };
}

export function readPulseToken() {
  try {
    for (const p of getTokenPaths()) {
      if (fs.existsSync(p)) {
        const val = fs.readFileSync(p, "utf8").trim();
        if (val) return val;
      }
    }
    return "";
  } catch {
    return "";
  }
}

export function ok(action, data, domain = "Workspace") {
  return { ok: true, success: true, domain, action, operation: action, data, error: null };
}

export function err(action, message, code = "EXECUTION_ERROR", domain = "Workspace") {
  return { ok: false, success: false, domain, action, operation: action, data: null, error: { code, message } };
}

export async function runPs(script, timeoutMs = 15_000) {
  const utf8Script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
  const encoded = Buffer.from(utf8Script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }
  );
  return stdout.trim();
}

export async function pingPulseX(timeoutMs = 450) {
  const token = readPulseToken();
  if (!token) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  t.unref?.();
  try {
    const res = await fetch(`${PULSE_X_URL}/health`, {
      method: "GET",
      headers: buildAuthHeaders(token),
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

let _ensurePulsePromise = null;

export async function ensurePulseXService() {
  const alive = await pingPulseX(400);
  if (alive) return alive;

  if (_ensurePulsePromise) return _ensurePulsePromise;

  _ensurePulsePromise = (async () => {
    const exePath = resolveServiceExe();
    if (!fs.existsSync(exePath)) {
      throw new Error(`SakiroShunX/ZulvakoPulseX no encontrado en ${SHUNX_EXE} ni en ${LEGACY_PULSE_X_EXE}`);
    }

    const child = spawn(exePath, ["--port", String(PULSE_X_PORT), "--parent-pid", String(process.pid)], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();

    for (let i = 0; i < 30; i++) {
      await new Promise((r) => { const t = setTimeout(r, 80); t.unref?.(); });
      const st = await pingPulseX(400);
      if (st) return st;
    }
    throw new Error("Timeout iniciando ShunX/Pulse X en 127.0.0.1:" + PULSE_X_PORT);
  })().finally(() => {
    _ensurePulsePromise = null;
  });

  return _ensurePulsePromise;
}

export async function notifyHudStateBestEffort(
  state,
  label,
  {
    isRemote = false,
    source = "",
    sourceClient = "",
    agentId = "",
    role = "",
    parentSessionId = "",
    burstHint = null,
    hwnd = 0,
    ttlMs = 15000,
    icon = "",
    agents = 1,
    pillHidden = null,
    stayStandby = null,
    standbyMs = null,
    ensureRunning = false,
    steps = null,
    thoughts = null,
  } = {}
) {
  const hudEnv = String(process.env.SAKIRO_SHUNX_HUD || process.env.ZULVAKO_PULSE_HUD || "auto").trim().toLowerCase();
  if (hudEnv === "off" || hudEnv === "0" || hudEnv === "false") return;
  const cfg = loadPulseConfig();
  if (!cfg.pulse_x_enabled || !cfg.hud_enabled) return;
  try {
    let alive = await pingPulseX(120);
    if (!alive && (hudEnv === "always" || ensureRunning || cfg.hud_enabled)) {
      alive = await ensurePulseXService().catch(() => null);
    }
    if (!alive) return;
    const token = readPulseToken();
    if (!token) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 600);
    timer.unref?.();
    const effSource = source || (isRemote ? "gemini_app" : "antigravity");
    const effSourceClient = sourceClient || effSource;
    try {
      await fetch(`${PULSE_X_URL}/hud/state`, {
        method: "POST",
        headers: buildAuthHeaders(token, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          state,
          label,
          is_remote: Boolean(isRemote),
          source: effSource,
          source_client: effSourceClient,
          ...(agentId ? { agent_id: String(agentId) } : {}),
          ...(role ? { role: String(role) } : {}),
          ...(parentSessionId ? { parent_session_id: String(parentSessionId) } : {}),
          ...(burstHint != null ? { burst_hint: burstHint } : {}),
          hwnd: Number(hwnd) || 0,
          ttl_ms: ttlMs,
          icon: String(icon || ""),
          sound_muted: !cfg.hud_sound_enabled,
          ...(agents > 1 ? { agents } : {}),
          ...(typeof pillHidden === "boolean" ? { pill_hidden: pillHidden } : {}),
          ...(typeof stayStandby === "boolean" ? { stay_standby: stayStandby } : {}),
          ...(typeof standbyMs === "number" ? { standby_ms: standbyMs } : {}),
          ...(Array.isArray(steps) ? { steps } : {}),
          ...(Array.isArray(thoughts) ? { thoughts } : {}),
        }),
        signal: ctrl.signal,
      }).catch(() => {});
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Best-effort HUD notification must never impact tool execution
  }
}

export async function callPulseXService(endpoint, payload = {}, timeoutMs = 20_000, signal = null) {
  await ensurePulseXService();
  const doFetch = async (token) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    timer.unref?.();
    const onAbort = () => ctrl.abort(signal?.reason);
    if (signal) {
      if (signal.aborted) ctrl.abort(signal.reason);
      else signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      return await fetch(`${PULSE_X_URL}${endpoint}`, {
        method: "POST",
        headers: buildAuthHeaders(token, { "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    }
  };

  let res;
  try {
    res = await doFetch(readPulseToken());
  } catch (err) {
    if (signal?.aborted) throw err;
    // Recover once if Pulse X restarted or dropped connection mid-session
    await ensurePulseXService();
    res = await doFetch(readPulseToken());
  }
  if (res.status === 401) {
    // Re-read rotated token after a Pulse X restart
    await ensurePulseXService().catch(() => null);
    res = await doFetch(readPulseToken());
  }
  const rawText = await res.text();
  try {
    return rawText ? JSON.parse(rawText) : { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: res.status, error: `Respuesta no-JSON de Pulse X (${res.status}): ${rawText.slice(0, 200)}` };
  }
}

export function findVddControlPath() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const wingetPkgs = path.join(localApp, "Microsoft", "WinGet", "Packages");
  if (fs.existsSync(wingetPkgs)) {
    for (const d of fs.readdirSync(wingetPkgs)) {
      if (d.startsWith("VirtualDrivers.Virtual-Display-Driver")) {
        const full = path.join(wingetPkgs, d);
        for (const f of fs.readdirSync(full)) {
          if (f.toLowerCase().endsWith(".exe")) return path.join(full, f);
        }
      }
    }
  }
  const linksExe = path.join(localApp, "Microsoft", "WinGet", "Links", "VDD Control.exe");
  if (fs.existsSync(linksExe)) return linksExe;
  return null;
}

export const LAST_UNDERSTAND_SNAPSHOTS = new Map();
export const MAX_UNDERSTAND_SNAPSHOTS = 20;

export function computeUnderstandSemanticDiff(prevSnap, currRes) {
  const prevTitle = String(prevSnap?.windowTitle || "");
  const currTitle = String(currRes?.window?.title || "");
  const prevLines = new Set(
    String(prevSnap?.outline || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
  );
  const currLines = String(currRes?.readable_outline || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const currSet = new Set(currLines);

  const added = currLines.filter((l) => !prevLines.has(l)).slice(0, 20);
  const removed = [...prevLines].filter((l) => !currSet.has(l)).slice(0, 15);
  const changedWindow = Boolean(prevTitle && currTitle && prevTitle !== currTitle);
  const changed = changedWindow || added.length > 0 || removed.length > 0;
  const summary = !changed
    ? "Sin cambios visibles respecto a la captura semántica anterior."
    : `${changedWindow ? `Ventana cambió (${prevTitle} -> ${currTitle}). ` : ""}+${added.length} nuevo(s), -${removed.length} removido(s).`;

  return {
    changed,
    changed_window: changedWindow,
    previous_window: prevTitle || null,
    added_lines: added,
    removed_lines: removed,
    summary,
  };
}

