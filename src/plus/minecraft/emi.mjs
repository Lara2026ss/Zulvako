/**
 * ZULVAKO — EMI / JEI Visual Recipe Navigation (Focus-Guarded)
 * Never leaks search queries into world chat. Never confuses search icon with owned item.
 */

import { convertCoords } from "./coords.mjs";
import { classifyMinecraftUiState } from "./ui-state.mjs";
import { globalInputGuard } from "./input-guard.mjs";

export function parseStructuredRecipeFromOcr(itemQuery, ocrText = "") {
  const text = String(ocrText || "");
  const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  let recipeType = "unknown";
  let station = "unknown";
  if (/mechanical\s+pressing|prensado\s+mec[aá]nico/i.test(text)) {
    recipeType = "create:pressing";
    station = "Mechanical Press + Depot";
  } else if (/shaped\s+crafting|shapeless\s+crafting|fabricaci[oó]n/i.test(text)) {
    recipeType = "minecraft:crafting";
    station = "Crafting Table";
  } else if (/smelting|fundici[oó]n|furnace/i.test(text)) {
    recipeType = "minecraft:smelting";
    station = "Furnace";
  }

  return {
    item: itemQuery,
    recipe_type: recipeType,
    ingredients: [],
    output: { item: itemQuery, count: 1 },
    station,
    alternatives: [],
    ocr_lines: lines.slice(0, 12),
    confidence: recipeType === "unknown" ? 0.35 : 0.75,
    note: "Los ingredientes de la cuadrícula requieren inspección visual o tooltip sobre cada celda de receta.",
  };
}

export function createEmiHelpers({ invoke, invokeInternal, sleep, getGeometryMeta, recorder }) {
  return {
    async focusSearch(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const ocr = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null);
      const ui = classifyMinecraftUiState({ ocr_text: ocr?.text || "" });
      if (ui.ui_state === "world" || ui.ui_state === "chat" || ui.ui_state === "pause_menu") {
        return {
          ok: false,
          error_code: "NO_RECIPE_VIEWER_OPEN",
          ui_state: ui.ui_state,
          error: `No se puede enfocar el buscador EMI en ui_state='${ui.ui_state}'. Abre primero inventario o mesa de fabricación.`,
        };
      }
      if (o.search_box) {
        const meta = await getGeometryMeta(winFilter);
        const sc = convertCoords(o.search_box, o.coord_space || "capture", "screen", meta, { clamp: true });
        if (!sc.ok) return sc;
        await invoke("desktop", "mouse", "", { op: "click", x: sc.physical_screen.x, y: sc.physical_screen.y, button: "left", physical: true, mode: "game", ...winFilter });
      } else {
        // Default EMI/JEI focus shortcut: Ctrl+F
        await invoke("desktop", "sendKeys", "", { keys: ["ctrl+f"], physical: true, mode: "game", ...winFilter });
      }
      await sleep(80);
      return { ok: true, action: "emi.focusSearch", search_focused: true, ui_state: ui.ui_state };
    },

    async search(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : { query: String(opts || "") };
      const query = String(o.query || o.item || "").trim();
      if (!query) return { ok: false, error_code: "INVALID_ARGUMENT", error: "emi.search requiere { query }." };
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});

      const foc = await this.focusSearch(o);
      if (!foc.ok) return foc;

      const guard = globalInputGuard.guardTextEntry({
        purpose: "emi_search",
        ui_state: foc.ui_state,
        search_focused: true,
      });
      if (!guard.ok) return guard;

      await invoke("desktop", "sendKeys", "", { keys: ["ctrl+a", "backspace"], physical: true, mode: "game", ...winFilter });
      await invokeInternal("desktop", "typeInstant", "", { text: query, ...winFilter });
      await sleep(Math.max(80, Number(o.settle_ms || 140)));

      const ocrAfter = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null);
      recorder?.record({ action: "emi.search", params: { query }, window_title: o.window_title, ok: true });
      return {
        ok: true,
        action: "emi.search",
        query,
        owned_item: false, // Never treat search result icon as owned item
        ocr_excerpt: String(ocrAfter?.text || "").slice(0, 300),
      };
    },

    async openRecipe(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      if (o.result_pos) {
        const meta = await getGeometryMeta(winFilter);
        const sc = convertCoords(o.result_pos, o.coord_space || "capture", "screen", meta, { clamp: true });
        if (!sc.ok) return sc;
        await invoke("desktop", "mouse", "", { op: "click", x: sc.physical_screen.x, y: sc.physical_screen.y, button: "left", physical: true, mode: "game", ...winFilter });
      } else {
        await invoke("desktop", "keys", "", { op: "key_hold", key: "r", duration_ms: 85, mode: "game", ...winFilter });
      }
      await sleep(Math.max(80, Number(o.settle_ms || 140)));
      return this.readRecipe(o);
    },

    async readRecipe(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const ocr = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null);
      const parsed = parseStructuredRecipeFromOcr(o.item || o.query || "unknown", ocr?.text || "");
      return { ok: true, action: "emi.readRecipe", recipe: parsed };
    },

    async close(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      await invoke("desktop", "keys", "", { op: "key_hold", key: "Escape", duration_ms: 90, mode: "game", ...winFilter });
      await sleep(90);
      return { ok: true, action: "emi.close" };
    },
  };
}
