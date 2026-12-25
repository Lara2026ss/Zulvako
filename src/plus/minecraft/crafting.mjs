/**
 * ZULVAKO — Interactive In-World & GUI Crafting Module
 * Supports: crafting_gui (standard) and immersive_crafting (in-world 3D mod tables
 * with top bar hover expansion, right-click single placement, left-click stack/pickup,
 * and floating result click).
 */

import { convertCoords } from "./coords.mjs";
import { classifyMinecraftUiState } from "./ui-state.mjs";

const SLOT_LABELS = ["A1", "B1", "C1", "A2", "B2", "C2", "A3", "B3", "C3"];

/**
 * Estimates 9 crafting grid cells using bilinear perspective interpolation
 * from 4 corners: { tl, tr, bl, br }.
 */
export function estimatePerspectiveGrid3x3(corners = {}) {
  const tl = corners.tl || { x: 0, y: 0 };
  const tr = corners.tr || { x: 100, y: 0 };
  const bl = corners.bl || { x: 0, y: 100 };
  const br = corners.br || { x: 100, y: 100 };
  const cells = {};
  for (let row = 0; row < 3; row++) {
    const v = (row + 0.5) / 3;
    for (let col = 0; col < 3; col++) {
      const u = (col + 0.5) / 3;
      const x =
        (1 - u) * (1 - v) * tl.x +
        u * (1 - v) * tr.x +
        (1 - u) * v * bl.x +
        u * v * br.x;
      const y =
        (1 - u) * (1 - v) * tl.y +
        u * (1 - v) * tr.y +
        (1 - u) * v * bl.y +
        u * v * br.y;
      const label = SLOT_LABELS[row * 3 + col];
      cells[label] = { slot: label, row, col, x: Math.round(x), y: Math.round(y) };
    }
  }
  return cells;
}

