import { PLUS_VERSION } from "../src/plus/plus-kernel.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("v10.0.1 default mode is compact with exactly 4 tools: Search, Code, Terminal, Plus", async () => {
  const prev = process.env.ZULVAKO_TOOL_MODE;
  delete process.env.ZULVAKO_TOOL_MODE;
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const def = kernel.listTools({ mode: "compact" });
    assert.deepEqual(def.map((t) => t.name), ["Search", "Code", "Terminal", "Plus"]);

    const cf = kernel.listTools({ mode: "cloudflare" });
    assert.deepEqual(cf.map((t) => t.name), ["search", "execute"]);

    const full = kernel.listTools({ mode: "full" });
    assert.equal(full.length, 9);

    const defChars = JSON.stringify(def).length;
    const cfChars = JSON.stringify(cf).length;
    const fullChars = JSON.stringify(full).length;
    const compactReduction = (1 - defChars / fullChars) * 100;
    const cfReduction = (1 - cfChars / fullChars) * 100;
    assert.ok(compactReduction >= 75, `Expected compact >= 75% reduction, got ${compactReduction.toFixed(1)}%`);
    assert.ok(cfReduction >= 90, `Expected cloudflare >= 90% reduction, got ${cfReduction.toFixed(1)}%`);
  } finally {
    if (prev !== undefined) process.env.ZULVAKO_TOOL_MODE = prev;
    await kernel.shutdown();
  }
});

test("v10.0.1 live invocations of Search, Code, Terminal and Plus (valid & invalid actions)", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    // 1. Search
    const sRes = await kernel.execute("Search", { query: "blender hd" });
    assert.equal(sRes.ok, true);
    assert.ok(Array.isArray(sRes.data?.matches) && sRes.data.matches.length > 0);
    assert.ok(typeof sRes.data?.dts === "string" && sRes.data.dts.length > 0);

    // 2. Code (direct without needing action)
    const cRes = await kernel.execute("Code", { code: "return { sum: 40 + 2, ok: true };" });
    assert.equal(cRes.ok, true);
    assert.equal(cRes.data?.result?.sum, 42);

    // 3. Terminal (pre-warmed + dry_run policy check)
    const tRun = await kernel.execute("Terminal", { cmd: 'Write-Output "compact_terminal_ok"' });
    assert.equal(tRun.ok, true);
    assert.match(String(tRun.data?.stdout || ""), /compact_terminal_ok/);

    const tDry = await kernel.execute("Terminal", { cmd: "shutdown /s /t 30", dry_run: true });
    assert.equal(tDry.ok, true);
    assert.equal(tDry.requires_user_confirmation, false);
    assert.equal(tDry.data?.executed, false);

    // 4. Plus (direct dispatcher to Guide.overview, Workspace.quick_read, System.get_telemetry)
    const pGuide = await kernel.execute("Plus", { domain: "Guide", action: "overview" });
    assert.equal(pGuide.ok, true);
    assert.equal(pGuide.data?.version, PLUS_VERSION);

    const pWs = await kernel.execute("Plus", {
      domain: "Workspace",
      action: "quick_read",
      args: { path: path.join(ROOT, "package.json") },
    });
    assert.equal(pWs.ok, true);
    assert.ok(JSON.stringify(pWs.data).includes(PLUS_VERSION) && JSON.stringify(pWs.data).includes("zulvako"));

    const pSys = await kernel.execute("Plus", { domain: "System", action: "get_telemetry" });
    assert.equal(pSys.ok, true);
    assert.equal(pSys.data?.version, `v${PLUS_VERSION}`);

    // 5. Plus with invalid action -> clean structured error with closest_actions
    const pBad = await kernel.execute("Plus", { domain: "Workspace", action: "quick_reaad_typo" });
    assert.equal(pBad.ok, false);
    assert.ok(Array.isArray(pBad.closest_actions) && pBad.closest_actions.length > 0, `Expected closest_actions, got: ${JSON.stringify(pBad)}`);

    // 6. Plus with invalid domain -> clean NOT_FOUND with candidate domains
    const pBadDom = await kernel.execute("Plus", { domain: "WorkspceTypo", action: "quick_read" });
    assert.equal(pBadDom.ok, false);
    assert.equal(pBadDom.error?.code, "NOT_FOUND");
    assert.ok(Array.isArray(pBadDom.closest_actions) && pBadDom.closest_actions.includes("Workspace"));
  } finally {
    await kernel.shutdown();
  }
});
