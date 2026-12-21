/**
 * ZULVAKO — PROFESSIONAL ZERO-IMAGE SEMANTIC PERCEPTION ENGINE (v2)
 * Produces a complete, image-free structured world model of the screen for remote
 * text-only agents (e.g. Gemini App):
 *   - elements[]  : fused UIA + OCR + color/visual boxes with exact coords & roles
 *   - numbers[]   : extracted counters, prices, percentages, ratios, quantities
 *   - lists[]     : detected vertical lists, horizontal rows, and hotbar strips
 *   - colors      : hex -> human color family mapping + palette index
 *   - geometry    : per-element shape, aspect_ratio, area_pct, perimeter_px
 *   - grid        : coordinate grid (cols x rows, cell size, A1..H8 mapping, ASCII)
 *   - delta()     : incremental element + numeric counter delta (+1 / -1)
 *   - find()      : fuzzy search by label, role, zone, color_name, shape, or number
 */

import crypto from "node:crypto";

const MAX_SNAPSHOTS = 16;

export class SemanticStateStore {
  constructor(maxSnapshots = MAX_SNAPSHOTS) {
    this.maxSnapshots = Math.max(2, Number(maxSnapshots) || MAX_SNAPSHOTS);
    this.snapshots = new Map();
    this.latestByKey = new Map();
  }

  save(snapshot, sessionKey = "default") {
    if (!snapshot || !snapshot.snapshot_id) return snapshot;
    this.snapshots.set(snapshot.snapshot_id, snapshot);
    this.latestByKey.set(String(sessionKey || "default"), snapshot.snapshot_id);
    while (this.snapshots.size > this.maxSnapshots) {
      const oldestKey = this.snapshots.keys().next().value;
      this.snapshots.delete(oldestKey);
    }
    return snapshot;
  }

  get(idOrKey = "default") {
    const k = String(idOrKey || "default");
    if (this.snapshots.has(k)) return this.snapshots.get(k);
    const latestId = this.latestByKey.get(k);
    if (latestId && this.snapshots.has(latestId)) return this.snapshots.get(latestId);
    return null;
  }

  clear() {
    this.snapshots.clear();
    this.latestByKey.clear();
  }
}

export const globalSemanticStore = new SemanticStateStore();

export function classifyZone(cx, cy, rect) {
  const rx = Number(rect?.x || 0);
  const ry = Number(rect?.y || 0);
  const rw = Math.max(1, Number(rect?.w || rect?.width || 1920));
  const rh = Math.max(1, Number(rect?.h || rect?.height || 1080));
  const nx = (Number(cx) - rx) / rw;
  const ny = (Number(cy) - ry) / rh;

  const vBand = ny < 0.16 ? "top" : ny > 0.78 ? "bottom" : "mid";
  const hBand = nx < 0.22 ? "left" : nx > 0.78 ? "right" : "center";

  if (vBand === "top" && hBand === "center") return "top_bar";
  if (vBand === "bottom" && hBand === "center") return "bottom_bar";
  if (vBand === "mid" && hBand === "left") return "left_panel";
  if (vBand === "mid" && hBand === "right") return "right_panel";
  if (vBand === "mid" && hBand === "center") return "center";
  return `${vBand}_${hBand}`;
}

export function classifyColorName(hex) {
  if (!hex || typeof hex !== "string") return null;
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length !== 6) return null;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((v) => Number.isNaN(v))) return null;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const sat = max === 0 ? 0 : (max - min) / max;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;

  if (lum < 38) return "black";
  if (lum > 228 && sat < 0.16) return "white";
  if (sat < 0.18) return lum > 155 ? "light_gray" : "dark_gray";

  let h = 0;
  const d = max - min;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  else if (max === g) h = ((b - r) / d + 2) * 60;
  else h = ((r - g) / d + 4) * 60;

  if (h < 18 || h >= 342) return "red";
  if (h < 42) return lum < 120 ? "brown" : "orange";
  if (h < 68) return sat > 0.65 && lum < 210 ? "gold" : "yellow";
  if (h < 165) return "green";
  if (h < 200) return "cyan";
  if (h < 255) return lum < 95 ? "navy" : "blue";
  if (h < 305) return "purple";
  return "pink";
}

