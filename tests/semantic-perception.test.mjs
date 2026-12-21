import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyZone,
  classifyColorName,
  classifyGeometry,
  toGridCell,
  buildSemanticSnapshot,
  computeSemanticDelta,
  findInSemanticSnapshot,
  projectSemanticSnapshot,
  SemanticStateStore,
} from "../src/plus/semantic-perception.mjs";
import { searchCatalogDts } from "../src/plus/dts-generator.mjs";
import { createPlusServer } from "../server.mjs";

test("classifyZone, classifyColorName, classifyGeometry, and toGridCell", () => {
  const rect = { x: 0, y: 0, w: 1920, h: 1080 };
  assert.equal(classifyZone(960, 540, rect), "center");
  assert.equal(classifyZone(960, 40, rect), "top_bar");
  assert.equal(classifyZone(960, 1000, rect), "bottom_bar");

  assert.equal(classifyColorName("#DAA520"), "gold");
  assert.equal(classifyColorName("#22AA44"), "green");
  assert.equal(classifyColorName("#FFFFFF"), "white");
  assert.equal(classifyColorName("#111111"), "black");

  assert.equal(classifyGeometry(60, 60, rect).shape, "square");
  assert.equal(classifyGeometry(400, 40, rect).shape, "horizontal_bar");
  assert.equal(classifyGeometry(80, 500, rect).shape, "vertical_panel");
  assert.equal(classifyGeometry(140, 48, rect).shape, "button_pill");

  assert.equal(toGridCell(50, 50, rect, 8, 6).cell, "A1");
  assert.equal(toGridCell(1850, 1020, rect, 8, 6).cell, "H6");
});

test("buildSemanticSnapshot v2 extracts numbers, lists, hotbar_row, colors, geometry, and grid", () => {
  const snap = buildSemanticSnapshot({
    windowInfo: { hwnd: 101, title: "Roblox", process_name: "RobloxPlayerBeta", x: 0, y: 0, width: 1920, height: 1080 },
    cursor: { x: 960, y: 540 },
    uiaElements: [
      { name: "Play", control_type: "Button", x: 900, y: 500, w: 120, h: 48 },
    ],
    ocrBoxes: [
      { text: "Play", x: 905, y: 505, w: 110, h: 40 },
      { text: "Wood: 124", x: 1650, y: 300, w: 140, h: 28 },
      { text: "Gold: 75%", x: 1650, y: 340, w: 140, h: 28 },
      { text: "Stone: 50/100", x: 1650, y: 380, w: 140, h: 28 },
    ],
    colorBlobs: [
      { preset: "dark_slot", x: 700, y: 940, w: 60, h: 60, color_hex: "#202226" },
      { preset: "dark_slot", x: 780, y: 940, w: 60, h: 60, color_hex: "#202226" },
      { preset: "dark_slot", x: 860, y: 940, w: 60, h: 60, color_hex: "#DAA520" },
    ],
    rect: { x: 0, y: 0, w: 1920, h: 1080 },
  });

  assert.equal(snap.ok, true);
  assert.equal(snap.mode, "text_semantic_v3");
  assert.equal(snap.image_free, true);
  assert.ok(snap.numbers.length >= 3, "Expected >= 3 extracted numbers");
  assert.ok(snap.lists.some((l) => l.kind === "vertical_list"), "Expected vertical_list from Wood/Gold/Stone");
  assert.ok(snap.lists.some((l) => l.kind === "hotbar_row"), "Expected hotbar_row from 3 bottom_bar slots");
  assert.ok(snap.colors.detected_families.includes("gold"));
  assert.ok(snap.geometry.shapes.includes("square"));
  assert.ok(Object.keys(snap.grid.occupied_cells).length > 0);
});

test("computeSemanticDelta reports element changes and numeric counter deltas", () => {
  const prev = buildSemanticSnapshot({
    rect: { x: 0, y: 0, w: 1920, h: 1080 },
    ocrBoxes: [
      { text: "Wood: 10", x: 1650, y: 400, w: 120, h: 28 },
      { text: "Old Button", x: 200, y: 200, w: 100, h: 30 },
    ],
  });
  const next = buildSemanticSnapshot({
    rect: { x: 0, y: 0, w: 1920, h: 1080 },
    ocrBoxes: [
      { text: "Wood: 15", x: 1650, y: 400, w: 120, h: 28 },
      { text: "Launch", x: 900, y: 500, w: 120, h: 40 },
    ],
  });

  const delta = computeSemanticDelta(prev, next);
  assert.equal(delta.ok, true);
  assert.equal(delta.changed, true);
  assert.equal(delta.added.length, 1);
  assert.equal(delta.removed.length, 1);
  assert.equal(delta.number_changes.length, 1);
  assert.equal(delta.number_changes[0].from, 10);
  assert.equal(delta.number_changes[0].to, 15);
  assert.equal(delta.number_changes[0].delta, 5);
});

