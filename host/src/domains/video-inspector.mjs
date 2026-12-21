/** Video Inspector subtool for Creative domain: download videos, split into frames, view frame-by-frame, and clean up. */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZulvakoError } from "../contracts.mjs";
import { redactString, validateOutboundUrl, validateSafePath } from "../security/index.mjs";
import {
  downloadDirectUrl,
  downloadWithPytubefix,
  downloadWithYtdlp,
  generateSessionId,
  getVideoSessionsRoot,
  isYoutubeUrl,
  probeVideo,
  resolveMediaBinaries,
  resolveSessionDir,
  runProcess,
} from "./video/inspector-helpers.mjs";

export { getVideoSessionsRoot };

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
      throw new ZulvakoError(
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
      throw new ZulvakoError(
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
    throw new ZulvakoError(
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
    throw new ZulvakoError(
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
    throw new ZulvakoError(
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
    throw new ZulvakoError(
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
      throw new ZulvakoError(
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
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "Se requiere 'inspection_id' para ver fotogramas.");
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
      throw new ZulvakoError(ErrorCode.NOT_FOUND, `La sesión '${args.inspection_id}' no existe.`);
    }
    const { totalBytes } = getDirStats(sDir);
    fs.rmSync(sDir, { recursive: true, force: true });
    deleted.push(args.inspection_id);
    freedBytes += totalBytes;
  } else {
    throw new ZulvakoError(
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
          throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `Acción desconocida: ${args.action}`);
      }
    },
  });
}
