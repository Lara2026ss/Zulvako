import test from "node:test";
import assert from "node:assert/strict";
import { createPlusServer } from "../server.mjs";
import { PLUS_DOMAIN_SPECS } from "../src/plus/domain-specs.mjs";
import { describeTargetsDts } from "../src/plus/dts-generator.mjs";

test("Zulvako v1.0.0: Cloudflare Code Mode is default (2 tools, >=90% token reduction) and .d.ts has 100% parity with runtime domain specs", async () => {
  const prev = process.env.ZULVAKO_TOOL_MODE;
  delete process.env.ZULVAKO_TOOL_MODE;
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const defaultTools = kernel.listTools();
    assert.equal(defaultTools.length, 2, "Default mode must expose exactly 2 tools (search, execute)");
    assert.deepEqual(defaultTools.map((t) => t.name).sort(), ["execute", "search"]);

    const fullTools = kernel.listTools({ mode: "full" });
    const compactTools = kernel.listTools({ mode: "compact" });
    assert.equal(compactTools.length, 4, "Opt-in compact mode must expose 4 tools");
    assert.ok(fullTools.length >= 9, "Opt-in full mode must expose all 9 Mega-Domains");

    const cfChars = JSON.stringify(defaultTools).length;
    const fullChars = JSON.stringify(fullTools).length;
    const reductionPct = (1 - cfChars / fullChars) * 100;
    assert.ok(reductionPct >= 90, `Expected >=90% reduction, got ${reductionPct.toFixed(1)}%`);

    // 100% .d.ts parity check against PLUS_DOMAIN_SPECS
    const missing = [];
    for (const [domain, spec] of Object.entries(PLUS_DOMAIN_SPECS)) {
      const actions = Array.isArray(spec.actions) ? spec.actions : Object.keys(spec.actions || {});
      const dtsRes = describeTargetsDts(kernel, [domain], { max_chars: 250000 });
      const dts = typeof dtsRes === "string" ? dtsRes : (dtsRes?.dts || JSON.stringify(dtsRes));
      for (const action of actions) {
        if (!dts.includes(action)) {
          missing.push(`${domain}.${action}`);
        }
      }
    }
    assert.deepEqual(missing, [], `Missing actions in generated .d.ts: ${missing.join(", ")}`);
  } finally {
    if (prev !== undefined) process.env.ZULVAKO_TOOL_MODE = prev;
    await kernel.shutdown();
  }
});
