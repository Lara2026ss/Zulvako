import { PLUS_VERSION } from "../src/plus/plus-kernel.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RemoteGateway } from "../src/remote/remote-gateway.mjs";
import { evaluateRemotePolicy } from "../src/remote/remote-policy.mjs";
import { buildTunnelCommand, resolveTunnelProvider, startTunnel, computeBackoffDelay, startResilientTunnel } from "../src/remote/tunnel-adapter.mjs";
import { createUi, formatDuration, redactTerminalText } from "../src/cli/terminal-ui.mjs";
import { runPreflight, checkPortFree } from "../src/remote/remote-cli.mjs";
import { RiskLevel } from "../host/src/contracts.mjs";
import { PlusKernel } from "../src/plus/plus-kernel.mjs";
import { callPulseXService } from "../src/plus/pulse-x-domain.mjs";

const __testsDir = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__testsDir, "..");

function makePkce() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier, "utf8").digest("base64url");
  return { verifier, challenge };
}

function parseSseOrJson(text, contentType = "") {
  if (contentType.includes("text/event-stream")) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter(Boolean);
    return JSON.parse(dataLines[dataLines.length - 1]);
  }
  return JSON.parse(text);
}

test("Remote Gateway: OAuth 2.1 (PRM, AS, DCR, PKCE S256, PIN + lockout, refresh reuse) + Streamable HTTP /mcp + 403 /ui + kill-switch", async () => {
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_remote_vault_"));
  const gw = new RemoteGateway({
    port: 0,
    vaultDir: tmpVault,
    remotePolicy: "balanced",
    kernelOpts: { rootDir: ROOT_DIR },
  });

  try {
    const info = await gw.start();
    const base = `http://127.0.0.1:${info.port}`;

    // 1. OAuth Metadata Discovery (RFC 9728 + RFC 8414)
    const prmRes = await fetch(`${base}/.well-known/oauth-protected-resource/mcp`);
    assert.equal(prmRes.status, 200);
    const prm = await prmRes.json();
    assert.equal(prm.resource, `${base}/mcp`);

    const asRes = await fetch(`${base}/.well-known/oauth-authorization-server`);
    assert.equal(asRes.status, 200);
    const asMeta = await asRes.json();
    assert.deepEqual(asMeta.code_challenge_methods_supported, ["S256"]);

    // 2. Dynamic Client Registration (RFC 7591)
    const regRes = await fetch(`${base}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "Gemini iPhone Test",
        redirect_uris: ["https://gemini.google.com/oauth/callback"],
        token_endpoint_auth_method: "none",
      }),
    });
    assert.equal(regRes.status, 201);
    const client = await regRes.json();
    assert.ok(client.client_id.startsWith("zlv_cli_"));

    // 3. GET /authorize -> extract CSRF & test 5 failed PIN attempts lockout
    const { verifier, challenge } = makePkce();
    const authUrl = new URL(`${base}/authorize`);
    authUrl.searchParams.set("client_id", client.client_id);
    authUrl.searchParams.set("redirect_uri", "https://gemini.google.com/oauth/callback");
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "st_123");
    authUrl.searchParams.set("resource", `${base}/mcp`);

    const getAuth = await fetch(authUrl);
    assert.equal(getAuth.status, 200);
    const html = await getAuth.text();
    const csrfMatch = html.match(/name="csrf_token"\s+value="([^"]+)"/);
    assert.ok(csrfMatch, "Formulario /authorize debe incluir csrf_token");
    let csrf = csrfMatch[1];

    for (let i = 0; i < 5; i++) {
      const badPost = await fetch(`${base}/authorize`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        redirect: "manual",
        body: new URLSearchParams({
          csrf_token: csrf,
          client_id: client.client_id,
          redirect_uri: "https://gemini.google.com/oauth/callback",
          code_challenge: challenge,
          code_challenge_method: "S256",
          state: "st_123",
          resource: `${base}/mcp`,
          pin: "000000",
        }),
      });
      assert.equal(badPost.status, i === 4 ? 429 : 403);
      const errHtml = await badPost.text();
      const m = errHtml.match(/name="csrf_token"\s+value="([^"]+)"/);
      if (m) csrf = m[1];
    }

    // Re-issue valid PIN after lockout verification
    const freshPin = gw.store.issuePin().pin;
    const goodPost = await fetch(`${base}/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      redirect: "manual",
      body: new URLSearchParams({
        csrf_token: csrf,
        client_id: client.client_id,
        redirect_uri: "https://gemini.google.com/oauth/callback",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "st_123",
        resource: `${base}/mcp`,
        pin: freshPin,
      }),
    });
    assert.equal(goodPost.status, 302);
    const loc = new URL(goodPost.headers.get("location"));
    const code = loc.searchParams.get("code");
    assert.ok(code);
    assert.equal(loc.searchParams.get("state"), "st_123");

    // 4. POST /token + Refresh Rotation + Reuse Detection
    const tokRes = await fetch(`${base}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: client.client_id,
        redirect_uri: "https://gemini.google.com/oauth/callback",
        code_verifier: verifier,
        resource: `${base}/mcp`,
      }),
    });
    assert.equal(tokRes.status, 200);
    const tok1 = await tokRes.json();
    assert.ok(tok1.access_token && tok1.refresh_token);

    const refRes = await fetch(`${base}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tok1.refresh_token,
        client_id: client.client_id,
      }),
    });
    assert.equal(refRes.status, 200);
    const tok2 = await refRes.json();
    assert.notEqual(tok2.refresh_token, tok1.refresh_token);

    // Immediate concurrent replay within 15s grace window succeeds idempotently
    const graceRes = await fetch(`${base}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tok1.refresh_token,
        client_id: client.client_id,
      }),
    });
    assert.equal(graceRes.status, 200);
    const graceTok = await graceRes.json();
    assert.equal(graceTok.access_token, tok2.access_token);

    // Expire 15s grace window -> reusing old refresh_token revokes the entire token family!
    for (const entry of gw.store._refreshGrace.values()) entry.rotatedAt -= 20_000;
    const reuseRes = await fetch(`${base}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: tok1.refresh_token,
        client_id: client.client_id,
      }),
    });
    assert.equal(reuseRes.status, 400);
    assert.equal(gw.store.verifyAccessToken(tok2.access_token), null, "Reuso debe revocar tok2");

    // Issue fresh pair for MCP Streamable HTTP tests
    const tokPair = gw.store.issueTokenPair({ clientId: client.client_id, scope: "mcp:tools mcp:resources", resource: `${base}/mcp` });

    // 5. /mcp without Bearer -> 401 + WWW-Authenticate
    const unauth = await fetch(`${base}/mcp`, { method: "POST", body: "{}" });
    assert.equal(unauth.status, 401);
    assert.match(unauth.headers.get("www-authenticate") || "", /resource_metadata=/);

    // 6. Initialize MCP session + tools/list (2 tools) + tools/call (search & execute)
    const initRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${tokPair.access_token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "iphone-test", version: "1.0" } },
      }),
    });
    assert.equal(initRes.status, 200);
    const mcpSessionId = initRes.headers.get("mcp-session-id");
    assert.ok(mcpSessionId, "Debe devolver Mcp-Session-Id");

    await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${tokPair.access_token}`,
        "Mcp-Session-Id": mcpSessionId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });

    const listRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${tokPair.access_token}`,
        "Mcp-Session-Id": mcpSessionId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    assert.equal(listRes.status, 200);
    const listRpc = parseSseOrJson(await listRes.text(), listRes.headers.get("content-type") || "");
    assert.deepEqual(listRpc.result.tools.map((t) => t.name), ["search", "execute"]);

    const callRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${tokPair.access_token}`,
        "Mcp-Session-Id": mcpSessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "search", arguments: { query: "paste prompt" } },
      }),
    });
    assert.equal(callRes.status, 200);
    const callRpc = parseSseOrJson(await callRes.text(), callRes.headers.get("content-type") || "");
    const env = JSON.parse(callRpc.result.content[0].text);
    assert.equal(env.ok, true);
    assert.ok(env.data.dts.includes("pastePrompt") || env.data.dts.includes("paste_prompt"));

    // 7. Tunnel header protection on /ui and /admin/* -> 403
    for (const hdr of [
      { "X-Forwarded-For": "203.0.113.10" },
      { "CF-Connecting-IP": "203.0.113.10" },
      { "Tailscale-User-Login": "user@example.com" },
    ]) {
      const uiBlocked = await fetch(`${base}/ui`, { headers: hdr });
      assert.equal(uiBlocked.status, 403);
      const adminBlocked = await fetch(`${base}/admin/pause`, { method: "POST", headers: hdr });
      assert.equal(adminBlocked.status, 403);
    }

    // Local /ui serves self-contained HTML dashboard
    const uiLocal = await fetch(`${base}/ui`);
    assert.equal(uiLocal.status, 200);
    assert.ok((uiLocal.headers.get("content-type") || "").includes("text/html"));
    const uiHtml = await uiLocal.text();
    assert.ok(uiHtml.includes("Sakiro Remote"));
    assert.ok(uiHtml.includes(info.adminToken));

    // Admin endpoints reject missing X-Zulvako-Admin-Token and malicious Origin -> 403
    const noTokenRes = await fetch(`${base}/admin/pause`, { method: "POST" });
    assert.equal(noTokenRes.status, 403);
    const badOriginRes = await fetch(`${base}/admin/pause`, {
      method: "POST",
      headers: {
        "X-Zulvako-Admin-Token": info.adminToken,
        Origin: "https://evil.example",
      },
    });
    assert.equal(badOriginRes.status, 403);

    // Admin endpoints work with valid X-Zulvako-Admin-Token + local Origin
    const adminHdrs = {
      "Content-Type": "application/json",
      "X-Zulvako-Admin-Token": info.adminToken,
      Origin: base,
    };

    const statusRes = await fetch(`${base}/admin/status`, { headers: adminHdrs });
    assert.equal(statusRes.status, 200);
    const statusJson = await statusRes.json();
    assert.equal(statusJson.paused, false);
    assert.equal(statusJson.remotePolicy, "balanced");

    // 8. Admin pause -> /mcp 503, then admin resume -> /mcp 200
    const pauseAdminRes = await fetch(`${base}/admin/pause`, { method: "POST", headers: adminHdrs });
    assert.equal(pauseAdminRes.status, 200);
    const pausedRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${tokPair.access_token}`,
        "Mcp-Session-Id": mcpSessionId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} }),
    });
    assert.equal(pausedRes.status, 503);

    const resumeAdminRes = await fetch(`${base}/admin/resume`, { method: "POST", headers: adminHdrs });
    assert.equal(resumeAdminRes.status, 200);
    const resumedRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${tokPair.access_token}`,
        "Mcp-Session-Id": mcpSessionId,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/list", params: {} }),
    });
    assert.equal(resumedRes.status, 200);

    // Admin rotate-pin & policy
    const rotPinRes = await fetch(`${base}/admin/rotate-pin`, { method: "POST", headers: adminHdrs });
    assert.equal(rotPinRes.status, 200);
    const rotPinJson = await rotPinRes.json();
    assert.match(rotPinJson.pin, /^\d{6}$/);

    const polRes = await fetch(`${base}/admin/policy`, {
      method: "POST",
      headers: adminHdrs,
      body: JSON.stringify({ policy: "readonly" }),
    });
    assert.equal(polRes.status, 200);
    assert.equal((await polRes.json()).remotePolicy, "readonly");

    // Admin revoke-all invalidates existing access token
    const revAllRes = await fetch(`${base}/admin/revoke-all`, { method: "POST", headers: adminHdrs });
    assert.equal(revAllRes.status, 200);
    assert.equal(gw.store.verifyAccessToken(tokPair.access_token), null);

    // 9. POST /revoke also handles token revocation cleanly
    const revRes = await fetch(`${base}/revoke`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: tokPair.access_token }),
    });
    assert.equal(revRes.status, 200);
  } finally {
    await gw.stop();
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});

test("Remote Policy & Pulse X: readonly/balanced/full + anti-bypass paste_prompt + JPEG capture", async () => {
  // 1. readonly blocks WRITE / paste_prompt
  const roWrite = evaluateRemotePolicy({
    domain: "Workspace",
    action: "pulse_act",
    risk: RiskLevel.WRITE,
    params: { do: "paste_prompt", text: "Hola" },
    remotePolicy: "readonly",
  });
  assert.equal(roWrite.allowed, false);
  assert.equal(roWrite.code, "REMOTE_READONLY_BLOCKED");

  // 2. balanced allows normal paste_prompt to Antigravity/Notepad, blocks terminal targets & critical commands
  const okPaste = evaluateRemotePolicy({
    domain: "Workspace",
    action: "pulse_act",
    risk: RiskLevel.WRITE,
    params: { do: "paste_prompt", window_title: "Antigravity", text: "Diseña la arquitectura v8.2" },
    remotePolicy: "balanced",
  });
  assert.equal(okPaste.allowed, true);

  const termPaste = evaluateRemotePolicy({
    domain: "Workspace",
    action: "pulse_act",
    risk: RiskLevel.WRITE,
    params: { do: "paste_prompt", window_title: "WindowsTerminal", text: "dir" },
    remotePolicy: "balanced",
  });
  assert.equal(termPaste.allowed, false);
  assert.equal(termPaste.requires_user_confirmation, true);

  const critPaste = evaluateRemotePolicy({
    domain: "Workspace",
    action: "pulse_act",
    risk: RiskLevel.WRITE,
    params: { do: "paste_prompt", window_title: "Bloc", text: "rm -rf C:\\Windows" },
    remotePolicy: "balanced",
  });
  assert.equal(critPaste.allowed, false);
  assert.equal(critPaste.code, "CRITICAL_RISK_PASTE_BLOCKED");

  // 3. ScreenCaptureEngine JPEG compression via Pulse X (retry once if parallel pulse-x.test stopped daemon)
  const tmpJpg = path.join(os.tmpdir(), `zulvako_remote_cap_${Date.now()}.jpg`);
  try {
    const capPayload = {
      output_path: tmpJpg,
      format: "jpeg",
      max_width: 640,
      quality: 70,
      x: 0,
      y: 0,
      width: 800,
      height: 400,
    };
    let cap;
    try {
      cap = await callPulseXService("/capture", capPayload);
    } catch {
      await new Promise((r) => setTimeout(r, 250));
      cap = await callPulseXService("/capture", capPayload);
    }
    assert.equal(cap.ok, true);
    assert.equal(cap.format, "jpeg");
    assert.equal(cap.mime_type, "image/jpeg");
    assert.ok(fs.existsSync(tmpJpg));
    assert.ok(fs.statSync(tmpJpg).size > 500);
  } finally {
    fs.rmSync(tmpJpg, { force: true });
    const kernel = new PlusKernel({ rootDir: ROOT_DIR });
    await kernel.init({ lazyRobloxBridge: true, loadPlugins: false });
    const s = await kernel.execute("search", { query: "paste prompt" });
    assert.equal(s.ok, true);
    assert.ok(s.data.dts.includes("pastePrompt"));
    await kernel.shutdown();
  }
});

test("Tunnel Adapter: command builders and missing binary handling", async () => {
  assert.deepEqual(buildTunnelCommand("tailscale", 8765), {
    provider: "tailscale",
    bin: "tailscale",
    args: ["funnel", "8765"],
  });
  assert.deepEqual(buildTunnelCommand("cloudflared", 9000), {
    provider: "cloudflared",
    bin: "cloudflared",
    args: ["tunnel", "--url", "http://127.0.0.1:9000"],
  });
  assert.deepEqual(buildTunnelCommand("ngrok", 8765), {
    provider: "ngrok",
    bin: "ngrok",
    args: ["http", "8765", "--log=stdout"],
  });

  const missing = resolveTunnelProvider("tailscale", { isAvailable: () => false });
  assert.equal(missing.available, false);
  assert.equal(missing.missing, true);
  assert.ok(missing.installCmd.includes("Tailscale"));

  const startMissing = await startTunnel({ tunnel: "cloudflared", port: 8765, isAvailable: () => false });
  assert.equal(startMissing.ok, false);
  assert.equal(startMissing.missing, true);
  assert.ok(startMissing.installCmd.includes("Cloudflare.cloudflared"));
  await startMissing.stop();

  const localAuto = await startTunnel({ tunnel: "auto", port: 8765, isAvailable: () => false });
  assert.equal(localAuto.ok, true);
  assert.equal(localAuto.provider, "none");
  assert.equal(localAuto.publicUrl, "http://127.0.0.1:8765");
  await localAuto.stop();
});

test("Fase B: terminal-ui, preflight --check-only, resilient tunnel backoff & extended admin status", async () => {
  // NO_COLOR disables ANSI escape sequences cleanly
  const uiPlain = createUi({ env: { NO_COLOR: "1" }, stream: { isTTY: true, columns: 80 } });
  assert.equal(uiPlain.color, false);
  assert.equal(uiPlain.badge("ACTIVO"), "[ACTIVO]");
  assert.equal(formatDuration(125), "2m 5s");
  assert.ok(redactTerminalText("Authorization: Bearer secret123").includes("[REDACTED]"));

  // Exponential backoff schedule
  assert.equal(computeBackoffDelay(0), 2000);
  assert.equal(computeBackoffDelay(1), 5000);
  assert.equal(computeBackoffDelay(2), 10000);
  assert.equal(computeBackoffDelay(3), 20000);
  assert.equal(computeBackoffDelay(9), 30000);

  // Resilient tunnel reconnect on unexpected child exit
  const { EventEmitter } = await import("node:events");
  let starts = 0;
  let newUrl = "";
  const t = await startResilientTunnel({
    tunnel: "tailscale",
    backoffSchedule: [25, 50],
    onUrlChanged: (u) => { newUrl = u; },
    starter: async () => {
      starts += 1;
      const fakeChild = new EventEmitter();
      return {
        ok: true,
        provider: "tailscale",
        publicUrl: `https://demo-${starts}.ts.net`,
        child: fakeChild,
        stop: async () => {},
      };
    },
  });
  assert.equal(t.state, "connected");
  // Simulate crash of first tunnel child
  t.child.emit("exit", 1);
  await new Promise((r) => { const tm = setTimeout(r, 80); tm.unref?.(); });
  assert.equal(starts, 2);
  assert.equal(newUrl, "https://demo-2.ts.net");
  await t.stop();

  // Preflight check-only contract
  const pre = await runPreflight({ port: 0, tunnel: "none" });
  assert.equal(pre.ok, true);
  assert.equal(pre.version, PLUS_VERSION);
  assert.ok(Array.isArray(pre.checks) && pre.checks.length >= 6);

  // Extended _buildAdminStatus metadata (no secrets leaked)
  const gw = new RemoteGateway({ port: 0 });
  const st = gw._buildAdminStatus();
  assert.equal(st.version, PLUS_VERSION);
  assert.equal(typeof st.uptimeSec, "number");
  assert.equal(typeof st.toolMode, "string");
  assert.ok(st.stats && typeof st.stats.callsTotal === "number");
  assert.ok(st.pulseX && typeof st.pulseX.alive === "boolean");
});

