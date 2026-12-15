/**
 * ZALVRYX TIKTOK PIPELINE DOMAIN v5.0 — $0 TTS & END-TO-END SHORT BUILDER
 * Generates free local/CLI TTS (edge-tts or Windows SAPI System.Speech fallback) with SRT/JSON timings,
 * and orchestrates full 1080x1920 TikTok shorts (Blender renders + TTS + FFmpeg mixing + subtitles).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import {
  buildDynamicHighlightAssContent,
  execBinary,
  findFfmpegBinaries,
  mixSfxEventsWithFfmpeg,
  parseSrtContent,
  probeMedia,
  splitEntriesToWords,
} from "../media/ffmpeg-utils.mjs";

const EMOTION_PROSODY_MAP = {
  talking: { rate: "+0%", pitch: "+0Hz", volume: "+0%", gainDb: 0, sapiRate: 0 },
  neutral: { rate: "+0%", pitch: "+0Hz", volume: "+0%", gainDb: 0, sapiRate: 0 },
  idle: { rate: "+0%", pitch: "+0Hz", volume: "+0%", gainDb: 0, sapiRate: 0 },
  silent_pause: { rate: "+0%", pitch: "+0Hz", volume: "+0%", gainDb: 0, sapiRate: 0 },
  serious: { rate: "-8%", pitch: "-5Hz", volume: "+0%", gainDb: 0, sapiRate: -1 },
  deadpan: { rate: "-6%", pitch: "-4Hz", volume: "+0%", gainDb: 0, sapiRate: -1 },
  scared: { rate: "+15%", pitch: "+12Hz", volume: "+18%", gainDb: 2.0, sapiRate: 2 },
  shout: { rate: "+18%", pitch: "+16Hz", volume: "+35%", gainDb: 3.5, sapiRate: 3 },
  excited: { rate: "+14%", pitch: "+10Hz", volume: "+12%", gainDb: 1.5, sapiRate: 2 },
  happy: { rate: "+8%", pitch: "+6Hz", volume: "+6%", gainDb: 0.8, sapiRate: 1 },
  thinking: { rate: "-10%", pitch: "-2Hz", volume: "-4%", gainDb: -0.5, sapiRate: -2 },
  relieved: { rate: "-5%", pitch: "-3Hz", volume: "+0%", gainDb: 0, sapiRate: -1 },
  whisper: { rate: "-12%", pitch: "-6Hz", volume: "-25%", gainDb: -4.0, sapiRate: -2 },
};

function resolveDefaultEdgeVoice(speaker, voicesMap = {}) {
  const sp = String(speaker || "human").trim();
  if (voicesMap && typeof voicesMap === "object") {
    if (voicesMap[sp]) return voicesMap[sp];
    const lowerKey = Object.keys(voicesMap).find((k) => k.toLowerCase() === sp.toLowerCase());
    if (lowerKey) return voicesMap[lowerKey];
  }
  if (/gemini|star|ai|estrella|assistant|bot|fem|cleo/i.test(sp)) {
    return "es-MX-DaliaNeural";
  }
  return "es-MX-JorgeNeural";
}

function parseSapiRate(rateArg, fallback = 0) {
  if (rateArg === undefined || rateArg === null || rateArg === "") return fallback;
  if (typeof rateArg === "number") return Math.max(-10, Math.min(10, Math.round(rateArg)));
  const str = String(rateArg).trim();
  const pct = str.match(/^([+-]?\d+(?:\.\d+)?)%$/);
  if (pct) {
    return Math.max(-10, Math.min(10, Math.round(Number(pct[1]) / 6)));
  }
  const n = Number(str);
  return Number.isFinite(n) ? Math.max(-10, Math.min(10, Math.round(n))) : fallback;
}

async function synthesizeEdgeBeatPython({ text, voice, rate, pitch, volume, mp3OutPath, wordsJsonPath }) {
  const pyCode = `
import asyncio, json, os, sys
import edge_tts

async def main():
    text = os.environ["ZALVRYX_BEAT_TEXT"]
    voice = os.environ["ZALVRYX_BEAT_VOICE"]
    rate = os.environ["ZALVRYX_BEAT_RATE"]
    pitch = os.environ["ZALVRYX_BEAT_PITCH"]
    volume = os.environ.get("ZALVRYX_BEAT_VOLUME", "+0%")
    out_mp3 = os.environ["ZALVRYX_BEAT_MP3"]
    out_json = os.environ["ZALVRYX_BEAT_WORDS_JSON"]

    comm = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch, volume=volume, boundary="WordBoundary")
    words = []
    with open(out_mp3, "wb") as f:
        async for chunk in comm.stream():
            ctype = chunk.get("type")
            if ctype == "audio":
                f.write(chunk["data"])
            elif ctype in ("WordBoundary", "SentenceBoundary"):
                offset_sec = float(chunk.get("offset", 0)) / 10_000_000.0
                dur_sec = float(chunk.get("duration", 0)) / 10_000_000.0
                wtext = str(chunk.get("text", "")).strip()
                if wtext:
                    words.append({
                        "word": wtext,
                        "start": round(offset_sec, 4),
                        "end": round(offset_sec + max(0.05, dur_sec), 4),
                        "boundary": ctype,
                    })
    with open(out_json, "w", encoding="utf-8") as jf:
        json.dump(words, jf, ensure_ascii=False)

asyncio.run(main())
`;
  return new Promise((resolve) => {
    execFile(
      "python",
      ["-c", pyCode],
      {
        windowsHide: true,
        timeout: 90_000,
        env: {
          ...process.env,
          ZALVRYX_BEAT_TEXT: String(text),
          ZALVRYX_BEAT_VOICE: String(voice),
          ZALVRYX_BEAT_RATE: String(rate || "+0%"),
          ZALVRYX_BEAT_PITCH: String(pitch || "+0Hz"),
          ZALVRYX_BEAT_VOLUME: String(volume || "+0%"),
          ZALVRYX_BEAT_MP3: mp3OutPath,
          ZALVRYX_BEAT_WORDS_JSON: wordsJsonPath,
        },
      },
      (err, _stdout, stderr) => {
        if (err) return resolve({ ok: false, error: stderr || err.message });
        let words = [];
        try {
          if (fs.existsSync(wordsJsonPath)) {
            words = JSON.parse(fs.readFileSync(wordsJsonPath, "utf8"));
          }
        } catch {}
        resolve({ ok: true, words });
      }
    );
  });
}

function checkEdgeTts() {
  return new Promise((resolve) => {
    execFile("python", ["-m", "edge_tts", "--version"], { windowsHide: true, timeout: 4000 }, (err) => {
      if (!err) return resolve({ available: true, mode: "python_module" });
      execFile("edge-tts", ["--version"], { windowsHide: true, timeout: 4000 }, (err2) => {
        if (!err2) return resolve({ available: true, mode: "cli" });
        resolve({ available: false, mode: null });
      });
    });
  });
}

function buildPhraseSegments(text, totalDurationSec) {
  const rawChunks = String(text || "")
    .split(/(?<=[.!?¡¿,;:])\s+|\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const phrases = [];
  for (const chunk of rawChunks) {
    const words = chunk.split(/\s+/);
    if (words.length <= 8) {
      phrases.push(chunk);
    } else {
      for (let i = 0; i < words.length; i += 7) {
        phrases.push(words.slice(i, i + 7).join(" "));
      }
    }
  }
  if (phrases.length === 0) return [];

  const weights = phrases.map((p) => Math.max(3, p.length));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const dur = Math.max(0.5, Number(totalDurationSec || phrases.length * 1.5));

  let cursor = 0;
  return phrases.map((p, idx) => {
    const segDur = (weights[idx] / totalWeight) * dur;
    const start = Number(cursor.toFixed(3));
    cursor += segDur;
    const end = Number((idx === phrases.length - 1 ? dur : cursor).toFixed(3));
    return { index: idx + 1, start, end, text: p };
  });
}

function formatSrtTime(sec) {
  const total = Math.max(0, Number(sec) || 0);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = Math.floor(total % 60);
  const ms = Math.round((total - Math.floor(total)) * 1000);
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${pad2(h)}:${pad2(m)}:${pad2(s)},${String(ms >= 1000 ? 999 : ms).padStart(3, "0")}`;
}

function segmentsToSrt(segments) {
  return (
    segments
      .map((seg, i) => `${i + 1}\n${formatSrtTime(seg.start)} --> ${formatSrtTime(seg.end)}\n${seg.text}\n`)
      .join("\n") + "\n"
  );
}

async function synthesizeWindowsSapi(text, wavOutPath, { voice, rate } = {}) {
  if (process.platform !== "win32") {
    return { ok: false, error: "Windows SAPI solo está disponible en Windows." };
  }
  const tmpTxt = path.join(os.tmpdir(), `zalvryx_tts_${Date.now()}_${process.pid}.txt`);
  fs.writeFileSync(tmpTxt, String(text), "utf8");

  const psScript = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voiceName = $env:ZALVRYX_TTS_VOICE
if ($voiceName) {
  try { $synth.SelectVoice($voiceName) } catch {}
}
if ($env:ZALVRYX_TTS_RATE) {
  $r = [int]$env:ZALVRYX_TTS_RATE
  if ($r -lt -10) { $r = -10 }
  if ($r -gt 10) { $r = 10 }
  $synth.Rate = $r
}
$text = Get-Content -LiteralPath $env:ZALVRYX_TTS_TEXT_FILE -Raw -Encoding UTF8
$synth.SetOutputToWaveFile($env:ZALVRYX_TTS_OUT)
$synth.Speak($text)
$synth.Dispose()
`;

  try {
    return await new Promise((resolve) => {
      execFile(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", psScript],
        {
          windowsHide: true,
          timeout: 120_000,
          env: {
            ...process.env,
            ZALVRYX_TTS_TEXT_FILE: tmpTxt,
            ZALVRYX_TTS_OUT: wavOutPath,
            ZALVRYX_TTS_VOICE: voice ? String(voice) : "",
            ZALVRYX_TTS_RATE: rate !== undefined ? String(Math.round(Number(rate) || 0)) : "",
          },
        },
        (err, _stdout, stderr) => {
          if (err) resolve({ ok: false, error: stderr || err.message });
          else resolve({ ok: true });
        }
      );
    });
  } finally {
    try {
      if (fs.existsSync(tmpTxt)) fs.unlinkSync(tmpTxt);
    } catch {}
  }
}

export function registerTikTokPipelineDomain(kernel) {
  kernel.registerDomain({
    name: "TikTokPipeline",
    description: "Generación de voz TTS gratuita ($0) y orquestación completa de videos cortos 1080x1920 para TikTok/Shorts.",
    operations: {
      generate_tts: {
        description: "Genera audio TTS gratuito ($0) usando edge-tts (si está instalado) o Windows SAPI System.Speech como fallback, más archivo .srt y JSON de tiempos.",
        params: {
          text: "string",
          outputPath: "string (.wav o .mp3)",
          voice: "string (opcional)",
          rate: "number|string (opcional)",
          provider: "auto | edge-tts | windows-sapi (default auto)",
          generateSrt: "boolean (default true)",
          srtOutputPath: "string (opcional)",
          timingsOutputPath: "string (opcional)",
        },
        timeoutMs: 120_000,
        local: async ({ args }) => {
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

          if (edgeInfo.available) {
            usedProvider = "edge-tts";
            const mediaTarget = wantMp3 ? outPath : path.join(os.tmpdir(), `zalvryx_edge_${Date.now()}.mp3`);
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
              try {
                fs.unlinkSync(mediaTarget);
              } catch {}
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
            const wavTarget = wantMp3 ? path.join(os.tmpdir(), `zalvryx_sapi_${Date.now()}.wav`) : outPath;
            const res = await synthesizeWindowsSapi(text, wavTarget, { voice: args.voice, rate: args.rate });
            if (!res.ok) return { ok: false, error: res.error };

            if (wantMp3) {
              const { ffmpeg } = findFfmpegBinaries();
              if (!ffmpeg) return { ok: false, error: "ffmpeg requerido para convertir WAV a MP3." };
              const conv = await execBinary(ffmpeg, ["-y", "-i", wavTarget, "-c:a", "libmp3lame", "-b:a", "192k", outPath], 60_000);
              try {
                fs.unlinkSync(wavTarget);
              } catch {}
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
        },
      },
      generate_expressive_dialogue: {
        description:
          "Sintetiza un diálogo expresivo multi-personaje por beats con modulación emocional de velocidad/tono/volumen (incluye 'shout', 'scared', 'serious', 'deadpan', 'excited', 'happy', 'thinking', 'relieved'; edge-tts con es-MX-DaliaNeural para gemini y es-MX-JorgeNeural para human, más fallback Windows SAPI), pausas reales, mezcla de SFX sintéticos $0, timestamps por palabra y subtítulos dinámicos .ass sin fondo.",
        params: {
          beats: "Array<{speaker, text, emotion?, voice?, rate?, pitch?, volume?, pauseAfter?, sfx?}>",
          outputAudioPath: "string (ruta WAV maestro de salida)",
          outputTimelinePath: "string (ruta JSON de timeline con palabras y emociones, opcional)",
          outputAssPath: "string (ruta .ass dinámico sin fondo con highlight, opcional)",
          fps: "number (default 30)",
          provider: "auto | edge-tts | windows-sapi (default auto)",
          voices: "object (mapa opcional speaker -> voz)",
          wordsPerChunk: "number (default 3)",
          highlightColor: "string (default '&H00FFE066&')",
          width: "number (default 1080)",
          height: "number (default 1920)",
          backgroundBox: "boolean (default false)",
        },
        timeoutMs: 300_000,
        local: async ({ args }) => {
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
          const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "zalvryx_expr_dlg_"));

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
                      "--text",
                      text,
                      "--voice",
                      edgeVoice,
                      "--rate",
                      rate,
                      "--pitch",
                      pitch,
                      "--volume",
                      volume,
                      "--write-media",
                      mp3Tmp,
                      "--write-subtitles",
                      srtTmp,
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
                  const sapiVoice =
                    beat.voice && !/Neural$/i.test(String(beat.voice)) ? String(beat.voice) : undefined;
                  const sapiRes = await synthesizeWindowsSapi(text, rawSapiWav, {
                    voice: sapiVoice,
                    rate: sapiRate,
                  });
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

                // Normalize word-level timestamps to absolute timeline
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
                    word: w.word,
                    speaker,
                    emotion,
                    beatIndex: i + 1,
                    start: absStart,
                    end: absEnd,
                    frameStart: Math.max(1, Math.floor(absStart * fps) + 1),
                    frameEnd: Math.max(1, Math.ceil(absEnd * fps)),
                  };
                });

                allWords.push(...beatWords);
                cursorSec += beatDurationSec;

                const beatEndSec = Number(cursorSec.toFixed(4));
                beatTimelines.push({
                  index: i + 1,
                  speaker,
                  text,
                  emotion,
                  voice: edgeVoice,
                  rate,
                  pitch,
                  volume,
                  provider: beatProvider,
                  startSec: beatStartSec,
                  endSec: beatEndSec,
                  durationSec: Number(beatDurationSec.toFixed(4)),
                  pauseAfter,
                  frameStart: Math.max(1, Math.floor(beatStartSec * fps) + 1),
                  frameEnd: Math.max(1, Math.ceil(beatEndSec * fps)),
                  words: beatWords,
                });
              } else {
                beatTimelines.push({
                  index: i + 1,
                  speaker,
                  text: "",
                  emotion: emotion || "silent_pause",
                  voice: edgeVoice,
                  rate,
                  pitch,
                  volume,
                  provider: "silence",
                  startSec: beatStartSec,
                  endSec: beatStartSec,
                  durationSec: 0,
                  pauseAfter,
                  frameStart: Math.max(1, Math.floor(beatStartSec * fps) + 1),
                  frameEnd: Math.max(1, Math.ceil((beatStartSec + pauseAfter) * fps)),
                  words: [],
                });
              }

              // Register optional SFX attached to this beat
              if (beat.sfx) {
                const sfxList = Array.isArray(beat.sfx) ? beat.sfx : [beat.sfx];
                for (const item of sfxList) {
                  if (typeof item === "string") {
                    sfxEvents.push({
                      preset: item,
                      startSec: Number(beatStartSec.toFixed(3)),
                      volume: 0.55,
                      beatIndex: i + 1,
                    });
                  } else if (item && typeof item === "object") {
                    const offset = Number(item.offsetSec ?? 0);
                    const anchor = item.at === "end" ? cursorSec : beatStartSec;
                    sfxEvents.push({
                      preset: item.preset,
                      path: item.path,
                      startSec: Number(Math.max(0, anchor + offset).toFixed(3)),
                      volume: item.volume ?? 0.55,
                      beatIndex: i + 1,
                    });
                  }
                }
              }

              // Append true digital silence for pauseAfter
              if (pauseAfter > 0) {
                const silWav = path.join(workDir, `silence_${i}.wav`);
                const silRes = await execBinary(
                  ffmpeg,
                  [
                    "-y",
                    "-f",
                    "lavfi",
                    "-i",
                    `anullsrc=r=44100:cl=mono`,
                    "-t",
                    pauseAfter.toFixed(4),
                    "-c:a",
                    "pcm_s16le",
                    silWav,
                  ],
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

            // Concatenate all beat + silence WAV parts cleanly into 44.1kHz mono 16-bit PCM WAV
            const concatWav = sfxEvents.length > 0 ? path.join(workDir, "dialogue_concat.wav") : outAudioPath;
            if (wavParts.length === 1) {
              fs.copyFileSync(wavParts[0], concatWav);
            } else {
              const ffConcatArgs = ["-y"];
              for (const p of wavParts) ffConcatArgs.push("-i", p);
              const inTags = wavParts.map((_, idx) => `[${idx}:a]`).join("");
              ffConcatArgs.push(
                "-filter_complex",
                `${inTags}concat=n=${wavParts.length}:v=0:a=1[aout]`,
                "-map",
                "[aout]",
                "-ar",
                "44100",
                "-ac",
                "1",
                "-c:a",
                "pcm_s16le",
                concatWav
              );
              const cRes = await execBinary(ffmpeg, ffConcatArgs, 120_000);
              if (!cRes.ok) return { ok: false, error: `Error concatenando beats de diálogo: ${cRes.stderr}` };
            }

            // Optional SFX mix onto master WAV (keeping 16-bit PCM WAV for apply_audio_lipsync compatibility!)
            if (sfxEvents.length > 0) {
              const mixRes = await mixSfxEventsWithFfmpeg({
                inputPath: concatWav,
                outputPath: outAudioPath,
                events: sfxEvents,
                audioChannels: 1,
              });
              if (!mixRes.ok) return { ok: false, error: `Error mezclando SFX en diálogo: ${mixRes.error}` };
            }

            const finalProbe = await probeMedia(outAudioPath);
            const totalDurationSec = Number((finalProbe.ok ? finalProbe.duration : cursorSec).toFixed(4));
            const totalFrames = Math.max(1, Math.ceil(totalDurationSec * fps));

            const assContent = buildDynamicHighlightAssContent(allWords, {
              width: args.width || 1080,
              height: args.height || 1920,
              wordsPerChunk: args.wordsPerChunk || 3,
              highlightColor: args.highlightColor || "&H00FFE066&",
              inactiveColor: args.inactiveColor || "&H00FFFFFF&",
              position: args.position || "lower",
              marginV: args.marginV,
              fontName: args.fontName || "Arial",
              fontSize: args.fontSize || 64,
              backgroundBox: Boolean(args.backgroundBox),
            });
            fs.writeFileSync(outAssPath, assContent, "utf8");

            const timeline = {
              fps,
              durationSec: totalDurationSec,
              totalFrames,
              providers: Array.from(providersUsed),
              audioPath: outAudioPath,
              assPath: outAssPath,
              beats: beatTimelines,
              words: allWords,
              sfxEvents,
            };
            fs.writeFileSync(outTimelinePath, JSON.stringify(timeline, null, 2), "utf8");

            return {
              ok: true,
              providers: Array.from(providersUsed),
              outputAudioPath: outAudioPath,
              outputTimelinePath: outTimelinePath,
              outputAssPath: outAssPath,
              fps,
              durationSec: totalDurationSec,
              totalFrames,
              beatsCount: beatTimelines.length,
              wordsCount: allWords.length,
              sfxCount: sfxEvents.length,
            };
          } finally {
            try {
              fs.rmSync(workDir, { recursive: true, force: true });
            } catch {}
          }
        },
      },
      build_tiktok_short: {
        description: "Orquesta un manifiesto completo de TikTok/Shorts (TTS + renders de Blender + clips/imágenes + mezcla de audio + subtítulos) en un MP4 final 1080x1920.",
        params: {
          manifest: "object ({ outputPath, clips?, blenderShots?, ttsText?, dialoguePath?, musicPath?, musicVolume?, sfxTracks?, overlays?, subtitles?, subtitlePosition?, transition? })",
          manifestPath: "string (ruta JSON alternativa)",
        },
        timeoutMs: 600_000,
        local: async ({ kernel: k, args }) => {
          let manifest = args.manifest;
          if (!manifest && args.manifestPath) {
            const mp = path.resolve(args.manifestPath);
            if (!fs.existsSync(mp)) return { ok: false, error: `Manifest no encontrado: ${mp}` };
            manifest = JSON.parse(fs.readFileSync(mp, "utf8").replace(/^\uFEFF/, ""));
          }
          if (!manifest || typeof manifest !== "object") {
            return { ok: false, error: "Se requiere 'manifest' o 'manifestPath'." };
          }
          if (!manifest.outputPath) return { ok: false, error: "El manifiesto requiere 'outputPath'." };

          const finalOut = path.resolve(manifest.outputPath);
          fs.mkdirSync(path.dirname(finalOut), { recursive: true });
          const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "zalvryx_tiktok_"));
          const steps = {};

          try {
            // 1. Optional Blender camera shots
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

            // 2. Optional TTS generation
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

            // 3. Prepare video clips (convert still images via zoom_pan if needed)
            const rawInputs = [...(manifest.clips || []), ...renderedClips];
            if (rawInputs.length === 0) {
              return { ok: false, error: "Se requiere al menos un clip en 'clips' o 'blenderShots'.", steps };
            }

            const preparedClips = [];
            for (let i = 0; i < rawInputs.length; i++) {
              const item = rawInputs[i];
              const itemPath = typeof item === "string" ? path.resolve(item) : path.resolve(item.path);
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

            // 4. Concatenate clips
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

            // 5. Overlays
            if (Array.isArray(manifest.overlays) && manifest.overlays.length > 0) {
              for (let i = 0; i < manifest.overlays.length; i++) {
                const ov = manifest.overlays[i];
                const ovOut = path.join(workDir, `overlay_${i}.mp4`);
                const ovRes = await k.execute("VideoEditor", {
                  operation: "overlay_image",
                  videoPath: currentVideo,
                  imagePath: ov.imagePath,
                  outputPath: ovOut,
                  x: ov.x,
                  y: ov.y,
                  width: ov.width,
                  height: ov.height,
                  startSec: ov.startSec,
                  endSec: ov.endSec,
                });
                if (!ovRes.ok) return { ok: false, error: `Falló overlay_image #${i + 1}: ${ovRes.error}`, steps };
                currentVideo = ovOut;
              }
              steps.overlaysApplied = manifest.overlays.length;
            }

            // 6. Audio mix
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

            // 7. Subtitles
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
        },
      },
    },
  });
}
