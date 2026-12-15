/** Video Inspector subtool for Creative domain: download videos, split into frames, view frame-by-frame, and clean up. */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZalvryxError } from "../contracts.mjs";
import { buildSandboxedEnv, redactString, validateOutboundUrl, validateSafePath } from "../security/index.mjs";

const MAX_DIRECT_DOWNLOAD_BYTES = 512 * 1024 * 1024; // 512 MB safety cap
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function getVideoSessionsRoot() {
  if (process.env.ZALVRYX_VIDEO_SESSIONS_DIR) {
    return path.resolve(process.env.ZALVRYX_VIDEO_SESSIONS_DIR);
  }
  const base = process.env.LOCALAPPDATA || os.tmpdir();
  return path.resolve(path.join(base, "ZalvryxHost", "video_sessions"));
}

function resolveSessionDir(inspectionId) {
  if (!inspectionId || !SESSION_ID_RE.test(inspectionId)) {
    throw new ZalvryxError(
      ErrorCode.INVALID_ARGUMENT,
      "inspection_id inválido: usa solo caracteres alfanuméricos, '-' o '_' (1-64)."
    );
  }
  const root = getVideoSessionsRoot();
  const target = path.resolve(root, inspectionId);
  const rel = path.relative(root, target);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new ZalvryxError(ErrorCode.SECURITY_VIOLATION, "Ruta de sesión fuera del directorio administrado.");
  }
  return target;
}

function generateSessionId() {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(3).toString("hex");
  return `vid_${stamp}_${rand}`;
}

function isYoutubeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    return h === "youtu.be" || h === "youtube.com" || h.endsWith(".youtube.com");
  } catch {
    return false;
  }
}

function runProcess(exe, args, { cwd = process.cwd(), timeoutMs = 120_000, extraEnv = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, {
      cwd,
      env: buildSandboxedEnv({
        PYTHONIOENCODING: "utf-8",
        PYTHONUTF8: "1",
        TERM: "dumb",
        ...extraEnv,
      }),
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill();
        } catch {}
        reject(new ZalvryxError(ErrorCode.TIMEOUT, `Tiempo límite excedido ejecutando '${path.basename(exe)}'.`));
      }
    }, timeoutMs);

    child.stdout.on("data", (c) => {
      stdout += c.toString("utf8");
    });
    child.stderr.on("data", (c) => {
      stderr += c.toString("utf8");
    });
    child.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new ZalvryxError(ErrorCode.EXECUTION_ERROR, `No se pudo iniciar '${exe}': ${err.message}`));
      }
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function commandExists(exe, probeArgs = ["-version"]) {
  try {
    const res = await runProcess(exe, probeArgs, { timeoutMs: 5_000 });
    return res.code === 0;
  } catch {
    return false;
  }
}

async function resolveBinary(envVar, defaultNames, fallbackPaths = []) {
  const fromEnv = process.env[envVar];
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  for (const name of defaultNames) {
    if (await commandExists(name)) return name;
  }
  for (const cand of fallbackPaths) {
    if (cand && fs.existsSync(cand)) return cand;
  }
  return null;
}

async function resolveMediaBinaries() {
  const localApp = process.env.LOCALAPPDATA || "";
  const [ffmpeg, ffprobe, python, ytdlp] = await Promise.all([
    resolveBinary("FFMPEG_PATH", ["ffmpeg.exe", "ffmpeg"], [
      "C:\\Program Files (x86)\\Soundux\\ffmpeg.exe",
      "C:\\ffmpeg\\bin\\ffmpeg.exe",
    ]),
    resolveBinary("FFPROBE_PATH", ["ffprobe.exe", "ffprobe"], [
      "C:\\Program Files (x86)\\Soundux\\ffprobe.exe",
      "C:\\ffmpeg\\bin\\ffprobe.exe",
    ]),
    resolveBinary("PYTHON_PATH", ["python.exe", "python"], [
      path.join(localApp, "Programs", "Python", "Python312", "python.exe"),
      path.join(localApp, "Programs", "Python", "Python311", "python.exe"),
      path.join(localApp, "Programs", "Python", "Python313", "python.exe"),
    ]),
    resolveBinary("YTDLP_PATH", ["yt-dlp.exe", "yt-dlp"], []),
  ]);
  return { ffmpeg, ffprobe, python, ytdlp };
}

