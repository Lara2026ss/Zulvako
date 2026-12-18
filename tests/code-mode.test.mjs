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

test("Code Mode v7.4: ephemeral RAM sessions (state.*), realm barrier, TTL/quota, .d.ts pre-validation & metrics", async () => {
  const { kernel } = await createPlusServer({
    lazyRobloxBridge: true,
    sessionOpts: { ttlMs: 120, maxBytesPerSession: 512 },
  });
  try {
    // 1. Persistence across 2 execute calls with same session_id + isolation
    const r1 = await kernel.execute("execute", {
      session_id: "sess_alpha",
      code: `await state.set("counter", { n: 42 }); return await state.stats();`,
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.metrics.session_id, "sess_alpha");
    assert.ok(r1.metrics.calls_made >= 2);
    assert.ok(Number.isFinite(r1.metrics.duration_ms));

    const r2 = await kernel.execute("execute", {
      session_id: "sess_alpha",
      code: `
        const v = await state.get("counter");
        const keys = await state.keys();
        // Verify realm barrier on object returned by state.get()
        let escaped = false;
        try { v.constructor.constructor("return process")(); escaped = true; } catch {}
        return { n: v.n, keys, escaped };
      `,
    });
    assert.equal(r2.ok, true);
    assert.equal(r2.data.result.n, 42);
    assert.deepEqual([...r2.data.result.keys], ["counter"]);
    assert.equal(r2.data.result.escaped, false);

    // Session isolation
    const rOther = await kernel.execute("execute", {
      session_id: "sess_beta",
      code: `return await state.get("counter", "missing");`,
    });
    assert.equal(rOther.ok, true);
    assert.equal(rOther.data.result, "missing");

    // Metadata resource never exposes raw values
    const meta = kernel.sessionStore.listActiveMetadata();
    assert.ok(!JSON.stringify(meta).includes("42"));

    // Quota enforcement (maxBytesPerSession: 512)
    const rQuota = await kernel.execute("execute", {
      session_id: "sess_alpha",
      code: `await state.set("huge", "x".repeat(600)); return true;`,
    });
    assert.equal(rQuota.ok, false);
    assert.match(rQuota.error.message, /SESSION_QUOTA_EXCEEDED/);

    // TTL expiration
    await new Promise((r) => setTimeout(r, 160));
    const rExpired = await kernel.execute("execute", {
      session_id: "sess_alpha",
      code: `return await state.get("counter", "expired");`,
    });
    assert.equal(rExpired.ok, true);
    assert.equal(rExpired.data.result, "expired");

    // Pre-validation against .d.ts returns structured error with exact .d.ts signature
    const preVal = await kernel.execute("execute", {
      code: `return await zalvryx.Workspace.quick_read({});`,
    });
    assert.equal(preVal.ok, true);
    assert.equal(preVal.data.result.ok, false);
    assert.equal(preVal.data.result.error.code, "INVALID_ARGUMENT");
    assert.ok(preVal.data.result.error.missing_fields.includes("path"));
    assert.ok(preVal.data.result.error.dts.includes("quick_read"));
  } finally {
    await kernel.shutdown();
  }
});
