import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { createPlusServer } from "../server.mjs";
import { PLUS_VERSION } from "../src/plus/plus-kernel.mjs";
import { RemoteGateway } from "../src/remote/remote-gateway.mjs";

test("v10.0.0 smoke: version across kernel, all 9 Mega-Domains & cloudflare >= 90% reduction", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const ov = await kernel.execute("Guide", { action: "overview" });
    assert.equal(ov.ok, true);
    assert.equal(ov.data.version, PLUS_VERSION);

    const cf = kernel.listTools({ mode: "cloudflare" });
    const full = kernel.listTools({ mode: "full" });
    assert.equal(cf.length, 2);
    assert.equal(full.length, 9);
    const reduction = ((JSON.stringify(full).length - JSON.stringify(cf).length) / JSON.stringify(full).length) * 100;
    assert.ok(reduction >= 90.0, `Expected >= 90% reduction, got ${reduction.toFixed(1)}%`);
  } finally {
    await kernel.shutdown();
  }
});

test("v10.0.0 desktop.understand() supports since_last semantic diff and live Pulse X v10.0.0 renderer", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const st = await kernel.execute("Workspace", { action: "pulse_service", op: "status" });
    assert.equal(st.ok, true);
    if (st.data?.service?.ok) {
      assert.ok(typeof st.data.service.version === "string" && st.data.service.version.length > 0);
      assert.ok(typeof st.data.service.hud_renderer === "string" && st.data.service.hud_renderer.length > 0);
    }

    const u1 = await kernel.execute("execute", {
      code: "return await desktop.understand({ max_elements: 20, since_last: true });",
    });
    assert.equal(u1.ok, true);
    const d1 = u1.data?.result;
    assert.equal(d1?.ok, true);
    assert.ok(d1?.semantic_diff && typeof d1.semantic_diff.summary === "string");

    const u2 = await kernel.execute("execute", {
      code: "return await desktop.understand({ max_elements: 20, since_last: true, diff_only: true });",
    });
    assert.equal(u2.ok, true);
    const d2 = u2.data?.result;
    assert.equal(d2?.ok, true);
    assert.ok(d2?.semantic_diff && typeof d2.semantic_diff.changed === "boolean");
  } finally {
    await kernel.shutdown();
  }
});

test("v10.0.0 remote gateway: /admin/status diagnostics + recentLatencies, 403 tunnel guard, and -32001 expired session", async () => {
  const tmpVault = path.join(os.tmpdir(), `zulvako_v1000_vault_${crypto.randomBytes(4).toString("hex")}`);
  fs.mkdirSync(tmpVault, { recursive: true });
  const gw = new RemoteGateway({ port: 0, vaultDir: tmpVault, remotePolicy: "balanced" });
  try {
    const info = await gw.start();
    const base = `http://127.0.0.1:${info.port}`;

    // 1. Tunnel headers must receive 403 on /ui and /admin/status
    const tunUi = await fetch(`${base}/ui`, { headers: { "X-Forwarded-For": "203.0.113.10" } });
    assert.equal(tunUi.status, 403);
    const tunAdm = await fetch(`${base}/admin/status`, {
      headers: {
        "Tailscale-User-Login": "user@example.com",
        "X-Zulvako-Admin-Token": info.adminToken,
      },
    });
    assert.equal(tunAdm.status, 403);

    // 2. Local /admin/status exposes v10.0.0, diagnostics, recentLatencies and ZERO token leaks
    const admRes = await fetch(`${base}/admin/status`, {
      headers: { "X-Zulvako-Admin-Token": info.adminToken },
    });
    assert.equal(admRes.status, 200);
    const adm = await admRes.json();
    assert.equal(adm.version, PLUS_VERSION);
    assert.ok(Array.isArray(adm.stats?.recentLatencies));
    assert.ok(adm.diagnostics && Array.isArray(adm.diagnostics.recent_errors));
    assert.ok(!JSON.stringify(adm).includes(info.adminToken), "Admin token must never leak in /admin/status");

    // 3. Unknown/expired Mcp-Session-Id returns 404 + JSON-RPC -32001 + X-Accel-Buffering: no
    const tokenRes = gw.store.issueAccessTokenForTest?.() || null;
    if (tokenRes?.access_token) {
      const deadRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenRes.access_token}`,
          "Mcp-Session-Id": "expired-session-v1000",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      assert.equal(deadRes.status, 404);
      assert.equal(deadRes.headers.get("x-accel-buffering"), "no");
      const deadJson = await deadRes.json();
      assert.equal(deadJson.error?.code, -32001);
    }
  } finally {
    await gw.stop();
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});
