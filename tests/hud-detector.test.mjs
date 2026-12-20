import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectHudForToolCall, detectHudForSubAction, getAgentBaseIcon } from "../src/plus/hud-icon-detector.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Assets inventory: exact embedded icons (.png) and sounds (.wav) counts", () => {
  const iconsDir = path.join(ROOT, "services", "pulse-x-service", "Assets", "icons");
  const soundsDir = path.join(ROOT, "services", "pulse-x-service", "Assets", "sounds");
  const icons = fs.readdirSync(iconsDir).filter((f) => f.endsWith(".png"));
  const sounds = fs.readdirSync(soundsDir).filter((f) => f.endsWith(".wav"));
  assert.equal(icons.length, 36, `Expected 36 PNG sprites, found ${icons.length}`);
  assert.equal(sounds.length, 50, `Expected 50 WAV sounds (3 base + 4 morph + 37 per-icon/object sfx + 6 ambient loops, incl. sfx_click & sfx_detransform), found ${sounds.length}`);
  for (const sfx of [
    "spawn.wav", "done.wav", "sfx_despawn.wav",
    "morph_1.wav", "morph_2.wav", "morph_3.wav", "morph_4.wav",
    "sfx_antigravity.wav", "sfx_browser.wav", "sfx_calendar.wav", "sfx_camera.wav", "sfx_camera_live.wav",
    "sfx_canva.wav", "sfx_compass.wav", "sfx_docs.wav", "sfx_drive.wav", "sfx_figma.wav",
    "sfx_files.wav", "sfx_game.wav", "sfx_gemini.wav", "sfx_gemini_purple.wav", "sfx_github.wav",
    "sfx_gmail.wav", "sfx_google.wav", "sfx_draw.wav", "sfx_meet.wav", "sfx_message.wav",
    "sfx_notebook.wav", "sfx_pencil.wav", "sfx_photos.wav", "sfx_plan.wav", "sfx_rec.wav",
    "sfx_sheets.wav", "sfx_slides.wav", "sfx_swarm.wav", "sfx_tasks.wav", "sfx_terminal.wav",
    "sfx_tool.wav", "sfx_translate.wav", "sfx_vision.wav", "sfx_wallet.wav", "sfx_youtube.wav",
    "loop_pencil.wav", "loop_terminal.wav", "loop_game.wav", "loop_ambient.wav", "loop_compass.wav", "loop_swarm.wav",
  ]) {
    assert.ok(sounds.includes(sfx), `Missing sound: ${sfx}`);
  }
  for (const req of ["antigravity.png", "gemini_blue.png", "pencil.png", "docs.png", "terminal.png", "vision.png", "camera.png", "game.png"]) {
    assert.ok(icons.includes(req), `Missing icon: ${req}`);
  }
});

