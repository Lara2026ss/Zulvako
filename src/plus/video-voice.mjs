/**
 * ZALVRYX PLUS — WORD-SYNCED VOICEOVER TTS ENGINE
 * Providers: "auto" | "sapi" (Windows native offline) | "edge-tts" (optional Python neural) | "mock" (deterministic)
 * Output: { ok, provider_used, audio_path, srt_path, duration_sec, words, markers, cache_hit }
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execBinary } from "../../studio/src/media/ffmpeg-utils.mjs";
import { VideoCache, computeCacheKey } from "./video-cache.mjs";

let cachedEdgeTtsAvailable = null;

function normWord(str) {
  return String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function formatSrtTime(sec) {
  const totalMs = Math.max(0, Math.round((Number(sec) || 0) * 1000));
  const h = Math.floor(totalMs / 3600000);
  const m = Math.floor((totalMs % 3600000) / 60000);
  const s = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

export function buildSrtFromWords(words = [], wordsPerCue = 5) {
  if (!Array.isArray(words) || words.length === 0) return "";
  const cues = [];
  let idx = 1;
  for (let i = 0; i < words.length; i += wordsPerCue) {
    const chunk = words.slice(i, i + wordsPerCue);
    const start = chunk[0].start_sec;
    const end = Math.max(start + 0.1, chunk[chunk.length - 1].end_sec);
    const text = chunk.map((w) => w.word).join(" ");
    cues.push(`${idx++}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${text}\n`);
  }
  return cues.join("\n");
}

export function resolveMarkerWords(words = [], markerWords = {}) {
  const markers = {};
  if (!markerWords || typeof markerWords !== "object" || !Array.isArray(words) || words.length === 0) {
    return markers;
  }
  const normList = words.map((w) => normWord(w.word));
  for (const [markerKey, phrase] of Object.entries(markerWords)) {
    const tokens = String(phrase || "")
      .trim()
      .split(/\s+/)
      .map(normWord)
      .filter(Boolean);
    if (tokens.length === 0) continue;

    let matchedSec = null;
    for (let i = 0; i <= normList.length - tokens.length; i++) {
      let ok = true;
      for (let j = 0; j < tokens.length; j++) {
        if (!normList[i + j].includes(tokens[j])) {
          ok = false;
          break;
        }
      }
      if (ok) {
        matchedSec = words[i].start_sec;
        break;
      }
    }
    if (matchedSec !== null) {
      markers[String(markerKey).trim()] = Number(matchedSec.toFixed(3));
    }
  }
  return markers;
}

function writeSilentWav(outPath, durationSec = 1.0, sampleRate = 22050) {
  const numSamples = Math.max(2205, Math.round(durationSec * sampleRate));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32); // block align
  buf.writeUInt16LE(16, 34); // bits per sample
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, buf);
}

function readWavDurationSec(wavPath) {
  try {
    const fd = fs.openSync(wavPath, "r");
    const hdr = Buffer.alloc(44);
    fs.readSync(fd, hdr, 0, 44, 0);
    fs.closeSync(fd);
    const byteRate = hdr.readUInt32LE(28);
    const totalSize = fs.statSync(wavPath).size;
    if (byteRate > 0 && totalSize > 44) {
      return Number(((totalSize - 44) / byteRate).toFixed(3));
    }
  } catch {}
  return 0;
}

async function synthesizeMock(text, outWav) {
  const tokens = String(text || "").trim().split(/\s+/).filter(Boolean);
  const words = [];
  let cursor = 0.08;
  for (const tok of tokens) {
    const dur = Number(Math.max(0.18, Math.min(0.65, 0.14 + tok.length * 0.032)).toFixed(3));
    words.push({
      word: tok,
      start_sec: Number(cursor.toFixed(3)),
      end_sec: Number((cursor + dur).toFixed(3)),
    });
    cursor += dur + 0.05;
  }
  const durationSec = Number(Math.max(0.6, cursor + 0.12).toFixed(3));
  writeSilentWav(outWav, durationSec);
  return { provider_used: "mock", duration_sec: durationSec, words };
}

async function synthesizeSapi(text, { voice = "", rate = 0 } = {}, outWav, signal = null) {
  if (process.platform !== "win32") {
    throw new Error("El proveedor SAPI solo está disponible en Windows.");
  }
  fs.mkdirSync(path.dirname(path.resolve(outWav)), { recursive: true });
  const textB64 = Buffer.from(String(text), "utf8").toString("base64");
  const voiceB64 = Buffer.from(String(voice || ""), "utf8").toString("base64");
  const wavB64 = Buffer.from(path.resolve(outWav), "utf8").toString("base64");
  const clampedRate = Math.max(-10, Math.min(10, Math.round(Number(rate) || 0)));

  const psScript = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${textB64}'))
$voiceQuery = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${voiceB64}')).Trim()
$outWav = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${wavB64}'))

$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.Rate = ${clampedRate}
if ($voiceQuery -ne '') {
  $match = $synth.GetInstalledVoices() | Where-Object {
    $_.Enabled -and (
      $_.VoiceInfo.Name -like "*$voiceQuery*" -or
      $_.VoiceInfo.Culture.Name -like "$voiceQuery*"
    )
  } | Select-Object -First 1
  if ($match) { $synth.SelectVoice($match.VoiceInfo.Name) }
}

$words = New-Object System.Collections.ArrayList
$handler = [System.EventHandler[System.Speech.Synthesis.SpeakProgressEventArgs]]{
  param($s, $e)
  [void]$words.Add([PSCustomObject]@{
    word = [string]$e.Text
    start_ms = [int][Math]::Round($e.AudioPosition.TotalMilliseconds)
  })
}
$synth.add_SpeakProgress($handler)
$synth.SetOutputToWaveFile($outWav)
$synth.Speak($text)
$selectedVoice = [string]$synth.Voice.Name
$synth.remove_SpeakProgress($handler)
$synth.SetOutputToNull()
$synth.Dispose()
[PSCustomObject]@{ voice = $selectedVoice; words = $words.ToArray() } | ConvertTo-Json -Depth 4 -Compress
`;

  const encoded = Buffer.from(psScript, "utf16le").toString("base64");
  const res = await execBinary(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    45_000,
    { signal }
  );
  if (!res.ok || !fs.existsSync(outWav)) {
    throw new Error(`SAPI TTS falló: ${res.stderr || res.stdout}`);
  }

  let parsed = { voice: "", words: [] };
  try {
    const rawLine = String(res.stdout || "").trim().split(/\r?\n/).pop() || "{}";
    parsed = JSON.parse(rawLine);
  } catch {}

  const durationSec = readWavDurationSec(outWav) || 0.8;
  const rawWords = Array.isArray(parsed.words) ? parsed.words : [];
  const words = rawWords.map((w, idx) => {
    const startSec = Number(((Number(w.start_ms) || 0) / 1000).toFixed(3));
    const nextStart = idx + 1 < rawWords.length
      ? Number(((Number(rawWords[idx + 1].start_ms) || 0) / 1000).toFixed(3))
      : durationSec;
    return {
      word: String(w.word || "").trim(),
      start_sec: startSec,
      end_sec: Number(Math.max(startSec + 0.05, nextStart).toFixed(3)),
    };
  }).filter((w) => w.word);

  return { provider_used: "sapi", voice_name: parsed.voice || "", duration_sec: durationSec, words };
}

async function isEdgeTtsAvailable(signal = null) {
  if (cachedEdgeTtsAvailable !== null) return cachedEdgeTtsAvailable;
  const r = await execBinary("python", ["-c", "import edge_tts; print('OK')"], 4000, { signal });
  cachedEdgeTtsAvailable = Boolean(r.ok && String(r.stdout || "").includes("OK"));
  return cachedEdgeTtsAvailable;
}

async function synthesizeEdgeTts(text, { voice = "es-MX-DaliaNeural", rate = 0 } = {}, outMp3, signal = null) {
  const ratePct = `${rate >= 0 ? "+" : ""}${Math.round(Number(rate) || 0) * 5}%`;
  const py = `
import asyncio, json, sys, edge_tts
text, voice, rate, out_path = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
async def main():
    comm = edge_tts.Communicate(text, voice, rate=rate)
    words = []
    with open(out_path, "wb") as f:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                s = chunk["offset"] / 1e7
                d = chunk["duration"] / 1e7
                words.append({"word": chunk["text"], "start_sec": round(s, 3), "end_sec": round(s + d, 3)})
    print(json.dumps({"words": words}))
asyncio.run(main())
`;
  const res = await execBinary("python", ["-c", py, String(text), String(voice || "es-MX-DaliaNeural"), ratePct, path.resolve(outMp3)], 45_000, { signal });
  if (!res.ok || !fs.existsSync(outMp3)) {
    throw new Error(`edge-tts falló: ${res.stderr || res.stdout}`);
  }
  const parsed = JSON.parse(String(res.stdout || "{}").trim().split(/\r?\n/).pop() || "{}");
  const words = Array.isArray(parsed.words) ? parsed.words : [];
  const durationSec = words.length > 0 ? Number((words[words.length - 1].end_sec + 0.15).toFixed(3)) : 1.0;
  return { provider_used: "edge-tts", voice_name: voice, duration_sec: durationSec, words };
}

export async function synthesizeVoiceover(opts = {}, ctx = {}) {
  const text = String(opts.text || "").trim();
  if (!text) throw new Error("synthesizeVoiceover requiere 'text'.");

  const provider = String(opts.provider || "auto").toLowerCase();
  const voice = String(opts.voice || "");
  const rate = Number(opts.rate || 0);
  const markerWords = opts.marker_words || {};
  const noCache = Boolean(opts.no_cache);
  const cache = new VideoCache(opts.cache_dir ? { cacheDir: opts.cache_dir } : {});

  const cacheKey = computeCacheKey("voice", { provider, text, voice, rate });
  if (!noCache) {
    const hit = cache.get("voice", cacheKey);
    if (hit && hit.artifact_path && fs.existsSync(hit.artifact_path)) {
      const words = Array.isArray(hit.words) ? hit.words : [];
      return {
        ok: true,
        provider_used: hit.provider_used || provider,
        audio_path: hit.artifact_path,
        srt_path: hit.srt_path || null,
        duration_sec: hit.duration_sec || 0,
        words,
        markers: resolveMarkerWords(words, markerWords),
        cache_hit: true,
      };
    }
  }

  const outDir = opts.output_dir ? path.resolve(opts.output_dir) : path.join(os.tmpdir(), "zalvryx_voice");
  fs.mkdirSync(outDir, { recursive: true });
  const id = crypto.randomBytes(5).toString("hex");
  const baseWav = path.join(outDir, `zalvryx_tts_${id}.wav`);
  const baseSrt = path.join(outDir, `zalvryx_tts_${id}.srt`);

  let result;
  let audioPath = baseWav;

  if (provider === "mock") {
    result = await synthesizeMock(text, baseWav);
  } else if (provider === "sapi") {
    result = await synthesizeSapi(text, { voice, rate }, baseWav, ctx?.signal);
  } else if (provider === "edge-tts" || (provider === "auto" && opts.prefer_neural === true)) {
    const hasEdge = await isEdgeTtsAvailable(ctx?.signal);
    if (hasEdge) {
      try {
        audioPath = path.join(outDir, `zalvryx_tts_${id}.mp3`);
        result = await synthesizeEdgeTts(text, { voice: voice || "es-MX-DaliaNeural", rate }, audioPath, ctx?.signal);
      } catch {
        audioPath = baseWav;
        result = await synthesizeSapi(text, { voice, rate }, baseWav, ctx?.signal);
      }
    } else {
      result = await synthesizeSapi(text, { voice, rate }, baseWav, ctx?.signal);
    }
  } else {
    // auto default: Windows native offline SAPI (0 deps, instant)
    result = await synthesizeSapi(text, { voice, rate }, baseWav, ctx?.signal);
  }

  const srtContent = buildSrtFromWords(result.words);
  fs.writeFileSync(baseSrt, srtContent, "utf8");

  if (!noCache) {
    cache.put("voice", cacheKey, {
      artifactPath: audioPath,
      srtPath: baseSrt,
      meta: {
        provider_used: result.provider_used,
        voice_name: result.voice_name || voice,
        duration_sec: result.duration_sec,
        words: result.words,
      },
    });
  }

  return {
    ok: true,
    provider_used: result.provider_used,
    audio_path: audioPath,
    srt_path: baseSrt,
    duration_sec: result.duration_sec,
    words: result.words,
    markers: resolveMarkerWords(result.words, markerWords),
    cache_hit: false,
  };
}
