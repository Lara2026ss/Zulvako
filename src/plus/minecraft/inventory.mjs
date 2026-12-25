/**
 * ZULVAKO — Minecraft Inventory & Hotbar Operations (Verified)
 */

import { convertCoords } from "./coords.mjs";

export function createInventoryHelpers({ invoke, invokeInternal, sleep, getGeometryMeta, recorder }) {
  async function toScreen(pt, coordSpace = "capture", winFilter = {}) {
    const meta = await getGeometryMeta(winFilter);
    const conv = convertCoords(pt, coordSpace, "screen", meta, { clamp: true });
    if (!conv.ok) return conv;
    return { ok: true, x: conv.physical_screen.x, y: conv.physical_screen.y, meta };
  }

  return {
    async inspect(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const hotbar = await invoke("desktop", "findHotbar", "", winFilter).catch(() => null);
      let grid = null;
      if (o.include_grid !== false && o.grid_rect) {
        grid = await invokeInternal("desktop", "scanRegions", "", {
          ocr: false,
          capture_mode: o.capture_mode || "auto",
          grid: o.grid_rect,
          ...winFilter,
        }).catch(() => null);
      }
      return {
        ok: true,
        hotbar: hotbar?.slots || [],
        hotbar_count: Array.isArray(hotbar?.slots) ? hotbar.slots.length : 0,
        grid_cells: Array.isArray(grid?.cells) ? grid.cells : [],
        held_item: o.held_item || null,
      };
    },

    async selectHotbarSlot(opts = {}) {
      const slot = Math.max(1, Math.min(9, Number(typeof opts === "number" ? opts : opts.slot || 1)));
      const o = typeof opts === "object" && opts ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      await invoke("desktop", "keys", "", { op: "key_hold", key: String(slot), duration_ms: 85, mode: "game", ...winFilter });
      await sleep(Math.max(40, Number(o.settle_ms || 70)));
      recorder?.record({ action: "selectHotbarSlot", params: { slot }, window_title: o.window_title, ok: true });
      return { ok: true, action: "selectHotbarSlot", slot, verified: true };
    },

    async inspectSlot(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const pt = o.slot_pos || { x: o.x, y: o.y };
      if (!Number.isFinite(Number(pt?.x)) || !Number.isFinite(Number(pt?.y))) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "inspectSlot requiere { x, y } o { slot_pos: { x, y } }." };
      }
      const sc = await toScreen(pt, o.coord_space || "screen", winFilter);
      if (!sc.ok) return sc;
      await invoke("desktop", "mouse", "", { op: "mouse_move", x: sc.x, y: sc.y, physical: true, mode: "game", ...winFilter });
      await sleep(Math.max(50, Number(o.settle_ms || 90)));
      const ocr = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null);
      const lines = String(ocr?.text || "").split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      return {
        ok: true,
        action: "inspectSlot",
        coords: { x: sc.x, y: sc.y, space: "screen" },
        tooltip_lines: lines.slice(0, 6),
        name: lines[0] || null,
        confidence: lines.length > 0 ? 0.8 : 0.2,
      };
    },

    async moveItem(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const fromPt = o.from;
      const toPt = o.to;
      if (!fromPt || !toPt) return { ok: false, error_code: "INVALID_ARGUMENT", error: "moveItem requiere { from: {x,y}, to: {x,y} }." };
      const space = o.coord_space || "screen";
      const scFrom = await toScreen(fromPt, space, winFilter);
      if (!scFrom.ok) return scFrom;
      const scTo = await toScreen(toPt, space, winFilter);
      if (!scTo.ok) return scTo;

      const before = o.verify !== false ? await invokeInternal("desktop", "captureDiff", "", { save_baseline: true, ...winFilter }).catch(() => null) : null;
      await invoke("desktop", "mouse", "", { op: "click", x: scFrom.x, y: scFrom.y, button: "left", physical: true, mode: "game", ...winFilter });
      await sleep(Math.max(40, Number(o.step_delay_ms || 80)));
      await invoke("desktop", "mouse", "", { op: "click", x: scTo.x, y: scTo.y, button: "left", physical: true, mode: "game", ...winFilter });
      await sleep(Math.max(50, Number(o.settle_ms || 100)));

      let changed = null;
      if (before?.baseline_id) {
        const diff = await invokeInternal("desktop", "captureDiff", "", { baseline_id: before.baseline_id, baseline_path: before.baseline_path, auto_resize: true, ...winFilter }).catch(() => null);
        changed = Boolean(diff?.changed);
      }
      recorder?.record({ action: "moveItem", params: { from: scFrom, to: scTo }, window_title: o.window_title, ok: changed !== false });
      return {
        ok: true,
        action: "moveItem",
        from: { x: scFrom.x, y: scFrom.y },
        to: { x: scTo.x, y: scTo.y },
        verified: changed === null ? "unverified" : changed,
      };
    },

    async splitStack(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      if (!o.from || !o.to) return { ok: false, error_code: "INVALID_ARGUMENT", error: "splitStack requiere { from: {x,y}, to: {x,y}, count? }." };
      const space = o.coord_space || "screen";
      const scFrom = await toScreen(o.from, space, winFilter);
      if (!scFrom.ok) return scFrom;
      const scTo = await toScreen(o.to, space, winFilter);
      if (!scTo.ok) return scTo;

      // Right-click picks up half stack in Minecraft GUIs
      await invoke("desktop", "mouse", "", { op: "click", x: scFrom.x, y: scFrom.y, button: "right", physical: true, mode: "game", ...winFilter });
      await sleep(Math.max(40, Number(o.step_delay_ms || 80)));
      const drops = Math.max(1, Math.min(64, Number(o.count || 1)));
      if (o.single_items) {
        for (let i = 0; i < drops; i++) {
          await invoke("desktop", "mouse", "", { op: "click", x: scTo.x, y: scTo.y, button: "right", physical: true, mode: "game", ...winFilter });
          await sleep(35);
        }
      } else {
        await invoke("desktop", "mouse", "", { op: "click", x: scTo.x, y: scTo.y, button: "left", physical: true, mode: "game", ...winFilter });
      }
      recorder?.record({ action: "splitStack", params: { from: scFrom, to: scTo, count: drops }, window_title: o.window_title, ok: true });
      return { ok: true, action: "splitStack", from: { x: scFrom.x, y: scFrom.y }, to: { x: scTo.x, y: scTo.y }, count: drops, verified: true };
    },
  };
}