export function classifyGeometry(w, h, spaceRect) {
  const bw = Math.max(1, Number(w || 1));
  const bh = Math.max(1, Number(h || 1));
  const totalArea = Math.max(1, Number(spaceRect?.w || 1920) * Number(spaceRect?.h || 1080));
  const area = bw * bh;
  const aspect = Math.round((bw / bh) * 100) / 100;
  const areaPct = Math.round((area / totalArea) * 10000) / 100;
  const perimeter = 2 * (bw + bh);

  let shape = "rect";
  if (bw <= 18 && bh <= 18) shape = "tiny_dot";
  else if (areaPct >= 65) shape = "full_bleed";
  else if (aspect >= 0.8 && aspect <= 1.25) shape = bw <= 90 ? "square" : "large_square";
  else if (aspect >= 1.25 && aspect <= 3.6 && bh <= 72 && bw <= 260) shape = "button_pill";
  else if (aspect >= 2.8) shape = "horizontal_bar";
  else if (aspect <= 0.36) shape = "vertical_panel";
  else if (areaPct >= 4) shape = "card";

  return { shape, aspect_ratio: aspect, area_px: area, perimeter_px: perimeter, area_pct: areaPct };
}

export function toGridCell(cx, cy, spaceRect, cols = 8, rows = 6) {
  const rx = Number(spaceRect?.x || 0);
  const ry = Number(spaceRect?.y || 0);
  const rw = Math.max(1, Number(spaceRect?.w || 1920));
  const rh = Math.max(1, Number(spaceRect?.h || 1080));
  const colIdx = Math.max(0, Math.min(cols - 1, Math.floor(((Number(cx) - rx) / rw) * cols)));
  const rowIdx = Math.max(0, Math.min(rows - 1, Math.floor(((Number(cy) - ry) / rh) * rows)));
  const colLetter = String.fromCharCode(65 + (colIdx % 26));
  return { col: colIdx, row: rowIdx, cell: `${colLetter}${rowIdx + 1}` };
}

export function inferRole(raw = {}, zone = "center") {
  const ct = String(raw.control_type || raw.type || raw.role || "").toLowerCase();
  if (ct.includes("button")) return "button";
  if (ct.includes("edit") || ct.includes("textbox") || ct.includes("input")) return "input";
  if (ct.includes("tab")) return "tab";
  if (ct.includes("menu")) return "menu_item";
  if (ct.includes("link") || ct.includes("hyperlink")) return "link";
  if (ct.includes("check")) return "checkbox";
  if (ct.includes("list")) return "list_item";
  if (raw.source === "color") {
    const w = Number(raw.w || 0);
    const h = Number(raw.h || 0);
    const aspect = w / Math.max(1, h);
    if (zone === "bottom_bar" && w >= 28 && w <= 145 && h >= 28 && h <= 145 && aspect >= 0.6 && aspect <= 1.55) {
      return "slot";
    }
    return "color_region";
  }
  const w = Number(raw.w || 0);
  const h = Number(raw.h || 0);
  const text = String(raw.text || raw.name || "").trim();
  if (text && w > 0 && h > 0 && h >= 22 && h <= 76 && w >= 36 && w <= 360 && text.length <= 32) {
    if (/^(play|jugar|start|ok|cancel|cancelar|cerrar|close|save|guardar|next|siguiente|back|atrás|menu|shop|tienda|build|construir|launch|lanzar|clear|delete|borrar|buy|comprar|equip|equipar)$/i.test(text)) {
      return "button";
    }
  }
  return "text";
}

export function normalizeBox(raw, rect) {
  const rx = Number(rect?.x || 0);
  const ry = Number(rect?.y || 0);
  const rw = Math.max(1, Number(rect?.w || rect?.width || 1920));
  const rh = Math.max(1, Number(rect?.h || rect?.height || 1080));
  const x = Math.round(Number(raw.x ?? raw.left ?? 0));
  const y = Math.round(Number(raw.y ?? raw.top ?? 0));
  const w = Math.max(1, Math.round(Number(raw.w ?? raw.width ?? 1)));
  const h = Math.max(1, Math.round(Number(raw.h ?? raw.height ?? 1)));
  const cx = Math.round(Number(raw.cx ?? raw.screen_x ?? (x + w / 2)));
  const cy = Math.round(Number(raw.cy ?? raw.screen_y ?? (y + h / 2)));
  const nx = Math.max(0, Math.min(1000, Math.round(((cx - rx) * 1000) / rw)));
  const ny = Math.max(0, Math.min(1000, Math.round(((cy - ry) * 1000) / rh)));
  return { x, y, w, h, cx, cy, nx, ny };
}

