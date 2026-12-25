import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { registerBlenderDomains } from "../studio/src/domains/blender-domains.mjs";
import { registerCoreDomains } from "../studio/src/domains/core-domains.mjs";
import { registerWorldDomains } from "../studio/src/domains/world-domains.mjs";
import {
  normalizeObjectsList,
  safeFiniteVec3,
  sanitizeCollisionFidelity,
} from "../studio/src/domains/blender/blender-helpers.mjs";
import { PlusKernel } from "../src/plus/plus-kernel.mjs";

const __testsDir = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__testsDir, "..");

function collectDomains(registerFn) {
  const map = new Map();
  registerFn({
    registerDomain(def) {
      map.set(def.name, def);
    },
  });
  return map;
}

test("Studio Domains Barrels: preservan catálogo exacto de subdominios y acciones (0 perdidas)", () => {
  const blenderMap = collectDomains(registerBlenderDomains);
  assert.deepEqual([...blenderMap.keys()], ["Blender", "BlenderStudio", "Pipeline", "BlenderHD", "BlenderEngine"]);
  assert.equal(Object.keys(blenderMap.get("Blender").operations).length, 38);
  assert.equal(Object.keys(blenderMap.get("BlenderStudio").operations).length, 21);
  assert.equal(Object.keys(blenderMap.get("Pipeline").operations).length, 11);
  assert.equal(Object.keys(blenderMap.get("BlenderHD").operations).length, 17);
  assert.equal(Object.keys(blenderMap.get("BlenderEngine").operations).length, 26);

  const coreMap = collectDomains(registerCoreDomains);
  assert.deepEqual([...coreMap.keys()], ["Studio", "Instances", "Properties", "Scripts", "Luau"]);
  assert.equal(Object.keys(coreMap.get("Studio").operations).length, 36);
  assert.equal(Object.keys(coreMap.get("Instances").operations).length, 19);
  assert.equal(Object.keys(coreMap.get("Properties").operations).length, 14);
  assert.equal(Object.keys(coreMap.get("Scripts").operations).length, 23);
  assert.equal(Object.keys(coreMap.get("Luau").operations).length, 6);

  const worldMap = collectDomains(registerWorldDomains);
  assert.deepEqual([...worldMap.keys()], ["World", "Terrain", "Lighting", "UI", "Assets", "Physics", "Selection", "Playtest"]);
  assert.equal(Object.keys(worldMap.get("World").operations).length, 26);
  assert.equal(Object.keys(worldMap.get("Terrain").operations).length, 15);
  assert.equal(Object.keys(worldMap.get("Lighting").operations).length, 8);
  assert.equal(Object.keys(worldMap.get("UI").operations).length, 12);
  assert.equal(Object.keys(worldMap.get("Assets").operations).length, 24);
  assert.equal(Object.keys(worldMap.get("Physics").operations).length, 10);
  assert.equal(Object.keys(worldMap.get("Selection").operations).length, 16);
  assert.equal(Object.keys(worldMap.get("Playtest").operations).length, 23);
});

test("Studio Domains Bugfixes: anti-inyección Luau, validación de rutas/URLs/IDs y vectores seguros", async () => {
  // 1. Luau CollisionFidelity whitelist blocks injection
  assert.equal(sanitizeCollisionFidelity("PreciseConvexDecomposition"), "PreciseConvexDecomposition");
  assert.equal(sanitizeCollisionFidelity("Hull; evil()"), "Hull");
  assert.deepEqual(safeFiniteVec3(["bad", 5, Infinity], [0, 0, 0]), [0, 5, 0]);
  assert.deepEqual(normalizeObjectsList("Cube"), ["Cube"]);

  const blenderMap = collectDomains(registerBlenderDomains);
  const coreMap = collectDomains(registerCoreDomains);

  // 2. execute_python_file & open_place_file reject directories cleanly
  const dirRes = await blenderMap.get("Blender").operations.execute_python_file.local({
    blender: {},
    args: { filePath: ROOT_DIR },
  });
  assert.equal(dirRes.ok, false);
  assert.match(dirRes.error, /no encontrado/i);

  const placeDirRes = await coreMap.get("Studio").operations.open_place_file.local({
    nativeStudio: {},
    args: { filePath: ROOT_DIR },
  });
  assert.equal(placeDirRes.ok, false);
  assert.match(placeDirRes.error, /no encontrado/i);

  // 3. Studio.http_get blocks metadata IP and non-http schemes
  const metaRes = await coreMap.get("Studio").operations.http_get.local({
    args: { url: "http://169.254.169.254/latest/meta-data/" },
  });
  assert.equal(metaRes.ok, false);
  assert.match(metaRes.error, /metadata/i);

  const ftpRes = await coreMap.get("Studio").operations.http_get.local({
    args: { url: "ftp://example.com/file" },
  });
  assert.equal(ftpRes.ok, false);

  // 4. publish_place_open_cloud rejects non-numeric universeId/placeId
  const tmpPlace = path.join(os.tmpdir(), `zulvako_test_place_${Date.now()}.rbxlx`);
  fs.writeFileSync(tmpPlace, "<roblox></roblox>", "utf8");
  try {
    const pubRes = await coreMap.get("Studio").operations.publish_place_open_cloud.local({
      args: { filePath: tmpPlace, universeId: "123;evil", placeId: "456", apiKey: "dummy" },
    });
    assert.equal(pubRes.ok, false);
    assert.match(pubRes.error, /numéricos/i);
  } finally {
    fs.rmSync(tmpPlace, { force: true });
  }
});

test("Studio Domains .d.ts Search: indexa acciones de Blender y RobloxStudio normalmente", async () => {
  const kernel = new PlusKernel({ rootDir: ROOT_DIR });
  try {
    await kernel.init({ lazyRobloxBridge: true, loadPlugins: false });

    const sBlender = await kernel.execute("search", { query: "Blender optimize_for_roblox" });
    assert.equal(sBlender.ok, true);
    assert.ok(sBlender.data.dts.includes("optimize_for_roblox"));

    const sRoblox = await kernel.execute("search", { query: "RobloxStudio generate_hills" });
    assert.equal(sRoblox.ok, true);
    assert.ok(sRoblox.data.dts.includes("generate_hills"));
  } finally {
    await kernel.shutdown();
  }
});
