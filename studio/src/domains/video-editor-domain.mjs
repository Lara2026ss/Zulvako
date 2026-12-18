/**
 * ZALVRYX VIDEO EDITOR DOMAIN v5.0 — $0 PROGRAMMATIC VIDEO EDITOR
 * Uses installed FFmpeg/FFprobe for watermark-free 1080x1920 TikTok/Shorts editing,
 * plus optional Wondershare Filmora detection & launch.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildDynamicHighlightAssContent,
  buildTikTokAssContent,
  detectFilmora,
  escapeFfmpegFilterPath,
  execBinary,
  findFfmpegBinaries,
  parseSrtContent,
  probeMedia,
  splitEntriesToWords,
} from "../media/ffmpeg-utils.mjs";
import { createVideoPostOps } from "./video/editor-post-ops.mjs";

function ensureParentDir(filePath) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
}

export function registerVideoEditorDomain(kernel) {
  kernel.registerDomain({
    name: "VideoEditor",
    description:
      "Editor de video programático $0 sin marca de agua basado en FFmpeg/FFprobe (concatenación, subtítulos estilo TikTok, mezcla de audio con auto-ducking, overlays, zoom/Ken Burns) y detección opcional de Wondershare Filmora.",
    operations: {
      status: {
        description: "Verifica disponibilidad y rutas de ffmpeg, ffprobe y Wondershare Filmora (opcional).",
        local: async () => {
          const bins = findFfmpegBinaries();
          const filmora = detectFilmora();
          let ffmpegVersion = null;
          if (bins.ffmpeg) {
            const v = await execBinary(bins.ffmpeg, ["-version"], 5000);
            if (v.ok) ffmpegVersion = v.stdout.split(/\r?\n/)[0]?.trim() || null;
          }
          return {
            ok: Boolean(bins.ffmpeg && bins.ffprobe),
            ffmpeg: { available: Boolean(bins.ffmpeg), path: bins.ffmpeg, version: ffmpegVersion },
            ffprobe: { available: Boolean(bins.ffprobe), path: bins.ffprobe },
            filmora,
          };
        },
      },
      concat_clips: {
        description: "Concatena múltiples clips MP4 con cortes directos (cut) o transiciones crossfade, normalizando resolución y FPS.",
        params: {
          clips: "string[] (rutas MP4)",
          outputPath: "string",
          transition: "cut | crossfade (default cut)",
          transitionDuration: "number (segundos, default 0.35)",
          width: "number (default 1080)",
          height: "number (default 1920)",
          fps: "number (default 30)",
        },
        timeoutMs: 300_000,
        local: async ({ args }) => {
          const { ffmpeg } = findFfmpegBinaries();
          if (!ffmpeg) return { ok: false, error: "ffmpeg no encontrado en PATH." };

          const clips = Array.isArray(args.clips) ? args.clips.map((c) => path.resolve(c)) : [];
          if (clips.length === 0) return { ok: false, error: "Se requiere un array 'clips' con al menos 1 video." };
          for (const c of clips) {
            if (!fs.existsSync(c)) return { ok: false, error: `Clip no encontrado: ${c}` };
          }
          if (!args.outputPath) return { ok: false, error: "Se requiere 'outputPath'." };

          const outPath = path.resolve(args.outputPath);
          ensureParentDir(outPath);

          const width = Number(args.width || 1080);
          const height = Number(args.height || 1920);
          const fps = Number(args.fps || 30);
          const transition = String(args.transition || "cut").toLowerCase();
          const transDur = Math.max(0.05, Number(args.transitionDuration || 0.35));

          const probes = await Promise.all(clips.map((c) => probeMedia(c)));
          for (let i = 0; i < probes.length; i++) {
            if (!probes[i].ok) return { ok: false, error: `Error analizando clip ${clips[i]}: ${probes[i].error}` };
          }
          const anyHasAudio = probes.some((p) => p.hasAudio);

          const ffArgs = ["-y"];
          for (const c of clips) {
            ffArgs.push("-i", c);
          }

          const filterParts = [];
          for (let i = 0; i < clips.length; i++) {
            filterParts.push(
              `[${i}:v]scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,fps=${fps},setsar=1,format=yuv420p[v${i}]`
            );
            if (anyHasAudio) {
              if (probes[i].hasAudio) {
                filterParts.push(`[${i}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[a${i}]`);
              } else {
                const dur = Math.max(0.1, probes[i].duration || 1);
                filterParts.push(`anullsrc=channel_layout=stereo:sample_rate=44100:duration=${dur.toFixed(3)}[a${i}]`);
              }
            }
          }

          if (clips.length === 1) {
            ffArgs.push("-filter_complex", filterParts.join(";"), "-map", "[v0]");
            if (anyHasAudio) ffArgs.push("-map", "[a0]");
          } else if (transition === "crossfade") {
            let prevV = "[v0]";
            let prevA = "[a0]";
            let offset = Math.max(0.1, (probes[0].duration || 1) - transDur);
            for (let i = 1; i < clips.length; i++) {
              const outV = i === clips.length - 1 ? "[vout]" : `[vx${i}]`;
              filterParts.push(`${prevV}[v${i}]xfade=transition=fade:duration=${transDur}:offset=${offset.toFixed(3)}${outV}`);
              prevV = outV;
              if (anyHasAudio) {
                const outA = i === clips.length - 1 ? "[aout]" : `[ax${i}]`;
                filterParts.push(`${prevA}[a${i}]acrossfade=d=${transDur}${outA}`);
                prevA = outA;
              }
              offset += Math.max(0.1, (probes[i].duration || 1) - transDur);
            }
            ffArgs.push("-filter_complex", filterParts.join(";"), "-map", "[vout]");
            if (anyHasAudio) ffArgs.push("-map", "[aout]");
          } else {
            const concatInputs = clips
              .map((_, i) => (anyHasAudio ? `[v${i}][a${i}]` : `[v${i}]`))
              .join("");
            filterParts.push(`${concatInputs}concat=n=${clips.length}:v=1:a=${anyHasAudio ? 1 : 0}[vout]${anyHasAudio ? "[aout]" : ""}`);
            ffArgs.push("-filter_complex", filterParts.join(";"), "-map", "[vout]");
            if (anyHasAudio) ffArgs.push("-map", "[aout]");
          }

          ffArgs.push("-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p");
          if (anyHasAudio) ffArgs.push("-c:a", "aac", "-b:a", "192k");
          ffArgs.push("-movflags", "+faststart", outPath);

          const res = await execBinary(ffmpeg, ffArgs, 300_000);
          if (!res.ok) return { ok: false, error: res.stderr };
          const outProbe = await probeMedia(outPath);
          return { ok: true, outputPath: outPath, clipsCount: clips.length, transition, durationSec: outProbe.duration || null };
        },
      },
      burn_subtitles: {
        description: "Quema subtítulos estilo TikTok (por defecto texto blanco sin caja con borde negro nítido y sombra; opcionalmente caja pill oscura con backgroundBox=true) desde .ass, .srt o array de subtítulos.",
        params: {
          videoPath: "string",
          outputPath: "string",
          subtitlePath: "string (.ass o .srt opcional)",
          subtitles: "Array<{start, end, text}> (opcional)",
          position: "lower | upper | center (default lower)",
          fontName: "string (default Arial)",
          fontSize: "number (default 58)",
          maxCharsPerLine: "number (default 26)",
          backgroundBox: "boolean (default false — texto sin caja con borde negro y sombra; true = caja pill oscura)",
        },
        timeoutMs: 300_000,
        local: async ({ args }) => {
          const { ffmpeg } = findFfmpegBinaries();
          if (!ffmpeg) return { ok: false, error: "ffmpeg no encontrado en PATH." };
          if (!args.videoPath || !fs.existsSync(args.videoPath)) {
            return { ok: false, error: `Video no encontrado: ${args.videoPath}` };
          }
          if (!args.outputPath) return { ok: false, error: "Se requiere 'outputPath'." };

          const videoPath = path.resolve(args.videoPath);
          const outPath = path.resolve(args.outputPath);
          ensureParentDir(outPath);

          const vProbe = await probeMedia(videoPath);
          const width = vProbe.width || 1080;
          const height = vProbe.height || 1920;

          let assPath = null;
          let tempAss = null;

          if (args.subtitlePath) {
            const subSrc = path.resolve(args.subtitlePath);
            if (!fs.existsSync(subSrc)) return { ok: false, error: `Archivo de subtítulos no encontrado: ${subSrc}` };
            if (subSrc.toLowerCase().endsWith(".ass")) {
              assPath = subSrc;
            } else {
              const entries = parseSrtContent(fs.readFileSync(subSrc, "utf8"));
              tempAss = path.join(os.tmpdir(), `zalvryx_sub_${Date.now()}.ass`);
              fs.writeFileSync(tempAss, buildTikTokAssContent(entries, { ...args, width, height }), "utf8");
              assPath = tempAss;
            }
          } else if (Array.isArray(args.subtitles) && args.subtitles.length > 0) {
            tempAss = path.join(os.tmpdir(), `zalvryx_sub_${Date.now()}.ass`);
            fs.writeFileSync(tempAss, buildTikTokAssContent(args.subtitles, { ...args, width, height }), "utf8");
            assPath = tempAss;
          } else {
            return { ok: false, error: "Se requiere 'subtitlePath' (.ass/.srt) o un array 'subtitles'." };
          }

          try {
            const escapedAss = escapeFfmpegFilterPath(assPath);
            const ffArgs = [
              "-y",
              "-i",
              videoPath,
              "-vf",
              `ass='${escapedAss}'`,
              "-c:v",
              "libx264",
              "-preset",
              "medium",
              "-crf",
              "20",
              "-c:a",
              "copy",
              "-movflags",
              "+faststart",
              outPath,
            ];
            const res = await execBinary(ffmpeg, ffArgs, 300_000);
            if (!res.ok) return { ok: false, error: res.stderr };
            return { ok: true, outputPath: outPath, subtitleSource: args.subtitlePath || "inline_array" };
          } finally {
            if (tempAss && fs.existsSync(tempAss)) {
              try {
                fs.unlinkSync(tempAss);
              } catch {}
            }
          }
        },
      },
      burn_dynamic_subtitles: {
        description:
          "Quema subtítulos dinámicos virales de TikTok en fragmentos cortos de 2–4 palabras sin caja de fondo (BorderStyle=1, Outline=4, Shadow=2), animación pop de entrada y highlight de color sincronizado a cada palabra activa.",
        params: {
          videoPath: "string",
          outputPath: "string",
          words: "Array<{word, start, end}> (opcional)",
          timelinePath: "string (ruta JSON generada por generate_expressive_dialogue, opcional)",
          subtitlePath: "string (.ass o .srt opcional)",
          assOutputPath: "string (opcional, guarda el .ass generado)",
          wordsPerChunk: "number (default 3 — ráfagas de 2–4 palabras)",
          highlightColor: "string (default '&H00FFE066&' o '#RRGGBB')",
          inactiveColor: "string (default '&H00FFFFFF&')",
          position: "lower | upper | center (default lower)",
          marginV: "number (opcional, zona segura TikTok ~432 en 1920h)",
          fontName: "string (default Arial)",
          fontSize: "number (default 64)",
          backgroundBox: "boolean (default false — sin caja oscura salvo petición explícita)",
        },
        timeoutMs: 300_000,
        local: async ({ args }) => {
          const { ffmpeg } = findFfmpegBinaries();
          if (!ffmpeg) return { ok: false, error: "ffmpeg no encontrado en PATH." };
          if (!args.videoPath || !fs.existsSync(args.videoPath)) {
            return { ok: false, error: `Video no encontrado: ${args.videoPath}` };
          }
          if (!args.outputPath) return { ok: false, error: "Se requiere 'outputPath'." };

          const videoPath = path.resolve(args.videoPath);
          const outPath = path.resolve(args.outputPath);
          ensureParentDir(outPath);

          const vProbe = await probeMedia(videoPath);
          const width = vProbe.width || 1080;
          const height = vProbe.height || 1920;

          let assPath = null;
          let tempAss = null;
          let wordsCount = 0;

          if (args.subtitlePath && String(args.subtitlePath).toLowerCase().endsWith(".ass")) {
            const srcAss = path.resolve(args.subtitlePath);
            if (!fs.existsSync(srcAss)) return { ok: false, error: `Archivo .ass no encontrado: ${srcAss}` };
            assPath = srcAss;
          } else {
            let wordEntries = [];
            if (Array.isArray(args.words) && args.words.length > 0) {
              wordEntries = args.words;
            } else if (args.timelinePath) {
              const tp = path.resolve(args.timelinePath);
              if (!fs.existsSync(tp)) return { ok: false, error: `Timeline JSON no encontrado: ${tp}` };
              const data = JSON.parse(fs.readFileSync(tp, "utf8").replace(/^\uFEFF/, ""));
              wordEntries = Array.isArray(data.words)
                ? data.words
                : Array.isArray(data.segments)
                  ? data.segments
                  : [];
            } else if (args.subtitlePath) {
              const srcSub = path.resolve(args.subtitlePath);
              if (!fs.existsSync(srcSub)) return { ok: false, error: `Archivo de subtítulos no encontrado: ${srcSub}` };
              wordEntries = parseSrtContent(fs.readFileSync(srcSub, "utf8"));
            }

            const normalized = splitEntriesToWords(wordEntries);
            if (normalized.length === 0) {
              return { ok: false, error: "Se requiere 'words', 'timelinePath' o 'subtitlePath' (.ass/.srt) con palabras válidas." };
            }
            wordsCount = normalized.length;
            const assContent = buildDynamicHighlightAssContent(normalized, { ...args, width, height });
            if (args.assOutputPath) {
              assPath = path.resolve(args.assOutputPath);
              ensureParentDir(assPath);
              fs.writeFileSync(assPath, assContent, "utf8");
            } else {
              tempAss = path.join(os.tmpdir(), `zalvryx_dyn_sub_${Date.now()}.ass`);
              fs.writeFileSync(tempAss, assContent, "utf8");
              assPath = tempAss;
            }
          }

          try {
            const escapedAss = escapeFfmpegFilterPath(assPath);
            const ffArgs = [
              "-y",
              "-i",
              videoPath,
              "-vf",
              `ass='${escapedAss}'`,
              "-c:v",
              "libx264",
              "-preset",
              "medium",
              "-crf",
              "20",
              "-c:a",
              "copy",
              "-movflags",
              "+faststart",
              outPath,
            ];
            const res = await execBinary(ffmpeg, ffArgs, 300_000);
            if (!res.ok) return { ok: false, error: res.stderr };
            return {
              ok: true,
              outputPath: outPath,
              assPath: tempAss ? null : assPath,
              wordsCount,
              wordsPerChunk: Number(args.wordsPerChunk || 3),
              highlightColor: args.highlightColor || "&H00FFE066&",
              backgroundBox: Boolean(args.backgroundBox),
            };
          } finally {
            if (tempAss && fs.existsSync(tempAss)) {
              try {
                fs.unlinkSync(tempAss);
              } catch {}
            }
          }
        },
      },
      ...createVideoPostOps(ensureParentDir),
    },
  });
}