function parseFrameRate(rateStr) {
  if (!rateStr || typeof rateStr !== "string") return null;
  const parts = rateStr.split("/");
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Number((num / den).toFixed(3));
    }
  }
  const n = Number(rateStr);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function probeVideo(videoPath, ffprobeExe) {
  if (!ffprobeExe) {
    const st = await fsp.stat(videoPath);
    return { duration_sec: null, width: null, height: null, fps: null, codec: null, size_bytes: st.size };
  }
  const res = await runProcess(
    ffprobeExe,
    ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", videoPath],
    { timeoutMs: 20_000 }
  );
  if (res.code !== 0) {
    throw new ZalvryxError(
      ErrorCode.EXECUTION_ERROR,
      `ffprobe falló al inspeccionar el video: ${redactString(res.stderr.slice(-400))}`
    );
  }
  const parsed = JSON.parse(res.stdout || "{}");
  const vStream = (parsed.streams || []).find((s) => s.codec_type === "video") || {};
  const fmt = parsed.format || {};
  const st = await fsp.stat(videoPath);
  const durationSec = fmt.duration ? Number(Number(fmt.duration).toFixed(3)) : null;
  return {
    duration_sec: Number.isFinite(durationSec) ? durationSec : null,
    width: vStream.width ?? null,
    height: vStream.height ?? null,
    fps: parseFrameRate(vStream.avg_frame_rate || vStream.r_frame_rate),
    codec: vStream.codec_name ?? null,
    size_bytes: st.size,
  };
}

async function downloadWithPytubefix({ url, sessionDir, maxHeight, pythonExe, ffmpegExe }) {
  const pyCode = [
    "import json, os, sys, subprocess",
    "from pytubefix import YouTube",
    "url, out_dir, max_h, ffmpeg_exe = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]",
    "yt = YouTube(url)",
    "title = yt.title or 'video'",
    "prog = [s for s in yt.streams.filter(progressive=True, file_extension='mp4') if (s.resolution and int(s.resolution.rstrip('p')) <= max_h)]",
    "prog.sort(key=lambda s: int(s.resolution.rstrip('p')), reverse=True)",
    "out_path = os.path.join(out_dir, 'video.mp4')",
    "if prog and int(prog[0].resolution.rstrip('p')) >= min(max_h, 720):",
    "    prog[0].download(output_path=out_dir, filename='video.mp4')",
    "    print(json.dumps({'path': out_path, 'title': title, 'method': 'pytubefix_progressive', 'resolution': prog[0].resolution}))",
    "    sys.exit(0)",
    "v_streams = [s for s in yt.streams.filter(adaptive=True, only_video=True) if s.resolution and int(s.resolution.rstrip('p')) <= max_h]",
    "v_streams.sort(key=lambda s: (int(s.resolution.rstrip('p')), 'avc' in (s.video_codec or '')), reverse=True)",
    "if not v_streams:",
    "    v_streams = list(yt.streams.filter(only_video=True).order_by('resolution').desc())",
    "if not v_streams:",
    "    raise RuntimeError('No video streams found')",
    "vs = v_streams[0]",
    "tmp_v = vs.download(output_path=out_dir, filename='temp_v_' + (vs.subtype or 'mp4'))",
    "if ffmpeg_exe and os.path.exists(tmp_v):",
    "    subprocess.run([ffmpeg_exe, '-y', '-i', tmp_v, '-c:v', 'copy', '-an', out_path], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)",
    "    os.remove(tmp_v)",
    "else:",
    "    os.replace(tmp_v, out_path)",
    "print(json.dumps({'path': out_path, 'title': title, 'method': 'pytubefix_adaptive', 'resolution': vs.resolution}))",
  ].join("\n");

  const res = await runProcess(
    pythonExe,
    ["-c", pyCode, url, sessionDir, String(maxHeight), ffmpegExe || ""],
    { cwd: sessionDir, timeoutMs: 180_000 }
  );
  if (res.code !== 0) {
    throw new Error(res.stderr || res.stdout || `pytubefix exited with ${res.code}`);
  }
  const lines = res.stdout.trim().split(/\r?\n/).filter(Boolean);
  return JSON.parse(lines[lines.length - 1]);
}

