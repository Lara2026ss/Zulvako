import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  engineSessionInit,
  engineSetBlueprint,
  engineMeshCreate,
  engineModifierStack,
  engineAddLayerDetail,
  engineAssemblyAlign,
  engineMeasureAssembly,
  engineMaterialBuild,
  engineToonOutline,
  engineLightingSetup,
  engineRenderInspection,
  engineAuditQuality,
  engineExportAsset,
} from "../src/plus/blender-engine.mjs";

test("BlenderEngine v2: negative raw cube fails audit_quality", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_eng_neg_"));
  try {
    const init = await engineSessionInit({ workspace_dir: ws, name: "RawCube", style: "photoreal" });
    assert.equal(init.ok, true, JSON.stringify(init));

    const mc = await engineMeshCreate({
      workspace_dir: ws,
      name: "BadCube",
      kind: "box",
      params: { size: [0.5, 0.5, 0.5], bevel_width: 0.0 },
      location: [0, 0, 1.0],
    });
    assert.equal(mc.ok, true, JSON.stringify(mc));

    const aud = await engineAuditQuality({ workspace_dir: ws, style: "photoreal", min_parts: 2, target_score: 85 });
    assert.equal(aud.ok, true, JSON.stringify(aud));
    assert.equal(aud.passed, false, `Expected raw cube to fail audit: ${JSON.stringify(aud)}`);
    assert.ok(aud.score < 85, `Expected score < 85, got ${aud.score}`);
    assert.ok(aud.top_defects.some((d) => d.code === "boxy_primitive_detected"));
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test("BlenderEngine v2: non-preset photoreal multi-part build passes audit >= 85 and exports GLB", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_eng_real_"));
  try {
    const init = await engineSessionInit({
      workspace_dir: ws,
      name: "StudioTable",
      style: "photoreal",
      target_dims_m: [1.2, 0.7, 0.76],
    });
    assert.equal(init.ok, true);

    const bp = await engineSetBlueprint({
      workspace_dir: ws,
      blueprint: { name: "StudioTable", style: "photoreal", target_dims_m: [1.2, 0.7, 0.76] },
    });
    assert.equal(bp.ok, true);

    const mc = await engineMeshCreate({
      workspace_dir: ws,
      objects: [
        { name: "TableTop", kind: "box", params: { size: [1.2, 0.7, 0.045], bevel_width: 0.008, bevel_segments: 3 }, location: [0, 0, 0.7375], collection: "Primary" },
        { name: "LegFL", kind: "cylinder", params: { radius: 0.028, height: 0.715, segments: 24 }, location: [-0.52, -0.27, 0.3575], collection: "Secondary" },
        { name: "LegFR", kind: "cylinder", params: { radius: 0.028, height: 0.715, segments: 24 }, location: [0.52, -0.27, 0.3575], collection: "Secondary" },
        { name: "LegBL", kind: "cylinder", params: { radius: 0.028, height: 0.715, segments: 24 }, location: [-0.52, 0.27, 0.3575], collection: "Secondary" },
        { name: "LegBR", kind: "cylinder", params: { radius: 0.028, height: 0.715, segments: 24 }, location: [0.52, 0.27, 0.3575], collection: "Secondary" },
      ],
    });
    assert.equal(mc.ok, true, JSON.stringify(mc));

    const det = await engineAddLayerDetail({
      workspace_dir: ws,
      items: [
        { name: "ApronRail", kind: "box", params: { size: [1.0, 0.5, 0.05], bevel_width: 0.005, bevel_segments: 2 }, location: [0, 0, 0.69] },
      ],
    });
    assert.equal(det.ok, true);

    const align = await engineAssemblyAlign({ workspace_dir: ws, mode: "ground_z", target_z: 0.0 });
    assert.equal(align.ok, true);

    const meas = await engineMeasureAssembly({ workspace_dir: ws, pairs: [{ parent: "TableTop", child: "ApronRail" }] });
    assert.equal(meas.ok, true);
    assert.ok(meas.gaps.length === 1);

    const matTop = await engineMaterialBuild({ workspace_dir: ws, name: "OakTop", style: "photoreal", recipe: "warm_wood", objects: ["TableTop", "ApronRail"] });
    assert.equal(matTop.ok, true);
    const matLegs = await engineMaterialBuild({ workspace_dir: ws, name: "SteelLegs", style: "photoreal", recipe: "anodized_dark", objects: ["LegFL", "LegFR", "LegBL", "LegBR"] });
    assert.equal(matLegs.ok, true);

    const light = await engineLightingSetup({ workspace_dir: ws, preset: "studio" });
    assert.equal(light.ok, true);

    const insp = await engineRenderInspection({ workspace_dir: ws, mode: "shaded_2x2", tile: 240 });
    assert.equal(insp.ok, true, JSON.stringify(insp));
    assert.ok(fs.existsSync(insp.preview_path) && insp.bytes > 0);

    const aud = await engineAuditQuality({ workspace_dir: ws, style: "photoreal", target_dims_m: [1.2, 0.7, 0.76], min_parts: 5, target_score: 85 });
    assert.equal(aud.ok, true);
    assert.equal(aud.passed, true, `Expected table to pass audit: ${JSON.stringify(aud)}`);
    assert.ok(aud.score >= 85);
    assert.equal(aud.metrics.non_manifold, 0);
    assert.equal(aud.metrics.grounded_z, true);

    const glbPath = path.join(ws, "studio_table.glb");
    const exp = await engineExportAsset({ workspace_dir: ws, model_path: path.join(ws, "lookdev.blend"), format: "glb", output_path: glbPath });
    if (!exp.ok) {
      const exp2 = await engineExportAsset({ workspace_dir: ws, model_path: path.join(ws, "04_lookdev.blend"), format: "glb", output_path: glbPath });
      assert.equal(exp2.ok, true, JSON.stringify(exp2));
    }
    assert.ok(fs.existsSync(glbPath) && fs.statSync(glbPath).size > 0);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test("BlenderEngine v2: non-preset 2D/NPR cel-shaded + inverted-hull outline build passes audit >= 85", async () => {
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_eng_npr_"));
  try {
    await engineSessionInit({ workspace_dir: ws, name: "CuteBotNPR", style: "npr_2d", target_dims_m: [0.5, 0.5, 0.7] });
    await engineMeshCreate({
      workspace_dir: ws,
      objects: [
        { name: "BotBody", kind: "sphere", params: { radius: 0.22, scale: [1.0, 0.9, 1.1] }, location: [0, 0, 0.24], collection: "Primary" },
        { name: "BotHead", kind: "sphere", params: { radius: 0.16, scale: [1.1, 0.95, 0.95] }, location: [0, 0, 0.54], collection: "Primary" },
      ],
    });
    await engineModifierStack({ workspace_dir: ws, objects: ["BotBody", "BotHead"], type: "SUBSURF", config: { levels: 1 }, apply: false });
    await engineAssemblyAlign({ workspace_dir: ws, mode: "ground_z", target_z: 0.0 });
    await engineMaterialBuild({ workspace_dir: ws, name: "BotCelBlue", style: "npr_2d", base_color: [0.35, 0.68, 0.98, 1.0], objects: ["BotBody", "BotHead"] });
    const out = await engineToonOutline({ workspace_dir: ws, objects: ["BotBody", "BotHead"], thickness: 0.006 });
    assert.equal(out.ok, true);
    await engineLightingSetup({ workspace_dir: ws, preset: "cute_pastel" });
    const aud = await engineAuditQuality({ workspace_dir: ws, style: "npr_2d", min_parts: 2, target_score: 85 });
    assert.equal(aud.ok, true);
    assert.equal(aud.passed, true, `Expected NPR build to pass audit: ${JSON.stringify(aud)}`);
    assert.ok(aud.score >= 85);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
