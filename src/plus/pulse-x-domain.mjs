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

export async function notifyHudStateBestEffort(state, label, { isRemote = false, hwnd = 0, ttlMs = 15000 } = {}) {
  const hudEnv = String(process.env.ZALVRYX_PULSE_HUD || "auto").trim().toLowerCase();
  if (hudEnv === "off" || hudEnv === "0" || hudEnv === "false") return;
  try {
    if (hudEnv === "always") {
      await ensurePulseXService().catch(() => null);
    } else {
      const alive = await pingPulseX(120);
      if (!alive) return;
    }
    const token = readPulseToken();
    if (!token) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 150);
    timer.unref?.();
    try {
      await fetch(`${PULSE_X_URL}/hud/state`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Pulse-Token": token,
        },
        body: JSON.stringify({ state, label, is_remote: Boolean(isRemote), hwnd: Number(hwnd) || 0, ttl_ms: ttlMs }),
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

  let res = await doFetch(readPulseToken());
  if (res.status === 401) {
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

export const PULSE_X_ACTIONS = {
  pulse_run: {
    description:
      "Motor Pulse X (Skydive + Barra Dinámica): ejecuta ráfagas en 1 llamada MCP con 'steps' ([{op, label?, ...}]) con task_label, hud (true por defecto), short-circuit, snapshot_diff, screenshot_on_fail y live_summary; o JS async 'code'.",
    handler: async (params = {}, ctx = {}) => runPulseXScript(callPulseXService, params, ctx),
  },

  pulse_see: {
    description:
      "Percepción ultrarrápida Pulse X (<45ms): what='windows' | 'snapshot' (árbol compacto @N + diff) | 'text' | 'capture' (PrintWindow/DXGI fallback) | 'all'. Default: 'snapshot' si pasas window_title/hwnd, o 'windows' si no.",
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
      if (what === "text") {
        const res = await callPulseXService("/read_text", params);
        return ok("pulse_see", res);
      }
      if (what === "ocr") {
        const res = await callPulseXService("/ocr", params);
        return res?.ok === false ? err("pulse_see", res.error || "OCR falló.", "OCR_ERROR") : ok("pulse_see", res);
      }
      if (what === "capture") {
        const res = await callPulseXService("/capture", capParams);
        if (res?.ok === false) return err("pulse_see", res.error || "No se pudo capturar.", "NOT_FOUND");
        const mime = res?.mime_type || (String(res?.path || "").endsWith(".jpg") ? "image/jpeg" : "image/png");
        return ok("pulse_see", { ...res, _mcp_images: res?.path ? [{ path: res.path, mimeType: mime }] : [] });
      }
      if (what === "all") {
        const [cap, snap] = await Promise.all([
          callPulseXService("/capture", capParams),
          callPulseXService("/snapshot", snapParams),
        ]);
        const data = { capture: cap, snapshot: snap };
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
      "Acción puntual Pulse X en segundo plano: do='click'|'double_click'|'right_click'|'fill'|'type'|'paste_prompt'|'hotkey'|'scroll'|'wait'|'find'|'attach'|'launch'|'close'.",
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
      if (act === "hotkey") {
        if (!params.keys && !params.hotkey) return err("pulse_act", "Falta 'keys'.", "INVALID_ARGUMENT");
        const res = await callPulseXService("/hotkey", { ...params, keys: params.keys || params.hotkey });
        return ok("pulse_act", res);
      }
      if (act === "scroll") {
        const res = await callPulseXService("/scroll", params);
        return ok("pulse_act", res);
      }
      if (params.ref != null) {
        const res = await callPulseXService("/ref_act", { ...params, act });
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
        button: act === "right_click" ? "right" : params.button || "left",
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
      "Gestiona el daemon headless Pulse X y Virtual Display (VDD): mode='status' | 'displays' | 'launch_vdd' | 'stop'.",
    handler: async (params = {}) => {
      const mode = String(params.mode || "status").toLowerCase();
      if (mode === "stop") {
        const alive = await pingPulseX(350);
        if (!alive) return ok("pulse_service", { stopped: true, was_running: false });
        await fetch(`${PULSE_X_URL}/shutdown`, {
          method: "POST",
          headers: { "X-Pulse-Token": readPulseToken() },
        }).catch(() => {});
        return ok("pulse_service", { stopped: true, was_running: true });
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
          vdd_installed: Boolean(vddExe),
          vdd_control_exe: vddExe,
          topology: raw ? JSON.parse(raw) : { screens: [] },
        });
      }
      return ok("pulse_service", {
        engine: "pulse-x",
        service_running: Boolean(st),
        service_exe_exists: fs.existsSync(PULSE_X_EXE),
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