async function downloadWithYtdlp({ url, sessionDir, maxHeight, ytdlpExe }) {
  const template = path.join(sessionDir, "video.%(ext)s");
  const fmt = `bestvideo[height<=${maxHeight}][ext=mp4]/best[height<=${maxHeight}][ext=mp4]/best[height<=${maxHeight}]/best`;
  const res = await runProcess(
    ytdlpExe,
    ["--no-playlist", "-f", fmt, "-o", template, url],
    { cwd: sessionDir, timeoutMs: 180_000 }
  );
  if (res.code !== 0) {
    throw new Error(res.stderr || res.stdout || `yt-dlp exited with ${res.code}`);
  }
  const files = fs.readdirSync(sessionDir).filter((f) => f.startsWith("video."));
  if (!files.length) throw new Error("yt-dlp no generó archivo de video.");
  return { path: path.join(sessionDir, files[0]), title: null, method: "yt-dlp" };
}

async function downloadDirectUrl({ url, sessionDir }) {
  const resp = await fetch(url, { redirect: "follow" });
  if (!resp.ok || !resp.body) {
    throw new ZalvryxError(
      ErrorCode.EXECUTION_ERROR,
      `Error HTTP ${resp.status} descargando video directo.`
    );
  }
  const contentLen = Number(resp.headers.get("content-length") || 0);
  if (contentLen > MAX_DIRECT_DOWNLOAD_BYTES) {
    throw new ZalvryxError(
      ErrorCode.INVALID_ARGUMENT,
      `El video excede el límite máximo de descarga directa (${MAX_DIRECT_DOWNLOAD_BYTES} bytes).`
    );
  }
  const u = new URL(resp.url || url);
  const extMatch = path.extname(u.pathname).toLowerCase();
  const allowedExts = new Set([".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"]);
  const ext = allowedExts.has(extMatch) ? extMatch : ".mp4";
  const outPath = path.join(sessionDir, `video${ext}`);

  let downloaded = 0;
  const nodeStream = Readable.fromWeb(resp.body);
  nodeStream.on("data", (chunk) => {
    downloaded += chunk.length;
    if (downloaded > MAX_DIRECT_DOWNLOAD_BYTES) {
      nodeStream.destroy(new Error("Tamaño máximo de descarga excedido."));
    }
  });
  await pipeline(nodeStream, fs.createWriteStream(outPath));
  return { path: outPath, title: path.basename(u.pathname) || null, method: "direct_http" };
}

async function downloadVideoToSession({ url, sessionDir, maxHeight, binaries }) {
  const safeUrl = await validateOutboundUrl(url);

  if (isYoutubeUrl(safeUrl) && binaries.python) {
    try {
      return await downloadWithPytubefix({
        url: safeUrl,
        sessionDir,
        maxHeight,
        pythonExe: binaries.python,
        ffmpegExe: binaries.ffmpeg,
      });
    } catch (err) {
      if (binaries.ytdlp) {
        return await downloadWithYtdlp({ url: safeUrl, sessionDir, maxHeight, ytdlpExe: binaries.ytdlp });
      }
      throw new ZalvryxError(
        ErrorCode.EXECUTION_ERROR,
        `Falló la descarga de YouTube con pytubefix: ${redactString(String(err.message).slice(-500))}`
      );
    }
  }

  if (binaries.ytdlp) {
    try {
      return await downloadWithYtdlp({ url: safeUrl, sessionDir, maxHeight, ytdlpExe: binaries.ytdlp });
    } catch (err) {
      // Fallback to direct HTTP if URL is a direct media file
      if (/\.(mp4|mov|webm|mkv|avi|m4v)(\?|$)/i.test(safeUrl)) {
        return await downloadDirectUrl({ url: safeUrl, sessionDir });
      }
      throw new ZalvryxError(
        ErrorCode.EXECUTION_ERROR,
        `Falló la descarga con yt-dlp: ${redactString(String(err.message).slice(-500))}`
      );
    }
  }

  return await downloadDirectUrl({ url: safeUrl, sessionDir });
}

