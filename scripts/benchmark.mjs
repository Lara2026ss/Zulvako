#!/usr/bin/env node
/**
 * ZALVRYX PLUS — REPRODUCIBLE PERFORMANCE BENCHMARKS (`npm run bench`)
 */
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");

async function main() {
  const skipTests = process.argv.includes("--quick");

  const t0 = performance.now();
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  const cfTools = kernel.listTools({ mode: "cloudflare" });
  const fullTools = kernel.listTools({ mode: "full" });
  const smokeMs = Number((performance.now() - t0).toFixed(2));

  const cfChars = JSON.stringify(cfTools).length;
  const fullChars = JSON.stringify(fullTools).length;
  const reductionPct = Number((((fullChars - cfChars) / fullChars) * 100).toFixed(1));

  const s0 = performance.now();
  await kernel.execute("search", { query: "git status" });
  const searchMs = Number((performance.now() - s0).toFixed(2));

  const e0 = performance.now();
  await kernel.execute("execute", { code: "return { ok: true };" });
  const executeNoopMs = Number((performance.now() - e0).toFixed(2));

  // Pre-warmed shell benchmark (prime once, then measure warm call)
  await kernel.execute("execute", { code: "return await sh('Write-Output warm_prime');" });
  const sh0 = performance.now();
  await kernel.execute("execute", { code: "return await sh('Write-Output warm_ok');" });
  const shWarmMs = Number((performance.now() - sh0).toFixed(2));

  // Optional live desktop.understand() benchmark (non-fatal if headless CI)
  let understandMs = null;
  try {
    const u0 = performance.now();
    const uRes = await kernel.execute("execute", { code: "return await desktop.understand({ max_elements: 25 });" });
    if (uRes?.data?.result?.ok) {
      understandMs = Number((performance.now() - u0).toFixed(2));
    }
  } catch {
    understandMs = null;
  }

  await kernel.shutdown();

  let testSuiteMs = null;
  let testPassed = null;
  if (!skipTests) {
    const testFiles = fs
      .readdirSync(path.join(ROOT_DIR, "tests"))
      .filter((f) => f.endsWith(".test.mjs"))
      .sort()
      .map((f) => path.join("tests", f));
    const ts0 = performance.now();
    const res = spawnSync(process.execPath, ["--test", ...testFiles], {
      cwd: ROOT_DIR,
      encoding: "utf8",
      windowsHide: true,
    });
    testSuiteMs = Number((performance.now() - ts0).toFixed(2));
    testPassed = res.status === 0;
  }

  const report = {
    ok: testPassed !== false,
    smoke_ms: smokeMs,
    search_ms: searchMs,
    execute_noop_ms: executeNoopMs,
    sh_warm_ms: shWarmMs,
    understand_ms: understandMs,
    test_suite_ms: testSuiteMs,
    tools_list: {
      cloudflare_count: cfTools.length,
      cloudflare_chars: cfChars,
      full_count: fullTools.length,
      full_chars: fullChars,
      reduction_pct: reductionPct,
    },
  };

  console.log(JSON.stringify(report, null, 2));
  if (testPassed === false) process.exit(1);
}

main().catch((err) => {
  console.error(`[bench] Fatal: ${err?.message || err}`);
  process.exit(1);
});
