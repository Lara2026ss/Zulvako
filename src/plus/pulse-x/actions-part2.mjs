import { PULSE_X_ACTIONS_PART1 } from "./actions-part1.mjs";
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

import { SHUNX_EXE, PULSE_X_PORT, PULSE_X_EXE, pingPulseX, readPulseToken, PULSE_X_URL, getPulseConfigPath, loadPulseConfig, savePulseConfig, applyPulseConfigLive, ensurePulseXService, notifyHudStateBestEffort, callPulseXService, ok, err, runPs, findVddControlPath, computeUnderstandSemanticDiff, LAST_UNDERSTAND_SNAPSHOTS, MAX_UNDERSTAND_SNAPSHOTS } from "./service-client.mjs";

export const PULSE_X_ACTIONS_PART2 = {

  pulse_act: {
    description:
      "Acción puntual ShunX (75 FPS) / Pulse X en segundo plano o físico (ui/game): do='click'|'double_click'|'right_click'|'middle_click'|'click_text'|'find_target'|'cursor_position'|'mouse_move'|'mouse_move_relative'|'camera_rotate'|'mouse_down'|'mouse_up'|'mouse_drag'|'mouse_hold'|'mouse_wheel'|'key_hold'|'hold_cancel'|'hold_status'|'fill'|'type'|'type_instant'|'paste_prompt'|'hotkey'|'send_keys'|'scroll'|'wait'|'find'|'attach'|'focus'|'launch'|'close'.",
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
      "Grabador de acciones ShunX (75 FPS) / Pulse X (`op`: 'start' | 'stop' | 'status'): captura clics (target UIA + fallback_xy) y teclas (con redacción automática de campos IsPassword) y compila una ráfaga lista para `pulse_run` / `snippets.save`.",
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
      "Gestiona el daemon ShunX (75 FPS) / Pulse X, su configuración/toggle de HUD 3D y Virtual Display (VDD): mode='status' | 'hud_config' | 'toggle' | 'on' | 'off' | 'displays' | 'launch_vdd' | 'stop'.",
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
          headers: {
            "X-ShunX-Token": readPulseToken(),
            "X-Pulse-Token": readPulseToken(),
          },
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
        shunx_exe_exists: fs.existsSync(SHUNX_EXE),
        service_exe_exists: fs.existsSync(SHUNX_EXE) || fs.existsSync(PULSE_X_EXE),
        config: loadPulseConfig(),
        service: st,
        vdd_virtual_display: { installed: Boolean(vddExe), vdd_control_exe: vddExe },
      });
    },
  },
};


const PULSE_X_ACTIONS = { ...PULSE_X_ACTIONS_PART1, ...PULSE_X_ACTIONS_PART2 };
export const PULSE_X_LEGACY_ALIASES = {
  desktop_run: "pulse_run",
  desktop_see: "pulse_see",
  desktop_act: "pulse_act",
  desktop_record: "pulse_record",
  desktop_service: "pulse_service",
};