async function extractFramesFromVideo({
  videoPath,
  sessionDir,
  startSec,
  endSec,
  fps,
  maxFrames,
  format,
  maxWidth,
  ffmpegExe,
  metadata,
}) {
  if (!ffmpegExe) {
    throw new ZalvryxError(
      ErrorCode.NOT_FOUND,
      "FFmpeg no está instalado o no se encuentra en PATH para dividir el video en fotogramas."
    );
  }

  const framesDir = path.join(sessionDir, "frames");
  if (fs.existsSync(framesDir)) {
    fs.rmSync(framesDir, { recursive: true, force: true });
  }
  fs.mkdirSync(framesDir, { recursive: true });

  const totalDur = metadata.duration_sec || 10;
  const winStart = Math.max(0, startSec ?? 0);
  const winEnd = endSec !== undefined && endSec !== null ? Math.min(totalDur, endSec) : totalDur;
  const windowDur = Math.max(0.1, winEnd - winStart);

  let effectiveFps = fps;
  if (!effectiveFps) {
    effectiveFps = Math.min(30, Math.max(0.05, maxFrames / windowDur));
  }

  const ext = format === "png" ? "png" : "jpg";
  const pattern = path.join(framesDir, `frame_%05d.${ext}`);
  const vf = `fps=${effectiveFps.toFixed(6)},scale='min(${maxWidth},iw)':-2`;

  const ffArgs = ["-y"];
  if (winStart > 0) ffArgs.push("-ss", String(winStart));
  if (endSec !== undefined && endSec !== null) ffArgs.push("-t", String(windowDur));
  ffArgs.push("-i", videoPath, "-vf", vf, "-frames:v", String(maxFrames));
  if (ext === "jpg") ffArgs.push("-q:v", "3");
  ffArgs.push(pattern);

  const res = await runProcess(ffmpegExe, ffArgs, { cwd: sessionDir, timeoutMs: 180_000 });
  if (res.code !== 0) {
    throw new ZalvryxError(
      ErrorCode.EXECUTION_ERROR,
      `FFmpeg falló al extraer fotogramas: ${redactString(res.stderr.slice(-600))}`
    );
  }

  const files = fs
    .readdirSync(framesDir)
    .filter((f) => f.startsWith("frame_") && f.endsWith(`.${ext}`))
    .sort();

  const frames = files.map((filename, idx) => {
    const fullPath = path.join(framesDir, filename);
    const st = fs.statSync(fullPath);
    const timestampSec = Number((winStart + idx / effectiveFps).toFixed(3));
    return {
      frame_index: idx + 1,
      timestamp_sec: timestampSec,
      filename,
      path: fullPath,
      size_bytes: st.size,
      mime_type: ext === "png" ? "image/png" : "image/jpeg",
    };
  });

  return {
    frames,
    effective_fps: Number(effectiveFps.toFixed(4)),
    window_start_sec: winStart,
    window_end_sec: Number(winEnd.toFixed(3)),
  };
}

function getDirStats(dirPath) {
  let totalBytes = 0;
  let fileCount = 0;
  if (!fs.existsSync(dirPath)) return { totalBytes, fileCount };
  const stack = [dirPath];
  while (stack.length) {
    const cur = stack.pop();
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        fileCount++;
        totalBytes += fs.statSync(full).size;
      }
    }
  }
  return { totalBytes, fileCount };
}

