import test from "node:test";
import assert from "node:assert/strict";
import { createPlusServer } from "../server.mjs";

test("Guide.doctor reports cloudflare as tool_mode_default when ZULVAKO_TOOL_MODE is unset", async () => {
  const prev = process.env.ZULVAKO_TOOL_MODE;
  delete process.env.ZULVAKO_TOOL_MODE;
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const res = await kernel.execute("Guide", { action: "doctor" });
    assert.equal(res.ok, true);
    assert.equal(res.data?.tool_mode_default, "cloudflare");
  } finally {
    if (prev !== undefined) process.env.ZULVAKO_TOOL_MODE = prev;
    if (typeof kernel?.shutdown === "function") await kernel.shutdown();
  }
});