test("hud-icon-detector priority table (18 cases: code vs docs vs git vs terminal vs browser vs vision vs remote/local)", () => {
  const cases = [
    // Base icons (local = antigravity, remote = gemini_blue)
    ["base local", () => getAgentBaseIcon(false), "antigravity"],
    ["base remote", () => getAgentBaseIcon(true), "gemini_blue"],
    // Code editing must map to pencil (never docs/github/terminal)
    ["patch .mjs", () => detectHudForToolCall({ name: "execute", args: { code: "await files.patch('src/app.mjs', 'a', 'b')" }, isRemote: false }).icon, "pencil"],
    ["editLines .cs", () => detectHudForToolCall({ name: "execute", args: { code: "await files.editLines('Foo.cs', [])" }, isRemote: true }).icon, "pencil"],
    ["insertLines .ts", () => detectHudForToolCall({ name: "execute", args: { code: "await files.insertLines('a.ts', 1, 'x')" }, isRemote: true }).icon, "pencil"],
    ["files.grep", () => detectHudForToolCall({ name: "execute", args: { code: "await files.grep('src', 'foo')" }, isRemote: false }).icon, "pencil"],
    ["files.read .md", () => detectHudForToolCall({ name: "execute", args: { code: "await files.read('README.md')" }, isRemote: false }).icon, "files"],
    ["files.write .docx", () => detectHudForToolCall({ name: "execute", args: { code: "await files.write('informe.docx', 'x')" }, isRemote: true }).icon, "docs"],
    ["files.write .xlsx", () => detectHudForToolCall({ name: "execute", args: { code: "await files.write('tabla.xlsx', 'x')" }, isRemote: true }).icon, "sheets"],
    ["files.write .pptx", () => detectHudForToolCall({ name: "execute", args: { code: "await files.write('deck.pptx', 'x')" }, isRemote: true }).icon, "slides"],
    // Git / GitHub vs Terminal
    ["git status via sh", () => detectHudForToolCall({ name: "execute", args: { code: "await sh('git status')" }, isRemote: false }).icon, "github"],
    ["npm test via sh", () => detectHudForToolCall({ name: "execute", args: { code: "await sh('npm test')" }, isRemote: false }).icon, "terminal"],
    // Browser specific vs generic
    ["browser YouTube", () => detectHudForToolCall({ name: "execute", args: { code: "await browser.launch({ browser: 'chrome', url: 'https://www.youtube.com' })" }, isRemote: true }).icon, "youtube"],
    ["browser generic", () => detectHudForToolCall({ name: "execute", args: { code: "await browser.launch({ browser: 'chrome', url: 'https://example.com' })" }, isRemote: true }).icon, "browser"],
    // Vision / capture / mouse
    ["desktop.ocr", () => detectHudForToolCall({ name: "execute", args: { code: "await desktop.ocr()" }, isRemote: true }).icon, "vision"],
    ["desktop.captureScreen", () => detectHudForToolCall({ name: "execute", args: { code: "await desktop.captureScreen()" }, isRemote: true }).icon, "camera"],
    ["desktop.mouse.click (ui)", () => detectHudForToolCall({ name: "execute", args: { code: "await desktop.mouse.click(100, 200)" }, isRemote: true }).icon, "terminal"],
    ["desktop.game.place", () => detectHudForToolCall({ name: "execute", args: { code: "await desktop.game.place({ x: 960, y: 540 })" }, isRemote: true }).icon, "game"],
  ];

  for (const [label, fn, expected] of cases) {
    assert.equal(fn(), expected, `Case '${label}' expected '${expected}'`);
  }

  // Sub-action checks
  assert.equal(detectHudForSubAction({ kind: "shortcut", action: "files.patch", args: { path: "index.js" }, isRemote: true }).icon, "pencil");
  assert.equal(detectHudForSubAction({ kind: "desktop", action: "scanRegions", args: {}, isRemote: true }).icon, "vision");
});

test("AntigravityActivityWatcher defaults to opt-in 'off' and PastePrompt checks focus/submit honesty", () => {
  const watcherPath = path.join(ROOT, "services", "pulse-x-service", "Overlay", "AntigravityActivityWatcher.cs");
  const watcherSrc = fs.readFileSync(watcherPath, "utf8");
  assert.ok(watcherSrc.includes('GetEnvironmentVariable("ZALVRYX_AGY_WATCHER") ?? "off"'), "AGY watcher must default to off");

  const dispPath = path.join(ROOT, "services", "pulse-x-service", "Input", "BackgroundDispatcher.cs");
  const dispSrc = fs.readFileSync(dispPath, "utf8");
  assert.ok(dispSrc.includes('"FOCUS_FAILED"'), "PastePrompt must abort with FOCUS_FAILED when focus is lost");
  assert.ok(dispSrc.includes('"unverified"'), "PastePrompt must return submitted: 'unverified' when UIA cannot verify");

  const authPath = path.join(ROOT, "services", "pulse-x-service", "Http", "LocalAuthServer.cs");
  const authSrc = fs.readFileSync(authPath, "utf8");
  assert.ok(authSrc.includes("Encoding.UTF8.GetString("), "LocalAuthServer must decode request bodies as UTF-8 explicitly");

  const hudPath = path.join(ROOT, "services", "pulse-x-service", "Overlay", "SkydiveHudWindow.cs");
  const hudSrc = fs.readFileSync(hudPath, "utf8");
  assert.ok(hudSrc.includes("_lastMorphSoundUtc"), "SkydiveHudWindow must enforce morph sound cooldown");
});