test("findInSemanticSnapshot searches by text, color, shape, numbers, and lists", () => {
  const store = new SemanticStateStore(4);
  const snap = buildSemanticSnapshot({
    rect: { x: 0, y: 0, w: 1920, h: 1080 },
    uiaElements: [
      { name: "Launch Boat", control_type: "Button", x: 880, y: 700, w: 160, h: 50 },
    ],
    ocrBoxes: [{ text: "Gold: 42", x: 1650, y: 300, w: 120, h: 28 }],
    colorBlobs: [{ preset: "gold", x: 700, y: 940, w: 60, h: 60, color_hex: "#DAA520" }],
  });
  store.save(snap, "s1");

  const hit = findInSemanticSnapshot(store.get("s1"), "launch");
  assert.equal(hit.count, 1);
  assert.equal(hit.matches[0].cx, 960);

  const goldHit = findInSemanticSnapshot(store.get("s1"), "gold square");
  assert.ok(goldHit.count >= 1);

  const nums = findInSemanticSnapshot(store.get("s1"), "numbers");
  assert.ok(nums.count >= 1);
});

test("projectSemanticSnapshot enforces progressive disclosure without losing RAM data", () => {
  const snap = buildSemanticSnapshot({
    windowInfo: { hwnd: 101, title: "Roblox", x: 0, y: 0, width: 1920, height: 1080 },
    uiaElements: [
      { name: "Play", control_type: "Button", x: 900, y: 500, w: 120, h: 48 },
      { name: "Shop", control_type: "Button", x: 900, y: 580, w: 120, h: 48 },
    ],
    ocrBoxes: [
      { text: "Wood: 12", x: 1650, y: 300, w: 120, h: 28 },
      { text: "Gold: 88%", x: 1650, y: 340, w: 120, h: 28 },
    ],
    colorBlobs: [
      { preset: "gold", x: 700, y: 940, w: 60, h: 60, color_hex: "#DAA520" },
    ],
    rect: { x: 0, y: 0, w: 1920, h: 1080 },
  });

  // 1. overview returns compact metadata + counts + available_facets without dumping all arrays
  const ov = projectSemanticSnapshot(snap, { detail: "overview" });
  assert.equal(ov.detail, "overview");
  assert.equal(ov.counts.elements, 5);
  assert.equal(ov.elements, undefined);
  assert.ok(ov.available_facets.includes("relations"));
  assert.ok(JSON.stringify(ov).length < JSON.stringify(snap).length, "overview must be smaller than full snapshot");

  // 2. include: ["numbers"] returns only numbers facet
  const nums = projectSemanticSnapshot(snap, { include: ["numbers"] });
  assert.ok(Array.isArray(nums.numbers) && nums.numbers.length >= 2);
  assert.equal(nums.elements, undefined);

  // 3. facet: "relations" exposes above/below neighbor IDs
  const rels = projectSemanticSnapshot(snap, { facet: "relations" });
  assert.ok(rels.relations && Object.keys(rels.relations).length >= 2);

  // 4. filtered elements with color + shape
  const goldOnly = projectSemanticSnapshot(snap, { facet: "elements", color: "gold", shape: "square" });
  assert.equal(goldOnly.elements.length, 1);
  assert.equal(goldOnly.elements[0].color_name, "gold");

  // 5. pagination via limit / offset
  const page1 = projectSemanticSnapshot(snap, { facet: "elements", limit: 2, offset: 0 });
  assert.equal(page1.elements.length, 2);
  assert.equal(page1.next_offset, 2);
});

test("dts-generator indexes semantic helpers and keeps cloudflare at 2 tools", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    for (const q of ["perceive", "delta", "findSemantic", "sin imagenes", "text only"]) {
      const res = searchCatalogDts(kernel, q, { limit: 6, include_dts: true });
      const hits = res?.matches || res?.results || res?.items || [];
      assert.ok(Array.isArray(hits) && hits.length > 0, "Expected hit for " + q);
    }
    const cf = kernel.listTools({ mode: "cloudflare" });
    assert.deepEqual(cf.map((t) => t.name), ["search", "execute"]);
  } finally {
    kernel.dispose?.();
  }
});
