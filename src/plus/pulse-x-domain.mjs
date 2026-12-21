/**
 * ZALVRYX PLUS v7.0 — PULSE X DOMAIN (SKYDIVE-STYLE BACKGROUND DESKTOP ENGINE)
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
import { runPulseXScript } from "./pulse-x-engine.mjs";
import { enrichScanRegionsResult } from "./minecraft-f3-parser.mjs";
import {
  buildSemanticSnapshot,
  computeSemanticDelta,
  findInSemanticSnapshot,
  projectSemanticSnapshot,
  globalSemanticStore,
} from "./semantic-perception.mjs";
import { validateSafePath } from "../../host/src/security/guards.mjs";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUS_ROOT = path.resolve(__dirname, "..", "..");
const PULSE_X_EXE = path.join(
  PLUS_ROOT,
  "services",
  "pulse-x-service",
  "bin",
  "publish",
  "ZalvryxPulseX.exe"
);
export const PULSE_X_PORT = Number(process.env.ZALVRYX_PULSE_X_PORT || process.env.ZALVRYX_BG_SERVICE_PORT || 44766);
export const PULSE_X_URL = `http://127.0.0.1:${PULSE_X_PORT}`;

function getTokenPath() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "ZalvryxHost", "security", `pulsex_${PULSE_X_PORT}.token`);
}

export function getPulseConfigPath() {
  if (process.env.ZALVRYX_PULSE_CONFIG_PATH && process.env.ZALVRYX_PULSE_CONFIG_PATH.trim()) {
    return path.resolve(process.env.ZALVRYX_PULSE_CONFIG_PATH.trim());
  }
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "ZalvryxHost", "pulse-config.json");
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
  const hudEnv = String(process.env.ZALVRYX_PULSE_HUD || "").trim().toLowerCase();
  if (hudEnv === "off" || hudEnv === "0" || hudEnv === "false") defaults.hud_enabled = false;
  if (String(process.env.ZALVRYX_PULSE_HUD_MUTE || "").trim() === "1") defaults.hud_sound_enabled = false;

  const p = getPulseConfigPath();
  try {
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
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
        headers: { "X-Pulse-Token": readPulseToken() },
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
      headers: { "Content-Type": "application/json", "X-Pulse-Token": token },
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

function readPulseToken() {
  try {
    const p = getTokenPath();
    return fs.existsSync(p) ? fs.readFileSync(p, "utf8").trim() : "";
  } catch {
    return "";
  }
}

function ok(action, data, domain = "Workspace") {
  return { ok: true, success: true, domain, action, operation: action, data, error: null };
}

function err(action, message, code = "EXECUTION_ERROR", domain = "Workspace") {
  return { ok: false, success: false, domain, action, operation: action, data: null, error: { code, message } };
}

async function runPs(script, timeoutMs = 15_000) {
  const utf8Script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`;
  const encoded = Buffer.from(utf8Script, "utf16le").toString("base64");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }
  );
  return stdout.trim();
}

async function pingPulseX(timeoutMs = 450) {
  const token = readPulseToken();
  if (!token) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  t.unref?.();
  try {
    const res = await fetch(`${PULSE_X_URL}/health`, {
      method: "GET",
      headers: { "X-Pulse-Token": token },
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

export async function ensurePulseXService() {
  const alive = await pingPulseX(400);
  if (alive) return alive;

  if (!fs.existsSync(PULSE_X_EXE)) {
    throw new Error(`ZalvryxPulseX no encontrado en ${PULSE_X_EXE}`);
  }

  const child = spawn(PULSE_X_EXE, ["--port", String(PULSE_X_PORT), "--parent-pid", String(process.pid)], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();

  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 80));
    const st = await pingPulseX(400);
    if (st) return st;
  }
  throw new Error("Timeout iniciando ZalvryxPulseX en 127.0.0.1:" + PULSE_X_PORT);
}

export async function notifyHudStateBestEffort(state, label, { isRemote = false, source = "", agentId = "", hwnd = 0, ttlMs = 15000, icon = "", agents = 1, pillHidden = null, stayStandby = null, standbyMs = null, ensureRunning = false, steps = null, thoughts = null } = {}) {
  const hudEnv = String(process.env.ZALVRYX_PULSE_HUD || "auto").trim().toLowerCase();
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
    try {
      await fetch(`${PULSE_X_URL}/hud/state`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Pulse-Token": token,
        },
        body: JSON.stringify({
          state,
          label,
          is_remote: Boolean(isRemote),
          source: effSource,
          ...(agentId ? { agent_id: String(agentId) } : {}),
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
        headers: {
          "Content-Type": "application/json",
          "X-Pulse-Token": token,
        },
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

function findVddControlPath() {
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

const LAST_UNDERSTAND_SNAPSHOTS = new Map();
const MAX_UNDERSTAND_SNAPSHOTS = 20;

function computeUnderstandSemanticDiff(prevSnap, currRes) {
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

export const PULSE_X_ACTIONS = {
  pulse_run: {
    description:
      "Motor Pulse X (Skydive + Barra Dinámica): ejecuta ráfagas en 1 llamada MCP con 'steps' ([{op, label?, ...}]) con task_label, hud (true por defecto), short-circuit, snapshot_diff, screenshot_on_fail y live_summary; o JS async 'code'.",
    handler: async (params = {}, ctx = {}) => runPulseXScript(callPulseXService, params, ctx),
  },

  pulse_see: {
    description:
      "Percepción ultrarrápida Pulse X (<45ms): what='windows' | 'snapshot' (árbol compacto @N + diff) | 'text' | 'ocr' (líneas livianas {text,cx,cy,x,y,width,height} en coords de pantalla; include_words/include_text/compact opcionales) | 'capture' (incluye scale_x/scale_y/source_width/source_height) | 'cursor' | 'find_target' | 'all'. Default: 'snapshot' si pasas window_title/hwnd, o 'windows' si no.",
    handler: async (params = {}, ctx = {}) => {
      const hasTarget = params.hwnd != null || Boolean(params.window_title) || Boolean(params.window);
      const what = String(params.what || params.mode || (hasTarget ? "snapshot" : "windows")).toLowerCase();
      const snapParams = { compact: params.compact !== false, ...params };
      const capParams = ctx?.isRemote
        ? { format: "jpeg", max_width: 1280, quality: 75, ...params }
        : params;

      if (what === "windows") {
        const res = await callPulseXService("/windows", { title_filter: params.title_filter || params.query || "" });
        return ok("pulse_see", res);
      }
      if (what === "understand" || what === "semantic") {
        const res = await callPulseXService("/understand", params, 15_000, ctx?.signal);
        if (res?.ok === false) {
          return err("pulse_see", res.error || "desktop.understand falló.", res.error_code || "UNDERSTAND_ERROR");
        }
        const diffKey = String(ctx?.sessionId || params.window_title || params.hwnd || "default");
        const wantDiff = Boolean(params.since_last || params.diff || params.previous_outline);
        const prevSnap = params.previous_outline
          ? { outline: String(params.previous_outline), windowTitle: String(params.previous_window || "") }
          : LAST_UNDERSTAND_SNAPSHOTS.get(diffKey) || null;

        if (LAST_UNDERSTAND_SNAPSHOTS.size >= MAX_UNDERSTAND_SNAPSHOTS) {
          const firstKey = LAST_UNDERSTAND_SNAPSHOTS.keys().next().value;
          if (firstKey !== undefined) LAST_UNDERSTAND_SNAPSHOTS.delete(firstKey);
        }
        LAST_UNDERSTAND_SNAPSHOTS.set(diffKey, {
          outline: String(res?.readable_outline || ""),
          windowTitle: String(res?.window?.title || ""),
          ts: Date.now(),
        });

        if (wantDiff) {
          const semanticDiff = prevSnap
            ? computeUnderstandSemanticDiff(prevSnap, res)
            : { changed: true, changed_window: false, previous_window: null, added_lines: [], removed_lines: [], summary: "Primera captura semántica en esta sesión." };
          const enriched = { ...res, semantic_diff: semanticDiff };
          if (params.diff_only && prevSnap && !semanticDiff.changed) {
            return ok("pulse_see", {
              ok: true,
              window: res.window,
              cursor: res.cursor,
              semantic_diff: semanticDiff,
              elements: [],
              readable_outline: "(sin cambios)",
            });
          }
          return ok("pulse_see", enriched);
        }
        return ok("pulse_see", res);
      }
      if (what === "cursor" || what === "mouse_position") {
        const res = await callPulseXService("/cursor", params);
        return ok("pulse_see", res);
      }
      if (what === "find_target") {
        const res = await callPulseXService("/find_target", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "Elemento no encontrado.", res.error_code || "ELEMENT_NOT_FOUND") : ok("pulse_see", res);
      }
      if (what === "text") {
        const res = await callPulseXService("/read_text", params);
        return ok("pulse_see", res);
      }
      if (what === "ocr") {
        const res = await callPulseXService("/ocr", params, 20_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "OCR falló.", res.error_code || "OCR_ERROR") : ok("pulse_see", res);
      }
      if (what === "scene_map" || what === "scenemap") {
        const res = await callPulseXService("/scene_map", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "scene_map falló.", res.error_code || "SCENE_MAP_ERROR") : ok("pulse_see", res);
      }
      if (what === "find_color_blobs" || what === "color_blobs" || what === "blobs") {
        const res = await callPulseXService("/find_color_blobs", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "find_color_blobs falló.", res.error_code || "COLOR_BLOBS_ERROR") : ok("pulse_see", res);
      }
      if (what === "capture_diff" || what === "diff") {
        const res = await callPulseXService("/capture_diff", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "capture_diff falló.", res.error_code || "CAPTURE_DIFF_ERROR") : ok("pulse_see", res);
      }
      if (what === "find_hotbar" || what === "hotbar") {
        const res = await callPulseXService("/find_hotbar", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "find_hotbar falló.", res.error_code || "HOTBAR_ERROR") : ok("pulse_see", res);
      }
      if (what === "perceive" || what === "delta" || what === "find_semantic" || what === "inspect_semantic") {
        const sessionKey = String(params.session_id || ctx?.sessionId || "default");
        if (what === "find_semantic") {
          let snap = params.snapshot_id ? globalSemanticStore.get(params.snapshot_id) : globalSemanticStore.get(sessionKey);
          if (!snap) return err("pulse_see", "No hay snapshot semántico previo. Ejecuta desktop.perceive() primero.", "NO_SEMANTIC_SNAPSHOT");
          return ok("pulse_see", findInSemanticSnapshot(snap, params.query || ""));
        }
        if (what === "inspect_semantic") {
          let snap = params.snapshot_id ? globalSemanticStore.get(params.snapshot_id) : globalSemanticStore.get(sessionKey);
          if (!snap) return err("pulse_see", "No hay snapshot semántico previo. Ejecuta desktop.perceive() primero.", "NO_SEMANTIC_SNAPSHOT");
          return ok("pulse_see", projectSemanticSnapshot(snap, params));
        }
        const includeOcr = params.include_ocr !== false;
        const includeUia = params.include_uia !== false;
        const includeSceneMap = Boolean(params.include_scene_map);
        const includeColors = Array.isArray(params.color_presets) && params.color_presets.length > 0;
        const [winRes, curRes, uiaRes, ocrRes, smRes, ...blobResults] = await Promise.allSettled([
          callPulseXService("/windows", { title_filter: params.window_title || "" }, 5_000, ctx?.signal),
          callPulseXService("/cursor", { hwnd: params.hwnd, window_title: params.window_title }, 3_000, ctx?.signal),
          includeUia ? callPulseXService("/snapshot", { ...params, compact: true }, 6_000, ctx?.signal) : Promise.resolve(null),
          includeOcr ? callPulseXService("/ocr", { ...params, compact: true, include_text: true }, 12_000, ctx?.signal) : Promise.resolve(null),
          includeSceneMap ? callPulseXService("/scene_map", { ...params, save: false, cols: params.cols || 40, rows: params.rows || 18 }, 8_000, ctx?.signal) : Promise.resolve(null),
          ...(includeColors ? params.color_presets.slice(0, 4).map((preset) =>
            callPulseXService("/find_color_blobs", { ...params, preset, max_results: 10 }, 6_000, ctx?.signal)
          ) : []),
        ]);
        const wins = winRes.status === "fulfilled" ? (winRes.value?.windows || []) : [];
        const activeWin = params.hwnd
          ? wins.find((w) => Number(w.hwnd) === Number(params.hwnd)) || wins[0] || null
          : params.window_title
          ? wins.find((w) => String(w.title || "").toLowerCase().includes(String(params.window_title).toLowerCase())) || wins[0] || null
          : wins[0] || null;
        const curVal = curRes.status === "fulfilled" ? curRes.value : null;
        const uiaVal = uiaRes.status === "fulfilled" ? uiaRes.value : null;
        const ocrVal = ocrRes.status === "fulfilled" ? ocrRes.value : null;
        const smVal = smRes.status === "fulfilled" ? smRes.value : null;
        const uiaElements = Array.isArray(uiaVal?.elements) ? uiaVal.elements : (Array.isArray(uiaVal?.nodes) ? uiaVal.nodes : []);
        const ocrBoxes = Array.isArray(ocrVal?.boxes) ? ocrVal.boxes : (Array.isArray(ocrVal?.lines) ? ocrVal.lines : []);
        const colorBlobs = [];
        if (includeColors) {
          blobResults.forEach((br, idx) => {
            if (br.status === "fulfilled" && Array.isArray(br.value?.blobs)) {
              for (const b of br.value.blobs) colorBlobs.push({ ...b, preset: params.color_presets[idx] });
            }
          });
        }
        const rect = ocrVal?.space_rect || uiaVal?.window_rect || (activeWin ? { x: activeWin.x, y: activeWin.y, w: activeWin.width, h: activeWin.height } : null);
        const snap = buildSemanticSnapshot({
          windowInfo: activeWin,
          cursor: curVal ? { x: curVal.x ?? curVal.screen_x, y: curVal.y ?? curVal.screen_y } : null,
          uiaElements,
          ocrBoxes,
          colorBlobs,
          sceneMap: smVal?.ok ? smVal : null,
          rect,
          maxElements: params.max_elements || 40,
        });
        const prev = what === "delta" ? globalSemanticStore.get(params.since_id || sessionKey) : null;
        globalSemanticStore.save(snap, sessionKey);
        if (what === "delta") {
          if (!prev) return ok("pulse_see", { ...projectSemanticSnapshot(snap, { detail: params.detail || "overview" }), delta_mode: "baseline_created" });
          return ok("pulse_see", computeSemanticDelta(prev, snap));
        }
        return ok("pulse_see", projectSemanticSnapshot(snap, {
          detail: params.detail,
          include: params.include,
          facet: params.facet,
          zone: params.zone,
          role: params.role,
          color: params.color,
          shape: params.shape,
          cell: params.cell,
          interactive: params.interactive,
          limit: params.limit,
          offset: params.offset,
        }));
      }
      if (what === "live_start" || what === "live_stop" || what === "live_status" || what === "live_frame" || what === "live_peek" || what === "live_wait_for_change" || what === "live_watch") {
        const endpoint = "/" + what.replace("live_", "live/");
        const res = await callPulseXService(endpoint, params, Math.max(15_000, Number(params.timeout_ms || 0) + 5_000), ctx?.signal);
        if (res?.ok === false) return err("pulse_see", res.error || `${what} falló.`, res.error_code || "LIVE_STREAM_ERROR");
        const isRemote = Boolean(ctx?.isRemote);
        if ((what === "live_frame" || what === "live_peek") && res?.image_base64) {
          const mime = res.mime_type || "image/jpeg";
          const imgB64 = res.image_base64;
          const cleaned = {
            ...res,
            image_base64: undefined,
            image_delivery: isRemote ? "metadata_only_or_mcp_image" : "mcp_image_block",
            _mcp_images: [{ data: imgB64, mimeType: mime }],
          };
          return ok("pulse_see", cleaned);
        }
        return ok("pulse_see", res);
      }
      if (what === "scan_regions" || what === "regions" || what === "hud_read") {
        const res = await callPulseXService("/scan_regions", params, 20_000, ctx?.signal);
        if (res?.ok === false) return err("pulse_see", res.error || "scan_regions falló.", res.error_code || "SCAN_ERROR");
        const enriched = enrichScanRegionsResult(res);
        if (enriched?.image_path) {
          enriched._mcp_images = [{ path: enriched.image_path, mimeType: enriched.mime_type || "image/jpeg" }];
        }
        return ok("pulse_see", enriched);
      }
      if (what === "image" || what === "view_image") {
        const rawPath = String(params.path || params.file_path || params.file || "").trim();
        if (!rawPath) return err("pulse_see", "Falta 'path' para what='image'.", "INVALID_ARGUMENT");
        let safePath;
        try {
          safePath = validateSafePath(rawPath, { mustExist: true });
        } catch (e) {
          return err("pulse_see", e?.message || "Ruta no permitida.", "SECURITY_VIOLATION");
        }
        const ext = path.extname(safePath).toLowerCase();
        const mimeType =
          ext === ".jpg" || ext === ".jpeg" ? "image/jpeg"
          : ext === ".webp" ? "image/webp"
          : ext === ".png" ? "image/png"
          : "";
        if (!mimeType) {
          return err("pulse_see", `Formato no soportado (${ext || "sin extensión"}). Usa .png, .jpg, .jpeg o .webp.`, "INVALID_ARGUMENT");
        }
        const st = fs.statSync(safePath);
        if (!st.isFile()) return err("pulse_see", "La ruta no es un archivo regular.", "INVALID_ARGUMENT");
        if (st.size <= 0 || st.size > 4 * 1024 * 1024) {
          return err("pulse_see", `Tamaño de imagen fuera de rango (${st.size} bytes, máx 4 MB).`, "PAYLOAD_TOO_LARGE");
        }
        const dataB64 = fs.readFileSync(safePath).toString("base64");
        return ok("pulse_see", {
          ok: true,
          path: safePath,
          mime_type: mimeType,
          size_bytes: st.size,
          _mcp_images: [{ data: dataB64, mimeType }],
        });
      }
      if (what === "capture") {
        const res = await callPulseXService("/capture", capParams);
        if (res?.ok === false) return err("pulse_see", res.error || "No se pudo capturar.", "NOT_FOUND");
        const mime = res?.mime_type || (String(res?.path || "").endsWith(".jpg") ? "image/jpeg" : "image/png");
        const payload = { ...res, _mcp_images: res?.path ? [{ path: res.path, mimeType: mime }] : [] };
        if (params.fallback_map) {
          const sm = await callPulseXService("/scene_map", { ...params, save: false, cols: params.cols || 36, rows: params.rows || 18 }, 10_000, ctx?.signal).catch(() => null);
          if (sm?.ok) payload.scene_map = { cols: sm.cols, rows: sm.rows, legend: sm.legend, grid_lines: sm.grid_lines, origin_x: sm.origin_x, origin_y: sm.origin_y, step_x: sm.step_x, step_y: sm.step_y };
          payload.elements_count = Array.isArray(res?.elements) ? res.elements.length : Number(res?.annotated_count || 0);
        }
        return ok("pulse_see", payload);
      }
      if (what === "burst") {
        const count = Math.max(2, Math.min(6, Number(params.frames || 3)));
        const intervalMs = Math.max(150, Math.min(3000, Number(params.interval_ms || 650)));
        const captured = [];
        const imgs = [];
        for (let i = 0; i < count; i++) {
          if (ctx?.signal?.aborted) break;
          const res = await callPulseXService("/capture", capParams);
          if (res?.ok !== false && res?.path) {
            const mime = res?.mime_type || (String(res.path).endsWith(".jpg") ? "image/jpeg" : "image/png");
            captured.push({ frame: i + 1, path: res.path, width: res.width, height: res.height });
            imgs.push({ path: res.path, mimeType: mime });
          }
          if (i < count - 1) await new Promise((r) => { const t = setTimeout(r, intervalMs); t.unref?.(); });
        }
        if (imgs.length === 0) return err("pulse_see", "No se pudieron capturar frames.", "CAPTURE_FAILED");
        return ok("pulse_see", { frames: captured, count: imgs.length, interval_ms: intervalMs, _mcp_images: imgs });
      }
      if (what === "all") {
        const [cap, snap, cur, ocr] = await Promise.all([
          callPulseXService("/capture", capParams),
          callPulseXService("/snapshot", snapParams),
          callPulseXService("/cursor", params),
          callPulseXService("/ocr", { ...params, compact: true, include_text: true }),
        ]);
        const ocrText =
          typeof ocr?.text === "string" && ocr.text
            ? ocr.text
            : Array.isArray(ocr?.lines)
            ? ocr.lines.map((l) => l?.text || "").filter(Boolean).join("\n")
            : "";
        const data = { capture: cap, snapshot: snap, cursor: cur, ocr_text: ocrText };
        if (params.fallback_map) {
          const sm = await callPulseXService("/scene_map", { ...params, save: false, cols: params.cols || 36, rows: params.rows || 18 }, 10_000, ctx?.signal).catch(() => null);
          if (sm?.ok) data.scene_map = { cols: sm.cols, rows: sm.rows, legend: sm.legend, grid_lines: sm.grid_lines, origin_x: sm.origin_x, origin_y: sm.origin_y, step_x: sm.step_x, step_y: sm.step_y };
          data.elements_count = Array.isArray(cap?.elements) ? cap.elements.length : Number(cap?.annotated_count || 0);
        }
        const mime = cap?.mime_type || (String(cap?.path || "").endsWith(".jpg") ? "image/jpeg" : "image/png");
        if (cap?.path) data._mcp_images = [{ path: cap.path, mimeType: mime }];
        return ok("pulse_see", data);
      }
      const res = await callPulseXService("/snapshot", snapParams);
      return ok("pulse_see", res);
    },
  },

  pulse_act: {
    description:
      "Acción puntual Pulse X en segundo plano o físico (ui/game): do='click'|'double_click'|'right_click'|'middle_click'|'click_text'|'find_target'|'cursor_position'|'mouse_move'|'mouse_move_relative'|'camera_rotate'|'mouse_down'|'mouse_up'|'mouse_drag'|'mouse_hold'|'mouse_wheel'|'key_hold'|'hold_cancel'|'hold_status'|'fill'|'type'|'type_instant'|'paste_prompt'|'hotkey'|'send_keys'|'scroll'|'wait'|'find'|'attach'|'focus'|'launch'|'close'.",
    handler: async (params = {}, ctx = {}) => {
      const act = String(params.do || params.act || "click").toLowerCase();

      if (act === "paste_prompt") {
        if (!params.text) return err("pulse_act", "Falta 'text' para paste_prompt.", "INVALID_ARGUMENT");
        const res = await callPulseXService("/paste_prompt", { ...params, is_remote: Boolean(ctx?.isRemote) }, 25_000);
        if (res?.ok === false) return err("pulse_act", res.error || "paste_prompt falló.", res.error_code || "PASTE_FAILED");
        return ok("pulse_act", res);
      }

      if (act === "launch") {
        const res = await callPulseXService("/launch", params, 35_000);
        if (res?.ok === false) return err("pulse_act", res.error || "No se pudo lanzar la aplicación.");
        return ok("pulse_act", res);
      }
      if (act === "attach") {
        const res = await callPulseXService("/attach", params);
        if (res?.ok === false) return err("pulse_act", res.error || "No se pudo adjuntar a la ventana.", res.error_code || "NOT_FOUND");
        return ok("pulse_act", res);
      }
      if (act === "find") {
        const res = await callPulseXService("/find", params);
        return ok("pulse_act", res);
      }
      if (act === "close") {
        const res = await callPulseXService("/close", params);
        if (res?.ok === false) return err("pulse_act", res.error || "No se pudo cerrar la ventana.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "wait" || act === "wait_until") {
        const res = await callPulseXService("/wait_for", params, 35_000);
        return ok("pulse_act", res);
      }
      if (act === "focus") {
        const res = await callPulseXService("/focus", params);
        if (res?.ok === false) return err("pulse_act", res.error || "No se pudo enfocar la ventana.", res.error_code || "WINDOW_NOT_FOUND");
        return ok("pulse_act", res);
      }
      if (act === "hotkey" || act === "send_keys") {
        if (!params.keys && !params.hotkey) return err("pulse_act", "Falta 'keys'.", "INVALID_ARGUMENT");
        const res = await callPulseXService("/hotkey", { ...params, keys: params.keys || params.hotkey });
        return ok("pulse_act", res);
      }
      if (act === "type_instant") {
        if (!params.text) return err("pulse_act", "Falta 'text' para type_instant.", "INVALID_ARGUMENT");
        const res = await callPulseXService("/type_instant", params, 20_000);
        if (res?.ok === false) return err("pulse_act", res.error || "type_instant falló.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "cursor_position" || act === "mouse_position") {
        const res = await callPulseXService("/cursor", params);
        return ok("pulse_act", res);
      }
      if (act === "find_target") {
        const res = await callPulseXService("/find_target", params, 15_000, ctx?.signal);
        if (res?.ok === false) return err("pulse_act", res.error || "Elemento no encontrado.", res.error_code || "ELEMENT_NOT_FOUND");
        return ok("pulse_act", res);
      }
      if (act === "click_text") {
        const found = await callPulseXService("/find_target", { ...params, query: params.text || params.query || params.target }, 15_000, ctx?.signal);
        if (found?.ok === false || !found?.center) {
          return err("pulse_act", found?.error || "Texto/botón no encontrado.", found?.error_code || "OCR_TEXT_NOT_FOUND");
        }
        const clicked = await callPulseXService("/click", {
          ...params,
          x: found.center.x,
          y: found.center.y,
          relative: false,
          client: false,
        });
        if (clicked?.ok === false) return err("pulse_act", clicked.error || "Click falló.", clicked.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", { ...clicked, matched: found.matched, target_backend: found.backend_used });
      }
      if (act === "mouse_move_relative" || act === "camera_rotate") {
        const res = await callPulseXService("/mouse_move_relative", params, 20_000, ctx?.signal);
        if (res?.ok === false) return err("pulse_act", res.error || "mouse_move_relative falló.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "mouse_hold") {
        const res = await callPulseXService("/mouse_hold", params, 610_000, ctx?.signal);
        if (res?.ok === false) return err("pulse_act", res.error || "mouse_hold falló.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "key_hold") {
        const res = await callPulseXService("/key_hold", params, 610_000, ctx?.signal);
        if (res?.ok === false) return err("pulse_act", res.error || "key_hold falló.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "hold_cancel") {
        const res = await callPulseXService("/hold/cancel", params);
        return ok("pulse_act", res);
      }
      if (act === "hold_status") {
        const res = await callPulseXService("/hold/status", params);
        return ok("pulse_act", res);
      }
      if (act === "mouse_move") {
        const res = await callPulseXService("/mouse_move", params);
        if (res?.ok === false) return err("pulse_act", res.error || "mouse_move falló.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "mouse_down") {
        const res = await callPulseXService("/mouse_down", params);
        if (res?.ok === false) return err("pulse_act", res.error || "mouse_down falló.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "mouse_up") {
        const res = await callPulseXService("/mouse_up", params);
        if (res?.ok === false) return err("pulse_act", res.error || "mouse_up falló.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "mouse_drag") {
        const res = await callPulseXService("/mouse_drag", params, 20_000);
        if (res?.ok === false) return err("pulse_act", res.error || "mouse_drag falló.", res.error_code || "EXECUTION_ERROR");
        return ok("pulse_act", res);
      }
      if (act === "scroll" || act === "mouse_wheel") {
        const res = await callPulseXService("/mouse_wheel", params);
        return ok("pulse_act", res);
      }
      if (params.ref != null || (typeof params.target === "string" && params.target.trim().startsWith("@"))) {
        const refVal = params.ref != null ? params.ref : params.target.trim();
        const res = await callPulseXService("/ref_act", { ...params, ref: refVal, act });
        if (res?.ok === false) return err("pulse_act", res.error || "Ref no encontrada.", res.error_code || "NOT_FOUND");
        return ok("pulse_act", res);
      }
      const target = params.target || params.query || params.name;
      if (target) {
        const res = await callPulseXService("/find_and_act", { ...params, query: String(target), act });
        if (res?.ok === false) return err("pulse_act", res.error || "Elemento no encontrado.", res.error_code || "NOT_FOUND");
        return ok("pulse_act", res);
      }
      if (act === "type" || act === "fill") {
        if (!params.text && act === "type") return err("pulse_act", "Falta 'text'.", "INVALID_ARGUMENT");
        const res = await callPulseXService(act === "fill" ? "/fill" : "/type", params);
        return ok("pulse_act", res);
      }
      const clickParams = {
        ...params,
        button: act === "right_click" ? "right" : act === "middle_click" ? "middle" : params.button || "left",
        clicks: act === "double_click" ? 2 : params.clicks || 1,
      };
      const res = await callPulseXService("/click", clickParams);
      if (res?.ok === false) return err("pulse_act", res.error || "Error en click.", res.error_code || "EXECUTION_ERROR");
      return ok("pulse_act", res);
    },
  },

  pulse_record: {
    description:
      "Grabador de acciones Pulse X (`op`: 'start' | 'stop' | 'status'): captura clics (target UIA + fallback_xy) y teclas (con redacción automática de campos IsPassword) y compila una ráfaga lista para `pulse_run` / `snippets.save`.",
    handler: async (params = {}) => {
      const op = String(params.op || params.mode || "status").trim().toLowerCase();
      if (op === "start") {
        const res = await callPulseXService("/record/start", params, 10_000);
        if (res?.ok === false) return err("pulse_record", res.error || "No se pudo iniciar la grabación.", res.error_code || "RECORD_START_ERROR");
        return ok("pulse_record", res);
      }
      if (op === "stop") {
        const res = await callPulseXService("/record/stop", params, 10_000);
        if (res?.ok === false) return err("pulse_record", res.error || "No se pudo detener la grabación.", res.error_code || "RECORD_STOP_ERROR");
        return ok("pulse_record", res);
      }
      const res = await callPulseXService("/record/status", params, 5_000);
      return ok("pulse_record", res);
    },
  },

  pulse_service: {
    description:
      "Gestiona el daemon Pulse X, su configuración/toggle de HUD 3D y Virtual Display (VDD): mode='status' | 'hud_config' | 'toggle' | 'on' | 'off' | 'displays' | 'launch_vdd' | 'stop'.",
    handler: async (params = {}) => {
      const mode = String(params.mode || "status").toLowerCase();
      if (mode === "hud_config" || mode === "config" || mode === "toggle" || mode === "on" || mode === "off") {
        const patch = { ...params };
        if (mode === "toggle" && patch.toggle === undefined && patch.toggle_pulse === undefined && patch.toggle_sound === undefined) {
          patch.toggle = true;
        } else if (mode === "on") {
          patch.pulse_x_enabled = true;
          patch.hud_enabled = true;
        } else if (mode === "off") {
          patch.hud_enabled = false;
        }
        const applied = await applyPulseConfigLive(patch, {
          stopDaemonWhenDisabled: Boolean(params.stop_daemon),
          startDaemonWhenEnabled: Boolean(params.start_daemon),
        });
        return ok("pulse_service", applied);
      }
      if (mode === "stop") {
        const alive = await pingPulseX(350);
        if (!alive) return ok("pulse_service", { stopped: true, was_running: false, config: loadPulseConfig() });
        await fetch(`${PULSE_X_URL}/shutdown`, {
          method: "POST",
          headers: { "X-Pulse-Token": readPulseToken() },
        }).catch(() => {});
        return ok("pulse_service", { stopped: true, was_running: true, config: loadPulseConfig() });
      }
      const vddExe = findVddControlPath();
      if (mode === "launch_vdd") {
        if (!vddExe) return err("pulse_service", "VDD Control no encontrado.", "NOT_FOUND");
        const child = spawn(vddExe, [], { detached: true, stdio: "ignore" });
        child.unref();
        return ok("pulse_service", { launched: true, vdd_control_exe: vddExe });
      }
      const st = params.auto_start ? await ensurePulseXService() : await pingPulseX(400);
      if (mode === "displays") {
        const raw = await runPs(`
          Add-Type -AssemblyName System.Windows.Forms
          $screens = [System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
            @{ device = $_.DeviceName; primary = $_.Primary; bounds = @{ x = $_.Bounds.X; y = $_.Bounds.Y; width = $_.Bounds.Width; height = $_.Bounds.Height } }
          }
          @{ screens = @($screens) } | ConvertTo-Json -Depth 4 -Compress
        `);
        return ok("pulse_service", {
          engine: "pulse-x",
          service_running: Boolean(st),
          config: loadPulseConfig(),
          vdd_installed: Boolean(vddExe),
          vdd_control_exe: vddExe,
          topology: raw ? JSON.parse(raw) : { screens: [] },
        });
      }
      return ok("pulse_service", {
        engine: "pulse-x",
        service_running: Boolean(st),
        service_exe_exists: fs.existsSync(PULSE_X_EXE),
        config: loadPulseConfig(),
        service: st,
        vdd_virtual_display: { installed: Boolean(vddExe), vdd_control_exe: vddExe },
      });
    },
  },
};

export const PULSE_X_LEGACY_ALIASES = {
  desktop_run: "pulse_run",
  desktop_see: "pulse_see",
  desktop_act: "pulse_act",
  desktop_record: "pulse_record",
  desktop_service: "pulse_service",
};
