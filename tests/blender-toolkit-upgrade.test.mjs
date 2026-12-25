import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { blenderPlan } from "../src/plus/blender-hd.mjs";
import { PlusKernel } from "../src/plus/plus-kernel.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("blender-hd: blenderPlan routes cars, metro, buildings, and characters to rich presets", () => {
  const car = blenderPlan("carro deportivo rojo detallado");
  assert.equal(car.ok, true);
  assert.equal(car.preset, "sports_car");
  assert.equal(car.blueprint.lighting, "automotive");
  assert.ok(car.blueprint.parts.length >= 15);

  const metro = blenderPlan("1980s underground metro carriage interior");
  assert.equal(metro.ok, true);
  assert.equal(metro.preset, "metro_interior");
  assert.equal(metro.blueprint.lighting, "interior_cinematic");
  assert.ok(metro.blueprint.parts.length >= 12);

  const bldg = blenderPlan("edificio moderno de 3 pisos");
  assert.equal(bldg.ok, true);
  assert.equal(bldg.preset, "modern_building");
  assert.equal(bldg.blueprint.lighting, "exterior_daylight");
  assert.ok(bldg.blueprint.parts.length >= 6);

  const ch = blenderPlan("personaje estilizado tipo Sonic en A-pose");
  assert.equal(ch.ok, true);
  assert.equal(ch.preset, "stylized_character");
  assert.equal(ch.recommended_route, "model_edit");
  assert.equal(ch.requires_custom_spec, true);
  assert.ok(ch.blueprint.parts.length >= 10);
});

test("blender toolkit: all Python files pass py_compile", () => {
  const pyFiles = [
    "studio/blender/zulvako_blender_daemon.py",
    "studio/blender/toolkit/__init__.py",
    "studio/blender/toolkit/run_headless.py",
    "studio/blender/toolkit/scene_and_lookdev.py",
    "studio/blender/toolkit/characters_and_commercial.py",
    "studio/blender/toolkit/animation_and_facial.py",
    "studio/blender/toolkit/mesh_vfx_interact.py",
    "studio/scripts/blender_pro/bmesh_toolkit.py",
    "studio/scripts/blender_pro/pbr_shaders.py",
    "studio/scripts/blender_pro/studio_rig.py",
    "studio/scripts/blender_pro/quality_gate.py",
  ].map((p) => path.join(ROOT, p));

  for (const f of pyFiles) {
    assert.ok(fs.existsSync(f), `Missing Python file: ${f}`);
  }
  execFileSync("python", ["-m", "py_compile", ...pyFiles], { stdio: "pipe" });
});

test("blender toolkit: covers every Animation/Facial/Characters/Sets/VFX/Lookdev/MeshEdit/Interact/Commercial3D op", async () => {
  const kernel = new PlusKernel();
  await kernel.init({ lazyRobloxBridge: true });
  const sk = kernel.studioKernel;
  try {
    const tkDir = path.join(ROOT, "studio", "blender", "toolkit");
    const combinedPy = [
      "scene_and_lookdev.py",
      "characters_and_commercial.py",
      "animation_and_facial.py",
      "mesh_vfx_interact.py",
    ].map((f) => fs.readFileSync(path.join(tkDir, f), "utf8")).join("\n");

    const domainsToCheck = [
      "Animation",
      "Facial",
      "Characters",
      "Sets",
      "VFX",
      "Lookdev",
      "MeshEdit",
      "Interact",
      "Commercial3D",
    ];
    for (const d of domainsToCheck) {
      const sd = sk.subdomains.get(d);
      assert.ok(sd, `Missing subdomain: ${d}`);
      for (const opName of Object.keys(sd.operations)) {
        if (opName === "run_headless_job") {
          assert.ok(fs.existsSync(path.join(tkDir, "run_headless.py")));
          continue;
        }
        assert.ok(
          combinedPy.includes(`"${opName}":`),
          `Missing Python toolkit handler for ${d}.${opName}`
        );
      }
    }
  } finally {
    await kernel.shutdown?.();
  }
});
