import fs from "node:fs";
import path from "node:path";
import {
  detectFilmora,
  execBinary,
  findFfmpegBinaries,
  launchProcessDetached,
  mixSfxEventsWithFfmpeg,
  probeMedia,
} from "../../media/ffmpeg-utils.mjs";

export function createVideoPostOps(ensureParentDir) {
  return {
    mix_sfx: {
      description:
        "Mezcla eventos de efectos de sonido (SFX) sutiles sobre un archivo de audio o video usando presets sintetizados $0 con FFmpeg lavfi ('click', 'pop', 'whoosh', 'breath', 'thud', 'typing') o archivos propios.",
      params: {
        inputPath: "string (ruta de audio .wav/.mp3 o video .mp4/.mov)",
        outputPath: "string",
        events: "Array<{path?, preset?: 'click'|'pop'|'whoosh'|'breath'|'thud'|'typing', startSec, volume?}>",
      },
      timeoutMs: 300_000,
      local: async ({ args }) => {
        const inputPath = args.inputPath || args.videoPath || args.audioPath;
        return mixSfxEventsWithFfmpeg({
          inputPath,
          outputPath: args.outputPath,
          events: args.events,
        });
      },
    },
    mix_audio: {
      description: "Combina pista de diálogo, música de fondo (con auto-ducking opcional) y efectos SFX sobre un video.",
      params: {
        videoPath: "string",
        outputPath: "string",
        dialoguePath: "string (opcional)",
        musicPath: "string (opcional)",
        musicVolume: "number (0..1, default 0.18)",
        autoDuck: "boolean (default true)",
        sfxTracks: "Array<{path, startSec, volume?}> (opcional)",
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

        const ffArgs = ["-y", "-i", videoPath];
        const audioInputs = [];

        if (args.dialoguePath) {
          const dp = path.resolve(args.dialoguePath);
          if (!fs.existsSync(dp)) return { ok: false, error: `Diálogo no encontrado: ${dp}` };
          audioInputs.push({ type: "dialogue", index: ffArgs.filter((x) => x === "-i").length });
          ffArgs.push("-i", dp);
        }

        if (args.musicPath) {
          const mp = path.resolve(args.musicPath);
          if (!fs.existsSync(mp)) return { ok: false, error: `Música no encontrada: ${mp}` };
          audioInputs.push({ type: "music", index: ffArgs.filter((x) => x === "-i").length });
          ffArgs.push("-stream_loop", "-1", "-i", mp);
        }

        const sfxList = Array.isArray(args.sfxTracks) ? args.sfxTracks : [];
        for (const sfx of sfxList) {
          const sp = path.resolve(sfx.path);
          if (!fs.existsSync(sp)) return { ok: false, error: `SFX no encontrado: ${sp}` };
          audioInputs.push({
            type: "sfx",
            index: ffArgs.filter((x) => x === "-i").length,
            startSec: Math.max(0, Number(sfx.startSec || 0)),
            volume: Number(sfx.volume ?? 0.9),
          });
          ffArgs.push("-i", sp);
        }

        if (audioInputs.length === 0) {
          return { ok: false, error: "Proporciona al menos 'dialoguePath', 'musicPath' o 'sfxTracks'." };
        }

        const vProbe = await probeMedia(videoPath);
        const videoDur = Math.max(0.5, vProbe.duration || 10);
        const musicVol = Math.max(0, Math.min(2, Number(args.musicVolume ?? 0.18)));
        const autoDuck = args.autoDuck !== false;

        const filters = [];
        const mixLabels = [];

        const dlg = audioInputs.find((a) => a.type === "dialogue");
        const mus = audioInputs.find((a) => a.type === "music");

        if (dlg && mus && autoDuck) {
          filters.push(`[${dlg.index}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo,asplit=2[dlg_main][dlg_sc]`);
          filters.push(`[${mus.index}:a]atrim=duration=${videoDur.toFixed(3)},asetpts=PTS-STARTPTS,volume=${musicVol},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[mus_base]`);
          filters.push(`[mus_base][dlg_sc]sidechaincompress=threshold=0.03:ratio=6:attack=50:release=350[mus_ducked]`);
          mixLabels.push("[dlg_main]", "[mus_ducked]");
        } else {
          if (dlg) {
            filters.push(`[${dlg.index}:a]aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[dlg_main]`);
            mixLabels.push("[dlg_main]");
          }
          if (mus) {
            filters.push(`[${mus.index}:a]atrim=duration=${videoDur.toFixed(3)},asetpts=PTS-STARTPTS,volume=${musicVol},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo[mus_base]`);
            mixLabels.push("[mus_base]");
          }
        }

        let sfxCounter = 0;
        for (const sfx of audioInputs.filter((a) => a.type === "sfx")) {
          const delayMs = Math.round(sfx.startSec * 1000);
          const lbl = `[sfx${sfxCounter++}]`;
          filters.push(
            `[${sfx.index}:a]volume=${sfx.volume},adelay=${delayMs}|${delayMs},aformat=sample_fmts=fltp:sample_rates=44100:channel_layouts=stereo${lbl}`
          );
          mixLabels.push(lbl);
        }

        if (mixLabels.length === 1) {
          filters.push(`${mixLabels[0]}anull[aout]`);
        } else {
          filters.push(`${mixLabels.join("")}amix=inputs=${mixLabels.length}:duration=longest:normalize=0[aout]`);
        }

        ffArgs.push(
          "-filter_complex",
          filters.join(";"),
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
          "-shortest",
          "-movflags",
          "+faststart",
          outPath
        );

        const res = await execBinary(ffmpeg, ffArgs, 300_000);
        if (!res.ok) return { ok: false, error: res.stderr };
        return { ok: true, outputPath: outPath, tracksMixed: mixLabels.length, autoDuck: Boolean(dlg && mus && autoDuck) };
      },
    },
    overlay_image: {
      description: "Superpone una imagen PNG/JPG (captura UI, libreta, logo) sobre un video con posición, tamaño y ventana de tiempo opcional.",
      params: {
        videoPath: "string",
        imagePath: "string",
        outputPath: "string",
        x: "string|number (default '(W-w)/2')",
        y: "string|number (default '160')",
        width: "number (opcional, -1 para auto)",
        height: "number (opcional, -1 para auto)",
        startSec: "number (opcional)",
        endSec: "number (opcional)",
      },
      timeoutMs: 300_000,
      local: async ({ args }) => {
        const { ffmpeg } = findFfmpegBinaries();
        if (!ffmpeg) return { ok: false, error: "ffmpeg no encontrado en PATH." };
        if (!args.videoPath || !fs.existsSync(args.videoPath)) return { ok: false, error: `Video no encontrado: ${args.videoPath}` };
        if (!args.imagePath || !fs.existsSync(args.imagePath)) return { ok: false, error: `Imagen no encontrada: ${args.imagePath}` };
        if (!args.outputPath) return { ok: false, error: "Se requiere 'outputPath'." };

        const outPath = path.resolve(args.outputPath);
        ensureParentDir(outPath);

        const x = args.x !== undefined ? String(args.x) : "(W-w)/2";
        const y = args.y !== undefined ? String(args.y) : "160";
        const scaleW = args.width ? Number(args.width) : -1;
        const scaleH = args.height ? Number(args.height) : -1;

        const enableExpr =
          args.startSec !== undefined || args.endSec !== undefined
            ? `:enable='between(t,${Number(args.startSec || 0)},${Number(args.endSec ?? 99999)})'`
            : "";

        const ovChain = scaleW !== -1 || scaleH !== -1 ? `[1:v]scale=${scaleW}:${scaleH}[ov];[0:v][ov]` : `[0:v][1:v]`;
        const filter = `${ovChain}overlay=${x}:${y}${enableExpr}[vout]`;

        const ffArgs = [
          "-y",
          "-i",
          path.resolve(args.videoPath),
          "-i",
          path.resolve(args.imagePath),
          "-filter_complex",
          filter,
          "-map",
          "[vout]",
          "-map",
          "0:a?",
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
        return { ok: true, outputPath: outPath };
      },
    },
    zoom_pan: {
      description: "Aplica efecto Ken Burns / zoom suave a una imagen (o clip) generando un video vertical 1080x1920.",
      params: {
        inputPath: "string",
        outputPath: "string",
        durationSec: "number (default 3)",
        zoomStart: "number (default 1.0)",
        zoomEnd: "number (default 1.15)",
        width: "number (default 1080)",
        height: "number (default 1920)",
        fps: "number (default 30)",
      },
      timeoutMs: 300_000,
      local: async ({ args }) => {
        const { ffmpeg } = findFfmpegBinaries();
        if (!ffmpeg) return { ok: false, error: "ffmpeg no encontrado en PATH." };
        if (!args.inputPath || !fs.existsSync(args.inputPath)) return { ok: false, error: `Entrada no encontrada: ${args.inputPath}` };
        if (!args.outputPath) return { ok: false, error: "Se requiere 'outputPath'." };

        const outPath = path.resolve(args.outputPath);
        ensureParentDir(outPath);

        const dur = Math.max(0.2, Number(args.durationSec || 3));
        const fps = Number(args.fps || 30);
        const totalFrames = Math.max(1, Math.round(dur * fps));
        const zStart = Number(args.zoomStart ?? 1.0);
        const zEnd = Number(args.zoomEnd ?? 1.15);
        const width = Number(args.width || 1080);
        const height = Number(args.height || 1920);
        const step = ((zEnd - zStart) / totalFrames).toFixed(6);

        const isImage = /\.(png|jpg|jpeg|webp|bmp)$/i.test(args.inputPath);
        const ffArgs = [
          "-y",
          "-i",
          path.resolve(args.inputPath),
          "-vf",
          `scale=${width * 2}:${height * 2}:force_original_aspect_ratio=increase,crop=${width * 2}:${height * 2},zoompan=z='${zStart}+${step}*on':d=${totalFrames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s=${width}x${height}:fps=${fps},format=yuv420p`,
          ...(isImage ? [] : ["-t", String(dur)]),
          "-c:v",
          "libx264",
          "-preset",
          "medium",
          "-crf",
          "20",
          "-movflags",
          "+faststart",
          outPath,
        ];

        const res = await execBinary(ffmpeg, ffArgs, 300_000);
        if (!res.ok) return { ok: false, error: res.stderr };
        return { ok: true, outputPath: outPath, durationSec: dur, resolution: [width, height] };
      },
    },
    open_in_filmora: {
      description: "Abre un clip o proyecto en Wondershare Filmora si está instalado; si no, informa que FFmpeg lo procesó gratis sin marca de agua.",
      params: { filePath: "string (opcional)" },
      local: async ({ args }) => {
        const filmora = detectFilmora();
        if (!filmora.installed) {
          return {
            ok: true,
            installed: false,
            filePath: args.filePath || null,
            message:
              "Wondershare Filmora no está instalado en este equipo. FFmpeg procesó tu video 100% gratis y sin marca de agua.",
          };
        }
        const launchArgs = args.filePath ? [path.resolve(args.filePath)] : [];
        const launched = launchProcessDetached(filmora.path, launchArgs);
        return {
          ok: launched.ok,
          installed: true,
          executable: filmora.path,
          filePath: args.filePath || null,
          pid: launched.pid,
        };
      },
    },
  };
}
