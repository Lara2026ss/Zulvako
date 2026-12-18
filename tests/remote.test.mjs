import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RemoteGateway } from "../src/remote/remote-gateway.mjs";
import { evaluateRemotePolicy } from "../src/remote/remote-policy.mjs";
import { buildTunnelCommand, resolveTunnelProvider, startTunnel } from "../src/remote/tunnel-adapter.mjs";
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
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "zalvryx_remote_vault_"));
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

    // Reusing old refresh_token revokes the entire token family!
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
    assert.ok(uiHtml.includes("Zalvryx Plus Remote"));
    assert.ok(uiHtml.includes(info.adminToken));

    // Admin endpoints reject missing X-Zalvryx-Admin-Token and malicious Origin -> 403
    const noTokenRes = await fetch(`${base}/admin/pause`, { method: "POST" });
    assert.equal(noTokenRes.status, 403);
    const badOriginRes = await fetch(`${base}/admin/pause`, {
      method: "POST",
      headers: {
        "X-Zalvryx-Admin-Token": info.adminToken,
        Origin: "https://evil.example",
      },
    });
    assert.equal(badOriginRes.status, 403);

    // Admin endpoints work with valid X-Zalvryx-Admin-Token + local Origin
    const adminHdrs = {
      "Content-Type": "application/json",
      "X-Zalvryx-Admin-Token": info.adminToken,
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
  const tmpJpg = path.join(os.tmpdir(), `zalvryx_remote_cap_${Date.now()}.jpg`);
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