function readManifest(sessionDir) {
  const mPath = path.join(sessionDir, "manifest.json");
  if (!fs.existsSync(mPath)) {
    throw new ZalvryxError(
      ErrorCode.NOT_FOUND,
      `No existe el manifiesto de la sesión '${path.basename(sessionDir)}'.`
    );
  }
  return JSON.parse(fs.readFileSync(mPath, "utf8"));
}

async function handleStatus() {
  const binaries = await resolveMediaBinaries();
  let pytubefixVersion = null;
  if (binaries.python) {
    const res = await runProcess(
      binaries.python,
      ["-c", "import pytubefix; print(pytubefix.__version__)"],
      { timeoutMs: 8_000 }
    ).catch(() => null);
    if (res && res.code === 0) pytubefixVersion = res.stdout.trim();
  }
  const root = getVideoSessionsRoot();
  const stats = getDirStats(root);
  const sessionDirs = fs.existsSync(root)
    ? fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).length
    : 0;

  return {
    tools: {
      ffmpeg: binaries.ffmpeg,
      ffprobe: binaries.ffprobe,
      python: binaries.python,
      pytubefix_version: pytubefixVersion,
      ytdlp: binaries.ytdlp,
    },
    sessions_root: root,
    active_sessions: sessionDirs,
    total_bytes: stats.totalBytes,
    total_mb: Number((stats.totalBytes / (1024 * 1024)).toFixed(2)),
  };
}

