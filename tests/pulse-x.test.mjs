import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPlusServer } from "../server.mjs";
import { PULSE_X_URL, PULSE_X_PORT, callPulseXService, notifyHudStateBestEffort } from "../src/plus/pulse-x-domain.mjs";
import { parseMinecraftF3, enrichScanRegionsResult, computeMinecraftHotbarRects } from "../src/plus/minecraft-f3-parser.mjs";
import { evaluateRemotePolicy } from "../src/remote/remote-policy.mjs";
import { RiskLevel } from "../host/src/contracts.mjs";

function readToken() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const p = path.join(localApp, "ZalvryxHost", "security", `pulsex_${PULSE_X_PORT}.token`);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8").trim() : "";
}

test("Pulse X service, windows, capture, legacy aliases, Orbit & LinkedIn integration", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const stRes = await kernel.execute("Workspace", { action: "pulse_service", mode: "status", auto_start: true });
    assert.equal(stRes.ok, true);
    assert.equal(stRes.data.engine, "pulse-x");
    assert.equal(stRes.data.service_running, true);

    const winRes = await kernel.execute("Workspace", { action: "pulse_see", what: "windows" });
    assert.equal(winRes.ok, true);
    assert.ok(Array.isArray(winRes.data.windows));

    const capRes = await kernel.execute("Workspace", { action: "pulse_see", what: "capture", x: 100, y: 100, width: 320, height: 180 });
    assert.equal(capRes.ok, true);
    assert.equal(capRes.data._mcp_images[0].mimeType, "image/png");

    const legacyRes = await kernel.execute("Workspace", { action: "desktop_service", mode: "status" });
    assert.equal(legacyRes.ok, true);

    const orbitRes = await kernel.execute("Workspace", { action: "orbit_status" });
    assert.equal(orbitRes.ok, true);

    const liRes = await kernel.execute("Workspace", { action: "linkedin_session_status" });
    assert.equal(liRes.ok, true);
  } finally {
    await kernel.shutdown();
  }
});

test("Pulse X HTTP hardening (401/403/413), verb short-circuit, screenshot_on_fail & Windows.Media.Ocr", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const st = await kernel.execute("Workspace", { action: "pulse_service", mode: "status", auto_start: true });
    assert.equal(st.data.service_running, true);

    // 401 without token
    assert.equal((await fetch(`${PULSE_X_URL}/health`)).status, 401);

    // 403 on external Origin
    assert.equal((await fetch(`${PULSE_X_URL}/health`, { headers: { Origin: "https://evil.test" } })).status, 403);

    // 413 on >4 MB body
    const tok = readToken();
    const bigBody = "a".repeat(4 * 1024 * 1024 + 128);
    const bigRes = await fetch(`${PULSE_X_URL}/windows`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Pulse-Token": tok },
      body: bigBody,
    });
    assert.equal(bigRes.status, 413);

    // Burst short-circuit with verb + nonexistent window
    const burst = await kernel.execute("Workspace", {
      action: "pulse_run",
      hud: false,
      task_label: "Validar short-circuit",
      steps: [
        { verb: "attach", window_title: "__ZALVRYX_NON_EXISTENT_WINDOW_9999__", label: "Inexistente" },
        { verb: "read", label: "No debe ejecutarse" },
      ],
    });
    assert.equal(burst.ok, false);
    assert.equal(burst.data.results.length, 1);
    assert.ok(burst.data.failed_step);

    // screenshot_on_fail returns _mcp_images even when ok === false
    const failShot = await kernel.execute("Workspace", {
      action: "pulse_run",
      hud: false,
      screenshot_on_fail: true,
      steps: [{ verb: "assert", contains: "__DEFINITELY_NOT_PRESENT_99999__" }],
    });
    assert.equal(failShot.ok, false);
    assert.ok(Array.isArray(failShot.data?._mcp_images) && failShot.data._mcp_images.length === 1);
    assert.ok(fs.existsSync(failShot.data._mcp_images[0].path));

    // Windows.Media.Ocr endpoint
    const ocrRes = await kernel.execute("Workspace", { action: "pulse_see", what: "ocr", space: "screen" });
    assert.equal(ocrRes.ok, true);
    assert.equal(ocrRes.data.backend_used, "windows_media_ocr");
  } finally {
    await kernel.shutdown();
  }
});

