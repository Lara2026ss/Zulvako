/**
 * ZALVRYX PLUS v6.0.0 — PULSE X DOMAIN (4-ACTION BACKGROUND DESKTOP ENGINE)
 * Compresses all desktop automation into 4 fast, zero-bloat actions inside Workspace:
 *   1. pulse_run     — Multi-step JS async code (persistent `session` + `desktop`/`win` SDK: launch, close, snapshot+diff, click, type) OR native `steps` batch in 1 call
 *   2. pulse_see     — Unified perception: windows, compact semantic snapshot (+ automatic diff), text (<30ms), PrintWindow capture, or all
 *   3. pulse_act     — Single background action (click, double_click, right_click, type, hotkey, scroll, wait, launch, close) by @ref, target name/id, or (x,y)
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
const PULSE_X_PORT = Number(process.env.ZALVRYX_PULSE_X_PORT || process.env.ZALVRYX_BG_SERVICE_PORT || 44766);
const PULSE_X_URL = `http://127.0.0.1:${PULSE_X_PORT}`;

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
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(`${PULSE_X_URL}/status`, { method: "GET", signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function ensurePulseXService() {
  const alive = await pingPulseX(400);
  if (alive) return alive;

  if (!fs.existsSync(PULSE_X_EXE)) {
    throw new Error(`ZalvryxPulseX no encontrado en ${PULSE_X_EXE}`);
  }

  const child = spawn(PULSE_X_EXE, ["--port", String(PULSE_X_PORT)], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();

  for (let i = 0; i < 25; i++) {
    await new Promise((r) => setTimeout(r, 80));
    const st = await pingPulseX(400);
    if (st) return st;
  }
  throw new Error("Timeout iniciando ZalvryxPulseX en 127.0.0.1:" + PULSE_X_PORT);
}

export async function callPulseXService(endpoint, payload = {}, timeoutMs = 20_000) {
  await ensurePulseXService();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${PULSE_X_URL}${endpoint}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    return await res.json();
  } finally {
    clearTimeout(timer);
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
      "Motor Pulse X: ejecuta múltiples pasos de automatización en segundo plano en 1 sola llamada MCP usando 'code' (JS async con sesión persistente `session` y SDK `desktop`/`win`: launch, close, snapshot+diff compacto, readText, waitFor, click, type, hotkey, scroll, capture) o 'steps' (lote nativo C#). Kill-switch instantáneo en tecla Esc.",
    handler: async (params = {}) => runPulseXScript(callPulseXService, params),
  },

  pulse_see: {
    description:
      "Percepción ultrarrápida Pulse X (<45ms con UIA COM filtrado): what='windows' | 'snapshot' (árbol compacto @N + diff automático) | 'text' (lectura directa sin OCR) | 'capture' (PrintWindow en segundo plano o escritorio) | 'all' (capture + snapshot). Por defecto usa 'snapshot' (compact=true) si pasas window_title/hwnd, o 'windows' si no.",
    handler: async (params = {}) => {
      const hasTarget = params.hwnd != null || Boolean(params.window_title) || Boolean(params.window);
      const what = String(params.what || params.mode || (hasTarget ? "snapshot" : "windows")).toLowerCase();
      const snapParams = { compact: params.compact !== false, ...params };

      if (what === "windows") {
        const res = await callPulseXService("/windows", { title_filter: params.title_filter || params.query || "" });
        return ok("pulse_see", res);
      }
      if (what === "text") {
        const res = await callPulseXService("/read_text", params);
        return ok("pulse_see", res);
      }
      if (what === "capture") {
        const res = await callPulseXService("/capture", params);
        if (res?.ok === false) return err("pulse_see", res.error || "No se pudo capturar.", "NOT_FOUND");
        return ok("pulse_see", { ...res, _mcp_images: res?.path ? [{ path: res.path, mimeType: "image/png" }] : [] });
      }
      if (what === "all") {
        const [cap, snap] = await Promise.all([
          callPulseXService("/capture", params),
          callPulseXService("/snapshot", snapParams),
        ]);
        const data = { capture: cap, snapshot: snap };
        if (cap?.path) data._mcp_images = [{ path: cap.path, mimeType: "image/png" }];
        return ok("pulse_see", data);
      }
      const res = await callPulseXService("/snapshot", snapParams);
      return ok("pulse_see", res);
    },
  },

  pulse_act: {
    description:
      "Acción puntual Pulse X en segundo plano sin mover el mouse físico ni robar foco: do='click'|'double_click'|'right_click'|'type'|'hotkey'|'scroll'|'wait'|'launch'|'close'. Apunta por ref ('@0'), target (nombre/AutomationId), o coordenadas (x, y) dentro de window_title/hwnd.",
    handler: async (params = {}) => {
      const act = String(params.do || params.act || "click").toLowerCase();

      if (act === "launch") {
        const res = await callPulseXService("/launch", params, 35_000);
        if (res?.ok === false) return err("pulse_act", res.error || "No se pudo lanzar la aplicación.");
        return ok("pulse_act", res);
      }
      if (act === "close") {
        const res = await callPulseXService("/close", params);
        if (res?.ok === false) return err("pulse_act", res.error || "No se pudo cerrar la ventana.");
        return ok("pulse_act", res);
      }
      if (act === "wait") {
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
        if (res?.ok === false) return err("pulse_act", res.error || "Ref no encontrada.", "NOT_FOUND");
        return ok("pulse_act", res);
      }
      const target = params.target || params.query || params.name;
      if (target) {
        const res = await callPulseXService("/find_and_act", { ...params, query: String(target), act });
        if (res?.ok === false) return err("pulse_act", res.error || "Elemento no encontrado.", "NOT_FOUND");
        if (res?.capture_after?.path) res._mcp_images = [{ path: res.capture_after.path, mimeType: "image/png" }];
        return ok("pulse_act", res);
      }
      if (act === "type") {
        if (!params.text) return err("pulse_act", "Falta 'text'.", "INVALID_ARGUMENT");
        const res = await callPulseXService("/type", params);
        return ok("pulse_act", res);
      }
      const clickParams = {
        ...params,
        button: act === "right_click" ? "right" : params.button || "left",
        clicks: act === "double_click" ? 2 : params.clicks || 1,
      };
      const res = await callPulseXService("/click", clickParams);
      return ok("pulse_act", res);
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
        await fetch(`${PULSE_X_URL}/shutdown`, { method: "POST" }).catch(() => {});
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
  desktop_service: "pulse_service",
};