export function iou(a, b) {
  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(a.x + a.w, b.x + b.w);
  const iy1 = Math.min(a.y + a.h, b.y + b.h);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

export function cleanLabel(s) {
  return String(s || "").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function extractNumbers(elements = []) {
  const numbers = [];
  const re = /(?:([a-zA-ZÁÉÍÓÚáéíóúñÑ_]+)[:\s]*)?(?:(\$|€|x)?\s*(\d{1,3}(?:[,.]\d{3})*|\d+(?:\.\d+)?)\s*(%|\/\d+)?)/g;
  for (const el of elements) {
    const txt = String(el.label || el.ocr_text || "").trim();
    if (!txt) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(txt)) !== null) {
      const rawNum = m[3];
      if (!rawNum) continue;
      const numericVal = parseFloat(rawNum.replace(/,/g, ""));
      if (!Number.isFinite(numericVal)) continue;
      const labelHint = cleanLabel((m[1] || txt.replace(m[0], "")).replace(/[:\-_|]+/g, " ")) || el.zone;
      numbers.push({
        element_id: el.id,
        label: labelHint,
        raw: m[0].trim(),
        value: numericVal,
        prefix: m[2] || null,
        suffix: m[4] || null,
        zone: el.zone,
        grid_cell: el.grid_cell,
        cx: el.cx,
        cy: el.cy,
        nx: el.nx,
        ny: el.ny,
      });
      if (numbers.length >= 40) return numbers;
    }
  }
  return numbers;
}

export function detectLists(elements = []) {
  const lists = [];
  const usedV = new Set();
  const usedH = new Set();

  // 1. Vertical lists (same x within 32px, sorted by y, >= 3 items)
  const byY = [...elements].sort((a, b) => a.cy - b.cy);
  for (const seed of byY) {
    if (usedV.has(seed.id)) continue;
    const col = byY.filter((e) => !usedV.has(e.id) && Math.abs(e.x - seed.x) <= 32 && Math.abs(e.cx - seed.cx) <= 80);
    if (col.length >= 3) {
      col.forEach((e) => usedV.add(e.id));
      const gaps = [];
      for (let i = 1; i < col.length; i++) gaps.push(col[i].cy - col[i - 1].cy);
      const avgGap = Math.round(gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length));
      lists.push({
        kind: "vertical_list",
        zone: seed.zone,
        count: col.length,
        alignment_px: seed.x,
        avg_gap_px: avgGap,
        items: col.slice(0, 12).map((e, i) => ({ index: i + 1, id: e.id, label: e.label, role: e.role, cx: e.cx, cy: e.cy })),
      });
    }
  }

  // 2. Horizontal rows / hotbars (same cy within 24px, sorted by x, >= 3 items)
  const byX = [...elements].sort((a, b) => a.cx - b.cx);
  for (const seed of byX) {
    if (usedH.has(seed.id)) continue;
    const row = byX.filter((e) => !usedH.has(e.id) && Math.abs(e.cy - seed.cy) <= 24);
    if (row.length >= 3) {
      row.forEach((e) => usedH.add(e.id));
      const gaps = [];
      for (let i = 1; i < row.length; i++) gaps.push(row[i].cx - row[i - 1].cx);
      const avgGap = Math.round(gaps.reduce((a, b) => a + b, 0) / Math.max(1, gaps.length));
      const isHotbar = row.some((e) => e.role === "slot") || seed.zone === "bottom_bar";
      lists.push({
        kind: isHotbar ? "hotbar_row" : "horizontal_row",
        zone: seed.zone,
        count: row.length,
        alignment_px: seed.cy,
        avg_gap_px: avgGap,
        items: row.slice(0, 14).map((e, i) => ({ index: i + 1, id: e.id, label: e.label, role: e.role, cx: e.cx, cy: e.cy })),
      });
    }
  }

  return lists.slice(0, 10);
}

