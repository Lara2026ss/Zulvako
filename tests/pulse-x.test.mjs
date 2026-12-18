import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPlusServer } from "../server.mjs";
import { PULSE_X_URL, PULSE_X_PORT } from "../src/plus/pulse-x-domain.mjs";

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
