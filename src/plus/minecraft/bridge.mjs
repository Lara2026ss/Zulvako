/**
 * ZULVAKO — Unified Minecraft Host Bridge for Code Mode VM
 * Connects coords, ui-state, input-guard, crafting, inventory, emi, create-mod, memory, loop, and flight-recorder.
 */

import crypto from "node:crypto";
import { buildCaptureGeometryMeta, convertCoords, diagnoseCalibration } from "./coords.mjs";
import { classifyMinecraftUiState } from "./ui-state.mjs";
import { globalInputGuard } from "./input-guard.mjs";
import { globalFlightRecorder } from "./flight-recorder.mjs";
import { globalGameMemory } from "./memory.mjs";
import { createInventoryHelpers } from "./inventory.mjs";
import { createEmiHelpers } from "./emi.mjs";
import { createCraftingHelpers } from "./crafting.mjs";
import { createModCreateHelpers } from "./create-mod.mjs";
import { createAutonomousLoop } from "./loop.mjs";

const sleep = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

export function createMinecraftBridge({ plusKernel, execCtx }) {
  const invoke = async (_kind, method, _sub, payload = {}) => {
    const p = payload && typeof payload === "object" ? payload : {};
    if (method === "findHotbar") return (await plusKernel.execute("Workspace", { action: "pulse_see", args: { ...p, what: "find_hotbar" } }, execCtx))?.data;
    if (method === "scanRegions") return (await plusKernel.execute("Workspace", { action: "pulse_see", args: { ...p, what: "scan_regions" } }, execCtx))?.data;
    if (method === "captureScreen") return (await plusKernel.execute("Workspace", { action: "pulse_see", args: { ...p, what: "capture" } }, execCtx))?.data;
    if (method === "captureDiff") return (await plusKernel.execute("Workspace", { action: "pulse_see", args: { ...p, what: "capture_diff" } }, execCtx))?.data;
    if (method === "ocr") return (await plusKernel.execute("Workspace", { action: "pulse_see", args: { ...p, what: "ocr", compact: true, include_text: true } }, execCtx))?.data;
    if (method === "watch") return (await plusKernel.execute("Workspace", { action: "pulse_see", args: { ...p, what: "burst" } }, execCtx))?.data;
    if (method === "windows") return (await plusKernel.execute("Workspace", { action: "pulse_see", args: { ...p, what: "windows" } }, execCtx))?.data;
    if (method === "live") {
      const op = String(p.op || "status").toLowerCase();
      return (await plusKernel.execute("Workspace", { action: "pulse_see", args: { ...p, what: `live_${op}` } }, execCtx))?.data;
    }
    if (method === "mouse") return (await plusKernel.execute("Workspace", { action: "pulse_act", args: { ...p, do: p.op || "click" } }, execCtx))?.data;
    if (method === "keys") return (await plusKernel.execute("Workspace", { action: "pulse_act", args: { ...p, do: p.op || "key_hold" } }, execCtx))?.data;
    if (method === "sendKeys") return (await plusKernel.execute("Workspace", { action: "pulse_act", args: { ...p, do: "hotkey" } }, execCtx))?.data;
    if (method === "typeInstant") return (await plusKernel.execute("Workspace", { action: "pulse_act", args: { ...p, do: "type_instant" } }, execCtx))?.data;
    if (_kind === "shortcut" && method === "pulse") {
      return (await plusKernel.execute("Workspace", { action: "pulse_run", args: p }, execCtx))?.data;
    }
    return null;
  };
  const invokeInternal = invoke;

  async function getGeometryMeta(winFilter = {}) {
    const wins = await invoke("desktop", "windows", "", { title_filter: winFilter.window_title || "Minecraft" }).catch(() => null);
    const list = Array.isArray(wins?.windows) ? wins.windows : [];
    const target = winFilter.hwnd
      ? list.find((w) => Number(w.hwnd) === Number(winFilter.hwnd)) || list[0]
      : list[0];
    return buildCaptureGeometryMeta({
      hwnd: target?.hwnd ?? winFilter.hwnd ?? null,
      window_rect: target ? { x: target.x, y: target.y, width: target.width, height: target.height } : undefined,
      client_rect: target?.client_rect || undefined,
      capture_width: target?.capture_width || target?.width || 960,
      capture_height: target?.capture_height || target?.height || 540,
      dpi_scale: target?.dpi_scale || 1,
    });
  }

  const inventory = createInventoryHelpers({ invoke, invokeInternal, sleep, getGeometryMeta, recorder: globalFlightRecorder });
  const emi = createEmiHelpers({ invoke, invokeInternal, sleep, getGeometryMeta, recorder: globalFlightRecorder });
  const crafting = createCraftingHelpers({ invoke, invokeInternal, sleep, getGeometryMeta, emi, memory: globalGameMemory, recorder: globalFlightRecorder });
  const create = createModCreateHelpers({ invoke, invokeInternal, sleep, recorder: globalFlightRecorder });

  async function observeGame(opts = {}) {
    const o = opts && typeof opts === "object" ? opts : {};
    const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
    const meta = await getGeometryMeta(winFilter);
    const tsStart = Date.now();

    const [livePeek, hud, ocr] = await Promise.all([
      o.live !== false
        ? invoke("desktop", "live", "", { op: "peek", return_image: true, include_scene_map: o.include_scene_map !== false }).catch(() => null)
        : Promise.resolve(null),
      o.hud !== false
        ? invokeInternal("desktop", "scanRegions", "", { preset: o.preset || "minecraft_f3", ocr: o.ocr !== false, capture_mode: o.capture_mode || "auto", ...winFilter }).catch(() => null)
        : Promise.resolve(null),
      o.ocr !== false
        ? invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const capTs = Date.now();
    const ui = classifyMinecraftUiState({
      ocr_text: ocr?.text || "",
      parsed: hud?.parsed || null,
      hotbar_detected: Boolean(hud?.hotbar?.count >= 5),
    });

    const frameId = livePeek?.seq != null ? `live_${livePeek.seq}` : `cap_${crypto.randomBytes(3).toString("hex")}`;
    const changed = livePeek?.changed ?? null;
    const verificationStatus = changed === true
      ? "confirmed_change"
      : changed === false
      ? "no_change"
      : "unverified";

    if (hud?.parsed?.xyz) {
      globalGameMemory.update({ current_xyz: hud.parsed.xyz, last_verified_state: ui.ui_state });
    }

    return {
      ok: true,
      frame_id: frameId,
      capture_timestamp: capTs,
      frame_age_ms: Math.max(0, capTs - tsStart),
      geometry_version: meta.geometry_version,
      geometry: meta,
      capture_backend: livePeek ? "live_frame_hub" : "capture_screen",
      ui_state: ui.ui_state,
      secondary_states: ui.secondary_states,
      ui_confidence: ui.confidence,
      changed,
      verification_status: verificationStatus,
      hud: hud?.parsed || null,
      scene_map: livePeek?.scene_map || null,
      _mcp_images: livePeek?._mcp_images || undefined,
    };
  }

  async function calibrateCamera(opts = {}) {
    const o = opts && typeof opts === "object" ? opts : {};
    const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
    const ocr = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null);
    const ui = classifyMinecraftUiState({ ocr_text: ocr?.text || "" });
    if (!ui.safe_for_camera && ui.ui_state !== "unknown") {
      return { ok: false, error_code: "GUI_OPEN", ui_state: ui.ui_state, error: `No se puede calibrar cámara con interfaz '${ui.ui_state}' abierta.` };
    }

    const before = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, ...winFilter }).catch(() => null);
    const startYaw = before?.parsed?.facing?.yaw;
    const startPitch = before?.parsed?.facing?.pitch;
    const testDx = Number(o.test_dx || 120);
    const testDy = Number(o.test_dy || 60);

    await invoke("desktop", "mouse", "", { op: "camera_rotate", dx: testDx, dy: testDy, mode: "game", steps: 8, duration_ms: 120 });
    await sleep(110);
    const after = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, ...winFilter }).catch(() => null);
    const endYaw = after?.parsed?.facing?.yaw;
    const endPitch = after?.parsed?.facing?.pitch;

    if (startYaw == null || endYaw == null) {
      return { ok: false, error_code: "F3_FACING_UNAVAILABLE", error: "No se pudo leer yaw/pitch en F3 para calibración empírica." };
    }

    const dYaw = ((endYaw - startYaw + 180) % 360 + 360) % 360 - 180;
    const dPitch = endPitch != null && startPitch != null ? (endPitch - startPitch) : 0;
    if (Math.abs(dYaw) < 0.2 && Math.abs(dPitch) < 0.2) {
      return { ok: false, error_code: "CAMERA_IMMOBILE", error: "La cámara no respondió al movimiento relativo (¿menú abierto o foco perdido?)." };
    }

    const dxPer90 = Math.abs(dYaw) > 0.2 ? Math.round(Math.abs(testDx / dYaw) * 90) : 540;
    const dyPer90 = Math.abs(dPitch) > 0.2 ? Math.round(Math.abs(testDy / dPitch) * 90) : dxPer90;
    globalGameMemory.update({ camera_calibration: { dx_per_90: dxPer90, dy_per_90: dyPer90, calibrated: true } });
    return {
      ok: true,
      dx_per_90: dxPer90,
      dy_per_90: dyPer90,
      measured_delta: { yaw: Number(dYaw.toFixed(2)), pitch: Number(dPitch.toFixed(2)) },
      calibrated: true,
    };
  }

  return async function dispatch(action, args = {}) {
    switch (action) {
      case "coords.convert":
        return convertCoords(args.point || args, args.from || "capture", args.to || "screen", args.meta || (await getGeometryMeta(args)), args);
      case "coords.diagnose":
        return diagnoseCalibration(args.meta || (await getGeometryMeta(args)));
      case "ui.classify":
        return classifyMinecraftUiState(args);
      case "input.state":
        return { ok: true, ...globalInputGuard.getState() };
      case "input.guardText":
        return globalInputGuard.guardTextEntry(args);
      case "observe":
        return observeGame(args);
      case "calibrateCamera":
        return calibrateCamera(args);
      case "inventory.inspect":
        return inventory.inspect(args);
      case "inventory.selectHotbarSlot":
        return inventory.selectHotbarSlot(args);
      case "inventory.inspectSlot":
        return inventory.inspectSlot(args);
      case "inventory.moveItem":
        return inventory.moveItem(args);
      case "inventory.splitStack":
        return inventory.splitStack(args);
      case "emi.focusSearch":
        return emi.focusSearch(args);
      case "emi.search":
        return emi.search(args);
      case "emi.openRecipe":
        return emi.openRecipe(args);
      case "emi.readRecipe":
        return emi.readRecipe(args);
      case "emi.close":
        return emi.close(args);
      case "crafting.observe":
        return crafting.observe(args);
      case "crafting.inspectRecipe":
        return crafting.inspectRecipe(args);
      case "crafting.pickItem":
        return crafting.pickItem(args);
      case "crafting.placeIngredient":
        return crafting.placeIngredient(args);
      case "crafting.takeResult":
        return crafting.takeResult(args);
      case "crafting.returnHeldItem":
        return crafting.returnHeldItem(args);
      case "crafting.craft":
        return crafting.craft(args);
      case "create.inspectSetup":
        return create.inspectSetup(args);
      case "create.verifyPressOverDepot":
        return create.verifyPressOverDepot(args);
      case "create.checkRotation":
        return create.checkRotation(args);
      case "create.checkProcessing":
        return create.checkProcessing(args);
      case "memory.get":
        return globalGameMemory.get(args.session_id);
      case "memory.update":
        return globalGameMemory.update(args.patch || args, args.session_id);
      case "memory.reset":
        return globalGameMemory.reset(args.session_id);
      case "memory.planRecipe":
        return globalGameMemory.planRecipeRequirements(args.recipe, args.session_id);
      case "recorder.trace":
        return globalFlightRecorder.exportCompact(args);
      case "recorder.clear":
        return globalFlightRecorder.clear();
      case "recorder.replay":
        return globalFlightRecorder.replayFrames(args.frames || [], classifyMinecraftUiState);
      default:
        return { ok: false, error_code: "UNKNOWN_MINECRAFT_ACTION", error: `Acción minecraft desconocida: ${action}` };
    }
  };
}
