/**
 * Single-Turn TTS & Multi-Beat Expressive Dialogue Handlers for TikTokPipeline.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildDynamicHighlightAssContent,
  execBinary,
  findFfmpegBinaries,
  mixSfxEventsWithFfmpeg,
  parseSrtContent,
  probeMedia,
  splitEntriesToWords,
} from "../../media/ffmpeg-utils.mjs";
import {
  EMOTION_PROSODY_MAP,
  buildPhraseSegments,
  checkEdgeTts,
  parseSapiRate,
  resolveDefaultEdgeVoice,
  segmentsToSrt,
  synthesizeEdgeBeatPython,
  synthesizeWindowsSapi,
} from "./tts-providers.mjs";

export async function runGenerateTts({ args }) {
  const text = String(args.text || "").trim();
  if (!text) return { ok: false, error: "Se requiere 'text' no vacío." };
  if (!args.outputPath) return { ok: false, error: "Se requiere 'outputPath' (.wav o .mp3)." };

  const outPath = path.resolve(args.outputPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const wantMp3 = outPath.toLowerCase().endsWith(".mp3");

  const pref = String(args.provider || "auto").toLowerCase();
  const edgeInfo = pref === "windows-sapi" ? { available: false } : await checkEdgeTts();
  const wantSrt = args.generateSrt !== false;
  const srtPath = wantSrt ? path.resolve(args.srtOutputPath || outPath.replace(/\.[^.]+$/, ".srt")) : null;
  const timingsPath = args.timingsOutputPath
    ? path.resolve(args.timingsOutputPath)
    : outPath.replace(/\.[^.]+$/, ".timings.json");

  let usedProvider = null;
  let segments = [];
  const tempFiles = [];

  try {
    if (edgeInfo.available) {
      usedProvider = "edge-tts";
      const mediaTarget = wantMp3
        ? outPath
        : path.join(os.tmpdir(), `zulvako_edge_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.mp3`);
      if (!wantMp3) tempFiles.push(mediaTarget);

      const edgeArgs =
        edgeInfo.mode === "python_module"
          ? ["-m", "edge_tts", "--text", text, "--write-media", mediaTarget]
          : ["--text", text, "--write-media", mediaTarget];
      if (args.voice) edgeArgs.push("--voice", String(args.voice));
      if (args.rate) edgeArgs.push("--rate", String(args.rate));
      if (srtPath) edgeArgs.push("--write-subtitles", srtPath);

      const bin = edgeInfo.mode === "python_module" ? "python" : "edge-tts";
      const res = await execBinary(bin, edgeArgs, 120_000);
      if (!res.ok) return { ok: false, error: `edge-tts falló: ${res.stderr}` };

      if (!wantMp3) {
        const { ffmpeg } = findFfmpegBinaries();
        if (!ffmpeg) return { ok: false, error: "ffmpeg requerido para convertir salida de edge-tts a WAV." };
        const conv = await execBinary(ffmpeg, ["-y", "-i", mediaTarget, outPath], 60_000);
        if (!conv.ok) return { ok: false, error: conv.stderr };
      }
      if (srtPath && fs.existsSync(srtPath)) {
        segments = parseSrtContent(fs.readFileSync(srtPath, "utf8")).map((s, i) => ({ index: i + 1, ...s }));
      }
    } else {
      if (pref === "edge-tts") {
        return { ok: false, error: "edge-tts no está instalado en este sistema." };
      }
      usedProvider = "windows-sapi";
      const wavTarget = wantMp3
        ? path.join(os.tmpdir(), `zulvako_sapi_${Date.now()}_${crypto.randomUUID().slice(0, 8)}.wav`)
        : outPath;
      if (wantMp3) tempFiles.push(wavTarget);

      const res = await synthesizeWindowsSapi(text, wavTarget, { voice: args.voice, rate: args.rate });
      if (!res.ok) return { ok: false, error: res.error };

      if (wantMp3) {
        const { ffmpeg } = findFfmpegBinaries();
        if (!ffmpeg) return { ok: false, error: "ffmpeg requerido para convertir WAV a MP3." };
        const conv = await execBinary(ffmpeg, ["-y", "-i", wavTarget, "-c:a", "libmp3lame", "-b:a", "192k", outPath], 60_000);
        if (!conv.ok) return { ok: false, error: conv.stderr };
      }
    }

    const probed = await probeMedia(outPath);
    const durationSec = probed.ok ? probed.duration : null;

    if (segments.length === 0) {
      segments = buildPhraseSegments(text, durationSec || 3);
      if (srtPath) {
        fs.writeFileSync(srtPath, segmentsToSrt(segments), "utf8");
      }
    }

    fs.writeFileSync(timingsPath, JSON.stringify({ text, durationSec, provider: usedProvider, segments }, null, 2), "utf8");

    return {
      ok: true,
      provider: usedProvider,
      outputPath: outPath,
      durationSec,
      srtPath,
      timingsPath,
      segmentsCount: segments.length,
      segments,
    };
  } finally {
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {}
    }
  }
}

export async function runExpressiveDialogue({ args }) {
  const beats = Array.isArray(args.beats) ? args.beats : [];
  if (beats.length === 0) {
    return { ok: false, error: "Se requiere un array 'beats' con al menos 1 beat." };
  }
  if (!args.outputAudioPath) {
    return { ok: false, error: "Se requiere 'outputAudioPath' (.wav)." };
  }

  const { ffmpeg } = findFfmpegBinaries();
  if (!ffmpeg) return { ok: false, error: "ffmpeg no encontrado en PATH." };

  const fps = Math.max(1, Number(args.fps || 30));
  const outAudioPath = path.resolve(args.outputAudioPath);
  const outTimelinePath = path.resolve(
    args.outputTimelinePath || outAudioPath.replace(/\.[^.]+$/, ".timeline.json")
  );
  const outAssPath = path.resolve(args.outputAssPath || outAudioPath.replace(/\.[^.]+$/, ".ass"));

  fs.mkdirSync(path.dirname(outAudioPath), { recursive: true });
  fs.mkdirSync(path.dirname(outTimelinePath), { recursive: true });
  fs.mkdirSync(path.dirname(outAssPath), { recursive: true });

  const pref = String(args.provider || "auto").toLowerCase();
  const edgeInfo = pref === "windows-sapi" ? { available: false, mode: null } : await checkEdgeTts();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_expr_dlg_"));

  try {
    const wavParts = [];
    const beatTimelines = [];
    const allWords = [];
    const sfxEvents = [];
    const providersUsed = new Set();
    let cursorSec = 0;

    for (let i = 0; i < beats.length; i++) {
      const beat = beats[i] || {};
      const speaker = String(beat.speaker || "human").trim();
      const text = String(beat.text || "").trim();
      const emotion = String(beat.emotion || "talking").trim().toLowerCase();
      const prosody = EMOTION_PROSODY_MAP[emotion] || EMOTION_PROSODY_MAP.talking;
      const rate = beat.rate !== undefined ? String(beat.rate) : prosody.rate;
      const pitch = beat.pitch !== undefined ? String(beat.pitch) : prosody.pitch;
      const volume = beat.volume !== undefined ? String(beat.volume) : prosody.volume || "+0%";
      const gainDb = Number(prosody.gainDb || 0);
      const edgeVoice = beat.voice ? String(beat.voice) : resolveDefaultEdgeVoice(speaker, args.voices);
      const pauseAfter = beat.pauseAfter !== undefined ? Math.max(0, Number(beat.pauseAfter)) : 0.2;
      const dynAfArgs =
        gainDb > 0
          ? ["-af", `volume=${gainDb.toFixed(1)}dB,alimiter=limit=0.95`]
          : gainDb < 0
            ? ["-af", `volume=${gainDb.toFixed(1)}dB`]
            : [];

      const beatStartSec = Number(cursorSec.toFixed(4));
      let beatDurationSec = 0;
      let beatWordsRaw = [];
      let beatProvider = "silence";

      if (text) {
        const beatWav = path.join(workDir, `beat_${i}.wav`);
        let synthesized = false;

        if (edgeInfo.available && pref !== "windows-sapi") {
          if (edgeInfo.mode === "python_module") {
            const mp3Tmp = path.join(workDir, `beat_${i}.mp3`);
            const wordsJsonTmp = path.join(workDir, `beat_${i}.words.json`);
            const pyRes = await synthesizeEdgeBeatPython({
              text,
              voice: edgeVoice,
              rate,
              pitch,
              volume,
              mp3OutPath: mp3Tmp,
              wordsJsonPath: wordsJsonTmp,
            });
            if (pyRes.ok && fs.existsSync(mp3Tmp) && fs.statSync(mp3Tmp).size > 0) {
              const conv = await execBinary(
                ffmpeg,
                ["-y", "-i", mp3Tmp, ...dynAfArgs, "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", beatWav],
                60_000
              );
              if (conv.ok) {
                synthesized = true;
                beatProvider = "edge-tts";
                beatWordsRaw = Array.isArray(pyRes.words) ? pyRes.words : [];
              }
            }
          } else {
            const mp3Tmp = path.join(workDir, `beat_${i}.mp3`);
            const srtTmp = path.join(workDir, `beat_${i}.srt`);
            const cliArgs = [
              "--text", text, "--voice", edgeVoice, "--rate", rate, "--pitch", pitch, "--volume", volume,
              "--write-media", mp3Tmp, "--write-subtitles", srtTmp,
            ];
            const cliRes = await execBinary("edge-tts", cliArgs, 90_000);
            if (cliRes.ok && fs.existsSync(mp3Tmp)) {
              const conv = await execBinary(
                ffmpeg,
                ["-y", "-i", mp3Tmp, ...dynAfArgs, "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", beatWav],
                60_000
              );
              if (conv.ok) {
                synthesized = true;
                beatProvider = "edge-tts";
                if (fs.existsSync(srtTmp)) {
                  beatWordsRaw = splitEntriesToWords(parseSrtContent(fs.readFileSync(srtTmp, "utf8")));
                }
              }
            }
          }
        }

        if (!synthesized) {
          if (pref === "edge-tts") {
            return { ok: false, error: `edge-tts falló al sintetizar beat #${i + 1} ('${text.slice(0, 40)}').` };
          }
          const rawSapiWav = path.join(workDir, `beat_${i}_sapi.wav`);
          const sapiRate = parseSapiRate(beat.rate, prosody.sapiRate);
          const sapiVoice = beat.voice && !/Neural$/i.test(String(beat.voice)) ? String(beat.voice) : undefined;
          const sapiRes = await synthesizeWindowsSapi(text, rawSapiWav, { voice: sapiVoice, rate: sapiRate });
          if (!sapiRes.ok) {
            return { ok: false, error: `Falló Windows SAPI en beat #${i + 1}: ${sapiRes.error}` };
          }
          const conv = await execBinary(
            ffmpeg,
            ["-y", "-i", rawSapiWav, ...dynAfArgs, "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", beatWav],
            60_000
          );
          if (!conv.ok) return { ok: false, error: `Error normalizando WAV de beat #${i + 1}: ${conv.stderr}` };
          beatProvider = "windows-sapi";
        }

        providersUsed.add(beatProvider);
        const bProbe = await probeMedia(beatWav);
        beatDurationSec = bProbe.ok && bProbe.duration > 0 ? bProbe.duration : Math.max(0.4, text.length * 0.065);
        wavParts.push(beatWav);

        const normalizedRaw =
          beatWordsRaw.length > 0
            ? splitEntriesToWords(beatWordsRaw)
            : splitEntriesToWords([{ text, start: 0, end: beatDurationSec }]);

        const beatWords = normalizedRaw.map((w) => {
          const absStart = Number((beatStartSec + Math.max(0, Math.min(beatDurationSec, w.start))).toFixed(3));
          const absEnd = Number(
            Math.max(absStart + 0.04, beatStartSec + Math.min(beatDurationSec, Math.max(w.end, w.start + 0.04))).toFixed(3)
          );
          return {
            word: w.word, speaker, emotion, beatIndex: i + 1,
            start: absStart, end: absEnd,
            frameStart: Math.max(1, Math.floor(absStart * fps) + 1),
            frameEnd: Math.max(1, Math.ceil(absEnd * fps)),
          };
        });

        allWords.push(...beatWords);
        cursorSec += beatDurationSec;

        const beatEndSec = Number(cursorSec.toFixed(4));
        beatTimelines.push({
          index: i + 1, speaker, text, emotion, voice: edgeVoice, rate, pitch, volume,
          provider: beatProvider, startSec: beatStartSec, endSec: beatEndSec,
          durationSec: Number(beatDurationSec.toFixed(4)), pauseAfter,
          frameStart: Math.max(1, Math.floor(beatStartSec * fps) + 1),
          frameEnd: Math.max(1, Math.ceil(beatEndSec * fps)),
          words: beatWords,
        });
      } else {
        beatTimelines.push({
          index: i + 1, speaker, text: "", emotion: emotion || "silent_pause",
          voice: edgeVoice, rate, pitch, volume, provider: "silence",
          startSec: beatStartSec, endSec: beatStartSec, durationSec: 0, pauseAfter,
          frameStart: Math.max(1, Math.floor(beatStartSec * fps) + 1),
          frameEnd: Math.max(1, Math.ceil((beatStartSec + pauseAfter) * fps)),
          words: [],
        });
      }

      if (beat.sfx) {
        const sfxList = Array.isArray(beat.sfx) ? beat.sfx : [beat.sfx];
        for (const item of sfxList) {
          if (typeof item === "string") {
            sfxEvents.push({ preset: item, startSec: Number(beatStartSec.toFixed(3)), volume: 0.55, beatIndex: i + 1 });
          } else if (item && typeof item === "object") {
            const offset = Number(item.offsetSec ?? 0);
            const anchor = item.at === "end" ? cursorSec : beatStartSec;
            sfxEvents.push({
              preset: item.preset, path: item.path,
              startSec: Number(Math.max(0, anchor + offset).toFixed(3)),
              volume: item.volume ?? 0.55, beatIndex: i + 1,
            });
          }
        }
      }

      if (pauseAfter > 0) {
        const silWav = path.join(workDir, `silence_${i}.wav`);
        const silRes = await execBinary(
          ffmpeg,
          ["-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", pauseAfter.toFixed(4), "-c:a", "pcm_s16le", silWav],
          30_000
        );
        if (!silRes.ok) return { ok: false, error: `Error generando pausa de silencio: ${silRes.stderr}` };
        wavParts.push(silWav);
        cursorSec += pauseAfter;
      }
    }

    if (wavParts.length === 0) {
      return { ok: false, error: "Los beats no produjeron audio ni pausas." };
    }

    const concatWav = sfxEvents.length > 0 ? path.join(workDir, "dialogue_concat.wav") : outAudioPath;
    if (wavParts.length === 1) {
      fs.copyFileSync(wavParts[0], concatWav);
    } else {
      const ffConcatArgs = ["-y"];
      for (const p of wavParts) ffConcatArgs.push("-i", p);
      const inTags = wavParts.map((_, idx) => `[${idx}:a]`).join("");
      ffConcatArgs.push(
        "-filter_complex", `${inTags}concat=n=${wavParts.length}:v=0:a=1[aout]`,
        "-map", "[aout]", "-ar", "44100", "-ac", "1", "-c:a", "pcm_s16le", concatWav
      );
      const cRes = await execBinary(ffmpeg, ffConcatArgs, 120_000);
      if (!cRes.ok) return { ok: false, error: `Error concatenando beats de diálogo: ${cRes.stderr}` };
    }

    if (sfxEvents.length > 0) {
      const mixRes = await mixSfxEventsWithFfmpeg({
        inputPath: concatWav, outputPath: outAudioPath, events: sfxEvents, audioChannels: 1,
      });
      if (!mixRes.ok) return { ok: false, error: `Error mezclando SFX en diálogo: ${mixRes.error}` };
    }

    const finalProbe = await probeMedia(outAudioPath);
    const totalDurationSec = Number((finalProbe.ok ? finalProbe.duration : cursorSec).toFixed(4));
    const totalFrames = Math.max(1, Math.ceil(totalDurationSec * fps));

    const assContent = buildDynamicHighlightAssContent(allWords, {
      width: args.width || 1080, height: args.height || 1920,
      wordsPerChunk: args.wordsPerChunk || 3,
      highlightColor: args.highlightColor || "&H00FFE066&",
      inactiveColor: args.inactiveColor || "&H00FFFFFF&",
      position: args.position || "lower", marginV: args.marginV,
      fontName: args.fontName || "Arial", fontSize: args.fontSize || 64,
      backgroundBox: Boolean(args.backgroundBox),
    });
    fs.writeFileSync(outAssPath, assContent, "utf8");

    const timeline = {
      fps, durationSec: totalDurationSec, totalFrames,
      providers: Array.from(providersUsed), audioPath: outAudioPath, assPath: outAssPath,
      beats: beatTimelines, words: allWords, sfxEvents,
    };
    fs.writeFileSync(outTimelinePath, JSON.stringify(timeline, null, 2), "utf8");

    return {
      ok: true,
      providers: Array.from(providersUsed),
      outputAudioPath: outAudioPath,
      outputTimelinePath: outTimelinePath,
      outputAssPath: outAssPath,
      fps, durationSec: totalDurationSec, totalFrames,
      beatsCount: beatTimelines.length, wordsCount: allWords.length, sfxCount: sfxEvents.length,
    };
  } finally {
    try {
      fs.rmSync(workDir, { recursive: true, force: true });
    } catch {}
  }
}
