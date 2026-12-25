/**
 * ZULVAKO — Explicit Coordinate Spaces & Geometry Calibration for Minecraft / Games
 * Spaces: screen | window | client | capture | normalized | game_ui
 */

import crypto from "node:crypto";

export const COORD_SPACES = Object.freeze([
  "screen",
  "window",
  "client",
  "capture",
  "normalized",
  "game_ui",
]);

function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalizeRect(r, fallback = { x: 0, y: 0, width: 1920, height: 1080 }) {
  if (!r || typeof r !== "object") return { ...fallback };
  const x = num(r.x ?? r.left, fallback.x);
  const y = num(r.y ?? r.top, fallback.y);
  const width = Math.max(1, num(r.width ?? r.w ?? (r.right !== undefined ? num(r.right) - x : undefined), fallback.width));
  const height = Math.max(1, num(r.height ?? r.h ?? (r.bottom !== undefined ? num(r.bottom) - y : undefined), fallback.height));
  return { x, y, width, height };
}

export function computeGeometryVersion(meta = {}) {
  const win = normalizeRect(meta.window_rect || meta.space_rect);
  const cli = normalizeRect(meta.client_rect || win, win);
  const capW = Math.max(1, num(meta.capture_width ?? meta.width, cli.width));
  const capH = Math.max(1, num(meta.capture_height ?? meta.height, cli.height));
  const dpi = Math.max(0.5, num(meta.dpi_scale ?? meta.scale_factor, 1));
  const hwnd = num(meta.hwnd, 0);
  const raw = `${hwnd}|${win.x},${win.y},${win.width}x${win.height}|${cli.x},${cli.y},${cli.width}x${cli.height}|${capW}x${capH}|${dpi.toFixed(3)}`;
  return "geom_" + crypto.createHash("sha1").update(raw).digest("hex").slice(0, 12);
}

export function buildCaptureGeometryMeta(raw = {}) {
  const winRect = normalizeRect(raw.window_rect || raw.space_rect);
  const clientRect = normalizeRect(raw.client_rect || winRect, winRect);
  const captureWidth = Math.max(1, num(raw.capture_width ?? raw.width, clientRect.width));
  const captureHeight = Math.max(1, num(raw.capture_height ?? raw.height, clientRect.height));
  const dpiScale = Math.max(0.5, num(raw.dpi_scale ?? raw.scale_factor, 1));
  const monitorRect = raw.monitor_rect ? normalizeRect(raw.monitor_rect) : null;
  const scaleX = clientRect.width / captureWidth;
  const scaleY = clientRect.height / captureHeight;
  const guiScale = Math.max(1, Math.min(6, num(raw.gui_scale, 2)));
  const geometry_version = computeGeometryVersion({
    hwnd: raw.hwnd,
    window_rect: winRect,
    client_rect: clientRect,
    capture_width: captureWidth,
    capture_height: captureHeight,
    dpi_scale: dpiScale,
  });

  return {
    hwnd: raw.hwnd ?? null,
    geometry_version,
    window_rect: winRect,
    client_rect: clientRect,
    capture_size: { width: captureWidth, height: captureHeight },
    dpi_scale: dpiScale,
    monitor_rect: monitorRect,
    gui_scale: guiScale,
    scale_x: Number(scaleX.toFixed(6)),
    scale_y: Number(scaleY.toFixed(6)),
    spaces: COORD_SPACES,
  };
}

/**
 * Converts a point between any two coordinate spaces without double-scaling.
 * Returns requested point, physical screen point, bounds check, and geometry_version.
 */
