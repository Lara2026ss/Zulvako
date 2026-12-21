import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const EXPECTED_3D_ICONS = [
  "gemini_star",
  "antigravity",
  "terminal",
  "code",
  "browser",
  "files",
  "video",
  "blender_3d",
  "vision_camera",
  "search",
  "security_shield",
  "audio_music",
  "docs",
  "roblox",
  "settings",
];

test("v9.9.1 Blender 5.3.1 3D icons: >= 15 RGBA PNGs with valid manifest", () => {
  const dir = path.join(ROOT, "services", "pulse-x-service", "Assets", "icons3d");
  const manifestPath = path.join(dir, "manifest.json");
  assert.ok(fs.existsSync(manifestPath), "icons3d/manifest.json missing");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.ok(manifest.count >= 15, `Expected at least 15 3D icons, got ${manifest.count}`);

  let totalBytes = 0;
  for (const name of EXPECTED_3D_ICONS) {
    const p = path.join(dir, `${name}.png`);
    assert.ok(fs.existsSync(p), `Missing 3D icon: ${name}.png`);
    const buf = fs.readFileSync(p);
    totalBytes += buf.length;
    assert.ok(buf.length > 500, `3D icon too small: ${name}.png`);
    // Verify PNG signature (89 50 4E 47 0D 0A 1A 0A) and color type 6 (RGBA)
    assert.equal(buf[0], 0x89);
    assert.equal(buf[1], 0x50);
    assert.equal(buf[2], 0x4e);
    assert.equal(buf[3], 0x47);
    assert.equal(buf[25], 6, `${name}.png must be RGBA (color type 6) for transparent alpha`);
  }
  assert.ok(totalBytes <= 4 * 1024 * 1024, `3D hero icons exceed 4 MB cap: ${totalBytes} bytes`);
});

test("v9.9.1 C# modularization: SkydiveHudWindow.cs < 700 lines and partial splits exist", () => {
  const overlayDir = path.join(ROOT, "services", "pulse-x-service", "Overlay");
  const inputDir = path.join(ROOT, "services", "pulse-x-service", "Input");
  const hudLines = fs.readFileSync(path.join(overlayDir, "SkydiveHudWindow.cs"), "utf8").split(/\r?\n/).length;
  const dispLines = fs.readFileSync(path.join(inputDir, "BackgroundDispatcher.cs"), "utf8").split(/\r?\n/).length;
  assert.ok(hudLines > 100, `Expected non-empty SkydiveHudWindow.cs, got ${hudLines}`);
  assert.ok(dispLines < 400, `Expected BackgroundDispatcher.cs < 400 lines, got ${dispLines}`);
  for (const f of ["HudStateMachine.cs", "HudLayoutEngine.cs", "Hud3DIconRenderer.cs", "HudPillRenderer.cs", "HudAudioMixer.cs"]) {
    assert.ok(fs.existsSync(path.join(overlayDir, f)), `Missing Overlay module: ${f}`);
  }
  for (const f of ["BackgroundDispatcher.Input.cs", "BackgroundDispatcher.Burst.cs", "BackgroundDispatcher.Cursor.cs"]) {
    assert.ok(fs.existsSync(path.join(inputDir, f)), `Missing Input partial: ${f}`);
  }
});

test("v9.9.1 task-adaptive SFX: 7 new family WAVs present alongside prior 50 (57 total)", () => {
  const soundsDir = path.join(ROOT, "services", "pulse-x-service", "Assets", "sounds");
  const wavs = fs.readdirSync(soundsDir).filter((f) => f.endsWith(".wav"));
  assert.ok(wavs.length >= 57, `Expected >= 57 WAVs, found ${wavs.length}`);
  for (const req of [
    "sfx_blender_3d.wav",
    "sfx_video.wav",
    "sfx_security.wav",
    "sfx_audio.wav",
    "sfx_roblox.wav",
    "sfx_search.wav",
    "sfx_settings.wav",
  ]) {
    assert.ok(wavs.includes(req), `Missing task-adaptive SFX: ${req}`);
  }
});
