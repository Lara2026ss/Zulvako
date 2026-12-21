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

function normalizeBox(raw, rect) {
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

function iou(a, b) {
  const ix0 = Math.max(a.x, b.x);
  const iy0 = Math.max(a.y, b.y);
  const ix1 = Math.min(a.x + a.w, b.x + b.w);
  const iy1 = Math.min(a.y + a.h, b.y + b.h);
  if (ix1 <= ix0 || iy1 <= iy0) return 0;
  const inter = (ix1 - ix0) * (iy1 - iy0);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

function cleanLabel(s) {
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

export function buildSemanticSnapshot({
  windowInfo = null,
  cursor = null,
  uiaElements = [],
  ocrBoxes = [],
  colorBlobs = [],
  sceneMap = null,
  rect = null,
  maxElements = 45,
  gridCols = 8,
  gridRows = 6,
} = {}) {
  const spaceRect = {
    x: Number(rect?.x ?? windowInfo?.x ?? 0),
    y: Number(rect?.y ?? windowInfo?.y ?? 0),
    w: Math.max(1, Number(rect?.w ?? rect?.width ?? windowInfo?.width ?? 1920)),
    h: Math.max(1, Number(rect?.h ?? rect?.height ?? windowInfo?.height ?? 1080)),
  };

  const merged = [];

  for (const u of Array.isArray(uiaElements) ? uiaElements : []) {
    const label = cleanLabel(u.name || u.text || u.value || u.automation_id || "");
    if (!label && !u.control_type) continue;
    const box = normalizeBox(u, spaceRect);
    const zone = classifyZone(box.cx, box.cy, spaceRect);
    const geom = classifyGeometry(box.w, box.h, spaceRect);
    const gCell = toGridCell(box.cx, box.cy, spaceRect, gridCols, gridRows);
    merged.push({
      label,
      role: inferRole({ ...u, source: "uia" }, zone),
      zone,
      grid_cell: gCell.cell,
      source: "uia",
      interactive: Boolean(u.is_enabled !== false && /button|edit|input|tab|menu|link|check|list/i.test(String(u.control_type || u.type || ""))),
      color_hex: null,
      color_name: null,
      confidence: 0.95,
      ...box,
      ...geom,
    });
  }

  for (const o of Array.isArray(ocrBoxes) ? ocrBoxes : []) {
    const label = cleanLabel(o.normalized_text || o.text || "");
    if (!label) continue;
    const box = normalizeBox(o, spaceRect);
    const match = merged.find((m) => iou(m, box) >= 0.35 || (box.cx >= m.x && box.cx <= m.x + m.w && box.cy >= m.y && box.cy <= m.y + m.h));
    if (match) {
      if (!match.label) match.label = label;
      else if (match.label.toLowerCase() !== label.toLowerCase() && match.label.length < 40) match.ocr_text = label;
      if (!match.source.includes("ocr")) match.source = `${match.source}+ocr`;
      continue;
    }
    const zone = classifyZone(box.cx, box.cy, spaceRect);
    const role = inferRole({ ...o, text: label, source: "ocr" }, zone);
    const geom = classifyGeometry(box.w, box.h, spaceRect);
    const gCell = toGridCell(box.cx, box.cy, spaceRect, gridCols, gridRows);
    merged.push({
      label,
      role,
      zone,
      grid_cell: gCell.cell,
      source: "ocr",
      interactive: role === "button" || role === "input" || role === "tab",
      color_hex: null,
      color_name: null,
      confidence: typeof o.confidence === "number" ? o.confidence : 0.82,
      ...box,
      ...geom,
    });
  }

  for (const b of Array.isArray(colorBlobs) ? colorBlobs : []) {
    const box = normalizeBox(b, spaceRect);
    const zone = classifyZone(box.cx, box.cy, spaceRect);
    const role = inferRole({ ...b, source: "color" }, zone);
    const geom = classifyGeometry(box.w, box.h, spaceRect);
    const gCell = toGridCell(box.cx, box.cy, spaceRect, gridCols, gridRows);
    const colorName = classifyColorName(b.color_hex) || b.preset || null;
    merged.push({
      label: cleanLabel(b.label || b.preset || colorName || "color"),
      role,
      zone,
      grid_cell: gCell.cell,
      source: "color",
      interactive: role === "slot",
      color_hex: b.color_hex || null,
      color_name: colorName,
      confidence: typeof b.confidence === "number" ? b.confidence : 0.65,
      ...box,
      ...geom,
    });
  }

  merged.sort((a, b) => {
    const score = (e) =>
      (e.interactive ? 100 : 0) +
      (e.source.includes("uia") ? 40 : 0) +
      (e.zone === "bottom_bar" || e.zone === "center" ? 20 : 0) +
      (e.label ? 15 : 0) +
      e.confidence * 10;
    return score(b) - score(a);
  });

  const cap = Math.max(5, Math.min(120, Number(maxElements) || 45));
  const elements = merged.slice(0, cap).map((el, i) => ({ id: `e${i + 1}`, ...el }));

  const zones = {};
  const byColor = {};
  const byShape = {};
  const gridCells = {};
  for (const el of elements) {
    (zones[el.zone] ||= []).push(el.id);
    if (el.color_name) (byColor[el.color_name] ||= []).push(el.id);
    (byShape[el.shape] ||= []).push(el.id);
    (gridCells[el.grid_cell] ||= []).push(el.id);
  }

  const numbers = extractNumbers(elements);
  const lists = detectLists(elements);

  const cellW = Math.round(spaceRect.w / gridCols);
  const cellH = Math.round(spaceRect.h / gridRows);
  const sceneMapAscii = Array.isArray(sceneMap?.grid_lines) ? sceneMap.grid_lines.join("\n") : null;

  const winTitle = windowInfo?.title || "Escritorio";
  const curStr = cursor && Number.isFinite(Number(cursor.x)) ? ` | cursor (${Math.round(cursor.x)},${Math.round(cursor.y)})` : "";
  const interactiveCount = elements.filter((e) => e.interactive).length;
  const snapshotId = `sem_${crypto.randomBytes(4).toString("hex")}`;

  const relations = computeSpatialRelations(elements);

  return {
    ok: true,
    mode: "text_semantic_v3",
    image_free: true,
    snapshot_id: snapshotId,
    ts_ms: Date.now(),
    active_window: windowInfo ? {
      hwnd: windowInfo.hwnd ?? null,
      title: winTitle,
      process: windowInfo.process_name || windowInfo.process || null,
    } : { hwnd: null, title: winTitle, process: null },
    space: "screen",
    space_rect: spaceRect,
    cursor: cursor ? { x: Math.round(Number(cursor.x || 0)), y: Math.round(Number(cursor.y || 0)) } : null,
    summary: `${winTitle} (${spaceRect.w}x${spaceRect.h}) | ${elements.length} elems (${interactiveCount} interactivos, ${numbers.length} nums, ${lists.length} listas)${curStr}`,
    zones,
    colors: { by_color: byColor, detected_families: Object.keys(byColor) },
    geometry: { by_shape: byShape, shapes: Object.keys(byShape) },
    relations,
    grid: {
      cols: gridCols,
      rows: gridRows,
      cell_w: cellW,
      cell_h: cellH,
      occupied_cells: gridCells,
      ...(sceneMapAscii ? { ascii: sceneMapAscii, legend: sceneMap?.legend || null } : {}),
    },
    numbers,
    lists,
    elements,
  };
}

export function computeSpatialRelations(elements = []) {
  const rels = {};
  for (const a of elements) {
    let above = null, below = null, leftOf = null, rightOf = null;
    let dA = Infinity, dB = Infinity, dL = Infinity, dR = Infinity;
    for (const b of elements) {
      if (a.id === b.id) continue;
      const dx = b.cx - a.cx;
      const dy = b.cy - a.cy;
      const dist = Math.hypot(dx, dy);
      if (dist > 600) continue;
      if (dy < -12 && Math.abs(dx) <= Math.max(120, Math.abs(dy) * 1.1) && dist < dA) { dA = dist; above = b.id; }
      if (dy > 12 && Math.abs(dx) <= Math.max(120, Math.abs(dy) * 1.1) && dist < dB) { dB = dist; below = b.id; }
      if (dx < -12 && Math.abs(dy) <= Math.max(60, Math.abs(dx) * 0.65) && dist < dL) { dL = dist; leftOf = b.id; }
      if (dx > 12 && Math.abs(dy) <= Math.max(60, Math.abs(dx) * 0.65) && dist < dR) { dR = dist; rightOf = b.id; }
    }
    if (above || below || leftOf || rightOf) {
      rels[a.id] = {
        ...(above ? { above } : {}),
        ...(below ? { below } : {}),
        ...(leftOf ? { left_of: leftOf } : {}),
        ...(rightOf ? { right_of: rightOf } : {}),
      };
    }
  }
  return rels;
}

export function projectSemanticSnapshot(snap, opts = {}) {
  if (!snap || !snap.ok) return snap;
  const o = opts && typeof opts === "object" ? opts : {};
  const detail = String(o.detail || (Array.isArray(o.include) ? "custom" : "compact")).toLowerCase();
  const limit = Math.max(1, Math.min(100, Number(o.limit || 25)));
  const offset = Math.max(0, Number(o.offset || 0));

  const filterElements = (list) => {
    let out = Array.isArray(list) ? list : [];
    if (o.zone) out = out.filter((e) => e.zone === o.zone);
    if (o.role) out = out.filter((e) => e.role === o.role);
    if (o.color) out = out.filter((e) => String(e.color_name || "").toLowerCase() === String(o.color).toLowerCase());
    if (o.shape) out = out.filter((e) => e.shape === o.shape);
    if (o.cell) out = out.filter((e) => String(e.grid_cell || "").toUpperCase() === String(o.cell).toUpperCase());
    if (o.interactive === true) out = out.filter((e) => e.interactive);
    return out;
  };

  const zonesSummary = {};
  for (const [z, ids] of Object.entries(snap.zones || {})) zonesSummary[z] = ids.length;

  const base = {
    ok: true,
    mode: snap.mode,
    image_free: true,
    snapshot_id: snap.snapshot_id,
    active_window: snap.active_window,
    space_rect: snap.space_rect,
    cursor: snap.cursor,
    summary: snap.summary,
    counts: {
      elements: snap.elements?.length || 0,
      interactive: (snap.elements || []).filter((e) => e.interactive).length,
      numbers: snap.numbers?.length || 0,
      lists: snap.lists?.length || 0,
      colors: snap.colors?.detected_families?.length || 0,
      shapes: snap.geometry?.shapes?.length || 0,
      occupied_cells: Object.keys(snap.grid?.occupied_cells || {}).length,
    },
    zones_summary: zonesSummary,
    available_facets: ["overview", "elements", "interactive", "numbers", "lists", "colors", "geometry", "relations", "grid", "ascii", "all"],
  };

  if (detail === "overview") {
    const topInteractive = (snap.elements || [])
      .filter((e) => e.interactive)
      .slice(0, 6)
      .map((e) => ({ id: e.id, label: e.label, role: e.role, zone: e.zone, grid_cell: e.grid_cell, cx: e.cx, cy: e.cy }));
    return {
      ...base,
      detail: "overview",
      top_interactive: topInteractive,
      hint: "Usa desktop.inspect({ facet: 'elements'|'numbers'|'lists'|'colors'|'geometry'|'relations'|'grid'|'ascii', zone?, role?, color?, shape?, cell?, limit?, offset? }) sin re-capturar.",
    };
  }

  if (detail === "full") return snap;

  // custom include[] or facet projection
  const include = new Set(
    Array.isArray(o.include)
      ? o.include.map((x) => String(x).toLowerCase())
      : o.facet
      ? [String(o.facet).toLowerCase()]
      : []
  );

  if (include.size === 0) {
    // default compact: keeps snapshot lightweight without dropping core navigation fields
    const filtered = filterElements(snap.elements);
    const slice = filtered.slice(offset, offset + limit);
    return {
      ...base,
      detail: "compact",
      colors_detected: snap.colors?.detected_families || [],
      shapes_detected: snap.geometry?.shapes || [],
      numbers_preview: (snap.numbers || []).slice(0, 8),
      lists_preview: (snap.lists || []).map((l) => ({ kind: l.kind, zone: l.zone, count: l.count })),
      elements_total: filtered.length,
      elements: slice,
      ...(offset + slice.length < filtered.length ? { next_offset: offset + slice.length } : {}),
    };
  }

  const out = { ...base, detail: "projected", included: [...include] };
  if (include.has("all")) return snap;
  if (include.has("elements") || include.has("interactive")) {
    const pool = include.has("interactive") && !include.has("elements")
      ? (snap.elements || []).filter((e) => e.interactive)
      : (snap.elements || []);
    const filtered = filterElements(pool);
    const slice = filtered.slice(offset, offset + limit);
    out.elements_total = filtered.length;
    out.elements = slice;
    if (offset + slice.length < filtered.length) out.next_offset = offset + slice.length;
  }
  if (include.has("numbers")) out.numbers = (snap.numbers || []).slice(offset, offset + limit);
  if (include.has("lists")) out.lists = (snap.lists || []).slice(offset, offset + limit);
  if (include.has("colors")) out.colors = snap.colors;
  if (include.has("geometry")) out.geometry = snap.geometry;
  if (include.has("relations")) {
    if (o.element_id) out.relations = { [o.element_id]: snap.relations?.[o.element_id] || null };
    else out.relations = snap.relations;
  }
  if (include.has("grid")) {
    out.grid = {
      cols: snap.grid?.cols,
      rows: snap.grid?.rows,
      cell_w: snap.grid?.cell_w,
      cell_h: snap.grid?.cell_h,
      occupied_cells: snap.grid?.occupied_cells,
    };
  }
  if (include.has("ascii") && snap.grid?.ascii) {
    out.ascii = snap.grid.ascii;
    out.legend = snap.grid.legend || null;
  }
  return out;
}

export function computeSemanticDelta(prevSnap, nextSnap) {
  if (!prevSnap || !nextSnap) {
    return { ok: false, image_free: true, error: "Se requieren snapshot previo y actual para calcular delta." };
  }
  const prevEls = Array.isArray(prevSnap.elements) ? prevSnap.elements : [];
  const nextEls = Array.isArray(nextSnap.elements) ? nextSnap.elements : [];
  const usedPrev = new Set();

  const added = [];
  const moved = [];
  const changedText = [];

  for (const n of nextEls) {
    let matchIdx = prevEls.findIndex((p, idx) => !usedPrev.has(idx) && p.role === n.role && p.label.toLowerCase() === n.label.toLowerCase() && n.label !== "");
    if (matchIdx === -1) {
      matchIdx = prevEls.findIndex((p, idx) => !usedPrev.has(idx) && Math.hypot(p.cx - n.cx, p.cy - n.cy) <= 24);
    }
    if (matchIdx === -1) {
      added.push({ id: n.id, role: n.role, label: n.label, zone: n.zone, grid_cell: n.grid_cell, shape: n.shape, cx: n.cx, cy: n.cy, nx: n.nx, ny: n.ny });
      continue;
    }
    usedPrev.add(matchIdx);
    const p = prevEls[matchIdx];
    const dist = Math.round(Math.hypot(n.cx - p.cx, n.cy - p.cy));
    if (dist >= 12) {
      moved.push({ id: n.id, label: n.label, role: n.role, from: [p.cx, p.cy], to: [n.cx, n.cy], dist_px: dist });
    }
    if (p.label !== n.label) {
      changedText.push({ id: n.id, role: n.role, from: p.label, to: n.label, cx: n.cx, cy: n.cy });
    }
  }

  const removed = prevEls
    .filter((_, idx) => !usedPrev.has(idx))
    .map((p) => ({ role: p.role, label: p.label, zone: p.zone, grid_cell: p.grid_cell, cx: p.cx, cy: p.cy }));

  // Numeric counter deltas
  const numberChanges = [];
  const prevNums = Array.isArray(prevSnap.numbers) ? prevSnap.numbers : [];
  const nextNums = Array.isArray(nextSnap.numbers) ? nextSnap.numbers : [];
  for (const nn of nextNums) {
    const pn = prevNums.find((p) => p.label.toLowerCase() === nn.label.toLowerCase() && Math.hypot(p.cx - nn.cx, p.cy - nn.cy) <= 40);
    if (pn && pn.value !== nn.value) {
      numberChanges.push({
        label: nn.label,
        from: pn.value,
        to: nn.value,
        delta: Math.round((nn.value - pn.value) * 1000) / 1000,
        cx: nn.cx,
        cy: nn.cy,
      });
    }
  }

  const changed = added.length > 0 || removed.length > 0 || moved.length > 0 || changedText.length > 0 || numberChanges.length > 0;
  return {
    ok: true,
    image_free: true,
    from_snapshot_id: prevSnap.snapshot_id,
    to_snapshot_id: nextSnap.snapshot_id,
    changed,
    summary: changed
      ? `+${added.length} nuevos, -${removed.length} eliminados, ~${moved.length} movidos, txt:${changedText.length}, nums:${numberChanges.length}`
      : "Sin cambios semánticos.",
    added: added.slice(0, 25),
    removed: removed.slice(0, 25),
    moved: moved.slice(0, 20),
    changed_text: changedText.slice(0, 20),
    number_changes: numberChanges.slice(0, 20),
  };
}

export function findInSemanticSnapshot(snap, query = "") {
  const q = String(query || "").trim().toLowerCase();
  const els = Array.isArray(snap?.elements) ? snap.elements : [];
  if (!q) return { ok: true, image_free: true, count: els.length, matches: els.slice(0, 15) };
  if (q === "number" || q === "numbers" || q === "numero" || q === "numeros") {
    const nums = Array.isArray(snap?.numbers) ? snap.numbers : [];
    return { ok: true, image_free: true, query: q, count: nums.length, matches: nums };
  }
  if (q === "list" || q === "lists" || q === "lista" || q === "listas" || q === "hotbar") {
    const lists = Array.isArray(snap?.lists) ? snap.lists : [];
    return { ok: true, image_free: true, query: q, count: lists.length, matches: lists };
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const scored = els
    .map((el) => {
      const hay = `${el.label} ${el.ocr_text || ""} ${el.role} ${el.zone} ${el.grid_cell || ""} ${el.color_name || ""} ${el.color_hex || ""} ${el.shape || ""}`.toLowerCase();
      let score = 0;
      if (el.label.toLowerCase() === q) score += 100;
      if (el.label.toLowerCase().includes(q)) score += 60;
      for (const tok of tokens) {
        if (hay.includes(tok)) score += 20;
      }
      if (score > 0 && el.interactive) score += 8;
      return { el, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 15)
    .map(({ el, score }) => ({
      id: el.id,
      label: el.label,
      role: el.role,
      zone: el.zone,
      grid_cell: el.grid_cell,
      shape: el.shape,
      color_name: el.color_name,
      color_hex: el.color_hex,
      x: el.x, y: el.y, w: el.w, h: el.h,
      cx: el.cx, cy: el.cy,
      nx: el.nx, ny: el.ny,
      screen_x: el.cx, screen_y: el.cy,
      score,
    }));

  return { ok: true, image_free: true, query: q, count: scored.length, matches: scored };
}
