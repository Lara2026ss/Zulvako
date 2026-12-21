import crypto from "node:crypto";
import { classifyZone, classifyColorName, classifyGeometry, toGridCell, inferRole, normalizeBox, iou, cleanLabel, extractNumbers, detectLists, globalSemanticStore } from "./classifiers.mjs";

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
