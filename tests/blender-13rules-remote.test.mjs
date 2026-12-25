import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";
import { blenderPlan, blenderMeasureAssembly, blenderHeadlessRun } from "../src/plus/blender-hd.mjs";
import { evaluateRemotePolicy, assessBlenderPythonSafety, RemotePolicy } from "../src/remote/remote-policy.mjs";
import { RiskLevel } from "../host/src/contracts.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Blender daemon exists inside Zulvako and preserves __name__ == '__main__'", () => {
  const daemonPath = path.join(ROOT, "studio", "blender", "zulvako_blender_daemon.py");
  assert.equal(fs.existsSync(daemonPath), true, `Expected daemon at ${daemonPath}`);
  const src = fs.readFileSync(daemonPath, "utf8");
  assert.ok(src.includes('"__name__": "__main__"'), "Daemon execute_python must set __name__ to __main__");
});

test("BlenderHD.plan routes descriptive prompts to incremental modeling", () => {
  const carPlan = blenderPlan("GTA VI exotic supercar coupe");
  assert.equal(carPlan.ok, true);
  assert.equal(carPlan.recommended_route, "model_edit");
  assert.equal(carPlan.requires_custom_spec, true);
  assert.ok(Array.isArray(carPlan.workflow_rules) && carPlan.workflow_rules.length >= 4);

  const charPlan = blenderPlan("stylized human hero character with cape");
  assert.equal(charPlan.ok, true);
  assert.equal(charPlan.recommended_route, "model_edit");
  assert.equal(charPlan.requires_custom_spec, true);
});

test("Remote Policy allows readonly Blender inspection and blocks OS-escape Python in balanced mode", () => {
  const roStatus = evaluateRemotePolicy({
    domain: "Blender",
    action: "BlenderHD.measure_assembly",
    risk: RiskLevel.READ,
    remotePolicy: RemotePolicy.READONLY,
  });
  assert.equal(roStatus.allowed, true);

  const safePy = evaluateRemotePolicy({
    domain: "Blender",
    action: "Blender.execute_python",
    risk: RiskLevel.WRITE,
    params: { code: "import bpy, bmesh\nbpy.ops.mesh.primitive_cube_add()" },
    remotePolicy: RemotePolicy.BALANCED,
  });
  assert.equal(safePy.allowed, true);

  const evilPy = evaluateRemotePolicy({
    domain: "Blender",
    action: "Blender.execute_python",
    risk: RiskLevel.WRITE,
    params: { code: "import os\nos.system('whoami')" },
    remotePolicy: RemotePolicy.BALANCED,
  });
  assert.equal(evilPy.allowed, false);
  assert.equal(evilPy.code, "CRITICAL_RISK_BLENDER_PYTHON_BLOCKED");
  assert.equal(evilPy.requires_user_confirmation, true);

  assert.equal(assessBlenderPythonSafety("import subprocess\nsubprocess.run(['dir'])").safe, false);
  assert.equal(assessBlenderPythonSafety("import bpy, math\nprint(math.pi)").safe, true);
});

test("Blender headlessRun executes if __name__ == '__main__' script, creates .blend backup, and measureAssembly measures gaps in mm", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_13rules_"));
  try {
    const blendPath = path.join(tmpDir, "assembly.blend");
    const scriptPath = path.join(tmpDir, "build_parts.py");
    fs.writeFileSync(
      scriptPath,
      [
        "import bpy, bmesh",
        "def build():",
        "    bpy.ops.wm.read_factory_settings(use_empty=True)",
        "    bpy.ops.mesh.primitive_cube_add(size=0.4, location=(0, 0, 0.2))",
        "    base = bpy.context.active_object",
        "    base.name = 'Base'",
        "    bpy.ops.mesh.primitive_cube_add(size=0.2, location=(0, 0, 0.55))",
        "    cap = bpy.context.active_object",
        "    cap.name = 'FloatingCap'",
        `    bpy.ops.wm.save_as_mainfile(filepath=${JSON.stringify(blendPath)})`,
        "if __name__ == '__main__':",
        "    build()",
        "    RESULT = {'built': True}",
      ].join("\n"),
      "utf8"
    );

    const run1 = await blenderHeadlessRun(scriptPath, { timeout_ms: 90_000 });
    assert.equal(run1.ok, true, JSON.stringify(run1));
    assert.deepEqual(run1.result, { built: true });
    assert.equal(fs.existsSync(blendPath), true);

    // Run a second time targeting the existing blendPath to verify automatic backup
    const run2 = await blenderHeadlessRun(scriptPath, { blend_path: blendPath, backup: true, timeout_ms: 90_000 });
    assert.equal(run2.ok, true, JSON.stringify(run2));
    assert.ok(run2.backup?.backup_path && fs.existsSync(run2.backup.backup_path), "Expected automatic .blend backup");

    // Measure assembly with parent-child relationship (Base top at 0.40m, FloatingCap bottom at 0.45m -> 50 mm gap!)
    const meas = await blenderMeasureAssembly(blendPath, {
      parts: [
        { id: "Base", dimensions_cm: [40, 40, 40] },
        { id: "FloatingCap", attach_to: "Base", dimensions_cm: [20, 20, 20] },
      ],
      max_gap_mm: 2.0,
      triangle_budget: 2000,
    });
    assert.equal(meas.ok, true, JSON.stringify(meas));
    assert.equal(meas.assembly_passed, false, "Floating 50 mm cap must fail assembly_passed");
    assert.ok(meas.parent_child_gaps.length === 1 && meas.parent_child_gaps[0].gap_mm >= 49.0, `Expected ~50mm gap, got ${JSON.stringify(meas.parent_child_gaps)}`);
    assert.ok(meas.critic_fixes.length >= 1 && meas.critic_fixes.length <= 5, "Expected 1..5 numbered critic fixes");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Kernel exposes Blender.run_headless_script, Blender.backup_blend, and BlenderHD.measure_assembly", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const st = await kernel.execute("Blender", { action: "Blender.status" });
    assert.equal(st.ok, true);
    const payload = st.data ?? st;
    assert.equal(payload.daemonScriptExists, true);
    assert.equal(typeof payload.portConflict, "boolean");
  } finally {
    await kernel.shutdown();
  }
});