export function convertCoords(point = {}, fromSpace = "capture", toSpace = "screen", rawMeta = {}, opts = {}) {
  const from = String(fromSpace || "capture").toLowerCase();
  const to = String(toSpace || "screen").toLowerCase();
  if (!COORD_SPACES.includes(from)) {
    return { ok: false, error_code: "INVALID_COORD_SPACE", error: `Espacio origen inválido: ${fromSpace}` };
  }
  if (!COORD_SPACES.includes(to)) {
    return { ok: false, error_code: "INVALID_COORD_SPACE", error: `Espacio destino inválido: ${toSpace}` };
  }

  const meta = rawMeta.geometry_version ? rawMeta : buildCaptureGeometryMeta(rawMeta);
  if (opts.expected_geometry_version && opts.expected_geometry_version !== meta.geometry_version && !opts.reproject) {
    return {
      ok: false,
      error_code: "GEOMETRY_STALE",
      error: `La geometría de la ventana cambió (${opts.expected_geometry_version} -> ${meta.geometry_version}). Recaptura antes de hacer clic.`,
      expected_geometry_version: opts.expected_geometry_version,
      current_geometry_version: meta.geometry_version,
    };
  }

  const reqX = num(point.x, 0);
  const reqY = num(point.y, 0);
  const alreadyScaled = Boolean(point.already_scaled || opts.already_scaled);

  // Step 1: Convert from `fromSpace` -> `screen` (physical pixels)
  let screenX = reqX;
  let screenY = reqY;
  const cli = meta.client_rect;
  const win = meta.window_rect;
  const cap = meta.capture_size;

  if (from === "screen") {
    screenX = reqX;
    screenY = reqY;
  } else if (from === "window") {
    screenX = win.x + reqX;
    screenY = win.y + reqY;
  } else if (from === "client") {
    screenX = cli.x + reqX;
    screenY = cli.y + reqY;
  } else if (from === "capture") {
    const sx = alreadyScaled ? 1 : meta.scale_x;
    const sy = alreadyScaled ? 1 : meta.scale_y;
    screenX = cli.x + reqX * sx;
    screenY = cli.y + reqY * sy;
  } else if (from === "normalized") {
    screenX = cli.x + reqX * cli.width;
    screenY = cli.y + reqY * cli.height;
  } else if (from === "game_ui") {
    // Minecraft GUI virtual pixels centered in client area
    const gs = meta.gui_scale || 2;
    const guiW = cli.width / gs;
    const guiH = cli.height / gs;
    const ox = cli.x + (cli.width - guiW * gs) / 2;
    const oy = cli.y + (cli.height - guiH * gs) / 2;
    screenX = ox + reqX * gs;
    screenY = oy + reqY * gs;
  }

  // Validate bounds against client_rect (with optional clamp)
  const pad = Math.max(0, num(opts.margin_px, 0));
  const minX = cli.x + pad;
  const minY = cli.y + pad;
  const maxX = cli.x + cli.width - 1 - pad;
  const maxY = cli.y + cli.height - 1 - pad;
  const outOfBounds = screenX < minX || screenX > maxX || screenY < minY || screenY > maxY;

  if (outOfBounds && opts.reject_out_of_bounds) {
    return {
      ok: false,
      error_code: "COORDS_OUT_OF_BOUNDS",
      error: `Coordenada (${Math.round(screenX)}, ${Math.round(screenY)}) fuera del área cliente [${minX}..${maxX}, ${minY}..${maxY}].`,
      requested: { x: reqX, y: reqY, space: from },
      geometry_version: meta.geometry_version,
    };
  }

  const clampedX = Math.max(minX, Math.min(maxX, screenX));
  const clampedY = Math.max(minY, Math.min(maxY, screenY));
  const useX = opts.clamp !== false ? clampedX : screenX;
  const useY = opts.clamp !== false ? clampedY : screenY;

  // Step 2: Convert `screen` -> `toSpace`
  let outX = useX;
  let outY = useY;
  if (to === "screen") {
    outX = Math.round(useX);
    outY = Math.round(useY);
  } else if (to === "window") {
    outX = Math.round(useX - win.x);
    outY = Math.round(useY - win.y);
  } else if (to === "client") {
    outX = Math.round(useX - cli.x);
    outY = Math.round(useY - cli.y);
  } else if (to === "capture") {
    outX = Math.round((useX - cli.x) / meta.scale_x);
    outY = Math.round((useY - cli.y) / meta.scale_y);
  } else if (to === "normalized") {
    outX = Number(((useX - cli.x) / cli.width).toFixed(4));
    outY = Number(((useY - cli.y) / cli.height).toFixed(4));
  } else if (to === "game_ui") {
    const gs = meta.gui_scale || 2;
    outX = Math.round((useX - cli.x) / gs);
    outY = Math.round((useY - cli.y) / gs);
  }

  return {
    ok: true,
    requested: { x: reqX, y: reqY, space: from },
    result: { x: outX, y: outY, space: to },
    physical_screen: { x: Math.round(useX), y: Math.round(useY) },
    clamped: outOfBounds && opts.clamp !== false,
    out_of_bounds: outOfBounds,
    already_scaled_guarded: from === "capture" && alreadyScaled,
    geometry_version: meta.geometry_version,
    meta,
  };
}

export function diagnoseCalibration(rawMeta = {}) {
  const meta = buildCaptureGeometryMeta(rawMeta);
  const warnings = [];
  if (Math.abs(meta.scale_x - meta.scale_y) > 0.03) {
    warnings.push(`Aspect ratio mismatch entre cliente (${meta.client_rect.width}x${meta.client_rect.height}) y captura (${meta.capture_size.width}x${meta.capture_size.height}).`);
  }
  if (meta.dpi_scale !== 1) {
    warnings.push(`DPI de Windows al ${Math.round(meta.dpi_scale * 100)}%: usa siempre physical_screen desde convertCoords().`);
  }
  return {
    ok: true,
    ...meta,
    warnings,
    recommendation: "Usa coord_space: 'capture' cuando leas coordenadas desde una imagen reducida y coord_space: 'screen' cuando leas desde OCR/UIA.",
  };
}
