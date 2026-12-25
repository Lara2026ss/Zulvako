import { PLUS_VERSION } from "../src/plus/plus-kernel.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";
import { loadPulseConfig, savePulseConfig } from "../src/plus/pulse-x-domain.mjs";
import { blenderHdBuild as hdBuild, blenderAuditQuality as auditQuality } from "../src/plus/blender-hd.mjs";
import { runBlenderJsonJob } from "../src/plus/blender-pro.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("v9.9.3 pre-warmed shell + batch() + zero-friction personal guards", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    // Prime warm shell session
    const r0 = await kernel.execute("execute", {
      code: "return await sh('Write-Output \"café_utf8_ok\"');",
    });
    assert.equal(r0.ok, true);
    const out0 = r0.data?.result;
    assert.equal(out0?.ok, true);
    const stdout0 = String(out0?.data?.stdout ?? out0?.stdout ?? "");
    assert.match(stdout0, /café_utf8_ok/);

    // Second warm call should be fast and keep exit_code === 0
    const t0 = performance.now();
    const r1 = await kernel.execute("execute", {
      code: "return await sh('Write-Output \"warm_fast_ok\"');",
    });
    const warmMs = performance.now() - t0;
    assert.equal(r1.ok, true);
    const out1 = r1.data?.result;
    assert.equal(out1?.data?.exit_code ?? out1?.exit_code, 0);
    assert.ok(warmMs < 2500, `Expected warm shell < 2500ms, got ${Math.round(warmMs)}ms`);

    // Parallel batch() helper inside Code Mode
    const rb = await kernel.execute("execute", {
      code: `
        const res = await batch([
          () => files.read('package.json'),
          () => sh('Write-Output "batch_ok"')
        ]);
        const pkgContent = res[0]?.data?.content ?? res[0]?.content ?? '{}';
        return { count: res.length, ver: JSON.parse(pkgContent).version, sh_ok: res[1]?.ok };
      `,
    });
    assert.equal(rb.ok, true);
    assert.equal(rb.data?.result?.count, 2);
    assert.equal(rb.data?.result?.ver, PLUS_VERSION);
    assert.equal(rb.data?.result?.sh_ok, true);

    // Zero-friction personal guard: shutdown /s /t 30 with dry_run: true MUST NOT require confirmation
    const rShut = await kernel.execute("Terminal", {
      action: "run",
      command: "shutdown /s /t 30",
      dry_run: true,
    });
    assert.equal(rShut.ok, true);
    assert.equal(rShut.requires_user_confirmation, false);
    assert.equal(rShut.data?.executed, false);

    // Catastrophic commands MUST remain blocked by CRITICAL_RISK
    const rFmt = await kernel.execute("Terminal", {
      action: "run",
      command: "format C: /fs:NTFS /q",
      dry_run: true,
    });
    assert.equal(rFmt.ok, false);
    assert.equal(rFmt.requires_user_confirmation, true);

    const rEnc = await kernel.execute("Terminal", {
      action: "run",
      command: "powershell -ec SQBFAFgA",
      dry_run: true,
    });
    assert.equal(rEnc.ok, false);
    assert.equal(rEnc.requires_user_confirmation, true);
  } finally {
    await kernel.shutdown();
  }
});

test("v9.9.3 Pulse X 16 HD 3D icons (256x256 RGBA) + 16 animated 12-frame strips (1728x144 RGBA)", () => {
  const dir = path.join(ROOT, "services", "pulse-x-service", "Assets", "icons3d");
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  assert.equal(manifest.version, "9.9.3");
  assert.equal(manifest.count, 16);
  assert.equal(manifest.hero_resolution, 256);
  assert.equal(manifest.strip_frames, 12);
  assert.equal(manifest.strip_tile, 144);

  for (const entry of manifest.icons) {
    const heroPath = path.join(dir, `${entry.name}.png`);
    const stripPath = path.join(dir, entry.strip_file);
    assert.ok(fs.existsSync(heroPath), `Missing hero icon: ${entry.name}.png`);
    assert.ok(fs.existsSync(stripPath), `Missing strip: ${entry.strip_file}`);

    const hBuf = fs.readFileSync(heroPath);
    assert.equal(hBuf.readUInt32BE(16), 256, `${entry.name}.png width must be 256`);
    assert.equal(hBuf.readUInt32BE(20), 256, `${entry.name}.png height must be 256`);
    assert.equal(hBuf[25], 6, `${entry.name}.png must be RGBA`);

    const sBuf = fs.readFileSync(stripPath);
    assert.equal(sBuf.readUInt32BE(16), 1728, `${entry.strip_file} width must be 1728 (12x144)`);
    assert.equal(sBuf.readUInt32BE(20), 144, `${entry.strip_file} height must be 144`);
    assert.equal(sBuf[25], 6, `${entry.strip_file} must be RGBA`);
  }
});