async function handlePrepare(args) {
  if (!args.url && !args.video_path && !args.inspection_id) {
    throw new ZalvryxError(
      ErrorCode.INVALID_ARGUMENT,
      "Proporciona 'url', 'video_path' o un 'inspection_id' existente para extraer fotogramas."
    );
  }

  const binaries = await resolveMediaBinaries();
  const sessionId = args.inspection_id || generateSessionId();
  const sessionDir = resolveSessionDir(sessionId);
  fs.mkdirSync(sessionDir, { recursive: true });

  let videoPath = null;
  let videoOwned = false;
  let downloadInfo = null;
  let source = null;

  if (args.url) {
    downloadInfo = await downloadVideoToSession({
      url: args.url,
      sessionDir,
      maxHeight: args.max_height,
      binaries,
    });
    videoPath = downloadInfo.path;
    videoOwned = true;
    source = args.url;
  } else if (args.video_path) {
    videoPath = validateSafePath(args.video_path, { mustExist: true });
    videoOwned = false;
    source = videoPath;
  } else {
    const prev = readManifest(sessionDir);
    if (!prev.video_path || !fs.existsSync(prev.video_path)) {
      throw new ZalvryxError(
        ErrorCode.NOT_FOUND,
        `La sesión '${sessionId}' ya no tiene el archivo de video original para re-extraer fotogramas.`
      );
    }
    videoPath = prev.video_path;
    videoOwned = Boolean(prev.video_owned);
    source = prev.source;
  }

  const metadata = await probeVideo(videoPath, binaries.ffprobe);
  const extracted = await extractFramesFromVideo({
    videoPath,
    sessionDir,
    startSec: args.start_sec,
    endSec: args.end_sec,
    fps: args.fps,
    maxFrames: args.max_frames,
    format: args.format,
    maxWidth: args.max_width,
    ffmpegExe: binaries.ffmpeg,
    metadata,
  });

  let videoDeleted = false;
  if (videoOwned && args.keep_video === false && fs.existsSync(videoPath)) {
    fs.unlinkSync(videoPath);
    videoDeleted = true;
  }

  const manifest = {
    inspection_id: sessionId,
    created_at: new Date().toISOString(),
    source,
    title: downloadInfo?.title ?? path.basename(videoPath),
    download_method: downloadInfo?.method ?? "local_file",
    video_path: videoDeleted ? null : videoPath,
    video_owned: videoOwned,
    video_deleted: videoDeleted,
    metadata,
    extraction: {
      effective_fps: extracted.effective_fps,
      window_start_sec: extracted.window_start_sec,
      window_end_sec: extracted.window_end_sec,
      format: args.format,
      max_width: args.max_width,
      total_frames: extracted.frames.length,
    },
    frames: extracted.frames,
  };

  fs.writeFileSync(path.join(sessionDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  const stats = getDirStats(sessionDir);
  const previewLimit = args.include_images ? Math.min(args.limit, extracted.frames.length) : 0;
  const previewFrames = extracted.frames.slice(0, previewLimit);

  const out = {
    inspection_id: sessionId,
    session_dir: sessionDir,
    title: manifest.title,
    download_method: manifest.download_method,
    video_deleted: videoDeleted,
    metadata,
    extraction: manifest.extraction,
    session_size_mb: Number((stats.totalBytes / (1024 * 1024)).toFixed(2)),
    frames: extracted.frames.map(({ frame_index, timestamp_sec, filename, path: fPath, size_bytes }) => ({
      frame_index,
      timestamp_sec,
      filename,
      path: fPath,
      size_bytes,
    })),
    next_step:
      "Usa action='view_frames' con este inspection_id para ver fotograma por fotograma, y action='cleanup' al terminar para liberar memoria/disco.",
  };

  if (previewFrames.length > 0) {
    out._mcp_images = previewFrames.map((f) => ({ path: f.path, mimeType: f.mime_type }));
  }

  return out;
}

async function handleViewFrames(args) {
  if (!args.inspection_id) {
    throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, "Se requiere 'inspection_id' para ver fotogramas.");
  }
  const sessionDir = resolveSessionDir(args.inspection_id);
  const manifest = readManifest(sessionDir);
  const allFrames = manifest.frames || [];

  let selected;
  if (args.frame_indices && args.frame_indices.length > 0) {
    const wanted = new Set(args.frame_indices);
    selected = allFrames.filter((f) => wanted.has(f.frame_index)).slice(0, 12);
  } else {
    selected = allFrames.slice(args.offset, args.offset + args.limit);
  }

  const existing = selected.filter((f) => fs.existsSync(f.path));
  const nextOffset = args.offset + existing.length;

  const out = {
    inspection_id: args.inspection_id,
    total_frames: allFrames.length,
    returned_count: existing.length,
    offset: args.offset,
    has_more: !args.frame_indices && nextOffset < allFrames.length,
    next_offset: !args.frame_indices && nextOffset < allFrames.length ? nextOffset : null,
    frames: existing.map(({ frame_index, timestamp_sec, filename, path: fPath, size_bytes }) => ({
      frame_index,
      timestamp_sec,
      filename,
      path: fPath,
      size_bytes,
    })),
  };

  if (args.include_images && existing.length > 0) {
    out._mcp_images = existing.map((f) => ({ path: f.path, mimeType: f.mime_type }));
  }
  return out;
}

async function handleListSessions() {
  const root = getVideoSessionsRoot();
  if (!fs.existsSync(root)) {
    return { sessions_root: root, sessions: [], total_bytes: 0, total_mb: 0 };
  }
  const entries = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  let grandTotal = 0;
  const sessions = entries.map((d) => {
    const sDir = path.join(root, d.name);
    const stats = getDirStats(sDir);
    grandTotal += stats.totalBytes;
    const mPath = path.join(sDir, "manifest.json");
    let manifest = null;
    if (fs.existsSync(mPath)) {
      try {
        manifest = JSON.parse(fs.readFileSync(mPath, "utf8"));
      } catch {}
    }
    return {
      inspection_id: d.name,
      created_at: manifest?.created_at ?? null,
      title: manifest?.title ?? null,
      frame_count: manifest?.frames?.length ?? 0,
      has_video: Boolean(manifest?.video_path && fs.existsSync(manifest.video_path)),
      total_bytes: stats.totalBytes,
      total_mb: Number((stats.totalBytes / (1024 * 1024)).toFixed(2)),
    };
  });

  return {
    sessions_root: root,
    sessions,
    total_bytes: grandTotal,
    total_mb: Number((grandTotal / (1024 * 1024)).toFixed(2)),
  };
}

async function handleCleanup(args) {
  const root = getVideoSessionsRoot();
  if (!fs.existsSync(root)) {
    return { deleted_sessions: [], freed_bytes: 0, freed_mb: 0 };
  }

  const deleted = [];
  let freedBytes = 0;

  if (args.all) {
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const sDir = resolveSessionDir(d.name);
      const { totalBytes } = getDirStats(sDir);
      fs.rmSync(sDir, { recursive: true, force: true });
      deleted.push(d.name);
      freedBytes += totalBytes;
    }
  } else if (args.older_than_minutes !== undefined) {
    const cutoff = Date.now() - args.older_than_minutes * 60_000;
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const sDir = resolveSessionDir(d.name);
      const st = fs.statSync(sDir);
      if (st.mtimeMs <= cutoff) {
        const { totalBytes } = getDirStats(sDir);
        fs.rmSync(sDir, { recursive: true, force: true });
        deleted.push(d.name);
        freedBytes += totalBytes;
      }
    }
  } else if (args.inspection_id) {
    const sDir = resolveSessionDir(args.inspection_id);
    if (!fs.existsSync(sDir)) {
      throw new ZalvryxError(ErrorCode.NOT_FOUND, `La sesión '${args.inspection_id}' no existe.`);
    }
    const { totalBytes } = getDirStats(sDir);
    fs.rmSync(sDir, { recursive: true, force: true });
    deleted.push(args.inspection_id);
    freedBytes += totalBytes;
  } else {
    throw new ZalvryxError(
      ErrorCode.INVALID_ARGUMENT,
      "Indica 'inspection_id', 'all: true' o 'older_than_minutes' para limpiar."
    );
  }

  return {
    deleted_sessions: deleted,
    freed_bytes: freedBytes,
    freed_mb: Number((freedBytes / (1024 * 1024)).toFixed(2)),
  };
}

