import test from "node:test";
import assert from "node:assert/strict";

import { buildCaptureGeometryMeta, convertCoords, diagnoseCalibration } from "../src/plus/minecraft/coords.mjs";
import { computeMinecraftHotbarRects } from "../src/plus/minecraft-f3-parser.mjs";
import { classifyMinecraftUiState } from "../src/plus/minecraft/ui-state.mjs";
import { InputGuardManager } from "../src/plus/minecraft/input-guard.mjs";
import { MinecraftFlightRecorder } from "../src/plus/minecraft/flight-recorder.mjs";
import { MinecraftSessionMemory } from "../src/plus/minecraft/memory.mjs";
import { estimatePerspectiveGrid3x3, createCraftingHelpers } from "../src/plus/minecraft/crafting.mjs";
import { createInventoryHelpers } from "../src/plus/minecraft/inventory.mjs";
import { parseStructuredRecipeFromOcr } from "../src/plus/minecraft/emi.mjs";
import { evaluateCreatePressSetup, createModCreateHelpers } from "../src/plus/minecraft/create-mod.mjs";
import { createAutonomousLoop } from "../src/plus/minecraft/loop.mjs";
import { createPlusServer } from "../server.mjs";
import { runCodeSearch } from "../src/plus/code-mode.mjs";

test("Coordinates: 1430x1039 split window -> 960px capture, DPI 125%, double-scale guard & GEOMETRY_STALE", () => {
  const meta = buildCaptureGeometryMeta({
    hwnd: 12345,
    window_rect: { x: 490, y: 0, width: 1430, height: 1039 },
    client_rect: { x: 498, y: 31, width: 1414, height: 1000 },
    capture_width: 960,
    capture_height: 679,
    dpi_scale: 1.25,
    gui_scale: 2,
  });

  assert.ok(meta.geometry_version.startsWith("geom_"));
  assert.ok(Math.abs(meta.scale_x - 1414 / 960) < 0.001);

  // Convert center of 960x679 capture (480, 339) -> screen
  const conv = convertCoords({ x: 480, y: 339 }, "capture", "screen", meta);
  assert.equal(conv.ok, true);
  assert.equal(conv.physical_screen.x, Math.round(498 + 480 * (1414 / 960)));
  assert.equal(conv.physical_screen.y, Math.round(31 + 339 * (1000 / 679)));
  assert.equal(conv.out_of_bounds, false);

  // Double-scaling guard
  const guarded = convertCoords({ x: 480, y: 339, already_scaled: true }, "capture", "screen", meta);
  assert.equal(guarded.already_scaled_guarded, true);
  assert.equal(guarded.physical_screen.x, 498 + 480);

  // Out of bounds reject & clamp
  const oob = convertCoords({ x: 5000, y: 5000 }, "capture", "screen", meta, { reject_out_of_bounds: true });
  assert.equal(oob.ok, false);
  assert.equal(oob.error_code, "COORDS_OUT_OF_BOUNDS");

  // Window resize invalidates geometry_version
  const resized = buildCaptureGeometryMeta({
    hwnd: 12345,
    window_rect: { x: 490, y: 0, width: 1280, height: 720 },
    capture_width: 960,
    capture_height: 540,
  });
  const stale = convertCoords({ x: 480, y: 300 }, "capture", "screen", resized, { expected_geometry_version: meta.geometry_version });
  assert.equal(stale.ok, false);
  assert.equal(stale.error_code, "GEOMETRY_STALE");

  const diag = diagnoseCalibration(meta);
  assert.equal(diag.ok, true);
  assert.ok(diag.warnings.some((w) => w.includes("125%")));

  const hotbar = computeMinecraftHotbarRects(1414, 1000, 2, 498, 31);
  assert.equal(hotbar.slots.length, 9);
  assert.ok(hotbar.slots[0].x > 498 && hotbar.slots[8].x < 498 + 1414);
});