test("v9.5.3: checkPortFree (free / zulvako_active / foreign_in_use) & selective /admin/revoke-client + /ui 403", async () => {
  const net = await import("node:net");
  const http = await import("node:http");

  // 1. Foreign listener mock (close incoming HTTP probes immediately so test exits cleanly)
  const foreignSockets = new Set();
  const foreign = net.createServer((sock) => {
    foreignSockets.add(sock);
    sock.once("close", () => foreignSockets.delete(sock));
    sock.destroy();
  });
  await new Promise((r) => foreign.listen(0, "127.0.0.1", r));
  const fPort = foreign.address().port;
  try {
    const fRes = await checkPortFree(fPort);
    assert.equal(fRes.free, false);
    assert.equal(fRes.state, "foreign_in_use");
  } finally {
    for (const s of foreignSockets) s.destroy();
    await new Promise((r) => foreign.close(r));
  }

  // 2. Real temporary RemoteGateway -> zulvako_active + /ui 200/403 + /admin/status + /admin/revoke-client
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-v953-oauth-"));
  const gw = new RemoteGateway({ port: 0, vaultDir: tmpVault });
  const info = await gw.start();
  try {
    const zRes = await checkPortFree(info.port);
    assert.equal(zRes.free, false);
    assert.equal(zRes.state, "sakiro_active");

    // GET /ui loopback -> 200
    const uiOk = await fetch(`http://127.0.0.1:${info.port}/ui`);
    assert.equal(uiOk.status, 200);
    const uiHtml = await uiOk.text();
    assert.ok(uiHtml.includes("Clientes OAuth Emparejados"));

    // GET /ui with tunnel header -> 403
    const uiBlocked = await fetch(`http://127.0.0.1:${info.port}/ui`, { headers: { "CF-Connecting-IP": "1.2.3.4" } });
    assert.equal(uiBlocked.status, 403);

    // GET /admin/status without token -> 403; with token -> 200
    const admNo = await fetch(`http://127.0.0.1:${info.port}/admin/status`);
    assert.equal(admNo.status, 403);
    const admOk = await fetch(`http://127.0.0.1:${info.port}/admin/status`, {
      headers: { "X-Zulvako-Admin-Token": info.adminToken },
    });
    assert.equal(admOk.status, 200);

    // Selective revoke-client removes ONLY target client
    const c1 = gw.store.registerClient({ client_name: "Keep iPhone", redirect_uris: ["https://example.com/cb"] });
    const c2 = gw.store.registerClient({ client_name: "Old Test", redirect_uris: ["https://example.com/cb"] });
    assert.equal(gw.store.listClients().length, 2);

    const revRes = await fetch(`http://127.0.0.1:${info.port}/admin/revoke-client`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Zulvako-Admin-Token": info.adminToken },
      body: JSON.stringify({ client_id: c2.client_id }),
    });
    assert.equal(revRes.status, 200);
    const revJson = await revRes.json();
    assert.equal(revJson.removed, true);
    const remaining = gw.store.listClients();
    assert.equal(remaining.length, 1);
    assert.equal(remaining[0].id, c1.client_id);
  } finally {
    await gw.stop();
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }

  // 3. Free port check (re-check just-closed port)
  const freeRes = await checkPortFree(info.port);
  assert.equal(freeRes.free, true);
  assert.equal(freeRes.state, "free");
  void http;
});

