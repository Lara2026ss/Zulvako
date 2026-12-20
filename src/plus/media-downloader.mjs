/**
 * ZALVRYX PLUS v9.7.0 — FIRST-CLASS MEDIA DOWNLOADER (yt-dlp + JobManager)
 * Reuses media binary discovery and safe process runner from host/src/domains/video/inspector-helpers.mjs.
 * Zero shell interpolation, strict http/https URL validation, flag-injection defense ('--'), and validateSafePath.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ErrorCode, ZalvryxError } from "../../host/src/contracts.mjs";
import { redactString, validateSafePath } from "../../host/src/security/index.mjs";
import {
  isYoutubeUrl,
  resolveMediaBinaries,
  runProcess,
} from "../../host/src/domains/video/inspector-helpers.mjs";

const FORMAT_MAP = Object.freeze({
  best: "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
  "1080p": "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best[height<=1080]/best",
  "720p": "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/best[height<=720]/best",
  "480p": "bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[height<=480][ext=mp4]/best[height<=480]/best",
  audio_mp3: "bestaudio/best",
  audio_wav: "bestaudio/best",
});

const SAFE_LANG_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})?$/;
const ALLOWED_COOKIE_BROWSERS = new Set(["chrome", "edge", "firefox"]);

function appendCookieArgs(args, opts = {}) {
  if (opts.cookies_from_browser !== undefined && opts.cookies_from_browser !== null && opts.cookies_from_browser !== "") {
    const b = String(opts.cookies_from_browser).trim().toLowerCase();
    if (!ALLOWED_COOKIE_BROWSERS.has(b)) {
      throw new ZalvryxError(
        ErrorCode.INVALID_ARGUMENT,
        `cookies_from_browser inválido: '${b}'. Permitidos: chrome, edge, firefox.`
      );
    }
    args.push("--cookies-from-browser", b);
  } else if (opts.cookies_file) {
    const safeCookiePath = validateSafePath(String(opts.cookies_file).trim(), { mustExist: true });
    args.push("--cookies", safeCookiePath);
  }
  return args;
}

function formatYtDlpError(prefix, rawOutput) {
  const clean = redactString(String(rawOutput || "").slice(-600));
  if (/sign in to confirm you'?re not a bot|cookies-from-browser/i.test(clean)) {
    return `${prefix}: ${clean} — Sugerencia: YouTube pidió verificación anti-bot; reintenta activando explícitamente cookies_from_browser: "chrome" o "edge" (o cookies_file válido).`;
  }
  return `${prefix}: ${clean}`;
}

export function getDefaultDownloadDir() {
  if (process.env.ZALVRYX_MEDIA_DIR) {
    return path.resolve(process.env.ZALVRYX_MEDIA_DIR);
  }
  return path.join(os.homedir(), "Downloads", "ZalvryxMedia");
}

export function resolveDownloadDir(outputDir) {
  const target = outputDir ? String(outputDir).trim() : getDefaultDownloadDir();
  return validateSafePath(target, { mustExist: false });
}

export function validateMediaUrl(rawUrl) {
  const s = String(rawUrl ?? "").trim();
  if (!s) {
    throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, "Se requiere una URL válida.");
  }
  if (s.startsWith("-") || s.includes("\0") || /[\r\n]/.test(s)) {
    throw new ZalvryxError(ErrorCode.SECURITY_VIOLATION, "URL rechazada por seguridad (posible inyección de flags o caracteres de control).");
  }
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, `URL inválida: '${redactString(s)}'.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ZalvryxError(
      ErrorCode.SECURITY_VIOLATION,
      `Esquema '${parsed.protocol}' no permitido. Solo http:// o https://.`
    );
  }
  if (parsed.username || parsed.password) {
    throw new ZalvryxError(ErrorCode.SECURITY_VIOLATION, "No se permiten credenciales embebidas en la URL.");
  }
  return parsed.toString();
}

export async function resolveYtDlpInvocation(binaries = null) {
  const bins = binaries || (await resolveMediaBinaries());
  if (bins.ytdlp) {
    return { exe: bins.ytdlp, prefixArgs: [], method: "yt-dlp", binaries: bins };
  }
  if (bins.python) {
    const check = await runProcess(bins.python, ["-m", "yt_dlp", "--version"], { timeoutMs: 5000 }).catch(() => null);
    if (check && check.code === 0) {
      return { exe: bins.python, prefixArgs: ["-m", "yt_dlp"], method: "python-m-yt_dlp", binaries: bins };
    }
  }
  return { exe: null, prefixArgs: [], method: null, binaries: bins };
}

export function sanitizeTemplate(tmpl) {
  const raw = String(tmpl || "%(title).120s [%(id)s].%(ext)s").trim();
  if (raw.includes("..") || raw.includes("\0") || /^[\\/]/.test(raw) || /^[a-zA-Z]:/.test(raw)) {
    throw new ZalvryxError(ErrorCode.SECURITY_VIOLATION, "filename_template inválido (no se permiten rutas absolutas ni '..').");
  }
  return raw;
}

export function buildYtDlpInfoArgs(url, opts = {}) {
  const safeUrl = validateMediaUrl(url);
  const args = ["-J", "--no-playlist", "--no-warnings"];
  appendCookieArgs(args, opts);
  args.push("--", safeUrl);
  return args;
}

export function buildYtDlpDownloadArgs(url, opts = {}) {
  const safeUrl = validateMediaUrl(url);
  const outDir = resolveDownloadDir(opts.output_dir);
  const fmtKey = String(opts.format || "best").toLowerCase();
  const fmtExpr = FORMAT_MAP[fmtKey] || FORMAT_MAP.best;
  const tmpl = sanitizeTemplate(opts.filename_template);

  const args = ["--no-warnings", "--newline"];
  if (opts.playlist) {
    args.push("--yes-playlist");
    if (opts.max_items && Number.isFinite(Number(opts.max_items)) && Number(opts.max_items) > 0) {
      args.push("--max-downloads", String(Math.floor(Number(opts.max_items))));
    }
  } else {
    args.push("--no-playlist");
  }

  if (fmtKey === "audio_mp3") {
    args.push("-f", fmtExpr, "-x", "--audio-format", "mp3", "--audio-quality", "0");
  } else if (fmtKey === "audio_wav") {
    args.push("-f", fmtExpr, "-x", "--audio-format", "wav");
  } else {
    args.push("-f", fmtExpr, "--merge-output-format", "mp4");
  }

  const subs = Array.isArray(opts.subtitles)
    ? opts.subtitles.map((s) => String(s).trim()).filter((s) => SAFE_LANG_RE.test(s))
    : [];
  if (subs.length > 0) {
    args.push("--write-subs", "--write-auto-subs", "--sub-langs", subs.join(","), "--sub-format", "srt/vtt/best");
    if (opts.embed_subs) args.push("--embed-subs");
  }

  appendCookieArgs(args, opts);
  args.push("-P", outDir, "-o", tmpl, "--", safeUrl);
  return { args, outDir, safeUrl, format: fmtKey in FORMAT_MAP ? fmtKey : "best" };
}

export function buildYtDlpSubtitlesArgs(url, { lang = "es", outDir }) {
  const safeUrl = validateMediaUrl(url);
  const safeLang = SAFE_LANG_RE.test(String(lang || "es").trim()) ? String(lang).trim() : "es";
  return [
    "--no-playlist",
    "--no-warnings",
    "--skip-download",
    "--write-subs",
    "--write-auto-subs",
    "--sub-langs",
    safeLang,
    "--sub-format",
    "vtt/srt/best",
    "-P",
    outDir,
    "-o",
    "subs.%(ext)s",
    "--",
    safeUrl,
  ];
}

export function parseSubtitleText(raw) {
  const lines = String(raw || "").replace(/^\uFEFF/, "").split(/\r?\n/);
  const segments = [];
  const plainLines = [];
  let curStart = null;
  let curEnd = null;
  let prevClean = "";

  const cleanTags = (s) =>
    s
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .trim();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === "WEBVTT" || /^Kind:|^Language:|^NOTE\b/i.test(line)) continue;
    if (/^\d+$/.test(line)) continue;
    const ts = line.match(/^(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}\s*-->\s*(\d{1,2}:)?\d{2}:\d{2}[.,]\d{3}/);
    if (ts) {
      const parts = line.split("-->");
      curStart = parts[0].trim().replace(",", ".");
      curEnd = parts[1].trim().split(/\s+/)[0].replace(",", ".");
      continue;
    }
    const clean = cleanTags(line);
    if (!clean || clean === prevClean) continue;
    prevClean = clean;
    plainLines.push(clean);
    segments.push({ start: curStart, end: curEnd, text: clean });
  }

  return {
    text: plainLines.join(" ").replace(/\s+/g, " ").trim(),
    segments,
    segment_count: segments.length,
  };
}

function summarizeFormats(formats = []) {
  const seen = new Map();
  for (const f of Array.isArray(formats) ? formats : []) {
    if (!f || typeof f !== "object") continue;
    const h = Number(f.height) || 0;
    const key = h > 0 ? `${h}p_${f.ext || "bin"}` : `audio_${f.ext || "bin"}`;
    const size = Number(f.filesize || f.filesize_approx || 0) || null;
    const prev = seen.get(key);
    if (!prev || (size && (!prev.estimated_size_bytes || size > prev.estimated_size_bytes))) {
      seen.set(key, {
        format_id: f.format_id || null,
        ext: f.ext || null,
        resolution: f.resolution || (h > 0 ? `${f.width || "?"}x${h}` : "audio only"),
        height: h || null,
        fps: f.fps || null,
        vcodec: f.vcodec && f.vcodec !== "none" ? f.vcodec : null,
        acodec: f.acodec && f.acodec !== "none" ? f.acodec : null,
        estimated_size_bytes: size,
      });
    }
  }
  return [...seen.values()].sort((a, b) => (b.height || 0) - (a.height || 0)).slice(0, 12);
}

export async function videoInfo(url, opts = {}) {
  const safeUrl = validateMediaUrl(url);
  const inv = opts._ytdlpInvocation || (await resolveYtDlpInvocation());
  if (!inv.exe) {
    throw new ZalvryxError(
      ErrorCode.NOT_FOUND,
      "yt-dlp no está instalado. Instálalo con: winget install yt-dlp.yt-dlp o pip install -U yt-dlp"
    );
  }
  const runner = opts._runProcess || runProcess;
  const args = [...inv.prefixArgs, ...buildYtDlpInfoArgs(safeUrl, opts)];
  const res = await runner(inv.exe, args, { timeoutMs: Math.min(Number(opts.timeout_ms || 30_000), 90_000) });
  if (res.code !== 0) {
    throw new ZalvryxError(
      ErrorCode.EXECUTION_ERROR,
      formatYtDlpError("yt-dlp falló al obtener metadatos", res.stderr || res.stdout)
    );
  }
  let meta;
  try {
    meta = JSON.parse(res.stdout || "{}");
  } catch {
    throw new ZalvryxError(ErrorCode.EXECUTION_ERROR, "yt-dlp devolvió JSON inválido.");
  }
  const fmts = summarizeFormats(meta.formats);
  const bestSize = Number(meta.filesize || meta.filesize_approx || fmts[0]?.estimated_size_bytes || 0) || null;
  return {
    ok: true,
    url: safeUrl,
    is_youtube: isYoutubeUrl(safeUrl),
    id: meta.id || null,
    title: meta.title || null,
    channel: meta.uploader || meta.channel || null,
    duration_sec: meta.duration ?? null,
    thumbnail: meta.thumbnail || null,
    upload_date: meta.upload_date || null,
    view_count: meta.view_count ?? null,
    extractor: meta.extractor_key || meta.extractor || null,
    estimated_size_bytes: bestSize,
    subtitles: Object.keys(meta.subtitles || {}),
    auto_subtitles: Object.keys(meta.automatic_captions || {}).slice(0, 20),
    formats: fmts,
    method: inv.method,
  };
}

export async function videoDownload(url, opts = {}, ctx = {}) {
  const { args, outDir, safeUrl, format } = buildYtDlpDownloadArgs(url, opts);

  if (opts.background && ctx?.jobManager && typeof ctx.jobManager.start === "function") {
    return ctx.jobManager.start(
      async ({ signal, log }) => {
        log(`Iniciando descarga (${format}): ${safeUrl}`);
        log(`Destino: ${outDir}`);
        const r = await videoDownload(safeUrl, { ...opts, background: false }, { ...ctx, signal, _log: log });
        log(`Descarga completada: ${r.files?.length || 0} archivo(s)`);
        return r;
      },
      { label: `video.download (${format})`, domain: "Video", action: "video_download" }
    );
  }

  const inv = opts._ytdlpInvocation || (await resolveYtDlpInvocation());
  if (!inv.exe) {
    throw new ZalvryxError(
      ErrorCode.NOT_FOUND,
      "yt-dlp no está instalado. Instálalo con: winget install yt-dlp.yt-dlp o pip install -U yt-dlp"
    );
  }

  fs.mkdirSync(outDir, { recursive: true });
  const before = new Set(fs.readdirSync(outDir));
  const runner = opts._runProcess || runProcess;
  const fullArgs = [...inv.prefixArgs, ...args];
  const res = await runner(inv.exe, fullArgs, {
    cwd: outDir,
    timeoutMs: Math.min(Number(opts.timeout_ms || 300_000), 600_000),
  });

  if (res.code !== 0) {
    throw new ZalvryxError(
      ErrorCode.EXECUTION_ERROR,
      formatYtDlpError("yt-dlp falló al descargar", res.stderr || res.stdout)
    );
  }

  const after = fs.readdirSync(outDir);
  const createdFiles = after
    .filter((f) => !before.has(f) && !f.endsWith(".part") && !f.endsWith(".ytdl"))
    .map((f) => {
      const fullPath = path.join(outDir, f);
      let sizeBytes = 0;
      try {
        sizeBytes = fs.statSync(fullPath).size;
      } catch {}
      return { filename: f, path: fullPath, size_bytes: sizeBytes };
    });

  return {
    ok: true,
    url: safeUrl,
    is_youtube: isYoutubeUrl(safeUrl),
    format,
    output_dir: outDir,
    files: createdFiles,
    method: inv.method,
  };
}

export async function videoSubtitles(url, opts = {}) {
  const safeUrl = validateMediaUrl(url);
  const lang = SAFE_LANG_RE.test(String(opts.lang || "es").trim()) ? String(opts.lang || "es").trim() : "es";
  const inv = opts._ytdlpInvocation || (await resolveYtDlpInvocation());
  if (!inv.exe) {
    throw new ZalvryxError(
      ErrorCode.NOT_FOUND,
      "yt-dlp no está instalado. Instálalo con: winget install yt-dlp.yt-dlp o pip install -U yt-dlp"
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zalvryx-subs-"));
  try {
    const runner = opts._runProcess || runProcess;
    const args = [...inv.prefixArgs, ...buildYtDlpSubtitlesArgs(safeUrl, { lang, outDir: tmpDir })];
    const res = await runner(inv.exe, args, { cwd: tmpDir, timeoutMs: Math.min(Number(opts.timeout_ms || 45_000), 120_000) });
    const subFiles = fs.readdirSync(tmpDir).filter((f) => /\.(vtt|srt|ttml|srv3)$/i.test(f));
    if (subFiles.length === 0) {
      if (res.code !== 0) {
        throw new ZalvryxError(
          ErrorCode.EXECUTION_ERROR,
          formatYtDlpError(`No se pudieron descargar subtítulos (${lang})`, res.stderr || res.stdout)
        );
      }
      return {
        ok: true,
        url: safeUrl,
        lang,
        found: false,
        text: "",
        segments: [],
        segment_count: 0,
      };
    }
    const rawContent = fs.readFileSync(path.join(tmpDir, subFiles[0]), "utf8");
    const parsed = parseSubtitleText(rawContent);
    return {
      ok: true,
      url: safeUrl,
      lang,
      found: true,
      source_file: subFiles[0],
      ...parsed,
    };
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
}

export async function videoInspect(filePath, { hostEngine }, opts = {}) {
  const safePath = validateSafePath(String(filePath || ""), { mustExist: true });
  return hostEngine.execute("Creative", {
    operation: "video_inspector",
    args: { action: opts.action || "prepare", video_path: safePath, ...opts },
  });
}