test("UI State Classifier: detects all Minecraft states including immersive_crafting & unknown", () => {
  assert.equal(classifyMinecraftUiState({ ocr_text: "Back to Game\nOptions..." }).ui_state, "pause_menu");
  assert.equal(classifyMinecraftUiState({ ocr_text: "Type to chat" }).ui_state, "chat");
  const imm = classifyMinecraftUiState({ top_bar_detected: true, ocr_text: "Crafting Table in World" });
  assert.equal(imm.ui_state, "immersive_crafting");
  assert.ok(imm.secondary_states.includes("expanded_top_bar"));
  assert.equal(classifyMinecraftUiState({ ocr_text: "Crafting\nInventory" }).ui_state, "crafting_gui");
  assert.equal(classifyMinecraftUiState({ ocr_text: "Large Chest" }).ui_state, "chest");
  assert.equal(classifyMinecraftUiState({ ocr_text: "Blast Furnace" }).ui_state, "furnace");
  assert.equal(classifyMinecraftUiState({ ocr_text: "Repair & Name" }).ui_state, "anvil");
  assert.equal(classifyMinecraftUiState({ ocr_text: "Mechanical Pressing\nEMI" }).ui_state, "recipe_viewer");
  assert.equal(classifyMinecraftUiState({ parsed: { xyz: { x: 1, y: 70, z: 2 } }, cursor_visible: false }).ui_state, "world");
  assert.equal(classifyMinecraftUiState({ ocr_text: "" }).ui_state, "unknown");
});

test("InputGuardManager: focus loss abort, concurrent lock, and EMI chat-leak prevention", async () => {
  const guard = new InputGuardManager();
  const h = guard.registerHold({ kind: "key", target: "w", duration_ms: 1000 });
  assert.equal(guard.getState().active_holds.length, 1);

  let released = false;
  const fgRes = await guard.verifyForegroundWindow(
    async () => ({ hwnd: 999, title: "Visual Studio Code" }),
    "Minecraft",
    async () => { released = true; }
  );
  assert.equal(fgRes.ok, false);
  assert.equal(fgRes.error_code, "FOCUS_LOST");
  assert.equal(released, true);
  assert.equal(guard.getState().active_holds.length, 0);
  assert.ok(h.hold_id);

  // Concurrent lock
  assert.equal(guard.acquireLock("camera").ok, true);
  assert.equal(guard.acquireLock("camera").error_code, "CONCURRENT_INPUT_CONFLICT");
  guard.releaseLock("camera");

  // Prevent EMI search text leaking to world/chat
  assert.equal(guard.guardTextEntry({ purpose: "emi_search", ui_state: "chat", search_focused: true }).error_code, "TEXT_TARGET_MISMATCH");
  assert.equal(guard.guardTextEntry({ purpose: "emi_search", ui_state: "world", search_focused: true }).error_code, "TEXT_TARGET_MISMATCH");
  assert.equal(guard.guardTextEntry({ purpose: "emi_search", ui_state: "inventory", search_focused: false }).error_code, "SEARCH_BOX_NOT_FOCUSED");
  assert.equal(guard.guardTextEntry({ purpose: "emi_search", ui_state: "inventory", search_focused: true }).ok, true);
});