test("v9.6.0: remote cycle (initialize -> search -> execute -> DELETE /mcp) + HUD hooks + redacted logs", async () => {
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-v960-cycle-"));
  const hudEvents = [];
  const logs = [];
  const gw = new RemoteGateway({
    port: 0,
    vaultDir: tmpVault,
    remotePolicy: "balanced",
    onLog: (line) => logs.push(String(line)),
    notifyHud: async (state, label, opts) => {
      hudEvents.push({ state, label, isRemote: opts?.isRemote, icon: opts?.icon, pillHidden: opts?.pillHidden });
    },
  });
  const info = await gw.start();
  const base = `http://127.0.0.1:${info.port}`;
  try {
    // Pair isolated OAuth client via PKCE S256
    const reg = gw.store.registerClient({ client_name: "v960-test-iphone", redirect_uris: ["https://example.com/cb"] });
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const authUrl = new URL(`${base}/authorize`);
    authUrl.searchParams.set("client_id", reg.client_id);
    authUrl.searchParams.set("redirect_uri", "https://example.com/cb");
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "st960");
    authUrl.searchParams.set("resource", `${base}/mcp`);
    const getAuth = await fetch(authUrl);
    assert.equal(getAuth.status, 200);
    const csrfMatch = (await getAuth.text()).match(/name="csrf_token"\s+value="([^"]+)"/);
    assert.ok(csrfMatch, "Formulario /authorize debe incluir csrf_token");
    const authRes = await fetch(`${base}/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      redirect: "manual",
      body: new URLSearchParams({
        csrf_token: csrfMatch[1],
        client_id: reg.client_id,
        redirect_uri: "https://example.com/cb",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "st960",
        resource: `${base}/mcp`,
        pin: info.pin,
      }),
    });
    assert.equal(authRes.status, 302);
    const code = new URL(authRes.headers.get("location")).searchParams.get("code");
    const tokRes = await fetch(`${base}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: "https://example.com/cb",
        client_id: reg.client_id,
        code_verifier: verifier,
      }),
    });
    assert.equal(tokRes.status, 200);
    const tok = await tokRes.json();

    const mcpHdrs = (sid) => ({
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${tok.access_token}`,
      ...(sid ? { "Mcp-Session-Id": sid } : {}),
    });

    // 1. initialize -> triggers HUD standby with gemini_blue + pillHidden: true
    const initRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: mcpHdrs(),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "v960-iphone", version: PLUS_VERSION },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const sid = initRes.headers.get("mcp-session-id");
    assert.ok(sid);
    assert.ok(hudEvents.some((e) => e.state === "standby" && (e.icon === "gemini" || e.icon === "gemini_blue") && e.pillHidden === true && e.isRemote === true));

    // 2. tools/call search
    const searchRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: mcpHdrs(sid),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "search", arguments: { query: "files" } },
      }),
    });
    assert.equal(searchRes.status, 200);
    const searchText = await searchRes.text();
    assert.ok(searchText.includes("files") || searchText.includes("Workspace"));

    // 3. tools/call execute (files.read package.json + sh node -v)
    const execRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: mcpHdrs(sid),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "execute",
          arguments: {
            code: `
              const pkg = await files.read("package.json");
              const ver = await sh("node -v");
              return { hasName: String(pkg?.data?.content || pkg?.content || pkg).includes("zulvako"), nodeOk: ver?.ok !== false };
            `,
          },
        },
      }),
    });
    assert.equal(execRes.status, 200);
    const execText = await execRes.text();
    assert.ok(execText.includes("hasName"));

    // 4. Stale / unknown Mcp-Session-Id -> 404 Session not found
    const staleRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: mcpHdrs("00000000-0000-0000-0000-00000000dead"),
      body: JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} }),
    });
    assert.equal(staleRes.status, 404);
    const staleJson = await staleRes.json();
    assert.match(staleJson?.error?.message || "", /Session not found/i);

    // 5. Missing Mcp-Session-Id on non-init POST -> 400
    const noSidRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: mcpHdrs(),
      body: JSON.stringify({ jsonrpc: "2.0", id: 5, method: "tools/list", params: {} }),
    });
    assert.equal(noSidRes.status, 400);

    // 6. DELETE /mcp clears session and sends HUD idle when sessions.size === 0
    const delRes = await fetch(`${base}/mcp`, { method: "DELETE", headers: mcpHdrs(sid) });
    assert.ok(delRes.status === 200 || delRes.status === 204);
    assert.equal(gw.sessions.size, 0);
    assert.ok(hudEvents.some((e) => e.state === "idle" && e.isRemote === true));

    // Ensure logs capture lifecycle events WITHOUT leaking access tokens
    const joinedLogs = logs.join("\n");
    assert.match(joinedLogs, /initialize/);
    assert.match(joinedLogs, /DELETE \/mcp/);
    assert.match(joinedLogs, /Expired or unknown session/);
    assert.ok(!joinedLogs.includes(tok.access_token));
  } finally {
    await gw.stop();
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});

test("v9.6.0: tunnel header guards (Tailscale-User-Login / X-Forwarded-For / CF-Connecting-IP) & balanced policy", async () => {
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-v960-guard-"));
  const gw = new RemoteGateway({ port: 0, vaultDir: tmpVault, remotePolicy: "balanced" });
  const info = await gw.start();
  const base = `http://127.0.0.1:${info.port}`;
  try {
    const tunnelHeaderSets = [
      { "CF-Connecting-IP": "1.2.3.4" },
      { "X-Forwarded-For": "203.0.113.10" },
      { "Tailscale-User-Login": "user@example.com" },
    ];
    for (const hdrs of tunnelHeaderSets) {
      const uiR = await fetch(`${base}/ui`, { headers: hdrs });
      assert.equal(uiR.status, 403);
      const admR = await fetch(`${base}/admin/status`, {
        headers: { ...hdrs, "X-Zulvako-Admin-Token": info.adminToken },
      });
      assert.equal(admR.status, 403);
    }

    // Balanced policy: safe file edit allowed; DESTRUCTIVE, CRITICAL_RISK & terminal paste_prompt blocked
    assert.equal(
      evaluateRemotePolicy({ domain: "Workspace", action: "write_file", risk: RiskLevel.WRITE, remotePolicy: "balanced" }).allowed,
      true
    );
    assert.equal(
      evaluateRemotePolicy({ domain: "Workspace", action: "delete_file", risk: RiskLevel.DESTRUCTIVE, remotePolicy: "balanced" }).allowed,
      false
    );
    assert.equal(
      evaluateRemotePolicy({
        domain: "Terminal",
        action: "run_powershell",
        risk: RiskLevel.SENSITIVE,
        params: { command: "rm -rf C:\\Windows" },
        remotePolicy: "balanced",
      }).code,
      "CRITICAL_RISK_SHELL_BLOCKED"
    );
    assert.equal(
      evaluateRemotePolicy({
        domain: "Workspace",
        action: "pulse_act",
        risk: RiskLevel.WRITE,
        params: { do: "paste_prompt", window_title: "PowerShell", text: "echo hi" },
        remotePolicy: "balanced",
      }).requires_user_confirmation,
      true
    );
  } finally {
    await gw.stop();
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});
