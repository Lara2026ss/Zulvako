import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";
import { VIDEO_STYLES, resolveVideoStyle } from "../src/plus/video-styles.mjs";
import { compileTimelineProject, resolveTimelineVoiceScript } from "../src/plus/video-director.mjs";
import { cleanStaleTempArtifacts } from "../src/plus/temp-gc.mjs";
import { synthesizeVoiceover } from "../src/plus/video-voice.mjs";
import { buildCameraFromPulseTrace } from "../src/plus/pulse-to-camera.mjs";
import { VideoCache, clearVideoCache } from "../src/plus/video-cache.mjs";
import { execBinary } from "../studio/src/media/ffmpeg-utils.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Video Engine: execBinary cwd/env, 5 editorial presets, TimelineProjectV7 markers/flat scenes & staging", async () => {
  const tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-vid-cwd-"));
  try {
    const res = await execBinary(
      process.execPath,
      ["-e", "console.log(JSON.stringify({ cwd: process.cwd(), flag: process.env.ZLV_TEST_ENV }))"],
      10_000,
      { cwd: tmpCwd, env: { ...process.env, ZLV_TEST_ENV: "v73_ok" } }
    );
    assert.equal(res.ok, true);
    const parsed = JSON.parse(res.stdout.trim());
    assert.equal(path.resolve(parsed.cwd), path.resolve(tmpCwd));
    assert.equal(parsed.flag, "v73_ok");
  } finally {
    fs.rmSync(tmpCwd, { recursive: true, force: true });
  }

  assert.equal(Object.keys(VIDEO_STYLES).length, 5);
  assert.equal(resolveVideoStyle("kinetic-short").resolution.height, 1920);

  // Flat scene normalization (`type: "chapter_card"`, `type: "odometer_counter"`)
  const flatCompiled = compileTimelineProject(
    {
      style: "editorial-explainer",
      preview: true,
      markers: { intro: 0.0, demo: 1.5 },
      scenes: [
        { type: "chapter_card", at_marker: "intro", duration_sec: 1.5, chapter_number: "01", title: "Titulo", foley: "whoosh" },
        { type: "odometer_counter", at_marker: "demo", duration_sec: 1.5, label: "KPI", to: 92, suffix: "%", foley: "pop" },
      ],
    },
    { stageMedia: true }
  );
  try {
    assert.equal(flatCompiled.width, 1280);
    assert.equal(flatCompiled.height, 720);
    assert.equal(flatCompiled.compiledScenes[0].elements[0].kind, "chapter_card");
    assert.equal(flatCompiled.compiledScenes[1].elements[0].kind, "odometer");
    assert.equal(flatCompiled.compiledScenes[1].elements[0].props.value, 92);
    assert.deepEqual(flatCompiled.sfxEvents.map((e) => e.preset), ["whoosh", "pop"]);
    assert.equal(fs.existsSync(flatCompiled.publicStageAbs), true);
  } finally {
    flatCompiled.cleanupStage();
  }
  assert.equal(fs.existsSync(flatCompiled.publicStageAbs), false);
});

test("Video vector render (~3ms), video_run, Temp GC & Guide.doctor({ fix: true })", async () => {
  // Temp GC test with isolated fake root & tmpDir
  const fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-gc-root-"));
  const fakeTmp = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-gc-tmp-"));
  try {
    const staleStage = path.join(fakeRoot, "studio", "scripts", "motionweb", "public", "_zalvryx_tmp", "old_job");
    fs.mkdirSync(staleStage, { recursive: true });
    const oldTime = new Date(Date.now() - 10 * 3600 * 1000);
    fs.utimesSync(staleStage, oldTime, oldTime);

    const staleFile = path.join(fakeTmp, "zalvryx_orphan_test.tmp");
    fs.writeFileSync(staleFile, "x", "utf8");
    fs.utimesSync(staleFile, oldTime, oldTime);

    const gc = cleanStaleTempArtifacts({ maxAgeHours: 6, rootDir: fakeRoot, tmpDir: fakeTmp });
    assert.equal(gc.ok, true);
    assert.equal(gc.removed_stage_count, 1);
    assert.equal(gc.removed_tmp_count, 1);
  } finally {
    fs.rmSync(fakeRoot, { recursive: true, force: true });
    fs.rmSync(fakeTmp, { recursive: true, force: true });
  }

  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const vecRes = await kernel.execute("Video", { action: "render_vector", kind: "icon", icon: "bolt", label: "V7.3", accent: "#38BDF8" });
    assert.equal(vecRes.ok, true);
    assert.ok(vecRes.data.bytes > 1000);

    const runRes = await kernel.execute("Video", {
      action: "video_run",
      code: `
        const card = video.card({ eyebrow: "ACT 1", title: "v7.3", subtitle: "Fast SVG", icon: "spark", theme: "clean_tech" });
        const scene = await video.composeScene({
          width: 640, height: 360, fps: 30, duration_sec: 1.0, bg: "#0B0F1A",
          layers: [{ path: card.path, width: 520, anim: "pop_spring", start_sec: 0.1, end_sec: 0.9, x: "(W-w)/2", y: "(H-h)/2" }]
        });
        return { sceneOk: scene.ok, layers: scene.layers_rendered };
      `,
    });
    assert.equal(runRes.ok, true);
    assert.equal(runRes.data.result.sceneOk, true);

    // quick_edit legacy mode validation check (unknown mode -> INVALID_ARGUMENT)
    const badMode = await kernel.execute("Video", { action: "quick_edit", mode: "nonexistent_mode" });
    assert.equal(badMode.ok, false);
    assert.equal(badMode.error.code, "INVALID_ARGUMENT");

    // Guide.doctor({ fix: true })
    const docFix = await kernel.execute("Guide", { action: "doctor", fix: true });
    assert.equal(docFix.ok, true);
    assert.equal(docFix.data.fix_applied, true);
    assert.ok(Array.isArray(docFix.data.actions_taken) && docFix.data.actions_taken.length >= 1);
    assert.ok(Array.isArray(docFix.data.repair_commands));
  } finally {
    await kernel.shutdown();
  }
});

