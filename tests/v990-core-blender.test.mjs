import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createPlusServer } from "../server.mjs";
import { clearDiagnosticsForTest, buildStructuredError } from "../src/plus/diagnostics.mjs";
import { runBlenderJsonJob } from "../src/plus/blender-pro.mjs";
import { blenderAuditQuality, blenderHdBuild } from "../src/plus/blender-hd.mjs";
import { searchCatalogDts } from "../src/plus/dts-generator.mjs";

test("v9.9.0 Flight Recorder captures trace_id, redacts secrets, and exposes Guide.diagnostics + debug.trace", async () => {
  clearDiagnosticsForTest();
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    // 1. Trigger a real NOT_FOUND with typo to verify closest_actions + trace_id
    const nf = await kernel.execute("Workspace", { action: "read_txt" });
    assert.equal(nf.ok, false);
    assert.ok(nf.trace_id, "must include trace_id");
    assert.ok(Array.isArray(nf.closest_actions) && nf.closest_actions.includes("read_text"), `expected closest_actions to include read_text, got ${JSON.stringify(nf.closest_actions)}`);

    // 2. Trigger a ZodError on a Host operation to verify zod_issues
    const bad = await kernel.execute("Workspace", { action: "read_text", args: {} });
    assert.equal(bad.ok, false);
    assert.ok(Array.isArray(bad.zod_issues) && bad.zod_issues.length > 0, "expected zod_issues on schema failure");

    // 3. Record a secret-bearing message and verify redaction in Guide.diagnostics
    const secretErr = buildStructuredError({
      domain: "Web",
      action: "http_request",
      error_code: "AUTH_ERROR",
      message: "Failed with Bearer sk-proj-SUPERSECRET12345678901234567890",
      args_preview: { token: "sk-proj-ANOTHERSECRET98765432109876543210" },
    });
    assert.ok(!JSON.stringify(secretErr).includes("SUPERSECRET"), "secret must be redacted in structured error");

    const diag = await kernel.execute("Guide", { action: "diagnostics", args: { limit: 10 } });
    assert.equal(diag.ok, true);
    assert.ok(diag.data.error_count >= 2);
    assert.ok(!JSON.stringify(diag.data).includes("SUPERSECRET"), "secret must be redacted in Flight Recorder");

    // 4. Verify debug.trace() and sys.lastErrors() inside Code Mode execute()
    const vmRes = await kernel.execute("execute", {
      code: `
        const tr = await debug.trace(${JSON.stringify(secretErr.trace_id)});
        const errs = await sys.lastErrors({ limit: 5 });
        return { found: tr.ok, id: tr.data?.trace?.trace_id, errCount: errs.data?.error_count };
      `,
    });
    assert.equal(vmRes.ok, true);
    assert.equal(vmRes.data.result.found, true);
    assert.equal(vmRes.data.result.id, secretErr.trace_id);
    assert.ok(vmRes.data.result.errCount >= 2);
  } finally {
    await kernel.shutdown();
  }
});

test("v9.9.0 scripts/audit-actions.mjs reports 0 issues across all 9 Mega-Domains", () => {
  const out = execFileSync(process.execPath, ["scripts/audit-actions.mjs", "--json"], {
    encoding: "utf8",
    windowsHide: true,
  });
  const report = JSON.parse(out);
  assert.equal(report.ok, true);
  assert.equal(report.issues_count, 0);
  assert.equal(report.domains_audited, 9);
  assert.ok(report.total_actions_audited >= 600);
});

test("v9.9.0 search() covers Blender HD queries without truncation or double prefixes", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const doublePrefixRe = /\b([A-Z][a-zA-Z0-9]+)\.\1\./;
    for (const q of ["blender hd modelar", "blender quality audit", "blender image 3d"]) {
      const res = searchCatalogDts(kernel, q, { limit: 8, include_dts: true, max_chars: 6400 });
      assert.equal(res.dts_truncated, false, `expected dts_truncated=false for '${q}'`);
      assert.ok(res.matches.length >= 3, `expected matches for '${q}'`);
      assert.equal(doublePrefixRe.test(res.dts || ""), false, `double prefix detected in dts for '${q}'`);
    }
  } finally {
    await kernel.shutdown();
  }
});

test("v9.9.0 Blender HD E2E: rejects raw cube and passes 5-stage modern desk lamp with GLB + preview", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_v990_bl_"));
  try {
    // 1. Create a raw un-beveled cube with no material and verify quality_gate REJECTS it
    const rawCubeBlend = path.join(tmpDir, "raw_cube.blend");
    const makeCube = await runBlenderJsonJob(
      `
_clear_scene()
bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.5))
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_path'])
_write_result({'ok': True, 'output_path': PAYLOAD['out_path']})
      `,
      { out_path: rawCubeBlend },
      { timeoutMs: 60_000 }
    );
    assert.equal(makeCube.ok, true, makeCube.error || "raw cube build failed");

    const rawAudit = await blenderAuditQuality(rawCubeBlend);
    assert.equal(rawAudit.ok, true, rawAudit.error || "raw audit failed");
    assert.equal(rawAudit.passed, false, "raw cube MUST fail quality gate");
    assert.ok(
      rawAudit.issues.some((i) => i.code === "boxy_primitive_detected"),
      `expected boxy_primitive_detected in ${JSON.stringify(rawAudit.issues)}`
    );

    // 2. Build full 5-stage HD modern desk lamp + GLB export + 2x2 preview
    const hdBlend = path.join(tmpDir, "desk_lamp.blend");
    const hdGlb = path.join(tmpDir, "desk_lamp.glb");
    const hdPrev = path.join(tmpDir, "desk_lamp_preview.jpg");
    const hdRes = await blenderHdBuild("modern desk lamp", {
      output_path: hdBlend,
      export_format: "glb",
      export_path: hdGlb,
      preview: true,
      preview_path: hdPrev,
    });
    assert.equal(hdRes.ok, true, JSON.stringify(hdRes));
    assert.equal(hdRes.quality.passed, true, `HD model should pass quality gate: ${JSON.stringify(hdRes.quality)}`);
    assert.ok(hdRes.quality.score >= 80, `expected score >= 80, got ${hdRes.quality.score}`);
    assert.equal(hdRes.quality.metrics.non_manifold, 0, "expected 0 non-manifold edges");
    assert.ok(hdRes.quality.metrics.beveled_objects > 0, "expected beveled_objects > 0");
    assert.ok(hdRes.quality.metrics.pbr_materials > 0, "expected pbr_materials > 0");
    assert.equal(hdRes.quality.metrics.grounded_z, true, "expected grounded_z === true");
    assert.ok(fs.existsSync(hdGlb) && fs.statSync(hdGlb).size > 0, "expected non-empty .glb export");
    assert.ok(fs.existsSync(hdPrev) && fs.statSync(hdPrev).size > 0, "expected non-empty 2x2 preview .jpg");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
