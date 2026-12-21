/**
 * TTS Providers & Prosody Helpers for TikTokPipeline.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";

export const EMOTION_PROSODY_MAP = {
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

export function resolveDefaultEdgeVoice(speaker, voicesMap = {}) {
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

export function parseSapiRate(rateArg, fallback = 0) {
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

export async function synthesizeEdgeBeatPython({ text, voice, rate, pitch, volume, mp3OutPath, wordsJsonPath }) {
  const pyCode = `
import asyncio, json, os, sys
import edge_tts

async def main():
    text = os.environ["ZULVAKO_BEAT_TEXT"]
    voice = os.environ["ZULVAKO_BEAT_VOICE"]
    rate = os.environ["ZULVAKO_BEAT_RATE"]
    pitch = os.environ["ZULVAKO_BEAT_PITCH"]
    volume = os.environ.get("ZULVAKO_BEAT_VOLUME", "+0%")
    out_mp3 = os.environ["ZULVAKO_BEAT_MP3"]
    out_json = os.environ["ZULVAKO_BEAT_WORDS_JSON"]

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
          ZULVAKO_BEAT_TEXT: String(text),
          ZULVAKO_BEAT_VOICE: String(voice),
          ZULVAKO_BEAT_RATE: String(rate || "+0%"),
          ZULVAKO_BEAT_PITCH: String(pitch || "+0Hz"),
          ZULVAKO_BEAT_VOLUME: String(volume || "+0%"),
          ZULVAKO_BEAT_MP3: mp3OutPath,
          ZULVAKO_BEAT_WORDS_JSON: wordsJsonPath,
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

export function checkEdgeTts() {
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

export function buildPhraseSegments(text, totalDurationSec) {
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

export function segmentsToSrt(segments) {
  return (
    segments
      .map((seg, i) => `${i + 1}\n${formatSrtTime(seg.start)} --> ${formatSrtTime(seg.end)}\n${seg.text}\n`)
      .join("\n") + "\n"
  );
}

export async function synthesizeWindowsSapi(text, wavOutPath, { voice, rate } = {}) {
  if (process.platform !== "win32") {
    return { ok: false, error: "Windows SAPI solo está disponible en Windows." };
  }
  const tmpTxt = path.join(os.tmpdir(), `zulvako_tts_${Date.now()}_${process.pid}_${crypto.randomUUID().slice(0, 8)}.txt`);
  fs.writeFileSync(tmpTxt, String(text), "utf8");

  const psScript = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voiceName = $env:ZULVAKO_TTS_VOICE
if ($voiceName) {
  try { $synth.SelectVoice($voiceName) } catch {}
}
if ($env:ZULVAKO_TTS_RATE) {
  $r = [int]$env:ZULVAKO_TTS_RATE
  if ($r -lt -10) { $r = -10 }
  if ($r -gt 10) { $r = 10 }
  $synth.Rate = $r
}
$text = Get-Content -LiteralPath $env:ZULVAKO_TTS_TEXT_FILE -Raw -Encoding UTF8
$synth.SetOutputToWaveFile($env:ZULVAKO_TTS_OUT)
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
            ZULVAKO_TTS_TEXT_FILE: tmpTxt,
            ZULVAKO_TTS_OUT: wavOutPath,
            ZULVAKO_TTS_VOICE: voice ? String(voice) : "",
            ZULVAKO_TTS_RATE: rate !== undefined ? String(Math.round(Number(rate) || 0)) : "",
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
