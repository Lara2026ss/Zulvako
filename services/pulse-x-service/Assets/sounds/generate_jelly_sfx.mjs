import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const outDir = path.dirname(fileURLToPath(import.meta.url));
const SR = 22050;

function writeWav(filename, samples) {
  let maxAbs = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (Number.isFinite(a) && a > maxAbs) maxAbs = a;
  }
  const targetPeak = 0.158; // -16 dBFS headroom
  const gain = maxAbs > 1e-6 ? Math.min(targetPeak / maxAbs, 1.5) : 1;
  const fadeSamples = Math.min(Math.floor(SR * 0.006), Math.floor(samples.length / 4));
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  let rmsSq = 0;
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    let x = Number.isFinite(samples[i]) ? samples[i] * gain : 0;
    if (i < fadeSamples) x *= i / fadeSamples;
    if (i >= samples.length - fadeSamples) x *= (samples.length - 1 - i) / fadeSamples;
    x = Math.tanh(x * 1.1) / 1.1;
    const abs = Math.abs(x);
    if (abs > peak) peak = abs;
    rmsSq += x * x;
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(x * 32767))), 44 + i * 2);
  }
  fs.writeFileSync(path.join(outDir, filename), buf);
  return {
    file: filename,
    bytes: buf.length,
    dur_ms: Math.round((samples.length / SR) * 1000),
    peak_db: +(20 * Math.log10(Math.max(1e-6, peak))).toFixed(1),
    rms_db: +(20 * Math.log10(Math.max(1e-6, Math.sqrt(rmsSq / samples.length)))).toFixed(1)
  };
}

function makeBuf(sec) { return new Float32Array(Math.floor(SR * sec)); }

function lowpass(arr, cutoffHz) {
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / SR;
  const alpha = dt / (rc + dt);
  let y = 0;
  for (let i = 0; i < arr.length; i++) {
    y += alpha * (arr[i] - y);
    arr[i] = y;
  }
  return arr;
}

function genSpawn() {
  const b = makeBuf(0.26);
  let p1 = 0, p2 = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR, u = t / 0.26;
    const env = Math.sin(Math.min(1, u / 0.14) * Math.PI * 0.5) * Math.exp(-u * 4.2);
    const wob = Math.sin(t * 2 * Math.PI * 19) * Math.exp(-u * 5.0) * 32;
    const f1 = 240 + 260 * (1 - Math.exp(-u * 9)) + wob;
    p1 += (2 * Math.PI * f1) / SR;
    p2 += (2 * Math.PI * f1 * 1.5) / SR;
    b[i] = (Math.sin(p1) * 0.8 + Math.sin(p2) * 0.2) * env;
  }
  return lowpass(b, 1450);
}

function genDespawn() {
  const b = makeBuf(0.24);
  let p = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR, u = t / 0.24;
    const env = Math.sin(Math.min(1, u / 0.12) * Math.PI * 0.5) * Math.pow(1 - u, 1.8);
    const f = 410 * Math.pow(0.45, u) + Math.sin(t * 2 * Math.PI * 14) * 14 * (1 - u);
    p += (2 * Math.PI * f) / SR;
    b[i] = (Math.sin(p) * 0.88 + Math.sin(p * 2) * 0.12) * env;
  }
  return lowpass(b, 1150);
}

function genDetransform() {
  const b = makeBuf(0.36);
  let p1 = 0, p2 = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR, u = t / 0.36;
    const env = Math.sin(Math.min(1, u / 0.15) * Math.PI * 0.5) * Math.exp(-u * 3.1);
    const wobble = Math.sin(t * 2 * Math.PI * 16) * Math.exp(-u * 4.5) * 18;
    const f1 = 540 - 190 * (1 - Math.exp(-u * 4.2)) + wobble;
    const f2 = 660 - 135 * u;
    p1 += (2 * Math.PI * f1) / SR;
    p2 += (2 * Math.PI * f2) / SR;
    const settle = u > 0.45 ? Math.sin(((u - 0.45) / 0.55) * Math.PI) * 0.34 : 0;
    b[i] = (Math.sin(p1) * 0.72 + Math.sin(p2) * (0.18 + settle)) * env;
  }
  return lowpass(b, 1380);
}

function genClick() {
  const b = makeBuf(0.085);
  let p = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR, u = t / 0.085;
    const env = Math.sin(Math.min(1, u / 0.12) * Math.PI * 0.5) * Math.exp(-u * 6.5);
    const f = 520 + 240 * u;
    p += (2 * Math.PI * f) / SR;
    b[i] = Math.sin(p) * env;
  }
  return lowpass(b, 1600);
}

function genMorph(baseHz, endHz, wobHz) {
  const b = makeBuf(0.20);
  let p1 = 0, p2 = 0;
  for (let i = 0; i < b.length; i++) {
    const t = i / SR, u = t / 0.20;
    const env = Math.sin(Math.min(1, u / 0.16) * Math.PI * 0.5) * Math.exp(-u * 4.5);
    const wob = Math.sin(t * 2 * Math.PI * wobHz) * Math.exp(-u * 5.2) * 26;
    const f = baseHz + (endHz - baseHz) * (1 - Math.exp(-u * 7.5)) + wob;
    p1 += (2 * Math.PI * f) / SR;
    p2 += (2 * Math.PI * f * 1.5) / SR;
    b[i] = (Math.sin(p1) * 0.84 + Math.sin(p2) * 0.16) * env;
  }
  return lowpass(b, 1300);
}

const generated = [
  writeWav("spawn.wav", genSpawn()),
  writeWav("sfx_despawn.wav", genDespawn()),
  writeWav("sfx_detransform.wav", genDetransform()),
  writeWav("sfx_click.wav", genClick()),
  writeWav("morph_1.wav", genMorph(260, 440, 21)),
  writeWav("morph_2.wav", genMorph(290, 490, 18)),
  writeWav("morph_3.wav", genMorph(240, 410, 23)),
  writeWav("morph_4.wav", genMorph(310, 520, 17)),
];

const manifest = {
  schema: "zulvako-sfx-manifest/1",
  license: "CC0-1.0 (original procedural synthesis, no external copyrighted assets)",
  sample_rate_hz: SR,
  channels: 1,
  bit_depth: 16,
  target_peak_dbfs: -16.0,
  updated_at: new Date().toISOString(),
  events: {
    spawn: "spawn.wav",
    morph_in: ["morph_1.wav", "morph_2.wav", "morph_3.wav", "morph_4.wav"],
    morph_out: "sfx_detransform.wav",
    detransform: "sfx_detransform.wav",
    despawn: "sfx_despawn.wav",
    click: "sfx_click.wav",
    done: "done.wav"
  },
  generated
};
fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
console.log(JSON.stringify(generated, null, 2));
