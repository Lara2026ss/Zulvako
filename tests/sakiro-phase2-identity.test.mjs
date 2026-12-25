import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AgentRegistry, normalizeSourceClient } from "../src/remote/agent-registry.mjs";
import { OAuthStore } from "../src/remote/oauth-store.mjs";
import { narrateActivity, sanitizeHudLabel } from "../src/plus/activity-narrator.mjs";
import { detectHudForToolCall, detectHudForSubAction } from "../src/plus/hud-icon-detector.mjs";

function makeTempVaultDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "sakiro_p2_vault_"));
}

test("Phase 2: OAuthStore 15s refresh grace window prevents false reuse revocation & isolates PIN lockout", () => {
  const dir = makeTempVaultDir();
  try {
    const store = new OAuthStore({ vaultDir: dir });
    const cli = store.registerClient({
      client_name: "Gemini App Test",
      redirect_uris: ["https://gemini.google.com/callback"],
    });
    const pair1 = store.issueTokenPair({ clientId: cli.client_id, scope: "mcp:tools" });
    assert.equal(pair1.expires_in, 7200);

    const rot1 = store.rotateRefreshToken(pair1.refresh_token, cli.client_id);
    assert.equal(rot1.ok, true);
    assert.ok(rot1.tokenResponse.access_token);

    // Concurrent replay within 15s grace window MUST succeed idempotently
    const rot2 = store.rotateRefreshToken(pair1.refresh_token, cli.client_id);
    assert.equal(rot2.ok, true);
    assert.equal(rot2.grace_replay, true);
    assert.equal(rot2.tokenResponse.access_token, rot1.tokenResponse.access_token);

    // Active token must remain valid
    assert.ok(store.verifyAccessToken(rot1.tokenResponse.access_token));

    // Trigger PIN brute-force lockout (5 bad attempts)
    store.issuePin();
    for (let i = 0; i < 5; i++) {
      store.verifyPin("000000");
    }
    const pinInfo = store.getActivePinInfo();
    assert.equal(pinInfo.locked, true);

    // Existing valid token MUST stay unaffected by PIN lockout
    assert.ok(store.verifyAccessToken(rot1.tokenResponse.access_token));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Phase 2: AgentRegistry assigns deterministic reusable worker slots with strict source separation", () => {
  const reg = new AgentRegistry();
  try {
    assert.equal(normalizeSourceClient("anything", true), "gemini_app");
    assert.equal(normalizeSourceClient("anything", false), "agy");

    const g1 = reg.acquireLease({ sessionId: "sess-abc", isRemote: true });
    const g2 = reg.acquireLease({ sessionId: "sess-abc", isRemote: true });
    const g3 = reg.acquireLease({ sessionId: "sess-abc", isRemote: true });

    assert.equal(g1.source_client, "gemini_app");
    assert.equal(g1.role, "main");
    assert.equal(g2.role, "worker-1");
    assert.equal(g3.role, "worker-2");
    assert.ok(g1.agent_id.endsWith("_main"));
    assert.ok(g2.agent_id.endsWith("_worker_1"));
    assert.ok(g3.agent_id.endsWith("_worker_2"));

    // Release g2 and re-acquire -> must reuse worker-1 deterministically (zero random hex)
    reg.releaseLease(g2);
    const g2Again = reg.acquireLease({ sessionId: "sess-abc", isRemote: true });
    assert.equal(g2Again.role, "worker-1");
    assert.equal(g2Again.agent_id, g2.agent_id);

    // Local AGY session is strictly isolated
    const a1 = reg.acquireLease({ sessionId: "sess-abc", isRemote: false });
    assert.equal(a1.source_client, "agy");
    assert.equal(a1.role, "main");
    assert.notEqual(a1.agent_id, g1.agent_id);

    const sub = reg.deriveSubCallAgent(g1, 2);
    assert.equal(sub.source_client, "gemini_app");
    assert.ok(sub.agent_id.includes("main"));

    const snap = reg.getSnapshot();
    assert.equal(snap.active_leases.length, 4);
    assert.equal(snap.by_source.gemini_app.active, 3);
    assert.equal(snap.by_source.agy.active, 1);
  } finally {
    reg.destroy();
  }
});

test("Phase 2: activity-narrator and hud-icon-detector emit zero colons and zero Pensamiento/Pensando", () => {
  const forbiddenRe = /[:：]|pensando|pensamiento/i;

  assert.equal(sanitizeHudLabel("Pensando: algo").toLowerCase(), "trabajando algo");
  assert.equal(sanitizeHudLabel(""), "Trabajando...");

  const samples = [
    { name: "search", args: { query: "blender mesh" }, isRemote: true },
    { name: "execute", args: { code: "await files.patch({ path: 'server.mjs' })" }, isRemote: true },
    { name: "execute", args: { code: "await sh('npm test')" }, isRemote: true },
    { name: "execute", args: { code: "await blender.hdBuild({})" }, isRemote: true },
    { name: "execute", args: { code: "await desktop.understand({})" }, isRemote: true },
    { name: "Blender", action: "mesh_create", args: {}, isRemote: false },
    { name: "Workspace", action: "pulse_see", args: { what: "ocr" }, isRemote: true },
    { name: "Guide", action: "doctor", args: {}, isRemote: true },
  ];

  for (const s of samples) {
    const d = detectHudForToolCall(s);
    assert.ok(d.label.length > 0, `Empty label for ${s.name}`);
    assert.equal(forbiddenRe.test(d.label), false, `Forbidden token in '${d.label}' for ${s.name}`);
    if (d.past_label) {
      assert.equal(forbiddenRe.test(d.past_label), false, `Forbidden token in past '${d.past_label}'`);
    }
  }

  const sub = detectHudForSubAction({ kind: "shortcut", action: "files.patch", args: { path: "app.mjs" }, isRemote: true });
  assert.equal(forbiddenRe.test(sub.label), false, `Forbidden token in sub '${sub.label}'`);

  const n = narrateActivity({ toolName: "execute", domain: "Blender", action: "render_final", isRemote: true });
  assert.equal(forbiddenRe.test(n.label), false);
  assert.equal(forbiddenRe.test(n.past_label), false);
});
