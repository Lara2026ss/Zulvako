/**
 * ZALVRYX PLUS v7.0 — VIDEO DIRECTOR (UNIFIED EDITORIAL SCENE-GRAPH COMPILER)
 * Compiles `TimelineProjectV7` -> Remotion (`EditorialExplainer`) + SVG 2.0 (`@resvg/resvg-js`)
 * + `MusicStudio` BGM + Auto-Foley SFX Sync + FFmpeg Sidechain Ducking (-14 LUFS) + Preview Contact Sheet.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  execBinary,
  findFfmpegBinaries,
  mixSfxEventsWithFfmpeg,
  parseSrtContent,
  probeMedia,
  SFX_PRESETS,
} from "../../studio/src/media/ffmpeg-utils.mjs";
import { resolveVideoStyle } from "./video-styles.mjs";
import { renderSvgToPng } from "./video-vector-engine.mjs";
import { VideoCache, computeCacheKey } from "./video-cache.mjs";
import { synthesizeVoiceover } from "./video-voice.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUS_ROOT = path.resolve(__dirname, "..", "..");
const MOTIONWEB_DIR = path.join(PLUS_ROOT, "studio", "scripts", "motionweb");
const MUSICSTUDIO_ENGINE = path.join(PLUS_ROOT, "studio", "scripts", "musicstudio", "engine.py");

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
}

function buildMarkerLookup(timeline) {
  const map = new Map();
  if (timeline.markers && typeof timeline.markers === "object") {
    for (const [k, v] of Object.entries(timeline.markers)) {
      const num = Number(v);
      if (Number.isFinite(num)) map.set(String(k).trim().toLowerCase(), num);
    }
  }
  const srtRaw = timeline.srt_path && fs.existsSync(timeline.srt_path)
    ? fs.readFileSync(timeline.srt_path, "utf8")
    : timeline.srt || "";
  if (srtRaw) {
    const entries = parseSrtContent(srtRaw);
    for (let i = 0; i < entries.length; i++) {
      map.set(`srt_${i + 1}`, entries[i].start);
      const firstWords = entries[i].text.toLowerCase().split(/\s+/).slice(0, 3).join(" ");
      if (firstWords) map.set(firstWords, entries[i].start);
    }
  }
  return map;
}

function resolveMarkerTime(el, markerMap, fallbackSec = 0) {
  if (Number.isFinite(Number(el.at_sec))) return Number(el.at_sec);
  if (el.at_marker) {
    const key = String(el.at_marker).trim().toLowerCase();
    if (markerMap.has(key)) return markerMap.get(key);
    for (const [mk, t] of markerMap.entries()) {
      if (mk.includes(key)) return t;
    }
  }
  return fallbackSec;
}

async function generateBgmWav(mood, durationSec, outWav, { noCache = false } = {}) {
  const dur = Math.max(2, Number(durationSec) || 4);
  const cache = new VideoCache();
  const key = computeCacheKey("foley", { kind: "bgm", mood, durationSec: Math.round(dur * 10) / 10 });
  if (!noCache) {
    const hit = cache.get("foley", key);
    if (hit?.artifact_path && fs.existsSync(hit.artifact_path)) {
      fs.copyFileSync(hit.artifact_path, outWav);
      return { ok: true, path: outWav, cache_hit: true };
    }
  }

  const jobJson = path.join(os.tmpdir(), `zmus_${Date.now()}.json`);
  fs.writeFileSync(
    jobJson,
    JSON.stringify({
      op: "compose_track",
      params: { outputPath: outWav, mood, durationSec: dur },
    }),
    "utf8"
  );
  try {
    const res = await execBinary("python", [MUSICSTUDIO_ENGINE, jobJson], 60_000);
    if (!res.ok) return { ok: false, error: res.stderr || res.stdout };
    const exists = fs.existsSync(outWav);
    if (exists && !noCache) {
      cache.put("foley", key, { artifactPath: outWav, meta: { mood, durationSec: dur } });
    }
    return { ok: exists, path: outWav, cache_hit: false };
  } finally {
    fs.rmSync(jobJson, { force: true });
  }
}

async function buildContactSheet(videoPath, outPng, durationSec) {
  const { ffmpeg } = findFfmpegBinaries();
  if (!ffmpeg) return null;
  const count = 6;
  const step = Math.max(0.2, durationSec / (count + 0.5));
  const inputs = [];
  const scales = [];
  const labels = [];
  for (let i = 0; i < count; i++) {
    const ts = Math.min(Math.max(0.1, (i + 0.5) * step), Math.max(0.2, durationSec - 0.1));
    inputs.push("-ss", ts.toFixed(2), "-i", videoPath);
    scales.push(`[${i}:v]scale=480:-1[s${i}]`);
    labels.push(`[s${i}]`);
  }
  const filter = `${scales.join(";")};${labels.slice(0, 3).join("")}hstack=3[top];${labels.slice(3, 6).join("")}hstack=3[bot];[top][bot]vstack=2[out]`;
  const r = await execBinary(ffmpeg, ["-y", "-hide_banner", ...inputs, "-filter_complex", filter, "-map", "[out]", "-frames:v", "1", outPng], 60_000);
  return r.ok && fs.existsSync(outPng) ? outPng : null;
}

function normalizeFlatScene(sc) {
  if ((Array.isArray(sc.elements) && sc.elements.length > 0) || !sc.type) {
    return sc;
  }
  const t = String(sc.type).toLowerCase();
  const durSec = Math.max(0.5, Number(sc.duration_sec || 4));
  const foley = sc.foley || sc.sfx;
  let el = null;

  if (t === "chapter_card") {
    el = {
      kind: "chapter_card",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { number: sc.chapter_number || sc.number || "01", title: sc.title || "Capítulo", subtitle: sc.subtitle },
    };
  } else if (t === "wireframe_app") {
    el = {
      kind: "wireframe_app",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      camera_keyframes: sc.camera_keyframes,
      props: { variant: sc.app_kind || sc.variant || "terminal", title: sc.title, lines: sc.lines, highlightLine: sc.highlightLine },
    };
  } else if (t === "odometer_counter" || t === "odometer") {
    el = {
      kind: "odometer",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { value: sc.to ?? sc.value ?? 86, prefix: sc.prefix, suffix: sc.suffix, label: sc.label },
    };
  } else if (t === "waffle_chart") {
    el = {
      kind: "waffle_chart",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { percent: sc.filled ?? sc.percent ?? 78, title: sc.title, subtitle: sc.label || sc.subtitle },
    };
  } else if (t === "bar_chart") {
    el = {
      kind: "bar_chart",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { title: sc.title, items: sc.items },
    };
  } else if (t === "callout_chip") {
    el = {
      kind: "callout_chip",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { text: sc.text || sc.title, eyebrow: sc.eyebrow },
    };
  } else if (t === "stamp_badge" || t === "stamp") {
    el = {
      kind: "stamp",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { text: sc.text || sc.title || "VERIFICADO", subtext: sc.subtext, rotateDeg: sc.rotateDeg, shake: sc.impact_shake ?? sc.shake },
    };
  } else if (t === "cutaway_frame") {
    el = {
      kind: "cutaway_frame",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      mediaSrc: sc.mediaSrc,
      props: { caption: sc.caption },
    };
  } else if (t === "code_diff") {
    el = {
      kind: "code_diff",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { filename: sc.filename, language: sc.language, lines: sc.lines, startLine: sc.startLine },
    };
  } else if (t === "diagram_flow") {
    el = {
      kind: "diagram_flow",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { title: sc.title, nodes: sc.nodes, edges: sc.edges, direction: sc.direction, activeNodeId: sc.activeNodeId },
    };
  } else if (t === "receipt_scroll") {
    el = {
      kind: "receipt_scroll",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { title: sc.title, subtitle: sc.subtitle, items: sc.items, totalLabel: sc.totalLabel, totalValue: sc.totalValue },
    };
  } else if (t === "subtitle_burner") {
    el = {
      kind: "subtitle_burner",
      at_sec: 0,
      dur_sec: durSec,
      sfx: foley,
      props: { wordTimings: sc.wordTimings, wordsPerChunk: sc.wordsPerChunk, bottomOffset: sc.bottomOffset },
    };
  }

  if (!el) return sc;
  return { ...sc, elements: [el] };
}

export async function resolveTimelineVoiceScript(timeline = {}, ctx = {}) {
  const vs = timeline?.audio?.voice_script;
  if (!vs) return { timeline, voiceMeta: null };
  const opts = typeof vs === "string"
    ? { text: vs, provider: timeline.audio?.voice_provider || "auto", voice: timeline.audio?.voice || "", rate: timeline.audio?.rate || 0, marker_words: timeline.audio?.marker_words || {}, no_cache: Boolean(timeline.no_cache) }
    : { no_cache: Boolean(timeline.no_cache), ...vs };
  const voiceRes = await synthesizeVoiceover(opts, ctx);
  const mergedMarkers = { ...(timeline.markers || {}), ...(voiceRes.markers || {}) };
  const enriched = {
    ...timeline,
    markers: mergedMarkers,
    word_timings: voiceRes.words || [],
    audio: {
      ...(timeline.audio || {}),
      voice_path: voiceRes.audio_path,
      srt_path: voiceRes.srt_path,
    },
  };
  return { timeline: enriched, voiceMeta: voiceRes };
}

export function compileTimelineProject(timeline = {}, { stageMedia = false, jobId: customJobId, extraMarkers = null, wordTimings = null } = {}) {
  const styleSpec = resolveVideoStyle(timeline.style || "editorial-explainer");
  const isPreview = Boolean(timeline.preview);
  const baseRes = timeline.resolution || styleSpec.resolution;
  const width = isPreview ? (baseRes.height > baseRes.width ? 720 : 1280) : Number(baseRes.width || 1920);
  const height = isPreview ? (baseRes.height > baseRes.width ? 1280 : 720) : Number(baseRes.height || 1080);
  const fps = isPreview ? 24 : Number(baseRes.fps || 60);
  const crf = isPreview ? 26 : Number(timeline.crf || 17);

  const rawScenes = Array.isArray(timeline.scenes) ? timeline.scenes : [];
  if (rawScenes.length === 0) throw new Error("TimelineProjectV7 requiere al menos 1 escena en 'scenes'.");

  const jobId = customJobId || crypto.randomBytes(5).toString("hex");
  const publicStageRel = path.posix.join("_zalvryx_tmp", jobId);
  const publicStageAbs = path.join(MOTIONWEB_DIR, "public", "_zalvryx_tmp", jobId);

  const markerMap = buildMarkerLookup(
    extraMarkers ? { ...timeline, markers: { ...(timeline.markers || {}), ...extraMarkers } } : timeline
  );
  const resolvedWordTimings = Array.isArray(wordTimings)
    ? wordTimings
    : Array.isArray(timeline.word_timings)
    ? timeline.word_timings
    : [];
  const sfxEvents = [];
  let sceneStartSec = 0;

  if (stageMedia) {
    fs.mkdirSync(publicStageAbs, { recursive: true });
  }

  const compiledScenes = rawScenes.map((rawSc, sIdx) => {
    const sc = normalizeFlatScene(rawSc);
    const durSec = Math.max(0.5, Number(sc.duration_sec || 4));
    const sceneAtSec = sc.at_marker ? resolveMarkerTime(sc, markerMap, sceneStartSec) : sceneStartSec;
    const compiledElements = (sc.elements || []).map((el, eIdx) => {
      const atSec = resolveMarkerTime(el, markerMap, 0);
      const absTimeSec = sceneAtSec + atSec;
      let stagedMedia = el.mediaSrc || el.props?.mediaSrc || null;

      if (stageMedia) {
        // Render inline SVG to PNG and stage in public/
        if (el.kind === "svg" && el.props?.svg && !stagedMedia) {
          const svgPng = path.join(publicStageAbs, `svg_${sIdx}_${eIdx}.png`);
          renderSvgToPng(el.props.svg, svgPng, { width: el.width });
          stagedMedia = `${publicStageRel}/svg_${sIdx}_${eIdx}.png`;
        } else if (stagedMedia && !/^https?:\/\//i.test(stagedMedia) && fs.existsSync(stagedMedia)) {
          const baseName = `${sIdx}_${eIdx}_${path.basename(stagedMedia)}`;
          fs.copyFileSync(path.resolve(stagedMedia), path.join(publicStageAbs, baseName));
          stagedMedia = `${publicStageRel}/${baseName}`;
        }
      }

      // Collect Auto-Foley SFX event
      if (timeline.audio?.auto_foley !== false && el.sfx) {
        const sfxName = String(el.sfx).toLowerCase();
        const mappedPreset = SFX_PRESETS.includes(sfxName)
          ? sfxName
          : sfxName === "chime_resolve"
          ? "pop"
          : sfxName === "stamp"
          ? "thud"
          : "click";
        sfxEvents.push({
          preset: mappedPreset,
          startSec: Number(absTimeSec.toFixed(3)),
          volume: mappedPreset === "whoosh" ? 0.42 : 0.55,
        });
      }

      return {
        ...el,
        at_sec: atSec,
        dur_sec: Math.max(0.3, Number(el.dur_sec || durSec - atSec)),
        ...(stagedMedia ? { mediaSrc: stagedMedia } : {}),
      };
    });

    sceneStartSec += durSec;
    return { ...sc, duration_sec: durSec, elements: compiledElements };
  });

  const totalDurSec = sceneStartSec;
  const totalFrames = Math.max(30, Math.round(totalDurSec * fps));

  return {
    jobId,
    styleSpec,
    isPreview,
    width,
    height,
    fps,
    crf,
    totalDurSec,
    totalFrames,
    compiledScenes,
    sfxEvents,
    wordTimings: resolvedWordTimings,
    publicStageRel,
    publicStageAbs,
    cleanupStage: () => fs.rmSync(publicStageAbs, { recursive: true, force: true }),
  };
}

export async function directEditorialVideo(rawTimeline = {}, options = {}) {
  const signal = options?.signal || null;
  const emitLog = (level, msg) => {
    if (typeof options?.onLog === "function") {
      try { options.onLog(level, "video-director", msg); } catch {}
    }
  };
  const totalSw = Date.now();
  const { ffmpeg } = findFfmpegBinaries();
  if (!ffmpeg) throw new Error("ffmpeg no encontrado en PATH.");

  const { timeline, voiceMeta } = await resolveTimelineVoiceScript(rawTimeline, { signal });
  const noCache = Boolean(timeline.no_cache);
  const renderCache = new VideoCache(timeline.cache_dir ? { cacheDir: timeline.cache_dir } : {});
  const externalFiles = [timeline.audio?.voice_path, timeline.srt_path].filter(Boolean);
  const renderKey = computeCacheKey("render", {
    style: timeline.style || "editorial-explainer",
    preview: Boolean(timeline.preview),
    resolution: timeline.resolution || null,
    crf: timeline.crf || null,
    markers: timeline.markers || null,
    audio: timeline.audio || null,
    scenes: timeline.scenes || [],
  }, externalFiles);

  const outPath = path.resolve(timeline.output_path || path.join(os.tmpdir(), `zalvryx_direct_${renderKey.slice(0, 10)}.mp4`));
  ensureDir(outPath);

  if (!noCache) {
    const hit = renderCache.get("render", renderKey);
    if (hit?.artifact_path && fs.existsSync(hit.artifact_path)) {
      if (path.resolve(hit.artifact_path) !== outPath) {
        fs.copyFileSync(hit.artifact_path, outPath);
      }
      return {
        ok: true,
        cache_hit: true,
        style: hit.style || timeline.style || "editorial-explainer",
        preview: Boolean(timeline.preview),
        output_path: outPath,
        resolution: hit.resolution || null,
        duration_sec: hit.duration_sec || 0,
        total_ms: Date.now() - totalSw,
        voice_cache_hit: voiceMeta?.cache_hit ?? null,
        _mcp_images: [],
      };
    }
  }

  const compiled = compileTimelineProject(timeline, { stageMedia: true });
  const {
    jobId,
    styleSpec,
    isPreview,
    width,
    height,
    fps,
    crf,
    totalDurSec,
    totalFrames,
    compiledScenes,
    sfxEvents,
    wordTimings,
    publicStageAbs,
  } = compiled;

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zdir-"));
  const propsFile = path.join(tmpDir, "props.json");
  const videoRawMp4 = path.join(tmpDir, "remotion_raw.mp4");

  try {
    fs.writeFileSync(
      propsFile,
      JSON.stringify({
        styleSpec,
        width,
        height,
        fps,
        durationInFrames: totalFrames,
        scenes: compiledScenes,
        wordTimings,
        subtitlesEnabled: timeline.audio?.subtitles !== false,
      }),
      "utf8"
    );

    // 1. Render Remotion EditorialExplainer
    emitLog("info", { stage: "remotion_render_start", jobId, style: styleSpec.id, preview: isPreview, frames: totalFrames });
    const remotionStart = Date.now();
    const isWin = process.platform === "win32";
    const npxBin = isWin ? "npx.cmd" : "npx";
    const remRes = await execBinary(
      npxBin,
      [
        "remotion",
        "render",
        "src/index.ts",
        "EditorialExplainer",
        videoRawMp4,
        "--props",
        propsFile,
        "--crf",
        String(crf),
        "--codec",
        "h264",
        "--pixel-format",
        "yuv420p",
      ],
      600_000,
      { cwd: MOTIONWEB_DIR, signal }
    );
    if (!remRes.ok || !fs.existsSync(videoRawMp4)) {
      throw new Error(`Remotion render falló: ${remRes.stderr || remRes.stdout}`);
    }
    const remotionMs = Date.now() - remotionStart;
    emitLog("info", { stage: "remotion_render_done", jobId, remotion_ms: remotionMs });

    // 2. Audio pipeline: Voice + MusicStudio BGM + Sidechain Ducking + Auto-Foley SFX + -14 LUFS
    const audioCfg = timeline.audio || {};
    const voicePath = audioCfg.voice_path && fs.existsSync(audioCfg.voice_path) ? path.resolve(audioCfg.voice_path) : null;
    const targetLufs = Number(audioCfg.target_lufs ?? styleSpec.audio.targetLufs ?? -14);
    const bgmWav = path.join(tmpDir, "bgm.wav");
    const bgmMood = audioCfg.music_mood || styleSpec.audio.musicMood;
    const hasBgm = bgmMood ? (await generateBgmWav(bgmMood, totalDurSec, bgmWav, { noCache })).ok : false;

    let currentVideo = videoRawMp4;

    if (voicePath || hasBgm) {
      const mixedMp4 = path.join(tmpDir, "with_bgm_voice.mp4");
      const musicVol = Number(audioCfg.music_volume ?? styleSpec.audio.musicVolume ?? 0.20);

      if (voicePath && hasBgm) {
        const filter = [
          `[1:a]highpass=f=80,equalizer=f=3000:width_type=o:width=1.5:g=2.0,asplit=2[v_mix][v_sc]`,
          `[2:a]volume=${musicVol},afade=t=in:st=0:d=0.6,afade=t=out:st=${Math.max(0.2, totalDurSec - 0.8).toFixed(2)}:d=0.8[m_raw]`,
          `[m_raw][v_sc]sidechaincompress=threshold=0.028:ratio=6:attack=25:release=320[m_duck]`,
          `[v_mix][m_duck]amix=inputs=2:duration=first:normalize=0[aout]`,
        ].join(";");
        const mr = await execBinary(ffmpeg, [
          "-y", "-hide_banner", "-i", currentVideo, "-i", voicePath, "-i", bgmWav,
          "-filter_complex", filter, "-map", "0:v", "-map", "[aout]",
          "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", mixedMp4,
        ], 180_000, { signal });
        if (!mr.ok) throw new Error(`Audio mix falló: ${mr.stderr}`);
        currentVideo = mixedMp4;
      } else if (hasBgm) {
        const mr = await execBinary(ffmpeg, [
          "-y", "-hide_banner", "-i", currentVideo, "-i", bgmWav,
          "-filter_complex", `[1:a]volume=${musicVol},afade=t=in:st=0:d=0.4,afade=t=out:st=${Math.max(0.2, totalDurSec - 0.6).toFixed(2)}:d=0.6[aout]`,
          "-map", "0:v", "-map", "[aout]",
          "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", mixedMp4,
        ], 180_000, { signal });
        if (!mr.ok) throw new Error(`BGM mux falló: ${mr.stderr}`);
        currentVideo = mixedMp4;
      } else if (voicePath) {
        const mr = await execBinary(ffmpeg, [
          "-y", "-hide_banner", "-i", currentVideo, "-i", voicePath,
          "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", mixedMp4,
        ], 180_000, { signal });
        if (!mr.ok) throw new Error(`Voice mux falló: ${mr.stderr}`);
        currentVideo = mixedMp4;
      }
    }

    // Mix Auto-Foley SFX events
    if (sfxEvents.length > 0) {
      const sfxMp4 = path.join(tmpDir, "with_sfx.mp4");
      const sfxRes = await mixSfxEventsWithFfmpeg({
        inputPath: currentVideo,
        outputPath: sfxMp4,
        events: sfxEvents,
      });
      if (!sfxRes.ok) throw new Error(`Auto-Foley SFX falló: ${sfxRes.error}`);
      currentVideo = sfxMp4;
    }

    // Final broadcast loudness normalization (-14 LUFS) + faststart
    const probePreNorm = await probeMedia(currentVideo);
    if (probePreNorm.hasAudio) {
      const normRes = await execBinary(ffmpeg, [
        "-y", "-hide_banner", "-i", currentVideo,
        "-af", `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11`,
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", outPath,
      ], 180_000, { signal });
      if (!normRes.ok) throw new Error(`Loudnorm falló: ${normRes.stderr}`);
    } else {
      fs.copyFileSync(currentVideo, outPath);
    }

    const finalProbe = await probeMedia(outPath);

    // Measure integrated LUFS if audio present
    let measuredLufs = null;
    if (finalProbe.hasAudio) {
      const lufsProbe = await execBinary(ffmpeg, [
        "-hide_banner", "-i", outPath, "-af", `loudnorm=I=${targetLufs}:TP=-1.5:LRA=11:print_format=json`, "-f", "null", "-",
      ], 60_000);
      const m = String(lufsProbe.stderr || "").match(/"input_i"\s*:\s*"(-?\d+(?:\.\d+)?)"/);
      if (m) measuredLufs = Number(m[1]);
    }

    let contactSheetPath = null;
    if (isPreview || timeline.contact_sheet) {
      const csOut = outPath.replace(/\.mp4$/i, "_contact_sheet.png");
      contactSheetPath = await buildContactSheet(outPath, csOut, totalDurSec);
    }

    if (!noCache && fs.existsSync(outPath)) {
      renderCache.put("render", renderKey, {
        artifactPath: outPath,
        meta: {
          style: styleSpec.id,
          preview: isPreview,
          resolution: { width, height, fps },
          duration_sec: finalProbe.duration || totalDurSec,
        },
      });
    }

    return {
      ok: true,
      cache_hit: false,
      style: styleSpec.id,
      preview: isPreview,
      output_path: outPath,
      resolution: { width, height, fps },
      duration_sec: finalProbe.duration || totalDurSec,
      remotion_render_ms: remotionMs,
      total_ms: Date.now() - totalSw,
      foley_events_count: sfxEvents.length,
      bgm_included: hasBgm,
      voice_provider: voiceMeta?.provider_used || null,
      voice_cache_hit: voiceMeta?.cache_hit ?? null,
      word_timings_count: wordTimings.length,
      target_lufs: targetLufs,
      measured_lufs: measuredLufs,
      contact_sheet_path: contactSheetPath,
      _mcp_images: contactSheetPath ? [{ path: contactSheetPath, mimeType: "image/png" }] : [],
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(publicStageAbs, { recursive: true, force: true });
  }
}
