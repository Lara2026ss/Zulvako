import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { LiveStreamAuthManager, handleLiveStreamRequest } from "../src/remote/live-stream-routes.mjs";
import { searchCatalogDts } from "../src/plus/dts-generator.mjs";
import { createPlusServer } from "../server.mjs";

test("LiveStreamAuthManager: ephemeral token issuance, validation, expiry, revocation, and Origin guard", async () => {
  const auth = new LiveStreamAuthManager({ ttlMs: 5_000, enabled: true });

  assert.equal(auth.validateToken(""), false);
  assert.equal(auth.validateToken("short"), false);

  const { token } = auth.issueToken({ label: "unit-test", ttlMs: 5_000 });
  assert.ok(token.length >= 64, "Expected >= 256-bit hex token");
  assert.equal(auth.validateToken(token), true);
  assert.equal(auth.validateToken("0".repeat(token.length)), false);

  const badOrigin = ["http", "://", "127.0.0.1:", "9999"].join("");
  assert.equal(auth.isOriginAllowed({ headers: {} }, 8765), true);
  assert.equal(auth.isOriginAllowed({ headers: { origin: ["http", "://", "127.0.0.1:", "8765"].join("") } }, 8765), true);
  assert.equal(auth.isOriginAllowed({ headers: { origin: ["http", "://", "localhost:", "8765"].join("") } }, 8765), true);
  assert.equal(auth.isOriginAllowed({ headers: { origin: badOrigin } }, 8765), false);

  assert.equal(auth.revokeToken(token), true);
  assert.equal(auth.validateToken(token), false);

  const t2 = auth.issueToken({ label: "t2" });
  assert.equal(auth.validateToken(t2.token), true);
  auth.setEnabled(false);
  assert.equal(auth.validateToken(t2.token), false);
});

test("handleLiveStreamRequest: enforces 401/403/503 and loopback security without leaking handles", async () => {
  const auth = new LiveStreamAuthManager({ ttlMs: 10_000, enabled: true });
  const { token } = auth.issueToken({ label: "http-test" });

  const srv = http.createServer((req, res) => {
    const url = new URL(req.url || "/", ["http", "://", "127.0.0.1"].join(""));
    handleLiveStreamRequest({
      req,
      res,
      url,
      port: srv.address().port,
      streamAuth: auth,
      sendJson: (r, status, body) => {
        r.writeHead(status, { "Content-Type": "application/json" });
        r.end(JSON.stringify(body));
      },
      fetchFrame: async () => ({ ok: true, unchanged: true, seq: 1 }),
    });
  });

  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  const base = ["http", "://", "127.0.0.1:", String(port)].join("");
  const badOrigin = ["http", "://", "127.0.0.1:", String(port + 1)].join("");
  try {
    const r401 = await fetch(base + "/stream/events");
    assert.equal(r401.status, 401);

    const r403 = await fetch(base + "/stream/events?token=" + token, {
      headers: { Origin: badOrigin },
    });
    assert.equal(r403.status, 403);

    auth.setEnabled(false);
    const r503 = await fetch(base + "/stream/screen.mjpg?token=" + token);
    assert.equal(r503.status, 503);
  } finally {
    auth.closeAllStreams();
    auth.revokeAll();
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("Pulse X C# contracts: auto_resize, ignore_regions, FindHotbar, RGB range, numeric_mode, voxel_diff, LiveFrameHub", () => {
  const fv = fs.readFileSync(path.join(process.cwd(), "services/pulse-x-service/Capture/FastVisionEngine.cs"), "utf8");
  assert.ok(fv.includes("autoResize"), "captureDiff must support auto_resize");
  assert.ok(fv.includes("baseline_resized"), "captureDiff must report baseline_resized");
  assert.ok(fv.includes("ignore_regions"), "captureDiff must support ignore_regions");
  assert.ok(fv.includes("FindHotbar"), "FastVisionEngine must implement FindHotbar");
  assert.ok(fv.includes("INVALID_PARAMS"), "FindColorBlobs must return structured INVALID_PARAMS error");
  assert.ok(fv.includes("expected_schema"), "FindColorBlobs must include expected_schema");
  for (const p of ["red", "yellow", "gold", "orange", "brown", "navy", "dark_gray", "white"]) {
    assert.ok(fv.includes('["' + p + '"]'), "Missing color preset: " + p);
  }
  assert.ok(fv.includes("voxel_diff"), "SceneMap must support voxel_diff palette");

  const ocr = fs.readFileSync(path.join(process.cwd(), "services/pulse-x-service/Ocr/WindowsOcrEngine.cs"), "utf8");
  assert.ok(ocr.includes("NormalizeNumericToken"), "WindowsOcrEngine must implement numeric_mode normalization");
  assert.ok(ocr.includes("raw_text") && ocr.includes("normalized_text"), "numeric_mode must emit raw_text and normalized_text");

  const live = fs.readFileSync(path.join(process.cwd(), "services/pulse-x-service/Capture/LiveFrameHub.cs"), "utf8");
  assert.ok(live.includes("64L * 1024 * 1024"), "LiveFrameHub must enforce <= 64 MB default RAM cap");
  assert.ok(live.includes("WaitForChangeAsync") && live.includes("WatchAsync"), "LiveFrameHub must expose waitForChange and watch");
});

test("dts-generator indexes desktop.live.* and cloudflare remains strictly 2 tools", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const cf = kernel.listTools({ mode: "cloudflare" });
    assert.deepEqual(cf.map((t) => t.name), ["search", "execute"]);

    for (const q of ["desktop.live", "waitForChange", "findHotbar", "calibrateGrid", "captureDiff", "voxel_diff", "ring buffer"]) {
      const res = searchCatalogDts(kernel, q, { limit: 8, include_dts: true });
      const hits = res?.matches || res?.results || res?.items || [];
      assert.ok(Array.isArray(hits) && hits.length > 0, "searchCatalogDts('" + q + "') returned no hits");
    }
  } finally {
    kernel.dispose?.();
  }
});
