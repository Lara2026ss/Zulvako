import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ErrorCode, ZalvryxError } from "../../contracts.mjs";
import { buildSandboxedEnv, redactString } from "../../security/index.mjs";

export const MAX_DIRECT_DOWNLOAD_BYTES = 512 * 1024 * 1024;
const SESSION_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function getVideoSessionsRoot() {
  if (process.env.ZALVRYX_VIDEO_SESSIONS_DIR) {
    return path.resolve(process.env.ZALVRYX_VIDEO_SESSIONS_DIR);
  }
  const base = process.env.LOCALAPPDATA || os.tmpdir();
  return path.resolve(path.join(base, "ZalvryxHost", "video_sessions"));
}

export function resolveSessionDir(inspectionId) {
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

export function generateSessionId() {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(3).toString("hex");
  return `vid_${stamp}_${rand}`;
}

export function isYoutubeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    return h === "youtu.be" || h === "youtube.com" || h.endsWith(".youtube.com");
  } catch {
    return false;
  }
}

export function runProcess(exe, args, { cwd = process.cwd(), timeoutMs = 120_000, extraEnv = {} } = {}) {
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
    timer.unref?.();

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

export async function resolveMediaBinaries() {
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

export async function probeVideo(videoPath, ffprobeExe) {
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

export async function downloadWithPytubefix({ url, sessionDir, maxHeight, pythonExe, ffmpegExe }) {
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

export async function downloadWithYtdlp({ url, sessionDir, maxHeight, ytdlpExe }) {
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

export async function downloadDirectUrl({ url, sessionDir }) {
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
