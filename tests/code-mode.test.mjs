import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Code Mode VM barrier blocks escapes, CPU loops, async hangs, and supports AbortSignal + JobManager", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    // 1. CPU loop timeout
    const cpuRes = await kernel.execute("Code", { action: "execute", timeout_ms: 400, code: "while (true) {}" });
    assert.equal(cpuRes.ok, false);
    assert.equal(cpuRes.error.code, "VM_CPU_TIMEOUT");

    // 2. Host object prototype-chain escape blocked
    const escRes = await kernel.execute("Code", {
      action: "execute",
      code: `
        const r = await zalvryx.Guide.overview();
        const ctor = r.constructor.constructor;
        return typeof ctor("return process")();
      `,
    });
    assert.equal(escRes.ok, false);
    assert.match(escRes.error.message, /Code generation from strings disallowed|process is not defined/i);

    // 3. Async wall-clock watchdog
    const hangRes = await kernel.execute("Code", { action: "execute", timeout_ms: 350, code: "await new Promise(() => {});" });
    assert.equal(hangRes.ok, false);
    assert.equal(hangRes.error.code, "ASYNC_TIMEOUT");

    // 4. AbortSignal cancellation
    const ac = new AbortController();
    ac.abort(new Error("Client cancelled"));
    const cancelRes = await kernel.execute("execute", { code: "await sleep(5000); return 1;" }, { signal: ac.signal });
    assert.equal(cancelRes.ok, false);
    assert.equal(cancelRes.error.code, "CANCELLED");

    // 5. JobManager inside execute
    const jobExec = await kernel.execute("execute", {
      code: `
        const j = await jobs.start("Guide", "overview", {}, "cm-job");
        await sleep(50);
        const st = await jobs.status(j.job_id);
        const lst = await jobs.list();
        return { started: j.ok, status: st.status, count: lst.count };
      `,
    });
    assert.equal(jobExec.ok, true);
    assert.equal(jobExec.data.result.started, true);
    assert.equal(jobExec.data.result.status, "completed");
    assert.ok(jobExec.data.result.count >= 1);
  } finally {
    await kernel.shutdown();
  }
});

test("Code Mode search (.d.ts ES/EN + ocr/jobs), batch, shortcuts and snippets CRUD work", async () => {
  const tmpSnippets = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-cm-snip-"));
  const prevDir = process.env.ZALVRYX_SNIPPETS_DIR;
  process.env.ZALVRYX_SNIPPETS_DIR = tmpSnippets;
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });

  try {
    const srGit = await kernel.execute("search", { query: "git status" });
    assert.equal(srGit.ok, true);
    assert.ok(srGit.data.total_matches >= 1);
    assert.ok(srGit.data.dts.length > 40);

    const srOcr = await kernel.execute("search", { query: "ocr" });
    assert.ok(srOcr.data.dts.includes("ocr") || srOcr.data.dts.includes("click_text"));

    const srJobs = await kernel.execute("search", { query: "jobs" });
    assert.ok(srJobs.data.dts.includes("declare const jobs"));

    const utilExec = await kernel.execute("execute", {
      code: `
        const pkg = await files.read(${JSON.stringify(path.join(ROOT, "package.json"))});
        const h = await help("pantalla");
        return { pkgOk: pkg.ok, helpCount: h.data?.total_matches || 0 };
      `,
    });
    assert.equal(utilExec.ok, true);
    assert.equal(utilExec.data.result.pkgOk, true);
    assert.ok(utilExec.data.result.helpCount >= 1);

    const batchRes = await kernel.execute("Code", {
      action: "batch",
      parallel: true,
      calls: [
        { tool: "Guide", action: "recipes" },
        { tool: "Workspace", action: "orbit_status" },
      ],
    });
    assert.equal(batchRes.ok, true);
    assert.equal(batchRes.data.total, 2);

    const sv = await kernel.execute("Code", { action: "snippet", op: "save", name: "quick_ov", code: "return (await zalvryx.Guide.overview()).data.domains.length;" });
    assert.equal(sv.ok, true);
    const rn = await kernel.execute("Code", { action: "snippet", op: "run", name: "quick_ov" });
    assert.equal(rn.ok, true);
    assert.equal(rn.data.result, 9);
    const dl = await kernel.execute("Code", { action: "snippet", op: "delete", name: "quick_ov" });
    assert.equal(dl.ok, true);
  } finally {
    await kernel.shutdown();
    if (prevDir === undefined) delete process.env.ZALVRYX_SNIPPETS_DIR;
    else process.env.ZALVRYX_SNIPPETS_DIR = prevDir;
    fs.rmSync(tmpSnippets, { recursive: true, force: true });
  }
});
