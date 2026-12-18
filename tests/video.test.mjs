import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";
import { VIDEO_STYLES, resolveVideoStyle } from "../src/plus/video-styles.mjs";
import { compileTimelineProject } from "../src/plus/video-director.mjs";
import { cleanStaleTempArtifacts } from "../src/plus/temp-gc.mjs";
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

after(() => {
  const tmpPublic = path.join(ROOT, "studio", "scripts", "motionweb", "public", "_zalvryx_tmp");
  if (fs.existsSync(tmpPublic)) {
    fs.rmSync(tmpPublic, { recursive: true, force: true });
  }
});