export function registerVideoInspector(dom) {
  dom.register({
    name: "video_inspector",
    description:
      "Descarga videos temporales (YouTube/URL directa) o abre un video local, los divide en imágenes fotograma por fotograma con FFmpeg, permite verlos paginados como imágenes en la IA y elimina la sesión temporal al terminar para no ocupar memoria/disco.",
    risk: RiskLevel.WRITE,
    timeoutSec: 300,
    rateLimitPerMin: 40,
    inputSchema: z
      .object({
        action: z.enum(["status", "prepare", "view_frames", "list_sessions", "cleanup"]).default("status"),
        inspection_id: z.string().min(1).optional(),
        url: z.string().url().optional(),
        video_path: z.string().min(1).optional(),
        max_height: z.number().int().min(144).max(2160).default(720),
        start_sec: z.number().min(0).optional(),
        end_sec: z.number().min(0).optional(),
        fps: z.number().min(0.05).max(30).optional(),
        max_frames: z.number().int().min(1).max(200).default(24),
        format: z.enum(["jpg", "png"]).default("jpg"),
        max_width: z.number().int().min(160).max(1920).default(960),
        keep_video: z.boolean().default(true),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(12).default(6),
        frame_indices: z.array(z.number().int().min(1)).max(12).optional(),
        include_images: z.boolean().default(true),
        all: z.boolean().default(false),
        older_than_minutes: z.number().min(0).optional(),
      })
      .strict(),
    handler: async (args) => {
      switch (args.action) {
        case "status":
          return await handleStatus();
        case "prepare":
          return await handlePrepare(args);
        case "view_frames":
          return await handleViewFrames(args);
        case "list_sessions":
          return await handleListSessions();
        case "cleanup":
          return await handleCleanup(args);
        default:
          throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, `Acción desconocida: ${args.action}`);
      }
    },
  });
}
