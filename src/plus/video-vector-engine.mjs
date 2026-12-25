/**
 * ZULVAKO v7.0.0 — FAST VECTOR VISUALS & VIDEO CODE MODE ENGINE
 * Inspired by Cloudflare Code Mode + Pulse X speed and human motion-graphics craft
 * (clean kinetic explainers + high-energy indie teasers):
 * - ~3ms Rust SVG 2.0 rasterization (@resvg/resvg-js) for custom icons, objects, drawings & cards
 * - Analytical FFmpeg motion expressions (pop_spring, slide_up/left/right, float, pulse, impact_shake)
 * - Single-pass `composeScene` & 1-call `video_run` JS async sandbox (`video.*` SDK)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { Resvg } from "@resvg/resvg-js";
import { execBinary, findFfmpegBinaries, probeMedia } from "../../studio/src/media/ffmpeg-utils.mjs";
import { directEditorialVideo } from "./video-director.mjs";

const ICON_PATHS = {
  play: '<polygon points="9,6 20,12 9,18" fill="currentColor"/>',
  spark: '<path d="M12 2L14.4 9.6L22 12L14.4 14.4L12 22L9.6 14.4L2 12L9.6 9.6Z" fill="currentColor"/>',
  rocket: '<path d="M12 2.5C15.5 5 17 9 17 13L19.5 15.5V18L15 16.5H9L4.5 18V15.5L7 13C7 9 8.5 5 12 2.5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="10" r="2" fill="currentColor"/><path d="M10 19.5L12 22L14 19.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  code: '<polyline points="8,7 3,12 8,17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><polyline points="16,7 21,12 16,17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><line x1="14" y1="5" x2="10" y2="19" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
  bolt: '<polygon points="13,2 4,14 11,14 10,22 20,10 13,10" fill="currentColor"/>',
  heart: '<path d="M12 20.5C12 20.5 4 15.2 4 9.5C4 6.7 6.2 4.5 8.8 4.5C10.4 4.5 11.4 5.3 12 6.4C12.6 5.3 13.6 4.5 15.2 4.5C17.8 4.5 20 6.7 20 9.5C20 15.2 12 20.5 12 20.5Z" fill="currentColor"/>',
  star: '<polygon points="12,2.5 15,8.8 22,9.7 16.9 14.5 18.2 21.4 12,18 5.8 21.4 7.1 14.5 2,9.7 9,8.8" fill="currentColor"/>',
  check: '<polyline points="4.5,12.5 9.8,17.8 19.5,6.8" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>',
  warning: '<path d="M12 3L21.5 19.5H2.5Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><line x1="12" y1="9.5" x2="12" y2="14" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.2" fill="currentColor"/>',
  arrow_right: '<line x1="4" y1="12" x2="19" y2="12" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><polyline points="13,6 19.5,12 13,18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  arrow_curve: '<path d="M4 18C6 10 12 7 19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><polyline points="14.5,3.5 19.5,7 15,11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><polyline points="7,9.5 10.5,12.5 7,15.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><line x1="12.5" y1="15.5" x2="17" y2="15.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M6 11A6 6 0 0 0 18 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="12" y1="17" x2="12" y2="21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="8.5" y1="21" x2="15.5" y2="21" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  camera: '<rect x="3" y="7" width="18" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 7L9.5 4.5H14.5L16 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13.5" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/>',
  flame: '<path d="M12.5 2.5C15.5 6 18 8.8 18 13C18 17 15.2 20.5 12 20.5C8.5 20.5 6 17.5 6 13.8C6 11 7.6 8.5 9 7.2C8.8 9.2 9.8 10.4 10.8 10.6C10.2 8 11 5.2 12.5 2.5Z" fill="currentColor"/>',
  crown: '<polygon points="3,18 5,7 9.5,12 12,5.5 14.5,12 19,7 21,18" fill="currentColor"/>',
  shield: '<path d="M12 2.5L19.5 5.8V11.8C19.5 16.5 16.3 20 12 21.5C7.7 20 4.5 16.5 4.5 11.8V5.8Z" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round"/>',
  cursor: '<polygon points="5,3 19,11.5 12.8,13.2 10.5,20" fill="currentColor"/>',
  chat: '<path d="M4 5.5H20V16.5H10L5.5 20.5V16.5H4Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  chart_up: '<polyline points="4,17 9,12 13,15 20,7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><polyline points="15,7 20,7 20,12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  clock: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><polyline points="12,7 12,12 15.8,14.2" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
  target: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/>',
  eye: '<path d="M2.5 12C5 7.2 8.5 5.5 12 5.5C15.5 5.5 19 7.2 21.5 12C19 16.8 15.5 18.5 12 18.5C8.5 18.5 5 16.8 2.5 12Z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/>',
  music: '<path d="M9 18V6L19 4V16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.5" fill="currentColor"/><circle cx="16.5" cy="16" r="2.5" fill="currentColor"/>',
  gamepad: '<rect x="2.5" y="7.5" width="19" height="10" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><line x1="7.5" y1="10.5" x2="7.5" y2="14.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="5.5" y1="12.5" x2="9.5" y2="12.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="15.5" cy="11.2" r="1.1" fill="currentColor"/><circle cx="17.8" cy="13.5" r="1.1" fill="currentColor"/>',
  layers: '<polygon points="12,3 21,8 12,13 3,8" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><polyline points="3,12.5 12,17.5 21,12.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><polyline points="3,16.5 12,21.5 21,16.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
  wand: '<line x1="4" y1="20" x2="15" y2="9" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M16 3L17 6L20 7L17 8L16 11L15 8L12 7L15 6Z" fill="currentColor"/>',
  brain: '<path d="M9.5 4.5C7 4.5 5 6.5 5 9C5 10.2 5.4 11.2 6 12C5.3 12.8 5 13.9 5 15C5 17.5 7 19.5 9.5 19.5H11.5V4.5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M14.5 4.5C17 4.5 19 6.5 19 9C19 10.2 18.6 11.2 18 12C18.7 12.8 19 13.9 19 15C19 17.5 17 19.5 14.5 19.5H12.5V4.5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>',
};

const CARD_THEMES = {
  dark_cinema: { bg1: "#0F131C", bg2: "#182032", border: "#2E3A54", accent: "#F59E0B", title: "#F8FAFC", sub: "#94A3B8" },
  cream_editorial: { bg1: "#FAF7F2", bg2: "#F2ECE1", border: "#DDD4C4", accent: "#C2410C", title: "#1C1917", sub: "#57534E" },
  clean_tech: { bg1: "#0B1120", bg2: "#111C33", border: "#1E3A5F", accent: "#38BDF8", title: "#F1F5F9", sub: "#94A3B8" },
  neon_impact: { bg1: "#09090B", bg2: "#18181B", border: "#3F3F46", accent: "#22D3EE", title: "#FFFFFF", sub: "#A1A1AA" },
  afterimage_crimson: { bg1: "#0A070B", bg2: "#1E0B14", border: "#7F1D1D", accent: "#EF4444", title: "#FFF1F2", sub: "#FDA4AF" },
};

function escXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
}

async function runFf(args, timeoutMs = 300_000) {
  const { ffmpeg } = findFfmpegBinaries();
  if (!ffmpeg) throw new Error("ffmpeg no encontrado en PATH.");
  const r = await execBinary(ffmpeg, ["-y", "-hide_banner", ...args], timeoutMs);
  if (!r.ok) {
    const tail = String(r.stderr || "").split(/\r?\n/).slice(-10).join("\n");
    throw new Error(`ffmpeg error: ${tail}`);
  }
  return r;
}

const FAST_FONT_FILES = [
  "C:/Windows/Fonts/seguisb.ttf",
  "C:/Windows/Fonts/segoeui.ttf",
  "C:/Windows/Fonts/segoeuib.ttf",
  "C:/Windows/Fonts/arialbd.ttf",
  "C:/Windows/Fonts/arial.ttf",
  "C:/Windows/Fonts/georgiab.ttf",
].filter((f) => fs.existsSync(f));

export function renderSvgToPng(svgMarkup, outPath, opts = {}) {
  const started = Date.now();
  const absOut = path.resolve(outPath || path.join(os.tmpdir(), `zvec_${Date.now()}.png`));
  ensureDir(absOut);

  const fitTo = opts.width
    ? { mode: "width", value: Math.max(16, Math.round(Number(opts.width))) }
    : opts.height
    ? { mode: "height", value: Math.max(16, Math.round(Number(opts.height))) }
    : { mode: "original" };

  const resvg = new Resvg(String(svgMarkup), {
    fitTo,
    font: {
      fontFiles: FAST_FONT_FILES,
      loadSystemFonts: FAST_FONT_FILES.length === 0,
      defaultFontFamily: "Segoe UI",
    },
  });
  const pngData = resvg.render();
  const buf = pngData.asPng();
  fs.writeFileSync(absOut, buf);
  return {
    ok: true,
    path: absOut,
    width: pngData.width,
    height: pngData.height,
    bytes: buf.length,
    render_ms: Date.now() - started,
  };
}

export function buildIconSvg(name = "spark", opts = {}) {
  const iconKey = String(name || "spark").toLowerCase();
  const inner = ICON_PATHS[iconKey] || ICON_PATHS.spark;
  const size = Math.max(48, Math.min(1024, Number(opts.size || 240)));
  const color = opts.color || "#FFFFFF";
  const bg = opts.bg || "#141A29";
  const accent = opts.accent || "#38BDF8";
  const badge = opts.badge !== false;
  const label = String(opts.label || "").trim();
  const pad = label ? 24 : 0;
  const totalW = label ? Math.max(size, size + label.length * (size * 0.22) + 44) : size;
  const totalH = size;
  const iconBox = Math.round(size * 0.56);
  const iconX = badge ? Math.round((size - iconBox) / 2) : Math.round((totalW - iconBox) / 2);
  const iconY = Math.round((size - iconBox) / 2);
  const r = Math.round(size * 0.24);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(totalW)}" height="${Math.round(totalH)}" viewBox="0 0 ${Math.round(totalW)} ${Math.round(totalH)}">
  <defs>
    <linearGradient id="gBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escXml(bg)}"/>
      <stop offset="100%" stop-color="#090D16"/>
    </linearGradient>
    <linearGradient id="gStroke" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${escXml(accent)}" stop-opacity="0.95"/>
      <stop offset="100%" stop-color="${escXml(accent)}" stop-opacity="0.25"/>
    </linearGradient>
  </defs>
  ${badge ? `<rect x="4" y="4" width="${Math.round(totalW) - 8}" height="${Math.round(totalH) - 8}" rx="${r}" fill="url(#gBg)" stroke="url(#gStroke)" stroke-width="4"/>` : ""}
  <g transform="translate(${iconX}, ${iconY}) scale(${(iconBox / 24).toFixed(4)})" color="${escXml(color)}">
    ${inner}
  </g>
  ${label ? `<text x="${size + pad - 10}" y="${Math.round(size * 0.59)}" fill="${escXml(color)}" font-family="Segoe UI, Arial, sans-serif" font-size="${Math.round(size * 0.28)}" font-weight="700">${escXml(label)}</text>` : ""}
</svg>`;
}

export function buildCardSvg(opts = {}) {
  const theme = CARD_THEMES[String(opts.theme || "dark_cinema").toLowerCase()] || CARD_THEMES.dark_cinema;
  const width = Math.max(320, Math.min(3840, Number(opts.width || 960)));
  const height = Math.max(140, Math.min(2160, Number(opts.height || 260)));
  const title = escXml(opts.title || "Título Principal");
  const subtitle = escXml(opts.subtitle || "");
  const eyebrow = escXml(opts.eyebrow || "");
  const accent = escXml(opts.accent || theme.accent);
  const iconKey = opts.icon ? String(opts.icon).toLowerCase() : null;
  const iconPath = iconKey ? (ICON_PATHS[iconKey] || ICON_PATHS.spark) : null;
  const textX = iconPath ? 156 : 52;
  const titleY = eyebrow ? Math.round(height * 0.55) : Math.round(height * 0.50);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="cardBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${theme.bg1}"/>
      <stop offset="100%" stop-color="${theme.bg2}"/>
    </linearGradient>
  </defs>
  <rect x="6" y="6" width="${width - 12}" height="${height - 12}" rx="28" fill="url(#cardBg)" stroke="${theme.border}" stroke-width="3"/>
  <rect x="6" y="34" width="8" height="${height - 68}" rx="4" fill="${accent}"/>
  ${iconPath ? `<rect x="44" y="${Math.round((height - 84) / 2)}" width="84" height="84" rx="22" fill="${accent}" fill-opacity="0.16" stroke="${accent}" stroke-opacity="0.55" stroke-width="2.5"/>
  <g transform="translate(62, ${Math.round((height - 48) / 2)}) scale(2)" color="${accent}">${iconPath}</g>` : ""}
  ${eyebrow ? `<text x="${textX}" y="${Math.round(height * 0.28)}" fill="${accent}" font-family="Segoe UI, Arial, sans-serif" font-size="${Math.round(height * 0.11)}" font-weight="700" letter-spacing="2.4">${eyebrow.toUpperCase()}</text>` : ""}
  <text x="${textX}" y="${titleY}" fill="${theme.title}" font-family="Segoe UI, Arial, sans-serif" font-size="${Math.round(height * 0.21)}" font-weight="800">${title}</text>
  ${subtitle ? `<text x="${textX}" y="${Math.round(height * 0.78)}" fill="${theme.sub}" font-family="Segoe UI, Arial, sans-serif" font-size="${Math.round(height * 0.12)}" font-weight="500">${subtitle}</text>` : ""}
</svg>`;
}

function assertSafeFilterExpr(val, label) {
  const s = String(val ?? "");
  if (/[;'"\r\n\\]/.test(s)) {
    throw new Error(`Expresión FFmpeg inválida en '${label}'.`);
  }
  return s;
}

function buildMotionExpressions({ start, end, baseX, baseY, anim = "pop_spring", enterDur = 0.28, exitDur = 0.22 }) {
  const safeBaseX = assertSafeFilterExpr(baseX, "x");
  const safeBaseY = assertSafeFilterExpr(baseY, "y");
  const s = start.toFixed(4);
  const e = end.toFixed(4);
  const ed = Math.max(0.06, enterDur).toFixed(4);
  const xd = Math.max(0.06, exitDur).toFixed(4);
  // Normalized progress p in [0,1] during entry
  const p = `min(1,max(0,(t-${s})/${ed}))`;
  // Cubic ease-out: 1 - (1-p)^3
  const easeOut = `(1-pow(1-${p},3))`;

  let xExpr = safeBaseX;
  let yExpr = safeBaseY;
  let alphaExpr = `if(lt(t,${(start + enterDur).toFixed(4)}),${p},if(gt(t,${(end - exitDur).toFixed(4)}),max(0,(${e}-t)/${xd}),1))`;

  const mode = String(anim || "pop_spring").toLowerCase();
  if (mode === "slide_up" || mode === "pop_spring") {
    const bounce = mode === "pop_spring" ? `-sin(${p}*PI)*14*(1-${p})` : "";
    yExpr = `(${safeBaseY})+80*(1-${easeOut})${bounce}`;
  } else if (mode === "slide_down") {
    yExpr = `(${safeBaseY})-80*(1-${easeOut})`;
  } else if (mode === "slide_left") {
    xExpr = `(${safeBaseX})+120*(1-${easeOut})`;
  } else if (mode === "slide_right") {
    xExpr = `(${safeBaseX})-120*(1-${easeOut})`;
  } else if (mode === "float") {
    yExpr = `(${safeBaseY})+sin((t-${s})*3.2)*10`;
  } else if (mode === "impact_shake") {
    const decay = `exp(-max(0,t-${s})*9)`;
    xExpr = `(${safeBaseX})+sin((t-${s})*65)*18*${decay}`;
    yExpr = `(${safeBaseY})+cos((t-${s})*52)*12*${decay}`;
  }

  return { xExpr, yExpr, alphaExpr };
}

export async function animateOverlayAsset(params = {}) {
  const videoPath = params.video_path || params.input;
  let assetPath = params.asset_path || params.image_path;
  if (!videoPath || !fs.existsSync(videoPath)) throw new Error(`Video no encontrado: ${videoPath}`);

  if (!assetPath && (params.svg || params.icon || params.card)) {
    const tmpPng = path.join(os.tmpdir(), `zov_${Date.now()}.png`);
    const markup = params.svg || (params.card ? buildCardSvg(params.card) : buildIconSvg(params.icon, params.icon_opts || {}));
    renderSvgToPng(markup, tmpPng, { width: params.asset_width });
    assetPath = tmpPng;
  }
  if (!assetPath || !fs.existsSync(assetPath)) throw new Error(`Asset no encontrado: ${assetPath}`);

  const inAbs = path.resolve(videoPath);
  const info = await probeMedia(inAbs);
  const start = Number(params.start_sec ?? params.at_sec ?? 0);
  const end = Number(params.end_sec ?? (start + Number(params.duration_sec ?? 2.5)));
  const anim = params.animation || params.anim || "pop_spring";
  const scaleW = params.width ? Math.round(Number(params.width)) : -1;
  const baseX = params.x ?? "(W-w)/2";
  const baseY = params.y ?? "(H-h)/2";
  const outPath = path.resolve(params.output_path || inAbs.replace(/(\.[^.]+)$/, `_anim_${Date.now()}$1`));
  ensureDir(outPath);

  const { xExpr, yExpr } = buildMotionExpressions({ start, end, baseX, baseY, anim });
  const fadeIn = Math.min(0.22, (end - start) / 4);
  const fadeOut = Math.min(0.22, (end - start) / 4);
  const scalePart = scaleW > 0 ? `scale=${scaleW}:-1,` : "";
  const dur = Math.max(0.15, end - start);

  const filter = `[1:v]${scalePart}format=rgba,fade=t=in:st=0:d=${fadeIn.toFixed(3)}:alpha=1,fade=t=out:st=${Math.max(0, dur - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}:alpha=1,setpts=PTS+${start.toFixed(4)}/TB[ov];[0:v][ov]overlay=x='${xExpr}':y='${yExpr}':enable='between(t,${start.toFixed(4)},${end.toFixed(4)})':eof_action=pass[vout]`;

  const ffArgs = ["-i", inAbs, "-loop", "1", "-t", dur.toFixed(4), "-i", path.resolve(assetPath), "-filter_complex", filter, "-map", "[vout]"];
  if (info.hasAudio) ffArgs.push("-map", "0:a", "-c:a", "copy");
  ffArgs.push("-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outPath);

  try {
    await runFf(ffArgs);
  } finally {
    for (const f of tmpPngs) {
      try { fs.unlinkSync(f); } catch {}
    }
  }
  return { ok: true, output_path: outPath, range: [start, end], animation: anim, asset_path: assetPath };
}

export async function composeMotionScene(params = {}) {
  const width = Math.max(320, Number(params.width || 1280));
  const height = Math.max(240, Number(params.height || 720));
  const fps = Math.max(24, Math.min(60, Number(params.fps || 30)));
  const duration = Math.max(0.5, Number(params.duration_sec || params.duration || 4.0));
  const bg = String(params.bg || "#0B0F1A").trim();
  if (!/^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z0-9_@]+)$/.test(bg)) {
    throw new Error(`Color de fondo inválido para lavfi: '${bg}'.`);
  }
  const layers = Array.isArray(params.layers) ? params.layers : [];
  const outPath = path.resolve(params.output_path || path.join(os.tmpdir(), `zscene_${Date.now()}.mp4`));
  ensureDir(outPath);

  const ffArgs = ["-f", "lavfi", "-i", `color=c=${bg}:s=${width}x${height}:r=${fps}:d=${duration.toFixed(3)}`];
  const resolvedAssets = [];
  const tmpPngs = [];

  for (let i = 0; i < layers.length; i++) {
    const ly = layers[i];
    let imgPath = ly.path || ly.asset_path;
    if (!imgPath) {
      const tmp = path.join(os.tmpdir(), `zly_${Date.now()}_${i}.png`);
      const markup = ly.svg || (ly.card ? buildCardSvg(ly.card) : buildIconSvg(ly.icon || "spark", ly.icon_opts || {}));
      renderSvgToPng(markup, tmp, { width: ly.render_width });
      imgPath = tmp;
      tmpPngs.push(tmp);
    }
    const start = Number(ly.start_sec ?? ly.start ?? 0);
    const end = Number(ly.end_sec ?? ly.end ?? duration);
    const dur = Math.max(0.15, end - start);
    ffArgs.push("-loop", "1", "-t", dur.toFixed(4), "-i", path.resolve(imgPath));
    resolvedAssets.push({ ...ly, imgPath, inputIdx: i + 1, start, end, dur });
  }

  let audioInputIdx = null;
  if (params.audio_path && fs.existsSync(params.audio_path)) {
    audioInputIdx = resolvedAssets.length + 1;
    ffArgs.push("-i", path.resolve(params.audio_path));
  }

  const filters = [];
  let prevLabel = "[0:v]";
  if (params.vignette !== false) {
    filters.push(`${prevLabel}vignette=angle=PI/5[bgv]`);
    prevLabel = "[bgv]";
  }

  for (let i = 0; i < resolvedAssets.length; i++) {
    const ly = resolvedAssets[i];
    const scalePart = ly.width ? `scale=${Math.round(ly.width)}:-1,` : "";
    const fadeIn = Math.min(0.22, ly.dur / 4);
    const fadeOut = Math.min(0.22, ly.dur / 4);
    const { xExpr, yExpr } = buildMotionExpressions({
      start: ly.start,
      end: ly.end,
      baseX: ly.x ?? "(W-w)/2",
      baseY: ly.y ?? "(H-h)/2",
      anim: ly.animation || ly.anim || "pop_spring",
    });
    const ovLabel = `[ov${i}]`;
    const nextLabel = i === resolvedAssets.length - 1 ? "[vout]" : `[v${i}]`;
    filters.push(`[${ly.inputIdx}:v]${scalePart}format=rgba,fade=t=in:st=0:d=${fadeIn.toFixed(3)}:alpha=1,fade=t=out:st=${Math.max(0, ly.dur - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}:alpha=1,setpts=PTS+${ly.start.toFixed(4)}/TB${ovLabel}`);
    filters.push(`${prevLabel}${ovLabel}overlay=x='${xExpr}':y='${yExpr}':enable='between(t,${ly.start.toFixed(4)},${ly.end.toFixed(4)})':eof_action=pass${nextLabel}`);
    prevLabel = nextLabel;
  }

  if (filters.length > 0) {
    ffArgs.push("-filter_complex", filters.join(";"), "-map", prevLabel);
  } else {
    ffArgs.push("-map", "0:v");
  }
  if (audioInputIdx !== null) {
    ffArgs.push("-map", `${audioInputIdx}:a`, "-c:a", "aac", "-b:a", "192k", "-shortest");
  }
  ffArgs.push("-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outPath);

  try {
    await runFf(ffArgs);
  } finally {
    for (const f of tmpPngs) {
      try { fs.unlinkSync(f); } catch {}
    }
  }
  return {
    ok: true,
    output_path: outPath,
    width,
    height,
    fps,
    duration_sec: duration,
    layers_rendered: resolvedAssets.length,
  };
}

export async function runVideoCodeMode(videoCraftActions, params = {}) {
  const code = String(params.code || params.script || "").trim();
  if (!code) {
    return {
      ok: false,
      success: false,
      domain: "Video",
      action: "video_run",
      error: { code: "INVALID_ARGUMENT", message: "Falta 'code' (script JS async con SDK 'video')." },
    };
  }

  const timeoutMs = Math.min(Math.max(Number(params.timeout_ms || 120_000), 1000), 300_000);
  const logs = [];
  const videoSdk = {
    icons: Object.keys(ICON_PATHS),
    themes: Object.keys(CARD_THEMES),
    svg: (markup, outPath, opts = {}) => renderSvgToPng(markup, outPath, opts),
    icon: (name, opts = {}) => renderSvgToPng(buildIconSvg(name, opts), opts.output_path || opts.outPath, { width: opts.render_width }),
    card: (opts = {}) => renderSvgToPng(buildCardSvg(opts), opts.output_path || opts.outPath, { width: opts.render_width }),
    animateOverlay: (opts = {}) => animateOverlayAsset(opts),
    composeScene: (opts = {}) => composeMotionScene(opts),
    direct: (timeline = {}) => directEditorialVideo(timeline),
    probe: (videoPath) => probeMedia(videoPath),
    patch: (opts = {}) => videoCraftActions.edit_patch.handler({}, opts),
    jlCut: (opts = {}) => videoCraftActions.j_l_cut.handler({}, opts),
    grade: (opts = {}) => videoCraftActions.human_grade.handler({}, opts),
    audioCraft: (opts = {}) => videoCraftActions.human_audio_craft.handler({}, opts),
    project: (opts = {}) => videoCraftActions.video_project.handler({}, opts),
  };

  const sandbox = {
    video: videoSdk,
    v: videoSdk,
    path,
    os,
    console: {
      log: (...a) => logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")),
      warn: (...a) => logs.push("[WARN] " + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")),
      error: (...a) => logs.push("[ERR] " + a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")),
    },
    JSON,
    Math,
    Date,
    Promise,
    Array,
    Object,
    String,
    Number,
    Boolean,
  };

  const context = vm.createContext(sandbox);
  const started = Date.now();
  try {
    const script = new vm.Script(`(async () => {\n${code}\n})()`, { filename: "zulvako-video-run.mjs" });
    const execPromise = script.runInContext(context, { timeout: 15_000 });
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`video_run timeout tras ${timeoutMs}ms`)), timeoutMs);
      timer.unref?.();
    });
    const result = await Promise.race([execPromise, timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    return {
      ok: true,
      success: true,
      domain: "Video",
      action: "video_run",
      operation: "video_run",
      data: { duration_ms: Date.now() - started, result: result ?? null, logs },
      error: null,
    };
  } catch (e) {
    return {
      ok: false,
      success: false,
      domain: "Video",
      action: "video_run",
      operation: "video_run",
      data: { duration_ms: Date.now() - started, logs },
      error: { code: "VIDEO_RUN_ERROR", message: e?.message || String(e) },
    };
  }
}

export const ICON_NAMES = Object.keys(ICON_PATHS);
export const CARD_THEME_NAMES = Object.keys(CARD_THEMES);
