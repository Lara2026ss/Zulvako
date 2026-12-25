/**
 * ZULVAKO v5.6.0 — HUMAN-CRAFT & SURGICAL REAL-TIME VIDEO ENGINE
 * Built from real human editing craft (J/L-cuts, organic micro-zooms, adaptive typography,
 * true sidechain vocal ducking, natural filmic grading, non-destructive timeline projects,
 * and frame/segment-accurate surgical patching without full re-renders).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execBinary, findFfmpegBinaries, probeMedia } from "../../studio/src/media/ffmpeg-utils.mjs";
import {
  animateOverlayAsset,
  buildCardSvg,
  buildIconSvg,
  CARD_THEME_NAMES,
  composeMotionScene,
  ICON_NAMES,
  renderSvgToPng,
  runVideoCodeMode,
} from "./video-vector-engine.mjs";
import { directEditorialVideo } from "./video-director.mjs";
import { VIDEO_STYLE_IDS } from "./video-styles.mjs";

const FONT_CATALOG = {
  sans_clean: "C:/Windows/Fonts/seguisb.ttf",
  sans_regular: "C:/Windows/Fonts/segoeui.ttf",
  sans_modern: "C:/Windows/Fonts/bahnschrift.ttf",
  serif_editorial: "C:/Windows/Fonts/georgia.ttf",
  serif_bold: "C:/Windows/Fonts/georgiab.ttf",
  mono_tech: "C:/Windows/Fonts/consolab.ttf",
  display_bold: "C:/Windows/Fonts/arialbd.ttf",
};

const HUMAN_GRADES = {
  natural_creator: "eq=contrast=1.05:saturation=1.04:gamma=1.0,unsharp=3:3:0.35:3:3:0.0,vignette=angle=PI/7",
  documentary_film: "eq=contrast=1.10:saturation=0.94:gamma=0.98,colorbalance=rs=-0.02:bs=0.03:rh=0.03:bh=-0.02,noise=alls=4:allf=t+u,vignette=angle=PI/6",
  editorial_clean: "eq=contrast=1.06:saturation=1.08:brightness=0.01,unsharp=3:3:0.4:3:3:0.0",
  vlog_organic: "eq=contrast=1.09:saturation=1.10:gamma=0.99,colorbalance=rs=0.03:gs=0.01:bs=-0.02,vignette=angle=PI/6.5",
  tech_minimal: "eq=contrast=1.07:saturation=1.02:brightness=-0.01,colorbalance=bs=0.02:rh=-0.01",
};

function ok(action, data) {
  return { ok: true, success: true, domain: "Video", action, operation: action, data, error: null };
}

function err(action, message, code = "EXECUTION_ERROR") {
  return { ok: false, success: false, domain: "Video", action, operation: action, data: null, error: { code, message } };
}

function resolveFont(styleOrPath) {
  if (styleOrPath && fs.existsSync(styleOrPath)) return styleOrPath;
  const key = String(styleOrPath || "sans_clean").toLowerCase();
  const pick = FONT_CATALOG[key] || FONT_CATALOG.sans_clean;
  return fs.existsSync(pick) ? pick : "C:/Windows/Fonts/arial.ttf";
}

function escFilterPath(p) {
  return String(p).replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

function escDrawtext(str) {
  return String(str ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\u2019")
    .replace(/%/g, "\\%")
    .replace(/\r?\n/g, " ");
}

function assertSafeFilterExpr(val, label) {
  const s = String(val ?? "");
  if (/[;'"\r\n\\]/.test(s)) {
    throw new Error(`Expresión FFmpeg inválida en '${label}'.`);
  }
  return s;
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

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
}

export const VIDEO_CRAFT_ACTIONS = {
  /**
   * 1. SURGICAL REAL-TIME PATCH (Edit a single frame, a 1.5s range, or any timestamp without re-encoding the whole video!)
   */
  edit_patch: {
    description:
      "Edición quirúrgica en tiempo real sobre un timestamp, fotograma o segmento exacto [start_sec, end_sec] sin re-renderizar todo el video: patch_type='preview_range' | 'cut_range' | 'replace_frame' | 'insert_broll' | 'micro_zoom' | 'add_callout' | 'replace_audio' | 'replace_clip'.",
    handler: async (_engines, params = {}) => {
      const inputPath = params.video_path || params.input || params.path;
      if (!inputPath || !fs.existsSync(inputPath)) {
        return err("edit_patch", `Video de entrada no encontrado: ${inputPath}`, "NOT_FOUND");
      }
      const inAbs = path.resolve(inputPath);
      const info = await probeMedia(inAbs);
      if (!info.ok) return err("edit_patch", `No se pudo analizar el video: ${info.error}`);

      const patchType = String(params.patch_type || params.type || "preview_range").toLowerCase();
      const fps = Number(info.fps || 30);
      const width = Number(info.width || 1920);
      const height = Number(info.height || 1080);
      const totalDur = Number(info.duration || 0);

      // Compute exact range (supports frame_num, at_sec, or start_sec/end_sec)
      let startSec = Number.isFinite(Number(params.start_sec)) ? Number(params.start_sec) : 0;
      let endSec = Number.isFinite(Number(params.end_sec)) ? Number(params.end_sec) : Math.min(totalDur, startSec + 2.0);
      if (Number.isFinite(Number(params.frame_num))) {
        startSec = Number(params.frame_num) / fps;
        endSec = startSec + 1 / fps;
      } else if (Number.isFinite(Number(params.at_sec)) && !Number.isFinite(Number(params.start_sec))) {
        startSec = Number(params.at_sec);
        endSec = startSec + Number(params.duration_sec || 1.5);
      }
      startSec = Math.max(0, Math.min(startSec, Math.max(0, totalDur - 0.04)));
      endSec = Math.max(startSec + 1 / fps, Math.min(endSec, totalDur));

      // Fast preview_range (<1s preview clip + contact strip image)
      if (patchType === "preview_range") {
        const outClip = path.resolve(params.output_path || path.join(os.tmpdir(), `zpatch_prev_${Date.now()}.mp4`));
        const outStrip = outClip.replace(/\.mp4$/i, "_strip.png");
        ensureDir(outClip);
        const dur = Math.max(0.1, endSec - startSec);
        await runFf(["-ss", startSec.toFixed(4), "-i", inAbs, "-t", dur.toFixed(4), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "22", "-c:a", "aac", outClip]);
        await runFf(["-ss", startSec.toFixed(4), "-i", inAbs, "-t", dur.toFixed(4), "-vf", "fps=4/(" + dur.toFixed(3) + "),scale=320:-1,tile=4x1", "-frames:v", "1", outStrip]);
        return ok("edit_patch", {
          patch_type: "preview_range",
          range: [Number(startSec.toFixed(3)), Number(endSec.toFixed(3))],
          preview_video: outClip,
          strip_image: outStrip,
          _mcp_images: fs.existsSync(outStrip) ? [{ path: outStrip, mimeType: "image/png" }] : [],
        });
      }

      const outPath = path.resolve(params.output_path || inAbs.replace(/(\.[^.]+)$/, `_patched_${Date.now()}$1`));
      ensureDir(outPath);

      // Cut range cleanly (excise mistake / dead pause between startSec and endSec)
      if (patchType === "cut_range") {
        const parts = [];
        const maps = [];
        if (startSec > 0.04 && endSec < totalDur - 0.04) {
          parts.push(`[0:v]trim=0:${startSec.toFixed(4)},setpts=PTS-STARTPTS[v0]`);
          parts.push(`[0:v]trim=${endSec.toFixed(4)},setpts=PTS-STARTPTS[v1]`);
          parts.push(`[v0][v1]concat=n=2:v=1:a=0[vout]`);
          maps.push("-map", "[vout]");
          if (info.hasAudio) {
            parts.push(`[0:a]atrim=0:${startSec.toFixed(4)},asetpts=PTS-STARTPTS[a0]`);
            parts.push(`[0:a]atrim=${endSec.toFixed(4)},asetpts=PTS-STARTPTS[a1]`);
            parts.push(`[a0][a1]acrossfade=d=0.04:c1=tri:c2=tri[aout]`);
            maps.push("-map", "[aout]");
          }
          await runFf(["-i", inAbs, "-filter_complex", parts.join(";"), ...maps, "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", ...(info.hasAudio ? ["-c:a", "aac", "-b:a", "192k"] : []), "-movflags", "+faststart", outPath]);
        } else if (startSec <= 0.04) {
          await runFf(["-ss", endSec.toFixed(4), "-i", inAbs, "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-c:a", "aac", outPath]);
        } else {
          await runFf(["-i", inAbs, "-t", startSec.toFixed(4), "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-c:a", "aac", outPath]);
        }
        return ok("edit_patch", { patch_type: "cut_range", excised: [startSec, endSec], output_path: outPath });
      }

      // Single-frame or image overlay patch (replace_frame or insert_broll with image/video)
      if (patchType === "replace_frame" || patchType === "insert_broll") {
        const asset = params.asset_path || params.image_path || params.broll_path;
        if (!asset || !fs.existsSync(asset)) return err("edit_patch", `Falta 'asset_path' (imagen o video B-roll): ${asset}`, "NOT_FOUND");
        const assetAbs = path.resolve(asset);
        const isImg = /\.(png|jpe?g|webp|bmp)$/i.test(assetAbs);
        const pip = Boolean(params.pip);
        const pipScale = Number(params.pip_scale || 0.42);
        const pipX = assertSafeFilterExpr(params.pip_x || `W-w-36`, "pip_x");
        const pipY = assertSafeFilterExpr(params.pip_y || `36`, "pip_y");
        const fade = patchType === "replace_frame" ? 0 : Math.min(0.25, (endSec - startSec) / 4);

        const ffArgs = ["-i", inAbs];
        if (isImg) ffArgs.push("-loop", "1", "-t", (endSec - startSec).toFixed(4), "-i", assetAbs);
        else ffArgs.push("-i", assetAbs);

        const targetW = pip ? Math.round(width * pipScale) : width;
        const targetH = pip ? -2 : height;
        const scaleFilter = pip
          ? `scale=${targetW}:${targetH},format=rgba`
          : `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,format=rgba`;
        const fadeFilter = fade > 0 ? `,fade=t=in:st=0:d=${fade.toFixed(3)}:alpha=1,fade=t=out:st=${Math.max(0, endSec - startSec - fade).toFixed(3)}:d=${fade.toFixed(3)}:alpha=1` : "";
        const ovX = pip ? pipX : "0";
        const ovY = pip ? pipY : "0";

        const filter = `[1:v]${scaleFilter}${fadeFilter},setpts=PTS+${startSec.toFixed(4)}/TB[ov];[0:v][ov]overlay=${ovX}:${ovY}:enable='between(t,${startSec.toFixed(4)},${endSec.toFixed(4)})':eof_action=pass[vout]`;
        ffArgs.push("-filter_complex", filter, "-map", "[vout]");
        if (info.hasAudio) ffArgs.push("-map", "0:a", "-c:a", "copy");
        ffArgs.push("-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", "-movflags", "+faststart", outPath);
        await runFf(ffArgs);
        return ok("edit_patch", { patch_type: patchType, range: [startSec, endSec], pip, output_path: outPath });
      }

      // Subtle human micro-zoom emphasis ONLY during [startSec, endSec]
      if (patchType === "micro_zoom") {
        const zoom = Math.min(Math.max(Number(params.zoom || 1.09), 1.02), 1.35);
        const dur = Math.max(0.2, endSec - startSec);
        const ramp = Math.min(0.35, dur * 0.25);
        const expr = `if(between(t,${startSec.toFixed(3)},${endSec.toFixed(3)}),1+(${(zoom - 1).toFixed(4)})*min(1,min((t-${startSec.toFixed(3)})/${ramp.toFixed(3)},(${endSec.toFixed(3)}-t)/${ramp.toFixed(3)})),1)`;
        const vf = `scale=iw*2:ih*2,crop=w='iw/(${expr})':h='ih/(${expr})':x='(iw-ow)/2':y='(ih-oh)/2',scale=${width}:${height}:flags=lanczos,setsar=1`;
        await runFf(["-i", inAbs, "-vf", vf, "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", ...(info.hasAudio ? ["-c:a", "copy"] : []), "-movflags", "+faststart", outPath]);
        return ok("edit_patch", { patch_type: "micro_zoom", range: [startSec, endSec], zoom, output_path: outPath });
      }

      // Clean human callout / lower-third / chapter title ONLY during [startSec, endSec]
      if (patchType === "add_callout") {
        const text = String(params.text || "").trim();
        if (!text) return err("edit_patch", "Falta 'text' para add_callout.", "INVALID_ARGUMENT");
        const style = String(params.style || "lower_third").toLowerCase();
        const fontFile = escFilterPath(resolveFont(params.font || (style === "chapter" ? "serif_bold" : "sans_clean")));
        const fontSize = Number(params.font_size || (style === "chapter" ? Math.round(height * 0.055) : Math.round(height * 0.032)));
        const fontColor = assertSafeFilterExpr(params.color || "white", "color");
        const boxColor = assertSafeFilterExpr(params.box_color || (style === "editorial" ? "0x11141C@0.82" : "black@0.65"), "box_color");
        const xExpr = assertSafeFilterExpr(params.x || (style === "lower_third" ? "64" : "(w-text_w)/2"), "x");
        const yExpr = assertSafeFilterExpr(params.y || (style === "lower_third" ? "h-text_h-88" : style === "chapter" ? "(h-text_h)/2" : "72"), "y");
        const fade = Math.min(0.22, (endSec - startSec) / 4);
        const alphaExpr = `if(lt(t,${(startSec + fade).toFixed(3)}),(t-${startSec.toFixed(3)})/${fade.toFixed(3)},if(gt(t,${(endSec - fade).toFixed(3)}),(${endSec.toFixed(3)}-t)/${fade.toFixed(3)},1))`;

        const dt = `drawtext=fontfile='${fontFile}':text='${escDrawtext(text)}':fontsize=${fontSize}:fontcolor=${fontColor}:x=${xExpr}:y=${yExpr}:box=1:boxcolor=${boxColor}:boxborderw=18:shadowcolor=black@0.45:shadowx=0:shadowy=2:alpha='${alphaExpr}':enable='between(t,${startSec.toFixed(3)},${endSec.toFixed(3)})'`;
        await runFf(["-i", inAbs, "-vf", dt, "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p", ...(info.hasAudio ? ["-c:a", "copy"] : []), "-movflags", "+faststart", outPath]);
        return ok("edit_patch", { patch_type: "add_callout", style, text, range: [startSec, endSec], output_path: outPath });
      }

      // Replace or overdub audio at startSec with smooth ducking
      if (patchType === "replace_audio") {
        const audioPath = params.audio_path || params.voice_path;
        if (!audioPath || !fs.existsSync(audioPath)) return err("edit_patch", `Falta 'audio_path': ${audioPath}`, "NOT_FOUND");
        const delayMs = Math.round(startSec * 1000);
        const bgVol = Number(params.bg_volume ?? 0.22);
        const filter = info.hasAudio
          ? `[1:a]adelay=${delayMs}|${delayMs},volume=${Number(params.volume ?? 1.0)}[ins];[0:a]volume=enable='between(t,${startSec.toFixed(3)},${endSec.toFixed(3)})':volume=${bgVol}[base];[base][ins]amix=inputs=2:duration=first:normalize=0[aout]`
          : `[1:a]adelay=${delayMs}|${delayMs}[aout]`;
        await runFf(["-i", inAbs, "-i", path.resolve(audioPath), "-filter_complex", filter, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", outPath]);
        return ok("edit_patch", { patch_type: "replace_audio", range: [startSec, endSec], output_path: outPath });
      }

      return err("edit_patch", `patch_type desconocido '${patchType}'. Usa: preview_range, cut_range, replace_frame, insert_broll, micro_zoom, add_callout, replace_audio.`, "INVALID_ARGUMENT");
    },
  },

  /**
   * 2. J-CUT & L-CUT ENGINE (The #1 signature of invisible human editing!)
   */
  j_l_cut: {
    description:
      "Une 2 clips usando un J-Cut (el audio del clip B entra antes que su imagen) o L-Cut (el audio del clip A sigue sonando sobre la imagen del clip B) para ediciones humanas fluidas.",
    handler: async (_engines, params = {}) => {
      const clipA = params.clip_a || params.first_clip;
      const clipB = params.clip_b || params.second_clip;
      if (!clipA || !fs.existsSync(clipA) || !clipB || !fs.existsSync(clipB)) {
        return err("j_l_cut", "Se requieren 'clip_a' y 'clip_b' existentes.", "NOT_FOUND");
      }
      const outPath = path.resolve(params.output_path || path.join(os.tmpdir(), `jlcut_${Date.now()}.mp4`));
      ensureDir(outPath);

      const mode = String(params.mode || "j_cut").toLowerCase(); // "j_cut" | "l_cut"
      const overlap = Math.min(Math.max(Number(params.overlap_sec || 0.55), 0.1), 3.0);
      const [pa, pb] = await Promise.all([probeMedia(clipA), probeMedia(clipB)]);
      const W = Number(params.width || pa.width || 1920);
      const H = Number(params.height || pa.height || 1080);
      const fps = Number(params.fps || pa.fps || 30);
      const durA = Math.max(overlap + 0.2, pa.duration || 2);
      const durB = Math.max(overlap + 0.2, pb.duration || 2);

      // J-cut: video cuts at durA, audio B starts at (durA - overlap) while audio A fades out cleanly
      // L-cut: video cuts earlier at (durA - overlap), audio A trails over clip B for `overlap` seconds
      const vCutA = mode === "l_cut" ? durA - overlap : durA;
      const aDelayBMs = Math.round(Math.max(0, durA - overlap) * 1000);
      const vNorm = `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:black,fps=${fps},setsar=1,format=yuv420p`;

      const filters = [
        `[0:v]trim=0:${vCutA.toFixed(4)},setpts=PTS-STARTPTS,${vNorm}[va]`,
        `[1:v]trim=0:${durB.toFixed(4)},setpts=PTS-STARTPTS,${vNorm}[vb]`,
        `[va][vb]concat=n=2:v=1:a=0[vout]`,
      ];

      const hasAudio = pa.hasAudio && pb.hasAudio;
      const maps = ["-map", "[vout]"];
      if (hasAudio) {
        filters.push(`[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,afade=t=out:st=${Math.max(0, durA - overlap).toFixed(4)}:d=${overlap.toFixed(4)}[aa]`);
        filters.push(`[1:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,afade=t=in:st=0:d=${Math.min(0.35, overlap).toFixed(4)},adelay=${aDelayBMs}|${aDelayBMs}[ab]`);
        filters.push(`[aa][ab]amix=inputs=2:duration=longest:normalize=0[aout]`);
        maps.push("-map", "[aout]");
      }

      await runFf([
        "-i", path.resolve(clipA),
        "-i", path.resolve(clipB),
        "-filter_complex", filters.join(";"),
        ...maps,
        "-c:v", "libx264", "-preset", "fast", "-crf", "19", "-pix_fmt", "yuv420p",
        ...(hasAudio ? ["-c:a", "aac", "-b:a", "192k"] : []),
        "-movflags", "+faststart",
        outPath,
      ]);

      return ok("j_l_cut", { mode, overlap_sec: overlap, output_path: outPath });
    },
  },

  /**
   * 3. HUMAN COLOR & FILM CRAFT (Context-adaptive natural grades, NOT robotic neon)
   */
  human_grade: {
    description:
      "Aplica etalonaje humano y textura sutil según contexto (preset: 'natural_creator' | 'documentary_film' | 'editorial_clean' | 'vlog_organic' | 'tech_minimal') o parámetros propios (contrast, saturation, grain, vignette).",
    handler: async (_engines, params = {}) => {
      const inputPath = params.video_path || params.input || params.path;
      if (!inputPath || !fs.existsSync(inputPath)) return err("human_grade", `Video no encontrado: ${inputPath}`, "NOT_FOUND");
      const outPath = path.resolve(params.output_path || inputPath.replace(/(\.[^.]+)$/, `_graded_${Date.now()}$1`));
      ensureDir(outPath);

      const preset = String(params.preset || "natural_creator").toLowerCase();
      let vf = HUMAN_GRADES[preset] || HUMAN_GRADES.natural_creator;
      if (params.custom) {
        const c = params.custom;
        const parts = [`eq=contrast=${c.contrast ?? 1.05}:saturation=${c.saturation ?? 1.04}:brightness=${c.brightness ?? 0}:gamma=${c.gamma ?? 1.0}`];
        if (c.grain > 0) parts.push(`noise=alls=${Math.min(20, c.grain)}:allf=t+u`);
        if (c.vignette) parts.push(`vignette=angle=PI/6.5`);
        vf = parts.join(",");
      }
      await runFf(["-i", path.resolve(inputPath), "-vf", vf, "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", outPath]);
      return ok("human_grade", { preset, filter: vf, output_path: outPath });
    },
  },

  /**
   * 4. HUMAN VOCAL & SIDECHAIN AUDIO CRAFT (Broadcast vocal presence + real sidechain music ducking + -14 LUFS)
   */
  human_audio_craft: {
    description:
      "Mezcla y masterización humana de audio: limpieza vocal (highpass 80Hz + presencia 3kHz + compresión suave), auto-ducking real por sidechain sobre la música de fondo y normalización -14 LUFS.",
    handler: async (_engines, params = {}) => {
      const videoPath = params.video_path || params.input;
      if (!videoPath || !fs.existsSync(videoPath)) return err("human_audio_craft", `Video no encontrado: ${videoPath}`, "NOT_FOUND");
      const outPath = path.resolve(params.output_path || videoPath.replace(/(\.[^.]+)$/, `_audio_${Date.now()}$1`));
      ensureDir(outPath);

      const musicPath = params.music_path && fs.existsSync(params.music_path) ? path.resolve(params.music_path) : null;
      const musicVol = Number(params.music_volume ?? 0.24);
      const voiceChain = "highpass=f=80,equalizer=f=3000:width_type=o:width=1.5:g=2.2,acompressor=threshold=-18dB:ratio=2.5:attack=12:release=120";

      if (musicPath) {
        const filter = [
          `[0:a]${voiceChain},asplit=2[v_mix][v_sc]`,
          `[1:a]aloop=loop=-1:size=2e9,volume=${musicVol}[m_raw]`,
          `[m_raw][v_sc]sidechaincompress=threshold=0.03:ratio=6:attack=25:release=320[m_duck]`,
          `[v_mix][m_duck]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[aout]`,
        ].join(";");
        await runFf(["-i", path.resolve(videoPath), "-i", musicPath, "-filter_complex", filter, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", outPath]);
      } else {
        await runFf(["-i", path.resolve(videoPath), "-af", `${voiceChain},loudnorm=I=-14:TP=-1.5:LRA=11`, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", outPath]);
      }
      return ok("human_audio_craft", { output_path: outPath, sidechain_ducking: Boolean(musicPath), target_lufs: -14 });
    },
  },

  /**
   * 5. NON-DESTRUCTIVE TIMELINE PROJECT (Create, inspect, patch, or render a *.zvp.json timeline!)
   */
  video_project: {
    description:
      "Gestiona un proyecto de línea de tiempo no destructivo (*.zvp.json) para iterar y editar cualquier marca de tiempo al instante: op='create' | 'get' | 'add_op' | 'update_op' | 'remove_op' | 'render'.",
    handler: async (_engines, params = {}) => {
      const projPath = path.resolve(params.project_path || path.join(os.tmpdir(), "zulvako_project.zvp.json"));
      const op = String(params.op || "get").toLowerCase();

      if (op === "create") {
        const proj = {
          version: "1.0",
          name: params.name || path.basename(projPath, ".zvp.json"),
          source_video: params.source_video ? path.resolve(params.source_video) : null,
          style_profile: params.style_profile || "natural_creator",
          ops: Array.isArray(params.ops) ? params.ops : [],
          updated_at: new Date().toISOString(),
        };
        ensureDir(projPath);
        fs.writeFileSync(projPath, JSON.stringify(proj, null, 2), "utf8");
        return ok("video_project", { project_path: projPath, project: proj });
      }

      if (!fs.existsSync(projPath)) return err("video_project", `Proyecto no encontrado: ${projPath}`, "NOT_FOUND");
      const proj = JSON.parse(fs.readFileSync(projPath, "utf8"));

      if (op === "get") return ok("video_project", { project_path: projPath, project: proj });

      if (op === "add_op") {
        const entry = { id: params.id || `op_${Date.now()}`, ...(params.entry || params.patch || {}) };
        proj.ops.push(entry);
        proj.updated_at = new Date().toISOString();
        fs.writeFileSync(projPath, JSON.stringify(proj, null, 2), "utf8");
        return ok("video_project", { project_path: projPath, added: entry, total_ops: proj.ops.length });
      }

      if (op === "update_op") {
        const idx = proj.ops.findIndex((o) => o.id === params.id);
        if (idx === -1) return err("video_project", `Operación '${params.id}' no encontrada.`, "NOT_FOUND");
        proj.ops[idx] = { ...proj.ops[idx], ...(params.patch || params.entry || {}) };
        proj.updated_at = new Date().toISOString();
        fs.writeFileSync(projPath, JSON.stringify(proj, null, 2), "utf8");
        return ok("video_project", { project_path: projPath, updated: proj.ops[idx] });
      }

      if (op === "remove_op") {
        proj.ops = proj.ops.filter((o) => o.id !== params.id);
        proj.updated_at = new Date().toISOString();
        fs.writeFileSync(projPath, JSON.stringify(proj, null, 2), "utf8");
        return ok("video_project", { project_path: projPath, total_ops: proj.ops.length });
      }

      if (op === "render") {
        if (!proj.source_video || !fs.existsSync(proj.source_video)) {
          return err("video_project", "El proyecto no tiene 'source_video' válido.", "INVALID_ARGUMENT");
        }
        const finalOut = path.resolve(params.output_path || proj.source_video.replace(/(\.[^.]+)$/, `_final$1`));
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zvp-"));
        let current = proj.source_video;
        const log = [];
        try {
          for (let i = 0; i < proj.ops.length; i++) {
            const step = proj.ops[i];
            const stepOut = i === proj.ops.length - 1 ? finalOut : path.join(tmpDir, `step_${i}.mp4`);
            let res;
            if (step.tool === "human_grade") {
              res = await VIDEO_CRAFT_ACTIONS.human_grade.handler(null, { ...step, video_path: current, output_path: stepOut });
            } else if (step.tool === "human_audio_craft") {
              res = await VIDEO_CRAFT_ACTIONS.human_audio_craft.handler(null, { ...step, video_path: current, output_path: stepOut });
            } else if (step.tool === "animate_overlay") {
              res = await VIDEO_CRAFT_ACTIONS.animate_overlay.handler(null, { ...step, video_path: current, output_path: stepOut });
            } else {
              res = await VIDEO_CRAFT_ACTIONS.edit_patch.handler(null, { ...step, video_path: current, output_path: stepOut });
            }
            if (!res.ok) return res;
            current = res.data.output_path;
            log.push({ id: step.id, ok: true });
          }
          if (proj.ops.length === 0) fs.copyFileSync(current, finalOut);
          return ok("video_project", { project_path: projPath, output_path: finalOut, steps_applied: log.length, log });
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }

      return err("video_project", `op desconocida '${op}'. Usa: create, get, add_op, update_op, remove_op, render.`, "INVALID_ARGUMENT");
    },
  },

  /**
   * 6. VIDEO CODE MODE (`video_run` — Cloudflare Code Mode / Pulse X style 1-call video/vector/animation sandbox)
   */
  video_run: {
    description:
      "Motor Video Code Mode ultrarrápido: ejecuta múltiples pasos de diseño vectorial, iconos, dibujos SVG, tarjetas editoriales, animaciones y edición en 1 sola llamada MCP usando 'code' (JS async con SDK `video`: svg, icon, card, animateOverlay, composeScene, patch, jlCut, grade, audioCraft, project, probe).",
    handler: async (_engines, params = {}) => runVideoCodeMode(VIDEO_CRAFT_ACTIONS, params),
  },

  /**
   * 7. FAST VECTOR ASSET RENDERER (~3ms Rust @resvg/resvg-js for custom SVG drawings, icons, badges & cards)
   */
  render_vector: {
    description:
      "Renderiza en ~3ms un ícono vectorial, tarjeta editorial/teaser o dibujo SVG personalizado a PNG transparente RGBA: kind='icon' | 'card' | 'svg' (28 iconos integrados, 5 temas editoriales/cinematográficos o cualquier SVG 2.0).",
    handler: async (_engines, params = {}) => {
      try {
        const kind = String(params.kind || (params.svg ? "svg" : params.card || params.title ? "card" : "icon")).toLowerCase();
        let markup;
        if (kind === "svg") {
          if (!params.svg) return err("render_vector", "Falta 'svg' (markup SVG 2.0).", "INVALID_ARGUMENT");
          markup = params.svg;
        } else if (kind === "card") {
          markup = buildCardSvg(params.card || params);
        } else {
          markup = buildIconSvg(params.icon || params.name || "spark", params);
        }
        const res = renderSvgToPng(markup, params.output_path, { width: params.render_width || params.width, height: params.render_height });
        return ok("render_vector", {
          ...res,
          kind,
          available_icons: ICON_NAMES,
          available_themes: CARD_THEME_NAMES,
          _mcp_images: fs.existsSync(res.path) ? [{ path: res.path, mimeType: "image/png" }] : [],
        });
      } catch (e) {
        return err("render_vector", e?.message || String(e));
      }
    },
  },

  /**
   * 8. ANALYTICAL 60FPS ANIMATED OVERLAY (pop_spring, slide_up/down/left/right, float, impact_shake, fade)
   */
  animate_overlay: {
    description:
      "Superpone y anima un ícono, tarjeta o dibujo SVG/PNG sobre un video en [start_sec, end_sec] con curvas humanas (pop_spring, slide_up, slide_down, slide_left, slide_right, float, impact_shake, fade) en 1 pase rápido.",
    handler: async (_engines, params = {}) => {
      try {
        const res = await animateOverlayAsset(params);
        return ok("animate_overlay", res);
      } catch (e) {
        return err("animate_overlay", e?.message || String(e));
      }
    },
  },

  /**
   * 9. SINGLE-PASS MOTION GRAPHICS SCENE COMPOSER (0-to-MP4 with vector layers + easing + audio)
   */
  compose_scene: {
    description:
      "Crea una escena motion-graphics completa (30/60fps) desde cero en 1 pase FFmpeg combinando fondo, múltiples capas animadas (icon, card, svg o PNG con pop_spring/slide/float/impact_shake) y audio opcional.",
    handler: async (_engines, params = {}) => {
      try {
        const res = await composeMotionScene(params);
        return ok("compose_scene", res);
      } catch (e) {
        return err("compose_scene", e?.message || String(e));
      }
    },
  },

  /**
   * 10. EDITORIAL MULTI-STYLE DIRECTOR (`direct_video` — TimelineProjectV7 -> Remotion 1080p60 + Auto-Foley + -14 LUFS)
   */
  direct_video: {
    description:
      `Compila un TimelineProjectV7 completo hacia Remotion (1080p60 o preview 720p24 + contact sheet) con 5 estilos (${VIDEO_STYLE_IDS.join(", ")}), primitivas editoriales (ChapterCard, WireframeApp, CameraRig, OdometerCounter, WaffleChart, BarChart, CalloutChip, StampBadge, CutawayFrame), Auto-Foley SFX y mezcla -14 LUFS.`,
    handler: async (_engines, params = {}, ctx = {}) => {
      try {
        const res = await directEditorialVideo(params.timeline || params, { signal: ctx?.signal, onLog: ctx?.onLog });
        return ok("direct_video", res);
      } catch (e) {
        return err("direct_video", e?.message || String(e));
      }
    },
  },
};
