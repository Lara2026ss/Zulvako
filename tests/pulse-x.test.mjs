import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPlusServer } from "../server.mjs";
import { PULSE_X_URL, PULSE_X_PORT, callPulseXService, notifyHudStateBestEffort } from "../src/plus/pulse-x-domain.mjs";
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
    const ocrRes = await kernel.execute("Workspace", { action: "pulse_see", what: "ocr" });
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
  } finally {
    if (prevHudEnv === undefined) delete process.env.ZALVRYX_PULSE_HUD;
    else process.env.ZALVRYX_PULSE_HUD = prevHudEnv;
    await kernel.shutdown();
  }
});
