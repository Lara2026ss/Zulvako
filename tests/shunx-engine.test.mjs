import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHUNX_EXE = path.join(ROOT, "services", "shunx-service", "bin", "publish", "SakiroShunX.exe");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
  });
}

function getTokenPath(port) {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "SakiroHost", "security", `shunx_${port}.token`);
}

async function waitForToken(port, timeoutMs = 8000) {
  const p = getTokenPath(port);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(p)) {
      const tok = fs.readFileSync(p, "utf8").trim();
      if (tok.length >= 32) return tok;
    }
    await new Promise((r) => { const t = setTimeout(r, 80); t.unref?.(); });
  }
  throw new Error(`Timed out waiting for ShunX token at ${p}`);
}

async function req(port, token, route, body = null, headers = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${route}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { "X-ShunX-Token": token } : {}),
      ...headers,
    },
    body: JSON.stringify(body || {}),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

test("Phase 3: SakiroShunX.exe isolated E2E (75 FPS, Origin 403, AGY zero-noise, burst suppression)", async () => {
  assert.equal(fs.existsSync(SHUNX_EXE), true, `Missing ${SHUNX_EXE}`);
  const port = await getFreePort();
  const child = spawn(SHUNX_EXE, ["--port", String(port), "--parent-pid", String(process.pid)], {
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, ZULVAKO_AGY_WATCHER: "off", ZULVAKO_LIVE_WATCHER: "off", ZULVAKO_PULSE_HUD_SOUND: "off" },
  });

  let token = "";
  try {
    token = await waitForToken(port);

    // 1. Auth & Origin security
    const noAuth = await req(port, "", "/health");
    assert.equal(noAuth.status, 401);

    const badOrigin = await req(port, token, "/health", {}, { Origin: "https://evil.example.com" });
    assert.equal(badOrigin.status, 403);

    // 2. /health contract
    const health = await req(port, token, "/health");
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.service, "SakiroShunX");
    assert.equal(health.json.engine, "shunx-skydive-75hz");
    assert.equal(health.json.hud_fps_target, 75);
    assert.equal(health.json.hud_compact, true);

    // 3. AGY zero-noise invariant: no steps + 0 subagents => hidden
    await req(port, token, "/hud/state", {
      source_client: "agy",
      state: "thinking",
      label: "Viendo imagen...",
      agents: 1,
      steps: [],
    });
    const st1 = await req(port, token, "/hud/status");
    assert.equal(st1.json.agy_visible, false);

    // 4. AGY real steps => visible with exact count
    await req(port, token, "/hud/state", {
      source_client: "agy",
      state: "thinking",
      label: "Checklist activo",
      agents: 1,
      steps: [
        { title: "Auditar núcleo", status: "done" },
        { title: "Compilar ShunX", status: "in_progress" },
      ],
    });
    await new Promise((r) => { const t = setTimeout(r, 80); t.unref?.(); });
    const st2 = await req(port, token, "/hud/status");
    assert.equal(st2.json.agy_visible, true);
    assert.equal(st2.json.agy_steps_count, 2);

    // 5. Gemini App isolated lane + burst suppression
    for (let i = 0; i < 6; i++) {
      await req(port, token, "/hud/state", {
        source_client: "gemini_app",
        agent_id: "gemini_main",
        role: "main",
        state: "acting",
        label: `Editando el código paso ${i + 1}`,
      });
    }
    await new Promise((r) => { const t = setTimeout(r, 80); t.unref?.(); });
    const st3 = await req(port, token, "/hud/status");
    assert.equal(st3.json.gemini_active, true);
    assert.equal(st3.json.burst_suppressed, true);
    assert.equal(st3.json.agy_visible, true); // AGY stays isolated!
    assert.equal(st3.json.canvas_w, 340);
    assert.equal(st3.json.canvas_h, 220);
  } finally {
    if (token) {
      await req(port, token, "/shutdown").catch(() => {});
    }
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        resolve();
      }, 2000);
      timer.unref?.();
      child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
});