test("Phase 3A: TTS word-sync (mock + real Windows SAPI), SHA-256 cache, voice_script markers & pulse_to_camera", async () => {
  const tmpCache = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-vcache-"));
  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-vout-"));
  const prevCacheEnv = process.env.ZALVRYX_VIDEO_CACHE_DIR;
  process.env.ZALVRYX_VIDEO_CACHE_DIR = tmpCache;

  try {
    // 1. Mock TTS + SHA-256 cache hit + invalidation + no_cache
    const v1 = await synthesizeVoiceover({
      provider: "mock",
      text: "El lanzamiento alcanza diez millones hoy",
      marker_words: { launch: "lanzamiento", peak: "millones" },
      output_dir: tmpOut,
    });
    assert.equal(v1.ok, true);
    assert.equal(v1.provider_used, "mock");
    assert.equal(v1.cache_hit, false);
    assert.ok(fs.existsSync(v1.audio_path));
    assert.ok(fs.existsSync(v1.srt_path));
    assert.equal(v1.words.length, 6);
    assert.ok(Number.isFinite(v1.markers.launch) && Number.isFinite(v1.markers.peak));
    assert.ok(v1.markers.peak > v1.markers.launch);

    const v2 = await synthesizeVoiceover({
      provider: "mock",
      text: "El lanzamiento alcanza diez millones hoy",
      marker_words: { launch: "lanzamiento", peak: "millones" },
      output_dir: tmpOut,
    });
    assert.equal(v2.cache_hit, true);

    const vChanged = await synthesizeVoiceover({
      provider: "mock",
      text: "El lanzamiento alcanza diez millones hoy",
      rate: 2,
      output_dir: tmpOut,
    });
    assert.equal(vChanged.cache_hit, false);

    const vNoCache = await synthesizeVoiceover({
      provider: "mock",
      text: "El lanzamiento alcanza diez millones hoy",
      no_cache: true,
      output_dir: tmpOut,
    });
    assert.equal(vNoCache.cache_hit, false);

    // 2. Real Windows SAPI offline TTS word timestamps
    if (process.platform === "win32") {
      const sapiRes = await synthesizeVoiceover({
        provider: "sapi",
        text: "Zalvryx Plus listo en segundos",
        marker_words: { ready: "listo" },
        output_dir: tmpOut,
      });
      assert.equal(sapiRes.ok, true);
      assert.equal(sapiRes.provider_used, "sapi");
      assert.ok(fs.existsSync(sapiRes.audio_path));
      assert.ok(fs.existsSync(sapiRes.srt_path));
      assert.ok(sapiRes.words.length >= 3, `Expected >=3 SAPI words, got ${sapiRes.words.length}`);
      assert.ok(sapiRes.duration_sec > 0.2);
      assert.ok(Number.isFinite(sapiRes.markers.ready));
    }

    // 3. resolveTimelineVoiceScript + compileTimelineProject with audio.voice_script
    const { timeline: enriched } = await resolveTimelineVoiceScript({
      style: "editorial-explainer",
      audio: {
        voice_script: {
          provider: "mock",
          text: "Primero abrimos el motor y luego vemos el resultado",
          marker_words: { motor: "motor", result: "resultado" },
          output_dir: tmpOut,
        },
      },
      scenes: [
        { type: "chapter_card", at_marker: "motor", duration_sec: 1.5, title: "Motor", foley: "whoosh" },
        { type: "odometer_counter", at_marker: "result", duration_sec: 1.5, to: 100, foley: "pop" },
      ],
    });
    const compiled = compileTimelineProject(enriched);
    assert.ok(compiled.wordTimings.length >= 7);
    assert.ok(compiled.sfxEvents[1].startSec > compiled.sfxEvents[0].startSec);

    // 4. buildCameraFromPulseTrace
    const cam = buildCameraFromPulseTrace({
      window_rect: { x: 100, y: 100, width: 1200, height: 800 },
      results: [
        { step: 1, op: "click", label: "Pulsar Boton", elapsed_ms: 120, bbox: { x: 900, y: 500, width: 100, height: 40 } },
        { step: 2, op: "fill", label: "Escribir texto", elapsed_ms: 200, bbox: { x: 400, y: 300, width: 220, height: 32 } },
      ],
    });
    assert.equal(cam.ok, true);
    assert.equal(cam.style, "dev-screencast-pro");
    assert.ok(cam.camera_keyframes.length >= 4);
    assert.ok(cam.foley_events.some((e) => e.preset === "click"));
    assert.ok(cam.foley_events.some((e) => e.preset === "typing"));
    assert.ok(cam.foley_events.some((e) => e.preset === "whoosh"));
    assert.equal(cam.callout_suggestions.length, 2);

    // 5. VideoCache stats & clear + execute helpers
    const stBefore = new VideoCache({ cacheDir: tmpCache }).stats();
    assert.ok(stBefore.entries_count >= 2);
    const cleared = clearVideoCache({ cacheDir: tmpCache });
    assert.equal(cleared.ok, true);
    assert.equal(new VideoCache({ cacheDir: tmpCache }).stats().entries_count, 0);

    const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
    try {
      const ex = await kernel.execute("execute", {
        code: `
          const v = await video.voice({ provider: "mock", text: "Prueba de voz", output_dir: ${JSON.stringify(tmpOut)} });
          const c = await video.pulseToCamera({ results: [{ op: "click", label: "OK", elapsed_ms: 80, bbox: { x: 500, y: 400, width: 60, height: 30 } }] });
          return { vOk: v.ok, words: v.data.words.length, kfs: c.data.camera_keyframes.length };
        `,
      });
      assert.equal(ex.ok, true);
      assert.equal(ex.data.result.vOk, true);
      assert.equal(ex.data.result.words, 3);
      assert.ok(ex.data.result.kfs >= 3);
    } finally {
      await kernel.shutdown();
    }
  } finally {
    if (prevCacheEnv === undefined) delete process.env.ZALVRYX_VIDEO_CACHE_DIR;
    else process.env.ZALVRYX_VIDEO_CACHE_DIR = prevCacheEnv;
    fs.rmSync(tmpCache, { recursive: true, force: true });
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
});

test("Phase 3B: 4 new Remotion primitives (code_diff, diagram_flow, receipt_scroll, subtitle_burner) compile in flat & elements[] forms", async () => {
  const flatCompiled = compileTimelineProject({
    style: "editorial-explainer",
    scenes: [
      { type: "code_diff", duration_sec: 2, filename: "guards.mjs", language: "js", lines: ["- old()", "+ new()"], foley: "click" },
      { type: "diagram_flow", duration_sec: 2, title: "Pipeline", nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }], foley: "whoosh" },
      { type: "receipt_scroll", duration_sec: 2, title: "Audit", items: [{ label: "TTS", value: "$0" }], totalLabel: "Total", totalValue: "$0", foley: "pop" },
      { type: "subtitle_burner", duration_sec: 2, wordTimings: [{ word: "Hola", start_sec: 0, end_sec: 0.4 }] },
    ],
  });
  assert.deepEqual(
    flatCompiled.compiledScenes.map((s) => s.elements[0].kind),
    ["code_diff", "diagram_flow", "receipt_scroll", "subtitle_burner"]
  );
  assert.equal(flatCompiled.compiledScenes[0].elements[0].props.filename, "guards.mjs");
  assert.equal(flatCompiled.compiledScenes[1].elements[0].props.nodes.length, 2);
  assert.equal(flatCompiled.compiledScenes[2].elements[0].props.totalValue, "$0");
  assert.equal(flatCompiled.compiledScenes[3].elements[0].props.wordTimings.length, 1);

  const nestedCompiled = compileTimelineProject({
    style: "kinetic-short",
    word_timings: [
      { word: "Motor", start_sec: 0.1, end_sec: 0.4 },
      { word: "editorial", start_sec: 0.45, end_sec: 0.9 },
    ],
    scenes: [
      {
        duration_sec: 3,
        elements: [
          { kind: "code_diff", at_sec: 0, dur_sec: 1.5, props: { filename: "a.ts", lines: ["+ ok"] } },
          { kind: "receipt_scroll", at_sec: 1.5, dur_sec: 1.5, props: { title: "Resumen", items: [{ label: "Ahorro", value: "93%" }] } },
        ],
      },
    ],
  });
  assert.equal(nestedCompiled.compiledScenes[0].elements.length, 2);
  assert.equal(nestedCompiled.wordTimings.length, 2);
});

after(() => {
  const tmpPublic = path.join(ROOT, "studio", "scripts", "motionweb", "public", "_zalvryx_tmp");
  if (fs.existsSync(tmpPublic)) {
    fs.rmSync(tmpPublic, { recursive: true, force: true });
  }
});