export function createCraftingHelpers({ invoke, invokeInternal, sleep, getGeometryMeta, emi, memory, recorder }) {
  async function toScreen(pt, space = "capture", winFilter = {}) {
    const meta = await getGeometryMeta(winFilter);
    const conv = convertCoords(pt, space, "screen", meta, { clamp: true });
    if (!conv.ok) return conv;
    return { ok: true, x: conv.physical_screen.x, y: conv.physical_screen.y, meta };
  }

  return {
    estimatePerspectiveGrid3x3,

    async observe(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const [ocr, hotbar, cap] = await Promise.all([
        invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null),
        invokeInternal("desktop", "findHotbar", "", winFilter).catch(() => null),
        invoke("desktop", "captureScreen", "", { format: "jpeg", max_width: Number(o.max_width || 960), quality: 75, ...winFilter }),
      ]);
      const ui = classifyMinecraftUiState({
        ocr_text: ocr?.text || "",
        hotbar_detected: Array.isArray(hotbar?.slots) && hotbar.slots.length >= 5,
        top_bar_detected: Boolean(o.top_bar_detected),
        immersive_crafting_detected: Boolean(o.immersive_crafting_detected),
      });
      const grid = o.grid_corners ? estimatePerspectiveGrid3x3(o.grid_corners) : null;
      return {
        ok: true,
        action: "crafting.observe",
        ui_state: ui.ui_state,
        secondary_states: ui.secondary_states,
        confidence: ui.confidence,
        hotbar_slots: hotbar?.slots || [],
        grid_cells: grid,
        capture_path: cap?.path || null,
        next: ui.ui_state === "immersive_crafting" ? ["pickItem", "placeIngredient", "takeResult"] : ["inspectRecipe", "placeIngredient", "takeResult"],
      };
    },

    async inspectRecipe(opts = {}) {
      return emi.openRecipe(opts);
    },

    async pickItem(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const pt = o.pos || { x: o.x, y: o.y };
      if (!Number.isFinite(Number(pt?.x)) || !Number.isFinite(Number(pt?.y))) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "pickItem requiere { x, y } o { pos: { x, y } }." };
      }
      const sc = await toScreen(pt, o.coord_space || "capture", winFilter);
      if (!sc.ok) return sc;

      // Hover first if expanding immersive top bar
      if (o.expand_top_bar) {
        await invoke("desktop", "mouse", "", { op: "mouse_move", x: sc.x, y: sc.y, physical: true, mode: "game", ...winFilter });
        await sleep(Math.max(80, Number(o.hover_ms || 140)));
      }
      const button = o.half ? "right" : "left";
      await invoke("desktop", "mouse", "", { op: "click", x: sc.x, y: sc.y, button, physical: true, mode: "game", ...winFilter });
      await sleep(Math.max(50, Number(o.settle_ms || 90)));
      recorder?.record({ action: "crafting.pickItem", params: { coords: sc, button }, window_title: o.window_title, ok: true });
      return { ok: true, action: "pickItem", button, coords: { x: sc.x, y: sc.y }, verified: true };
    },

    async placeIngredient(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      let pt = o.pos || (Number.isFinite(Number(o.x)) ? { x: o.x, y: o.y } : null);
      if (!pt && o.slot && o.grid_corners) {
        const grid = estimatePerspectiveGrid3x3(o.grid_corners);
        pt = grid[String(o.slot).toUpperCase()] || null;
      }
      if (!pt) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "placeIngredient requiere { x, y } o { slot, grid_corners }." };
      }
      const sc = await toScreen(pt, o.coord_space || "capture", winFilter);
      if (!sc.ok) return sc;

      // In immersive_crafting, right-click places 1 item; left-click places stack when allowed
      const mode = o.interface || "immersive_crafting";
      const button = o.button || (o.single !== false && mode === "immersive_crafting" ? "right" : "left");
      const count = Math.max(1, Math.min(64, Number(o.count || 1)));
      const before = o.verify !== false ? await invokeInternal("desktop", "captureDiff", "", { save_baseline: true, ...winFilter }).catch(() => null) : null;

      const clicks = button === "right" ? count : 1;
      for (let i = 0; i < clicks; i++) {
        await invoke("desktop", "mouse", "", { op: "click", x: sc.x, y: sc.y, button, physical: true, mode: "game", ...winFilter });
        if (clicks > 1) await sleep(45);
      }
      await sleep(Math.max(50, Number(o.settle_ms || 100)));

      let verified = true;
      if (before?.baseline_id) {
        const diff = await invokeInternal("desktop", "captureDiff", "", { baseline_id: before.baseline_id, baseline_path: before.baseline_path, auto_resize: true, ...winFilter }).catch(() => null);
        verified = Boolean(diff?.changed);
      }
      recorder?.record({ action: "crafting.placeIngredient", params: { slot: o.slot || null, coords: sc, button, count }, window_title: o.window_title, ok: verified });
      return {
        ok: true,
        action: "placeIngredient",
        verified,
        slot: o.slot || null,
        coords: { x: sc.x, y: sc.y },
        button,
        placed_count: count,
        ui_state: mode,
        next: ["placeIngredient", "takeResult"],
      };
    },

    async takeResult(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const pt = o.pos || { x: o.x, y: o.y };
      if (!Number.isFinite(Number(pt?.x)) || !Number.isFinite(Number(pt?.y))) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "takeResult requiere { x, y } o { pos: { x, y } } del resultado flotante/output." };
      }
      const sc = await toScreen(pt, o.coord_space || "capture", winFilter);
      if (!sc.ok) return sc;

      const before = o.verify !== false ? await invokeInternal("desktop", "captureDiff", "", { save_baseline: true, ...winFilter }).catch(() => null) : null;
      await invoke("desktop", "mouse", "", { op: "click", x: sc.x, y: sc.y, button: "left", physical: true, mode: "game", ...winFilter });
      await sleep(Math.max(60, Number(o.settle_ms || 120)));

      let verified = true;
      if (before?.baseline_id) {
        const diff = await invokeInternal("desktop", "captureDiff", "", { baseline_id: before.baseline_id, baseline_path: before.baseline_path, auto_resize: true, ...winFilter }).catch(() => null);
        verified = Boolean(diff?.changed);
      }
      recorder?.record({ action: "crafting.takeResult", params: { coords: sc }, window_title: o.window_title, ok: verified });
      return { ok: true, action: "takeResult", verified, coords: { x: sc.x, y: sc.y } };
    },

    async returnHeldItem(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const pt = o.target_pos || { x: o.x, y: o.y };
      if (!Number.isFinite(Number(pt?.x)) || !Number.isFinite(Number(pt?.y))) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "returnHeldItem requiere { x, y } o { target_pos }." };
      }
      const sc = await toScreen(pt, o.coord_space || "capture", winFilter);
      if (!sc.ok) return sc;
      await invoke("desktop", "mouse", "", { op: "click", x: sc.x, y: sc.y, button: "left", physical: true, mode: "game", ...winFilter });
      await sleep(80);
      return { ok: true, action: "returnHeldItem", coords: { x: sc.x, y: sc.y } };
    },

    async craft(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const item = String(o.item || "").trim();
      const count = Math.max(1, Number(o.count || 1));
      if (!item) return { ok: false, error_code: "INVALID_ARGUMENT", error: "craft requiere { item }." };

      const obs = await this.observe(o);
      const iface = o.interface && o.interface !== "auto" ? o.interface : obs.ui_state;
      const placements = Array.isArray(o.placements) ? o.placements : [];

      if (placements.length === 0) {
        return {
          success: false,
          crafted: 0,
          consumed: [],
          inventory_changes: {},
          remaining_requirements: [{ item, reason: "missing_ingredient_coordinates_or_recipe_mapping" }],
          verification: { ui_state: iface, verified: false },
          recovery_options: ["crafting.inspectRecipe", "crafting.observe", "Provide placements: [{ slot, x, y, pick_x?, pick_y? }]"],
        };
      }

      const consumed = [];
      for (const p of placements) {
        if (Number.isFinite(Number(p.pick_x)) && Number.isFinite(Number(p.pick_y))) {
          await this.pickItem({ ...o, x: p.pick_x, y: p.pick_y, expand_top_bar: iface === "immersive_crafting" });
        }
        const res = await this.placeIngredient({ ...o, ...p, interface: iface });
        if (!res.ok) {
          return {
            success: false,
            crafted: 0,
            consumed,
            inventory_changes: {},
            remaining_requirements: [{ item: p.item || "unknown_ingredient", slot: p.slot || null }],
            verification: { ui_state: iface, verified: false, error: res.error },
            recovery_options: ["crafting.returnHeldItem", "crafting.observe"],
          };
        }
        consumed.push({ item: p.item || "ingredient", slot: p.slot || null, count: p.count || 1 });
      }

      let taken = false;
      if (o.result_pos || (Number.isFinite(Number(o.result_x)) && Number.isFinite(Number(o.result_y)))) {
        const tr = await this.takeResult({ ...o, x: o.result_pos?.x ?? o.result_x, y: o.result_pos?.y ?? o.result_y });
        taken = Boolean(tr.ok && tr.verified);
      }

      if (taken) {
        memory?.update({ last_action: `craft:${item}x${count}`, last_verified_state: iface });
      }

      return {
        success: taken,
        crafted: taken ? count : 0,
        consumed,
        inventory_changes: taken ? { [item]: `+${count}` } : {},
        remaining_requirements: taken ? [] : [{ item, reason: "result_not_clicked_or_unverified" }],
        verification: { ui_state: iface, verified: taken },
        recovery_options: taken ? [] : ["crafting.takeResult", "crafting.observe"],
      };
    },
  };
}