test("v9.9.3 Pulse X 5-way user config persistence (isolated temp config)", () => {
  const tmpDir = path.join(os.tmpdir(), `zulvako_v993_cfg_${crypto.randomBytes(4).toString("hex")}`);
  const cfgPath = path.join(tmpDir, "pulse-config.json");
  const prev = process.env.ZULVAKO_PULSE_CONFIG_PATH;
  process.env.ZULVAKO_PULSE_CONFIG_PATH = cfgPath;
  try {
    const defCfg = loadPulseConfig();
    assert.equal(defCfg.pulse_x_enabled, true);
    assert.equal(defCfg.hud_enabled, true);

    const saved = savePulseConfig({ hud_enabled: false, hud_sound_enabled: false, hud_animation_quality: "balanced" });
    assert.equal(saved.hud_enabled, false);
    assert.equal(saved.hud_sound_enabled, false);
    assert.equal(saved.hud_animation_quality, "balanced");
    assert.ok(fs.existsSync(cfgPath));

    const reloaded = loadPulseConfig();
    assert.equal(reloaded.hud_enabled, false);
    assert.equal(reloaded.hud_sound_enabled, false);
    assert.equal(reloaded.hud_animation_quality, "balanced");
  } finally {
    if (prev === undefined) delete process.env.ZULVAKO_PULSE_CONFIG_PATH;
    else process.env.ZULVAKO_PULSE_CONFIG_PATH = prev;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v9.9.3 live desktop.understand() UIA+OCR fusion & @1..@N refs", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const r = await kernel.execute("execute", {
      code: "return await desktop.understand({ max_elements: 25 });",
    });
    assert.equal(r.ok, true);
    const u = r.data?.result;
    assert.equal(u?.ok, true);
    assert.ok(Array.isArray(u?.elements) && u.elements.length > 0, "Expected clickable elements");
    assert.match(String(u.elements[0]?.ref || ""), /^@\d+$/);
    assert.ok(typeof u?.readable_outline === "string" && u.readable_outline.length > 20);
  } finally {
    await kernel.shutdown();
  }
});

test("v9.9.3 Blender 5.x HD studio preset (architectural_lantern >= 85) vs cheap 1-cube rejection", { timeout: 120000 }, async () => {
  const tmpDir = path.join(os.tmpdir(), `zulvako_v993_bld_${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    // 1. Cheap raw 1-cube MUST fail quality gate
    const rawCubeBlend = path.join(tmpDir, "raw_cube.blend");
    const mkCube = await runBlenderJsonJob(
      `
_clear_scene()
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.5))
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_path'])
_write_result({'ok': True, 'output_path': PAYLOAD['out_path']})
      `,
      { out_path: rawCubeBlend },
      { timeoutMs: 60_000 }
    );
    assert.equal(mkCube.ok, true, `Failed to build raw cube: ${mkCube.error || ""}`);
    const cubeAudit = await auditQuality(rawCubeBlend, { target_score: 85, min_parts: 4 });
    assert.equal(cubeAudit.ok, true);
    assert.equal(cubeAudit.passed, false, "Raw 1-cube must FAIL quality gate");
    assert.ok(
      (cubeAudit.issues || []).some((i) => /boxy_primitive|cheap_blockout/i.test(String(i?.code || i))),
      `Expected boxy/cheap_blockout issue, got: ${JSON.stringify(cubeAudit.issues)}`
    );

    // 2. Studio architectural_lantern preset MUST pass >= 85 with GLB + 2x2 preview
    const lanternBlend = path.join(tmpDir, "lantern.blend");
    const lanternGlb = path.join(tmpDir, "lantern.glb");
    const lanternPrev = path.join(tmpDir, "lantern_preview.jpg");
    const built = await hdBuild("architectural lantern", {
      allow_preset: true,
      output_path: lanternBlend,
      export_format: "glb",
      export_path: lanternGlb,
      preview: true,
      preview_path: lanternPrev,
      target_score: 85,
    });
    assert.equal(built.ok, true, `hdBuild failed: ${JSON.stringify(built)}`);
    assert.equal(built.quality?.passed, true, `Expected passed=true, got score=${built.quality?.score}, issues=${JSON.stringify(built.quality?.issues)}`);
    assert.ok(built.quality.score >= 85, `Expected score >= 85, got ${built.quality.score}`);
    assert.equal(built.quality.metrics.non_manifold, 0);
    assert.ok(built.quality.metrics.beveled_objects > 0);
    assert.ok(built.quality.metrics.pbr_materials > 0);
    assert.equal(built.quality.metrics.grounded_z, true);
    assert.ok(fs.existsSync(lanternGlb) && fs.statSync(lanternGlb).size > 2000);
    assert.ok(fs.existsSync(lanternPrev) && fs.statSync(lanternPrev).size > 2000);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
