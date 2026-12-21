/**
 * End-to-End 1080x1920 TikTok/Shorts Orchestrator for TikTokPipeline.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { probeMedia } from "../../media/ffmpeg-utils.mjs";

export async function runBuildTiktokShort({ kernel: k, args }) {
  let manifest = args.manifest;
  if (!manifest && args.manifestPath) {
    const mp = path.resolve(args.manifestPath);
    if (!fs.existsSync(mp)) return { ok: false, error: `Manifest no encontrado: ${mp}` };
    try {
      manifest = JSON.parse(fs.readFileSync(mp, "utf8").replace(/^\uFEFF/, ""));
    } catch (err) {
      return { ok: false, error: `Manifest JSON inválido (${mp}): ${err.message}` };
    }
  }
  if (!manifest || typeof manifest !== "object") {
    return { ok: false, error: "Se requiere 'manifest' o 'manifestPath'." };
  }
  if (!manifest.outputPath) return { ok: false, error: "El manifiesto requiere 'outputPath'." };

  const finalOut = path.resolve(manifest.outputPath);
  fs.mkdirSync(path.dirname(finalOut), { recursive: true });
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_tiktok_"));
  const steps = {};

  try {
    const renderedClips = [];
    if (Array.isArray(manifest.blenderShots) && manifest.blenderShots.length > 0) {
      const bRes = await k.execute("Blender", {
        operation: "render_camera_shots",
        shotList: manifest.blenderShots,
      });
      steps.blenderShots = bRes;
      if (!bRes.ok) return { ok: false, error: "Falló render_camera_shots en Blender", steps };
      for (const s of bRes.shots || []) {
        if (s.output_path) renderedClips.push(s.output_path);
      }
    }

    let dialoguePath = manifest.dialoguePath ? path.resolve(manifest.dialoguePath) : null;
    let generatedSrt = null;
    if (!dialoguePath && manifest.ttsText) {
      const ttsOut = path.join(workDir, "dialogue.wav");
      const ttsRes = await k.execute("StudioPipeline", {
        operation: "generate_tts",
        text: manifest.ttsText,
        outputPath: ttsOut,
        voice: manifest.voice,
        rate: manifest.ttsRate,
        provider: manifest.ttsProvider || "auto",
        generateSrt: true,
      });
      steps.tts = ttsRes;
      if (!ttsRes.ok) return { ok: false, error: `Falló generate_tts: ${ttsRes.error}`, steps };
      dialoguePath = ttsRes.outputPath;
      generatedSrt = ttsRes.srtPath;
    }

    const rawInputs = [...(manifest.clips || []), ...renderedClips];
    if (rawInputs.length === 0) {
      return { ok: false, error: "Se requiere al menos un clip en 'clips' o 'blenderShots'.", steps };
    }

    const preparedClips = [];
    for (let i = 0; i < rawInputs.length; i++) {
      const item = rawInputs[i];
      const rawPath = typeof item === "string" ? item : item?.path;
      if (!rawPath || typeof rawPath !== "string") {
        return { ok: false, error: `Clip #${i + 1} inválido en 'clips': falta ruta 'path'.`, steps };
      }
      const itemPath = path.resolve(rawPath);
      const isImg = /\.(png|jpg|jpeg|webp|bmp)$/i.test(itemPath);
      if (isImg) {
        const zOut = path.join(workDir, `img_clip_${i}.mp4`);
        const zRes = await k.execute("VideoEditor", {
          operation: "zoom_pan",
          inputPath: itemPath,
          outputPath: zOut,
          durationSec: (typeof item === "object" && item.durationSec) || 3,
          width: manifest.width || 1080,
          height: manifest.height || 1920,
          fps: manifest.fps || 30,
        });
        if (!zRes.ok) return { ok: false, error: `Falló zoom_pan en ${itemPath}: ${zRes.error}`, steps };
        preparedClips.push(zOut);
      } else {
        preparedClips.push(itemPath);
      }
    }

    let currentVideo = path.join(workDir, "base_concat.mp4");
    const concatRes = await k.execute("VideoEditor", {
      operation: "concat_clips",
      clips: preparedClips,
      outputPath: currentVideo,
      transition: manifest.transition || "cut",
      transitionDuration: manifest.transitionDuration || 0.35,
      width: manifest.width || 1080,
      height: manifest.height || 1920,
      fps: manifest.fps || 30,
    });
    steps.concat = concatRes;
    if (!concatRes.ok) return { ok: false, error: `Falló concat_clips: ${concatRes.error}`, steps };

    if (Array.isArray(manifest.overlays) && manifest.overlays.length > 0) {
      for (let i = 0; i < manifest.overlays.length; i++) {
        const ov = manifest.overlays[i];
        const ovOut = path.join(workDir, `overlay_${i}.mp4`);
        const ovRes = await k.execute("VideoEditor", {
          operation: "overlay_image",
          videoPath: currentVideo,
          imagePath: ov.imagePath,
          outputPath: ovOut,
          x: ov.x, y: ov.y, width: ov.width, height: ov.height,
          startSec: ov.startSec, endSec: ov.endSec,
        });
        if (!ovRes.ok) return { ok: false, error: `Falló overlay_image #${i + 1}: ${ovRes.error}`, steps };
        currentVideo = ovOut;
      }
      steps.overlaysApplied = manifest.overlays.length;
    }

    if (dialoguePath || manifest.musicPath || (Array.isArray(manifest.sfxTracks) && manifest.sfxTracks.length > 0)) {
      const mixOut = path.join(workDir, "mixed.mp4");
      const mixRes = await k.execute("VideoEditor", {
        operation: "mix_audio",
        videoPath: currentVideo,
        outputPath: mixOut,
        dialoguePath,
        musicPath: manifest.musicPath,
        musicVolume: manifest.musicVolume ?? 0.18,
        autoDuck: manifest.autoDuck !== false,
        sfxTracks: manifest.sfxTracks,
      });
      steps.mixAudio = mixRes;
      if (!mixRes.ok) return { ok: false, error: `Falló mix_audio: ${mixRes.error}`, steps };
      currentVideo = mixOut;
    }

    const hasInlineSubs = Array.isArray(manifest.subtitles) && manifest.subtitles.length > 0;
    const subPath = typeof manifest.subtitles === "string" ? manifest.subtitles : generatedSrt;
    if (hasInlineSubs || subPath) {
      const subRes = await k.execute("VideoEditor", {
        operation: "burn_subtitles",
        videoPath: currentVideo,
        outputPath: finalOut,
        subtitlePath: typeof manifest.subtitles === "string" ? manifest.subtitles : generatedSrt,
        subtitles: hasInlineSubs ? manifest.subtitles : undefined,
        position: manifest.subtitlePosition || "lower",
      });
      steps.burnSubtitles = subRes;
      if (!subRes.ok) return { ok: false, error: `Falló burn_subtitles: ${subRes.error}`, steps };
    } else {
      fs.copyFileSync(currentVideo, finalOut);
    }

    const finalProbe = await probeMedia(finalOut);
    return {
      ok: true,
      outputPath: finalOut,
      durationSec: finalProbe.duration || null,
      resolution: [finalProbe.width || 1080, finalProbe.height || 1920],
      steps,
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}