test("Pulse X Pro v8.5: /hud/state, multi-monitor capture, pulse_record lifecycle & .d.ts search", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  const prevHudEnv = process.env.ZALVRYX_PULSE_HUD;
  try {
    // 1. ZALVRYX_PULSE_HUD=off skips /hud/state cleanly without launching Pulse X
    process.env.ZALVRYX_PULSE_HUD = "off";
    await notifyHudStateBestEffort("thinking", "NoOpTest");
    process.env.ZALVRYX_PULSE_HUD = prevHudEnv ?? "auto";

    // 2. .d.ts search discovers pulse_record / desktop.record and monitor parameter
    const recSearch = await kernel.execute("search", { query: "grabar macro" });
    assert.equal(recSearch.ok, true);
    assert.ok(recSearch.data.dts.includes("pulse_record") || recSearch.data.dts.includes("record("));

    const monSearch = await kernel.execute("search", { query: "monitor" });
    assert.equal(monSearch.ok, true);
    assert.ok(monSearch.data.dts.includes("monitor"));

    // 3. Remote policy blocks pulse_record in readonly mode
    const roRec = evaluateRemotePolicy({
      domain: "Workspace",
      action: "pulse_record",
      risk: RiskLevel.WRITE,
      params: { op: "start" },
      remotePolicy: "readonly",
    });
    assert.equal(roRec.allowed, false);
    assert.equal(roRec.code, "REMOTE_READONLY_BLOCKED");

    // 4. Live Pulse X checks: /hud/state, multi-monitor capture & pulse_record lifecycle
    const stRes = await kernel.execute("Workspace", { action: "pulse_service", mode: "status", auto_start: true });
    assert.equal(stRes.ok, true);

    const hudThink = await callPulseXService("/hud/state", { state: "thinking", label: "Test 3D", ttl_ms: 4000 });
    assert.equal(hudThink.ok, true);
    const hudDone = await callPulseXService("/hud/state", { state: "done", label: "Listo" });
    assert.equal(hudDone.ok, true);
    const hudIdle = await callPulseXService("/hud/state", { state: "idle" });
    assert.equal(hudIdle.ok, true);

    // Multi-monitor capture (primary + virtual)
    const capPrimary = await kernel.execute("Workspace", {
      action: "pulse_see",
      what: "capture",
      monitor: "primary",
      format: "jpeg",
      max_width: 480,
      quality: 65,
    });
    assert.equal(capPrimary.ok, true);
    assert.ok(Array.isArray(capPrimary.data.monitors));
    assert.ok(capPrimary.data.monitors.length >= 1);
    assert.ok(typeof capPrimary.data.monitors[0].dpi_scale === "number");
    if (capPrimary.data.path) fs.rmSync(capPrimary.data.path, { force: true });

    const capVirtual = await kernel.execute("Workspace", {
      action: "pulse_see",
      what: "capture",
      monitor: "virtual",
      format: "jpeg",
      max_width: 480,
      quality: 65,
    });
    assert.equal(capVirtual.ok, true);
    assert.equal(capVirtual.data.mode, "virtual_screen");
    if (capVirtual.data.path) fs.rmSync(capVirtual.data.path, { force: true });

    // pulse_record start -> status -> stop
    const rStart = await kernel.execute("Workspace", { action: "pulse_record", op: "start", max_duration_sec: 15 });
    assert.equal(rStart.ok, true);
    assert.equal(rStart.data.recording, true);

    const rStatus = await kernel.execute("Workspace", { action: "pulse_record", op: "status" });
    assert.equal(rStatus.ok, true);
    assert.equal(rStatus.data.recording, true);

    const rStop = await kernel.execute("Workspace", { action: "pulse_record", op: "stop" });
    assert.equal(rStop.ok, true);
    assert.equal(rStop.data.recording, false);
    assert.equal(typeof rStop.data.recording_ms, "number");
    assert.equal(typeof rStop.data.redacted_fields, "number");
    assert.ok(Array.isArray(rStop.data.steps));
    assert.ok(typeof rStop.data.code_snippet === "string");

    // Cursor position + DPI + virtual screen + normalized metadata
    const curRes = await kernel.execute("Workspace", { action: "pulse_see", what: "cursor" });
    assert.equal(curRes.ok, true);
    assert.equal(typeof curRes.data.x, "number");
    assert.equal(typeof curRes.data.y, "number");
    assert.equal(typeof curRes.data.nx, "number");
    assert.equal(typeof curRes.data.ny, "number");
    assert.equal(typeof curRes.data.dpi_scale, "number");
    assert.ok(curRes.data.virtual_screen && curRes.data.virtual_screen.width > 0);

    // Capture scale_x / scale_y mapping
    const capScaled = await kernel.execute("Workspace", { action: "pulse_see", what: "capture", monitor: "primary", max_width: 640 });
    assert.equal(capScaled.ok, true);
    assert.equal(typeof capScaled.data.scale_x, "number");
    assert.equal(typeof capScaled.data.scale_y, "number");
    if (capScaled.data.path) fs.rmSync(capScaled.data.path, { force: true });

    // In-memory OCR with lines/words + compact flag
    const ocrFull = await kernel.execute("Workspace", { action: "pulse_see", what: "ocr", space: "screen" });
    assert.equal(ocrFull.ok, true);
    assert.equal(typeof ocrFull.data.capture_ms, "number");
    assert.equal(typeof ocrFull.data.ocr_ms, "number");
    assert.ok(Array.isArray(ocrFull.data.lines));
    assert.ok(Array.isArray(ocrFull.data.boxes));
    assert.equal(ocrFull.data.words, undefined, "words solo con include_words");
    assert.equal(ocrFull.data.text, undefined, "text solo con include_text/compact");
    assert.equal(ocrFull.data.coord_space, "screen");
    if (ocrFull.data.lines.length > 0) {
      const ln = ocrFull.data.lines[0];
      for (const k of ["text", "cx", "cy", "x", "y", "width", "height"]) assert.ok(k in ln, `line.${k}`);
    }
    const winListRes = await kernel.execute("Workspace", { action: "pulse_see", what: "windows" });
    const fgWin = (winListRes.data?.windows || []).find((w) => w.is_foreground) || (winListRes.data?.windows || [])[0] || null;
    const ocrWordsArgs = fgWin ? { hwnd: fgWin.hwnd } : { space: "screen" };
    const ocrWords = await kernel.execute("Workspace", { action: "pulse_see", what: "ocr", ...ocrWordsArgs, include_words: true, include_text: true });
    assert.equal(ocrWords.ok, true);
    assert.ok(Array.isArray(ocrWords.data.words));
    assert.equal(typeof ocrWords.data.text, "string");

    // Normalización de diacríticos / fuzzy en find_target (usa una palabra real visible; se omite si la pantalla no tiene texto)
    const sample = (ocrWords.data.words || []).find((w) => /^[A-Za-z]{6,}$/.test(w.text));
    if (sample && fgWin) {
      const mutated = sample.text.toUpperCase().replace(/A/g, "Á").replace(/E/g, "É");
      const ft = await kernel.execute("Workspace", { action: "pulse_see", what: "find_target", query: mutated, hwnd: fgWin.hwnd });
      assert.equal(ft.ok, true, "find_target debe tolerar mayúsculas/tildes");
      assert.equal(typeof ft.data.center.x, "number");
    }

    // Scroll/click: contrato de normalización de WHEEL_DELTA (|delta|<120 = muescas)
    const wheel = await kernel.execute("Workspace", { action: "pulse_act", do: "mouse_wheel", delta: -2, mode: "game", x: curRes.data.x, y: curRes.data.y });
    assert.equal(wheel.ok, true);
    assert.equal(wheel.data.normalized_delta, -240);
    assert.equal(wheel.data.notches, 2);

    // coord_space: click sin x,y usa el cursor actual (no INVALID_ARGUMENT); solo x o solo y sí es inválido
    const badClick = await kernel.execute("Workspace", { action: "pulse_act", do: "click", x: 10 });
    assert.equal(badClick.ok, false);
    assert.equal(badClick.error.code, "INVALID_ARGUMENT");

    // capture metadata para análisis de píxeles
    const capMeta = await kernel.execute("Workspace", { action: "pulse_see", what: "capture", monitor: "primary", max_width: 400 });
    assert.equal(capMeta.ok, true);
    assert.equal(typeof capMeta.data.source_width, "number");
    assert.equal(typeof capMeta.data.source_height, "number");
    if (capMeta.data.path) fs.rmSync(capMeta.data.path, { force: true });

    // Native fast region/color scanner (/scan_regions)
    const scanRes = await kernel.execute("Workspace", { action: "pulse_see", what: "scan_regions", preset: "minecraft_f3", ocr: false });
    assert.equal(scanRes.ok, true);
    assert.ok(scanRes.data.full && typeof scanRes.data.full.avg_lum === "number");
    assert.equal(typeof scanRes.data.full.day_phase, "string");
    assert.ok(scanRes.data.full.colors_pct && typeof scanRes.data.full.colors_pct === "object");
    assert.ok(scanRes.data.regions && scanRes.data.regions.f3_left && scanRes.data.regions.f3_right);
    assert.ok(Array.isArray(scanRes.data.hotbar) && scanRes.data.hotbar.length === 9);
    assert.equal(typeof scanRes.data.ocr_text, "string");
    assert.ok(scanRes.data.parsed && typeof scanRes.data.parsed.paused === "boolean");

    // Tolerant Minecraft F3 OCR parser & pause/GUI detection
    const parsedF3 = parseMinecraftF3(
      "xrz: 12.5 / 64.g / -23.S\nBlock: 12 64 -24\nFacing: north (Towards negative Z) (-178.4 / 12.1)\nClient Light: 15 (15 sky, g alack)\nBiome: rmnecra:taiga",
      "Targeted Block: 12, 64, -25\nrmnecra:spruce_ag\nspruce_eaues"
    );
    assert.deepEqual(parsedF3.xyz, { x: 12.5, y: 64, z: -23.8 });
    assert.deepEqual(parsedF3.block, { x: 12, y: 64, z: -24 });
    assert.equal(parsedF3.facing.direction, "north");
    assert.equal(parsedF3.facing.yaw, -178.4);
    assert.deepEqual(parsedF3.client_light, { total: 15, sky: 15, block: 0 });
    assert.equal(parsedF3.biome, "minecraft:taiga");
    assert.equal(parsedF3.paused, false);

    // Real noisy OCR samples from production (Minecraft Forge 1.20.1, 1920x1080 GUI Scale 2)
    const noisyF3 = parseMinecraftF3(
      "xrz: 38.714 / 72.ggggg / 121.788\nalack: 31 72 121\nChunk: 15 8 9\nFacing: sauth (Towards positive Z) (-2.1 / 12.1)\nClient Light: 14 (14 skg. g black)\nBiome: rmnecr•a:taiga",
      "Tar eted alack: 31 73 122\nrmnecr•a _ p an s"
    );
    assert.deepEqual(noisyF3.xyz, { x: 38.714, y: 72, z: 121.788 });
    assert.deepEqual(noisyF3.block, { x: 31, y: 72, z: 121 });
    assert.deepEqual(noisyF3.chunk, { x: 15, y: 8, z: 9 });
    assert.equal(noisyF3.facing.direction, "south");
    assert.deepEqual(noisyF3.client_light, { total: 14, sky: 14, block: 0 });
    assert.equal(noisyF3.target_block.x, 31);
    assert.equal(noisyF3.target_block.y, 73);
    assert.equal(noisyF3.target_block.z, 122);
    assert.equal(noisyF3.paused, false);

    // Degraded pause detection
    const pausedNoisy1 = enrichScanRegionsResult({
      ok: true,
      full: { avg_lum: 32, day_phase: "night" },
      regions: { f3_left: { ocr_text: "Ualuer al uega" }, f3_right: { ocr_text: "" } },
    });
    assert.equal(pausedNoisy1.parsed.paused, true);
    assert.equal(pausedNoisy1.full.day_phase, "paused");

    const pausedNoisy2 = enrichScanRegionsResult({
      ok: true,
      full: { avg_lum: 30, day_phase: "night" },
      regions: { f3_left: { ocr_text: "sa Ir a menu prqncpa" }, f3_right: { ocr_text: "" } },
    });
    assert.equal(pausedNoisy2.parsed.paused, true);

    // f3_sky overrides darkened avg_lum
    const skyOverride = enrichScanRegionsResult({
      ok: true,
      full: { avg_lum: 88.6, day_phase: "dusk" },
      regions: { f3_left: { ocr_text: "Client Light: 14 (14 skg. g black)" }, f3_right: { ocr_text: "" } },
    });
    assert.equal(skyOverride.day_phase_source, "f3_sky");
    assert.equal(skyOverride.full.day_phase, "day");
    assert.equal(skyOverride.full.raw_day_phase, "dusk");

    // Hotbar geometry for 1920x1080 GUI Scale 1, 2, 3, 4
    for (const gs of [1, 2, 3, 4]) {
      const hb = computeMinecraftHotbarRects(1920, 1080, gs);
      assert.equal(hb.slots.length, 9);
      assert.equal(hb.slot_size, 20 * gs);
      assert.equal(hb.hotbar_width, 182 * gs);
      assert.equal(hb.slots[4].x, 960, `center slot x for gui_scale=${gs}`);
    }

    // Single-capture grid mode on /scan_regions
    const gridRes = await kernel.execute("Workspace", {
      action: "pulse_see",
      what: "scan_regions",
      ocr: false,
      grid: { x0: 200, y0: 200, cols: 3, rows: 2, cell_w: 36, cell_h: 36 },
    });
    assert.equal(gridRes.ok, true);
    assert.ok(Array.isArray(gridRes.data.cells) && gridRes.data.cells.length === 6);
    assert.equal(typeof gridRes.data.cells[0].avg_lum, "number");
    assert.equal(typeof gridRes.data.cells[0].contrast_std, "number");
    assert.equal(typeof gridRes.data.cells[0].likely_occupied, "boolean");

    const pausedRes = enrichScanRegionsResult({
      ok: true,
      full: { avg_lum: 32, day_phase: "night" },
      regions: { f3_left: { ocr_text: "Salir al menú principal" }, f3_right: { ocr_text: "" } },
    });
    assert.equal(pausedRes.parsed.paused, true);
    assert.equal(pausedRes.full.day_phase, "paused");
    assert.equal(pausedRes.full.raw_day_phase, "night");

    const guiRes = enrichScanRegionsResult({
      ok: true,
      full: { avg_lum: 40, day_phase: "night" },
      regions: { f3_left: { ocr_text: "Buscar en EMI" }, f3_right: { ocr_text: "Mochila" } },
    });
    assert.ok(guiRes.parsed.gui_open);
    assert.equal(guiRes.full.day_phase, "gui_open");

    const ocrCompact = await kernel.execute("Workspace", { action: "pulse_see", what: "ocr", space: "screen", compact: true });
    assert.equal(ocrCompact.ok, true);
    assert.ok(Array.isArray(ocrCompact.data.lines));
    assert.ok(Array.isArray(ocrCompact.data.boxes));

    // Non-blocking mouse_hold + hold_status + hold_cancel
    const mHold = await kernel.execute("Workspace", { action: "pulse_act", do: "mouse_hold", button: "left", duration_ms: 4000, async: true });
    assert.equal(mHold.ok, true);
    assert.equal(mHold.data.started, true);
    assert.ok(String(mHold.data.hold_id).startsWith("hold_m_"));
    const hStatus = await kernel.execute("Workspace", { action: "pulse_act", do: "hold_status" });
    assert.equal(hStatus.ok, true);
    assert.ok(hStatus.data.active_count >= 1);
    const hCancel = await kernel.execute("Workspace", { action: "pulse_act", do: "hold_cancel", hold_id: mHold.data.hold_id });
    assert.equal(hCancel.ok, true);
    assert.equal(hCancel.data.cancelled, 1);
  } finally {
    if (prevHudEnv === undefined) delete process.env.ZALVRYX_PULSE_HUD;
    else process.env.ZALVRYX_PULSE_HUD = prevHudEnv;
    await kernel.shutdown();
  }
});