test("Interactive Crafting, Inventory, EMI, Create, Memory, Loop & Flight Recorder", async () => {
  const grid = estimatePerspectiveGrid3x3({
    tl: { x: 400, y: 300 },
    tr: { x: 520, y: 300 },
    bl: { x: 380, y: 420 },
    br: { x: 540, y: 420 },
  });
  assert.equal(Object.keys(grid).length, 9);
  assert.ok(grid.B2.x > grid.A2.x && grid.B2.x < grid.C2.x);

  const calls = [];
  const mockInvoke = async (_k, method, _s, payload) => {
    calls.push({ method, payload });
    if (method === "captureDiff") return { baseline_id: "b1", baseline_path: "b1.png", changed: true };
    if (method === "captureScreen") return { path: "cap.jpg", ok: true };
    if (method === "findHotbar") return { slots: [{ slot: 1, x: 500, y: 900 }] };
    if (method === "ocr") return { text: "Crafting Table in World" };
    return { ok: true };
  };
  const getMeta = async () => buildCaptureGeometryMeta({
    window_rect: { x: 0, y: 0, width: 1430, height: 1039 },
    capture_width: 960,
    capture_height: 697,
  });

  const mem = new MinecraftSessionMemory();
  const rec = new MinecraftFlightRecorder();
  const crafting = createCraftingHelpers({
    invoke: mockInvoke,
    invokeInternal: mockInvoke,
    sleep: async () => {},
    getGeometryMeta: getMeta,
    emi: {},
    memory: mem,
    recorder: rec,
  });

  const craftRes = await crafting.craft({
    item: "create:depot",
    count: 1,
    interface: "immersive_crafting",
    placements: [
      { item: "create:andesite_alloy", slot: "B1", x: 460, y: 320, pick_x: 300, pick_y: 80 },
      { item: "create:andesite_casing", slot: "B2", x: 460, y: 360 },
    ],
    result_pos: { x: 600, y: 360 },
  });
  assert.equal(craftRes.success, true);
  assert.equal(craftRes.crafted, 1);
  assert.equal(craftRes.consumed.length, 2);
  assert.ok(calls.some((c) => c.method === "mouse" && c.payload.button === "right"));

  // Inventory moveItem & splitStack
  const inv = createInventoryHelpers({ invoke: mockInvoke, invokeInternal: mockInvoke, sleep: async () => {}, getGeometryMeta: getMeta, recorder: rec });
  const mv = await inv.moveItem({ from: { x: 100, y: 100 }, to: { x: 200, y: 200 }, coord_space: "capture" });
  assert.equal(mv.ok, true);
  assert.equal(mv.verified, true);
  const sp = await inv.splitStack({ from: { x: 100, y: 100 }, to: { x: 200, y: 200 }, count: 2, single_items: true, coord_space: "capture" });
  assert.equal(sp.ok, true);

  // EMI structured recipe
  const recipe = parseStructuredRecipeFromOcr("create:iron_sheet", "Mechanical Pressing\nIron Ingot -> Iron Sheet");
  assert.equal(recipe.recipe_type, "create:pressing");
  assert.equal(recipe.station, "Mechanical Press + Depot");

  // Create mod alignment & evaluation
  const createMod = createModCreateHelpers({ invoke: mockInvoke, invokeInternal: mockInvoke, sleep: async () => {}, recorder: rec });
  assert.equal(createMod.verifyPressOverDepot({ press_xyz: { x: 10, y: 72, z: 5 }, depot_xyz: { x: 10, y: 70, z: 5 } }).aligned, true);
  assert.equal(evaluateCreatePressSetup({ ocr_text: "Mechanical Press\n256 SU", press_xyz: { x: 10, y: 72, z: 5 }, depot_xyz: { x: 10, y: 70, z: 5 } }).power_state, "powered_observed");

  // Memory recipe planning
  mem.update({ inventory: { observed: { "minecraft:iron_ingot": 4 } } });
  const plan = mem.planRecipeRequirements({ item: "create:depot", ingredients: [{ item: "minecraft:iron_ingot", count: 1 }, { item: "create:andesite_casing", count: 1 }] });
  assert.equal(plan.ready, false);
  assert.equal(plan.missing[0].item, "create:andesite_casing");

  // Autonomous loop stuck detection
  const loop = createAutonomousLoop({
    game: {
      observe: async () => ({ ok: true, ui_state: "world", changed: false }),
      actAndObserve: async () => ({ ok: true, observation: { ok: true, ui_state: "world", changed: false } }),
    },
    memory: mem,
    recorder: rec,
    sleep: async () => {},
  });
  const loopRes = await loop.run({ max_steps: 5, max_stuck: 2, decide: () => ({ label: "walk", steps: [{ op: "key_hold", key: "w", duration_ms: 200 }] }) });
  assert.equal(loopRes.stop_reason, "stuck_detected");

  // Flight recorder privacy filter & replay
  assert.equal(rec.record({ window_title: "Google Chrome", action: "secret" }), null);
  const replay = rec.replayFrames([{ frame_id: "f1", hash: "a", ocr_text: "Back to Game" }, { frame_id: "f2", hash: "b", ocr_text: "Crafting" }], classifyMinecraftUiState);
  assert.equal(replay.replayed, 2);
  assert.equal(replay.timeline[0].ui_state, "pause_menu");
  assert.equal(replay.timeline[1].ui_state, "crafting_gui");
});

test("Search discovers new Minecraft/Create/EMI/Crafting helpers in Spanish and English", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const es = runCodeSearch(kernel, { query: "fabricacion create emi coordenadas" });
    assert.ok(es.data.matches.some((m) => m.action === "desktop_game"));
    const en = runCodeSearch(kernel, { query: "crafting mechanical_press splitStack" });
    assert.ok(en.data.matches.some((m) => m.action === "desktop_game"));
  } finally {
    await kernel.shutdown?.();
  }
});
