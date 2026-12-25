/**
 * ZULVAKO STUDIO — $0 FFMPEG / FFPROBE / FILMORA MEDIA UTILITIES
 * Shared helpers for programmatic TikTok video editing, probing, and ASS subtitle generation.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn, spawnSync } from "node:child_process";

function resolveBinary(name) {
  const cmd = process.platform === "win32" ? "where.exe" : "which";
  try {
    const r = spawnSync(cmd, [name], { encoding: "utf8", windowsHide: true, timeout: 4000 });
    if (r.status === 0 && r.stdout) {
      const first = r.stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find(Boolean);
      if (first) return first;
    }
  } catch {}
  return null;
}

export function assertSafeMediaArgPath(rawPath, label = "mediaPath") {
  const s = String(rawPath ?? "").trim();
  if (!s || s.includes("\0")) {
    throw new Error(`Ruta inválida en ${label}: vacía o con byte nulo.`);
  }
  if (s.startsWith("-")) {
    throw new Error(`[CWE-88] Ruta rechazada en ${label} por iniciar con '-' (posible inyección de flag FFmpeg): '${s}'.`);
  }
  return s;
}

export function checkFfmpegHealth() {
  const bins = findFfmpegBinaries();
  const res = { ok: false, ffmpeg: bins.ffmpeg, ffprobe: bins.ffprobe, version: null };
  if (!bins.ffmpeg) return res;
  try {
    const out = spawnSync(bins.ffmpeg, ["-version"], { encoding: "utf8", windowsHide: true, timeout: 4000 });
    res.ok = out.status === 0;
    res.version = String(out.stdout || "").split(/\r?\n/)[0]?.trim() || null;
  } catch {}
  return res;
}

export function findFfmpegBinaries() {
  return {
    ffmpeg: process.env.FFMPEG_PATH || resolveBinary("ffmpeg"),
    ffprobe: process.env.FFPROBE_PATH || resolveBinary("ffprobe"),
  };
}

export function detectFilmora() {
  if (process.platform !== "win32") {
    const macApp = "/Applications/Wondershare Filmora.app";
    return fs.existsSync(macApp) ? { installed: true, path: macApp } : { installed: false, path: null };
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const candidates = [
    "C:\\Program Files\\Wondershare\\Wondershare Filmora\\Wondershare Filmora.exe",
    "C:\\Program Files\\Wondershare\\Filmora\\Wondershare Filmora.exe",
    "C:\\Program Files (x86)\\Wondershare\\Wondershare Filmora\\Wondershare Filmora.exe",
    path.join(localAppData, "Wondershare", "Wondershare Filmora", "Wondershare Filmora.exe"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return { installed: true, path: p };
  }
  return { installed: false, path: null };
}

export function execBinary(bin, args, timeoutMs = 300_000, options = {}) {
  return new Promise((resolve) => {
    const isWinCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(String(bin || ""));
    const execOpts = {
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 32 * 1024 * 1024,
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(options.env ? { env: options.env } : {}),
      ...(isWinCmd || options.shell ? { shell: true } : {}),
    };
    const child = execFile(bin, args, execOpts, (err, stdout, stderr) => {
      if (options.signal && onAbort) {
        options.signal.removeEventListener("abort", onAbort);
      }
      if (err) {
        resolve({
          ok: false,
          aborted: Boolean(options.signal?.aborted),
          code: err.code ?? 1,
          stdout: stdout || "",
          stderr: options.signal?.aborted ? "Aborted by signal" : (stderr || err.message),
        });
      } else {
        resolve({ ok: true, code: 0, stdout: stdout || "", stderr: stderr || "" });
      }
    });
    const onAbort = () => {
      try {
        if (process.platform === "win32" && child.pid) {
          spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
        } else {
          child.kill("SIGKILL");
        }
      } catch {}
    };
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export async function probeMedia(filePath) {
  const { ffprobe } = findFfmpegBinaries();
  if (!ffprobe) return { ok: false, error: "ffprobe no encontrado en PATH." };
  if (!fs.existsSync(filePath)) return { ok: false, error: `Archivo no encontrado: ${filePath}` };

  const res = await execBinary(
    ffprobe,
    ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", path.resolve(filePath)],
    20_000
  );
  if (!res.ok) return { ok: false, error: res.stderr };

  try {
    const data = JSON.parse(res.stdout);
    const streams = data.streams || [];
    const video = streams.find((s) => s.codec_type === "video") || null;
    const audio = streams.find((s) => s.codec_type === "audio") || null;
    const duration = Number(data.format?.duration || video?.duration || audio?.duration || 0);
    return {
      ok: true,
      duration,
      hasVideo: Boolean(video),
      hasAudio: Boolean(audio),
      width: video ? Number(video.width) : null,
      height: video ? Number(video.height) : null,
      format: data.format?.format_name || null,
    };
  } catch (err) {
    return { ok: false, error: `Error parseando salida de ffprobe: ${err.message}` };
  }
}

export function escapeFfmpegFilterPath(filePath) {
  return path.resolve(filePath).replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

function formatAssTime(sec) {
  const total = Math.max(0, Number(sec) || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const cs = Math.round((total - Math.floor(total)) * 100);
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${h}:${pad2(m)}:${pad2(s)}.${pad2(cs >= 100 ? 99 : cs)}`;
}

function wrapSubtitleText(text, maxChars = 26) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  const lines = [];
  let cur = "";
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += " " + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.join("\\N");
}

function parseSrtTimeToSec(srtTime) {
  const m = String(srtTime || "").trim().match(/^(\d{2}):(\d{2}):(\d{2})[,.](\d{3})$/);
  if (!m) return 0;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

export function parseSrtContent(srtText) {
  const blocks = String(srtText || "").replace(/^\uFEFF/, "").trim().split(/\r?\n\r?\n+/);
  const entries = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const timeIdx = lines[0].includes("-->") ? 0 : 1;
    const timeLine = lines[timeIdx] || "";
    const parts = timeLine.split("-->");
    if (parts.length !== 2) continue;
    const start = parseSrtTimeToSec(parts[0]);
    const end = parseSrtTimeToSec(parts[1]);
    const text = lines.slice(timeIdx + 1).join(" ").trim();
    if (text) entries.push({ start, end, text });
  }
  return entries;
}

export function buildTikTokAssContent(entries, options = {}) {
  const width = Number(options.width || 1080);
  const height = Number(options.height || 1920);
  const fontName = options.fontName || "Arial";
  const fontSize = Number(options.fontSize || 58);
  const maxChars = Number(options.maxCharsPerLine || 26);
  const position = String(options.position || "lower").toLowerCase();
  const backgroundBox = Boolean(options.backgroundBox);

  // Alignment: 2 = bottom-center, 8 = top-center, 5 = middle-center
  const alignment = position === "upper" ? 8 : position === "center" ? 5 : 2;
  const marginV = position === "upper" ? 260 : position === "center" ? 40 : 340;

  // backgroundBox=false (default): clean borderless white text with crisp black outline & subtle drop shadow (BorderStyle=1, Outline=4, Shadow=2)
  // backgroundBox=true: dark semi-transparent pill box (BorderStyle=3)
  const styleLine = backgroundBox
    ? `Style: TikTokPill,${fontName},${fontSize},&H00FFFFFF,&H000000FF,&H88000000,&H88000000,-1,0,0,0,100,100,0,0,3,14,0,${alignment},60,60,${marginV},1`
    : `Style: TikTokPill,${fontName},${fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,${alignment},60,60,${marginV},1`;

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    styleLine,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events = entries.map((e) => {
    const safeText = escapeAssWord(e.text);
    const wrapped = wrapSubtitleText(safeText, maxChars);
    return `Dialogue: 0,${formatAssTime(e.start)},${formatAssTime(e.end)},TikTokPill,,0,0,0,,${wrapped}`;
  });

  return header.concat(events).join("\n") + "\n";
}

function normalizeAssColor(color, fallback = "&H00FFE066&") {
  if (!color || typeof color !== "string") return fallback;
  const trimmed = color.trim();
  if (/^&H[0-9A-Fa-f]{6,8}&?$/.test(trimmed)) {
    return trimmed.endsWith("&") ? trimmed : `${trimmed}&`;
  }
  const hex = trimmed.match(/^#([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})$/);
  if (hex) {
    const [, r, g, b] = hex;
    return `&H00${b}${g}${r}&`.toUpperCase();
  }
  return fallback;
}

function escapeAssWord(word) {
  return String(word || "")
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "\\{")
    .replace(/\}/g, "\\}")
    .trim();
}

export function splitEntriesToWords(entries) {
  const words = [];
  for (const item of entries || []) {
    if (!item) continue;
    const rawText = String(item.word ?? item.text ?? "").trim();
    if (!rawText) continue;
    const start = Math.max(0, Number(item.start ?? item.startSec ?? 0));
    const end = Math.max(start + 0.05, Number(item.end ?? item.endSec ?? start + 0.35));
    const tokens = rawText.split(/\s+/).filter(Boolean);
    if (tokens.length <= 1) {
      words.push({
        word: rawText,
        start,
        end,
        speaker: item.speaker || null,
        emotion: item.emotion || null,
      });
    } else {
      const weights = tokens.map((t) => Math.max(1, t.replace(/[^a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ]/g, "").length));
      const totalW = weights.reduce((a, b) => a + b, 0);
      const dur = end - start;
      let cursor = start;
      for (let i = 0; i < tokens.length; i++) {
        const wDur = (weights[i] / totalW) * dur;
        const wStart = Number(cursor.toFixed(3));
        cursor += wDur;
        const wEnd = Number((i === tokens.length - 1 ? end : cursor).toFixed(3));
        words.push({
          word: tokens[i],
          start: wStart,
          end: Math.max(wStart + 0.04, wEnd),
          speaker: item.speaker || null,
          emotion: item.emotion || null,
        });
      }
    }
  }
  return words;
}

function chunkWordEntries(wordEntries, wordsPerChunk = 3) {
  const maxPerChunk = Math.max(1, Math.min(6, Math.round(Number(wordsPerChunk) || 3)));
  // First split into contiguous runs separated by pauses (>0.45s) or sentence-ending punctuation
  const runs = [];
  let curRun = [];
  for (let i = 0; i < wordEntries.length; i++) {
    const w = wordEntries[i];
    if (curRun.length > 0) {
      const prev = curRun[curRun.length - 1];
      const gap = w.start - prev.end;
      const prevSentenceEnd = /[.!?…]["”»)]*$/.test(prev.word);
      const speakerChanged = prev.speaker && w.speaker && prev.speaker !== w.speaker;
      if (gap > 0.45 || prevSentenceEnd || speakerChanged) {
        runs.push(curRun);
        curRun = [];
      }
    }
    curRun.push(w);
  }
  if (curRun.length > 0) runs.push(curRun);

  // Split each run into punchy 2-4 word bursts avoiding 1-word orphans when possible
  const chunks = [];
  for (const run of runs) {
    let idx = 0;
    while (idx < run.length) {
      const remaining = run.length - idx;
      let take = Math.min(maxPerChunk, remaining);
      if (maxPerChunk === 3 && remaining === 4) {
        take = 2;
      } else if (maxPerChunk >= 3 && remaining === maxPerChunk + 1) {
        take = maxPerChunk - 1;
      }
      chunks.push(run.slice(idx, idx + take));
      idx += take;
    }
  }
  return chunks;
}

export function buildDynamicHighlightAssContent(wordEntries, options = {}) {
  const width = Number(options.width || 1080);
  const height = Number(options.height || 1920);
  const fontName = options.fontName || "Arial";
  const fontSize = Number(options.fontSize || 64);
  const wordsPerChunk = Number(options.wordsPerChunk || 3);
  const position = String(options.position || "lower").toLowerCase();
  const backgroundBox = Boolean(options.backgroundBox);
  const popAnimation = options.popAnimation !== false;

  const highlightColor = normalizeAssColor(options.highlightColor, "&H00FFE066&");
  const inactiveColor = normalizeAssColor(options.inactiveColor || options.baseColor, "&H00FFFFFF&");

  // Alignment: 2 = bottom-center, 8 = top-center, 5 = middle-center
  const alignment = position === "upper" ? 8 : position === "center" ? 5 : 2;
  const defaultMarginV =
    position === "upper"
      ? Math.round(height * 0.135)
      : position === "center"
        ? 40
        : Math.round(height * 0.225);
  const marginV = options.marginV !== undefined ? Number(options.marginV) : defaultMarginV;

  // Borderless clean style by default (BorderStyle=1, Outline=4, Shadow=2). Never a dark box unless explicitly requested.
  const styleLine = backgroundBox
    ? `Style: TikTokDynamic,${fontName},${fontSize},&H00FFFFFF,&H000000FF,&H88000000,&H88000000,-1,0,0,0,100,100,0,0,3,14,0,${alignment},60,60,${marginV},1`
    : `Style: TikTokDynamic,${fontName},${fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,4,2,${alignment},60,60,${marginV},1`;

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${width}`,
    `PlayResY: ${height}`,
    "ScaledBorderAndShadow: yes",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    styleLine,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const normalizedWords = splitEntriesToWords(wordEntries);
  const chunks = chunkWordEntries(normalizedWords, wordsPerChunk);
  const events = [];

  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const cur = chunk[i];
      const next = i < chunk.length - 1 ? chunk[i + 1] : null;
      const evStart = Math.max(0, cur.start);
      let evEnd = Math.max(evStart + 0.05, cur.end);
      if (next && next.start > evStart && next.start - evEnd < 0.25 && next.start > evEnd) {
        evEnd = next.start;
      }

      const popPrefix = popAnimation && i === 0 ? "{\\fscx92\\fscy92\\t(0,85,\\fscx100\\fscy100)}" : "";
      const renderedWords = chunk.map((w, idx) => {
        const clean = escapeAssWord(w.word);
        if (idx === i) {
          return `{\\c${highlightColor}}${clean}{\\c${inactiveColor}}`;
        }
        return clean;
      });

      events.push(
        `Dialogue: 0,${formatAssTime(evStart)},${formatAssTime(evEnd)},TikTokDynamic,,0,0,0,,${popPrefix}${renderedWords.join(" ")}`
      );
    }
  }

  return header.concat(events).join("\n") + "\n";
}

export const SFX_PRESETS = Object.freeze(["click", "pop", "whoosh", "breath", "thud", "typing"]);

export function buildSfxPresetFilter(preset, outLabel) {
  const name = String(preset || "").trim().toLowerCase();
  switch (name) {
    case "click":
      return `aevalsrc=exprs=sin(2*PI*1900*t)*exp(-90*t)+0.4*sin(2*PI*4200*t)*exp(-140*t):d=0.055:s=44100,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${outLabel}`;
    case "pop":
      return `aevalsrc=exprs=sin(2*PI*(320+4200*t)*t)*exp(-30*t):d=0.095:s=44100,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${outLabel}`;
    case "whoosh":
      return `anoisesrc=color=pink:duration=0.34:sample_rate=44100,bandpass=f=750:w=550,afade=t=in:st=0:d=0.11,afade=t=out:st=0.15:d=0.19,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${outLabel}`;
    case "breath":
      return `anoisesrc=color=pink:duration=0.38:sample_rate=44100,bandpass=f=1200:w=700,afade=t=in:st=0:d=0.12,afade=t=out:st=0.16:d=0.22,volume=0.45,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${outLabel}`;
    case "thud":
      return `aevalsrc=exprs=sin(2*PI*(55+95*exp(-18*t))*t)*exp(-14*t):d=0.24:s=44100,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${outLabel}`;
    case "typing": {
      // Realistic rapid burst of 7 tactile mechanical keyboard keystrokes (thock body + crisp FM switch click)
      const strokes = [
        { t: 0.0, thock: 520, click: 3100, amp: 0.92 },
        { t: 0.085, thock: 580, click: 3450, amp: 0.85 },
        { t: 0.165, thock: 495, click: 2950, amp: 0.95 },
        { t: 0.265, thock: 550, click: 3300, amp: 0.88 },
        { t: 0.35, thock: 510, click: 3150, amp: 0.9 },
        { t: 0.455, thock: 595, click: 3580, amp: 0.84 },
        { t: 0.555, thock: 435, click: 2650, amp: 1.0 },
      ];
      const expr = strokes
        .map(
          ({ t, thock, click, amp }) =>
            `gte(t,${t})*${amp}*(0.52*sin(2*PI*${thock}*(t-${t}))*exp(-92*(t-${t}))+0.48*sin(2*PI*${click}*(t-${t})+3.1*sin(2*PI*870*(t-${t})))*exp(-210*(t-${t})))`
        )
        .join("+");
      return `aevalsrc=exprs='${expr}':d=0.68:s=44100,highpass=f=210,lowpass=f=6800,aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${outLabel}`;
    }
    default:
      return null;
  }
}

export async function mixSfxEventsWithFfmpeg({ inputPath, outputPath, events, audioChannels = 2 }) {
  const { ffmpeg } = findFfmpegBinaries();
  if (!ffmpeg) return { ok: false, error: "ffmpeg no encontrado en PATH." };
  if (!inputPath || !fs.existsSync(inputPath)) {
    return { ok: false, error: `Archivo base no encontrado: ${inputPath}` };
  }
  if (!outputPath) return { ok: false, error: "Se requiere 'outputPath'." };
  if (!Array.isArray(events) || events.length === 0) {
    return { ok: false, error: "Se requiere un array 'events' con al menos 1 efecto SFX." };
  }

  const resolvedIn = path.resolve(inputPath);
  const resolvedOut = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

  const inProbe = await probeMedia(resolvedIn);
  if (!inProbe.ok) return { ok: false, error: `Error analizando entrada: ${inProbe.error}` };

  const ffArgs = ["-y", "-i", resolvedIn];
  const filters = [];
  const mixLabels = [];

  if (inProbe.hasAudio) {
    filters.push("[0:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[base_a]");
    mixLabels.push("[base_a]");
  } else {
    const baseDur = Math.max(0.5, inProbe.duration || 3);
    filters.push(`anullsrc=channel_layout=stereo:sample_rate=44100:duration=${baseDur.toFixed(3)}[base_a]`);
    mixLabels.push("[base_a]");
  }

  const applied = [];
  let nextInputIdx = 1;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev || typeof ev !== "object") continue;
    const rawStart = Number(ev.startSec ?? ev.start ?? 0);
    const startSec = Number.isFinite(rawStart) ? Math.max(0, rawStart) : 0;
    const delayMs = Math.round(startSec * 1000);
    const rawVol = Number(ev.volume ?? 0.65);
    const vol = Number.isFinite(rawVol) ? Math.max(0, Math.min(4, rawVol)) : 0.65;
    const rawLbl = `[sfx_raw_${i}]`;
    const outLbl = `[sfx_ev_${i}]`;

    if (ev.path) {
      const sp = path.resolve(ev.path);
      if (!fs.existsSync(sp)) return { ok: false, error: `Archivo SFX no encontrado: ${sp}` };
      const idx = nextInputIdx++;
      ffArgs.push("-i", sp);
      filters.push(
        `[${idx}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,volume=${vol},adelay=${delayMs}|${delayMs}${outLbl}`
      );
      mixLabels.push(outLbl);
      applied.push({ type: "file", path: sp, startSec, volume: vol });
    } else if (ev.preset) {
      const presetFilter = buildSfxPresetFilter(ev.preset, rawLbl);
      if (!presetFilter) {
        return {
          ok: false,
          error: `Preset SFX desconocido: '${ev.preset}'. Soportados: ${SFX_PRESETS.join(", ")}`,
        };
      }
      filters.push(presetFilter);
      filters.push(`${rawLbl}volume=${vol},adelay=${delayMs}|${delayMs}${outLbl}`);
      mixLabels.push(outLbl);
      applied.push({ type: "preset", preset: String(ev.preset).toLowerCase(), startSec, volume: vol });
    } else {
      return { ok: false, error: `Evento SFX #${i + 1} requiere 'preset' o 'path'.` };
    }
  }

  if (applied.length === 0) {
    return { ok: false, error: "Ningún evento SFX válido encontrado en 'events'." };
  }

  const durMode = inProbe.hasVideo ? "first" : "longest";
  filters.push(`${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=${durMode}:dropout_transition=0:normalize=0[aout]`);

  ffArgs.push("-filter_complex", filters.join(";"));

  const outExt = path.extname(resolvedOut).toLowerCase();
  if (inProbe.hasVideo) {
    ffArgs.push(
      "-map",
      "0:v",
      "-map",
      "[aout]",
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      resolvedOut
    );
  } else if (outExt === ".wav") {
    ffArgs.push("-map", "[aout]", "-ar", "44100", "-ac", String(audioChannels), "-c:a", "pcm_s16le", resolvedOut);
  } else if (outExt === ".mp3") {
    ffArgs.push("-map", "[aout]", "-c:a", "libmp3lame", "-b:a", "192k", resolvedOut);
  } else {
    ffArgs.push("-map", "[aout]", "-c:a", "aac", "-b:a", "192k", resolvedOut);
  }

  const res = await execBinary(ffmpeg, ffArgs, 300_000);
  if (!res.ok) return { ok: false, error: res.stderr };

  const outProbe = await probeMedia(resolvedOut);
  return {
    ok: true,
    outputPath: resolvedOut,
    hasVideo: inProbe.hasVideo,
    eventsApplied: applied.length,
    events: applied,
    durationSec: outProbe.ok ? outProbe.duration : null,
  };
}

export function launchProcessDetached(exePath, args = []) {
  const child = spawn(exePath, args, { detached: true, stdio: "ignore", windowsHide: false });
  child.unref();
  return { ok: true, pid: child.pid, executable: exePath, args };
}
