import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";
import { detectHudForToolCall, detectHudForSubAction } from "../src/plus/hud-icon-detector.mjs";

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

test("Code Mode fast parallel + surgical files.{insertLines,deleteLines,diff} + mouse/keyboard .d.ts", async () => {
  const tmpDir = fs.mkdtempSync(path.join(ROOT, "tmp_edit_"));
  const targetFile = path.join(tmpDir, "sample.txt");
  fs.writeFileSync(targetFile, "line1\nline2\nline3\n", "utf8");

  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const res = await kernel.execute("Code", {
      action: "execute",
      compact: true,
      max_calls: 100,
      code: `
        const ins = await files.insertLines(${JSON.stringify(targetFile)}, 2, "insertedA\\ninsertedB");
        const diffPrev = await files.diff(${JSON.stringify(targetFile)}, { old_text: "line2", new_text: "line2_mod" });
        const del = await files.deleteLines(${JSON.stringify(targetFile)}, 2, 3);
        const par = await parallel([
          async () => { await sleep(5); return 10; },
          async () => { await wait(5); return 20; },
          async () => 30,
        ], { concurrency: 2 });
        const rd = await files.readLines(${JSON.stringify(targetFile)}, 1, 10);
        return { ins, diffPrev, del, par, rd };
      `,
    });
    assert.equal(res.ok, true);
    assert.equal(res.data.logs, undefined, "compact mode omits empty logs");
    const r = res.data.result;
    assert.equal(r.ins.inserted_lines, 2);
    assert.equal(r.diffPrev.changed, true);
    assert.ok(r.diffPrev.diff_text.includes("-4: line2"));
    assert.equal(r.del.deleted_lines, 2);
    assert.deepEqual([...r.par], [10, 20, 30]);
    assert.ok(String(r.rd.numbered_text || "").includes("2: line2"));

    const sMouse = await kernel.execute("Code", { action: "search", query: "mouse_drag", include_dts: true });
    assert.ok(JSON.stringify(sMouse.data).includes("mouse_drag") || JSON.stringify(sMouse.data).includes("drag("));
    const sFiles = await kernel.execute("Code", { action: "search", query: "insertLines", include_dts: true });
    assert.ok(JSON.stringify(sFiles.data).includes("insertLines"));
    const sType = await kernel.execute("Code", { action: "search", query: "typeInstant", include_dts: true });
    assert.ok(JSON.stringify(sType.data).includes("typeInstant"));

    // sleep(ms): helper seguro, documentado y acotado por timeout_ms
    const sSleep = await kernel.execute("Code", { action: "search", query: "sleep esperar", include_dts: true });
    assert.ok(JSON.stringify(sSleep.data).includes("sleep(ms: number)"));
    const slOk = await kernel.execute("Code", { action: "execute", timeout_ms: 3000, code: "const t0 = Date.now(); await sleep(60); await wait(20); return Date.now() - t0;" });
    assert.equal(slOk.ok, true);
    assert.ok(slOk.data.result >= 70);
    const slBad = await kernel.execute("Code", { action: "execute", timeout_ms: 1000, code: "await sleep(5000); return 1;" });
    assert.equal(slBad.ok, false);
    assert.ok(String(slBad.error.message).includes("SLEEP_EXCEEDS_TIMEOUT"));
    const stBad = await kernel.execute("Code", { action: "execute", code: "await new Promise(r => setTimeout(r, 10));" });
    assert.equal(stBad.ok, false);
    assert.ok(String(stBad.error.message).includes("sleep(ms)"));

    // Contrato desktop.mouse.click: firma inválida falla claro en el VM (sin tocar Pulse X)
    const badSig = await kernel.execute("Code", { action: "execute", code: "await desktop.mouse.click(100);" });
    assert.equal(badSig.ok, false);
    assert.ok(String(badSig.error.message).includes("firma inv"));
    const dtsClick = await kernel.execute("Code", { action: "search", query: "mouse click game", include_dts: true });
    assert.ok(JSON.stringify(dtsClick.data).includes("coord_space") || JSON.stringify(dtsClick.data).includes("CoordSpace"));
    const sGame = await kernel.execute("Code", { action: "search", query: "camera rotate", include_dts: true });
    assert.ok(JSON.stringify(sGame.data).includes("moveRelative") && JSON.stringify(sGame.data).includes("DesktopKeys"));

    // files.exists + actionable sandbox hints
    const exRes = await kernel.execute("Code", {
      action: "execute",
      code: `return { a: (await files.exists(${JSON.stringify(targetFile)})).exists, b: (await files.exists(${JSON.stringify(targetFile + ".nope")})).exists };`,
    });
    assert.equal(exRes.ok, true);
    assert.equal(exRes.data.result.a, true);
    assert.equal(exRes.data.result.b, false);

    const fetchHint = await kernel.execute("Code", { action: "execute", code: "await fetch('https://example.com');" });
    assert.equal(fetchHint.ok, false);
    assert.ok(String(fetchHint.error.message).includes("zalvryx.Web"));

    const reqHint = await kernel.execute("Code", { action: "execute", code: "require('fs');" });
    assert.equal(reqHint.ok, false);
    assert.ok(String(reqHint.error.message).includes("files.*"));

    // HUD icon detector: underscore-safe matching + docs/drive/slides/sheets/figma/canva/antigravity
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await gdocs_create({ title: 'T' })" }, isRemote: false }).icon, "docs");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await sh('echo editar documento')" }, isRemote: true }).icon, "docs");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await files.patch('src/app.mjs', 'a', 'b')" }, isRemote: true }).icon, "pencil");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await files.patch('informe.docx', 'a', 'b')" }, isRemote: true }).icon, "docs");
    assert.equal(detectHudForSubAction({ kind: "shortcut", action: "files.editLines", args: { path: "script.lua" }, isRemote: false }).icon, "pencil");
    assert.equal(detectHudForSubAction({ kind: "shortcut", action: "files.write", args: { path: "reporte.pdf" }, isRemote: true }).icon, "docs");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await gdrive_search({ q: 'a' })" }, isRemote: false }).icon, "drive");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await gslides_export({})" }, isRemote: false }).icon, "slides");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await gsheets_read({})" }, isRemote: false }).icon, "sheets");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await figma_use({})" }, isRemote: false }).icon, "figma");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await canva_edit_design({})" }, isRemote: false }).icon, "canva");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "return 1;" }, isRemote: false }).icon, "antigravity");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "return 1;" }, isRemote: true }).icon, "gemini_blue");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.mouse.position()" }, isRemote: true }).icon, "compass");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.see()" }, isRemote: true }).icon, "vision");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.viewImage('shot.png')" }, isRemote: true }).icon, "vision");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.game.click(500, 400)" }, isRemote: true }).icon, "game");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.game.sequence([])" }, isRemote: false }).icon, "game");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.mouse.move(100, 200)" }, isRemote: true }).icon, "terminal");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.sendKeys('^a')" }, isRemote: true }).icon, "terminal");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.scanRegions('minecraft_f3')" }, isRemote: true }).icon, "vision");
    assert.equal(detectHudForSubAction({ kind: "desktop", action: "mouse", args: { op: "click" }, isRemote: true }).icon, "terminal");
    assert.equal(detectHudForSubAction({ kind: "desktop", action: "mouse", args: { op: "click", mode: "game" }, isRemote: true }).icon, "game");
    assert.equal(detectHudForSubAction({ kind: "desktop", action: "keys", args: { op: "key_hold" }, isRemote: true }).icon, "terminal");
    assert.equal(detectHudForSubAction({ kind: "desktop", action: "keys", args: { op: "key_hold", mode: "game" }, isRemote: true }).icon, "game");
    assert.equal(detectHudForSubAction({ kind: "desktop", action: "scanRegions", args: {}, isRemote: true }).icon, "vision");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "const mode = 'fast'; return 'endgame';" }, isRemote: true }).icon, "gemini_blue");
    const sScan = await kernel.execute("Code", { action: "search", query: "scanRegions hudRead minecraft f3", include_dts: true });
    const sScanTxt = JSON.stringify(sScan.data);
    assert.ok(
      sScanTxt.includes("scanRegions") &&
      sScanTxt.includes("hudRead") &&
      sScanTxt.includes("clearAndType") &&
      sScanTxt.includes("scan360") &&
      sScanTxt.includes("place(") &&
      sScanTxt.includes("scanGrid(") &&
      sScanTxt.includes("turnDeg(") &&
      sScanTxt.includes("turnTo(")
    );

    // Structured sh() contract + UTF-8
    const shRes = await kernel.execute("Code", {
      action: "execute",
      code: 'return await sh("Write-Output \\"ok_café\\"");',
    });
    assert.equal(shRes.ok, true);
    const shData = shRes.data.result?.data || shRes.data.result;
    assert.equal(shData.exit_code, 0);
    assert.equal(shData.ok, true);
    assert.equal(typeof shData.duration_ms, "number");
    assert.equal(typeof shData.truncated, "boolean");
    assert.equal(typeof shData.cwd, "string");
    assert.equal(shData.timed_out, false);
    assert.ok(String(shData.stdout).includes("ok_café"));
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await desktop.pastePrompt({ text: 'hola' })" }, isRemote: true }).icon, "message");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "return 'planear pasos';" }, isRemote: false }).icon, "plan");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: 'await sh("Set-Location D:\\\\Cloud\\\\OneDrive\\\\proyecto; npm test")' }, isRemote: true }).icon, "terminal");
    assert.equal(detectHudForSubAction({ kind: "plugin", domain: "GoogleDrive", action: "list_files", isRemote: false }).icon, "drive");
  } finally {
    await kernel.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v9.6.1: files.{tree,outline,readSymbol,patch STALE_FILE/hint,multiPatch atomic,checkSyntax,undoLast} + mapLimit/retry/blender", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-v961-edit-"));
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const fileA = path.join(tmpDir, "alpha.mjs");
    const fileB = path.join(tmpDir, "beta.mjs");
    fs.writeFileSync(fileA, "\uFEFFimport fs from 'node:fs';\r\n\r\nexport function hello(name) {\r\n  return 'hi ' + name;\r\n}\r\n", "utf8");
    fs.writeFileSync(fileB, "export const val = 42;\n", "utf8");
    fs.mkdirSync(path.join(tmpDir, "node_modules"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, "node_modules", "skip.js"), "ignored");

    const r = await kernel.execute("Code", {
      action: "execute",
      code: `
        const tree = await files.tree(${JSON.stringify(tmpDir)}, { depth: 2, include_sizes: true });
        const rl = await files.readLines(${JSON.stringify(fileA)}, 1, 5);
        const outline = await files.outline(${JSON.stringify(fileA)});
        const sym = await files.readSymbol(${JSON.stringify(fileA)}, "hello", { context: 0 });
        const stale = await files.patch(${JSON.stringify(fileA)}, "hi ", "yo ", { expected_hash: "deadbeef0000" });
        const miss = await files.patch(${JSON.stringify(fileA)}, "return 'hi ' + missingVar;", "return 'x';");
        const okPatch = await files.patch(${JSON.stringify(fileA)}, "'hi ' + name", "'yo ' + name", { expected_hash: rl.hash_short, verify_syntax: true });
        const mpFail = await files.multiPatch([
          { path: ${JSON.stringify(fileB)}, old_text: "42", new_text: "99" },
          { path: ${JSON.stringify(fileA)}, old_text: "NO_EXISTE_XYZ", new_text: "boom" },
        ], { atomic: true });
        const afterRollback = await files.read(${JSON.stringify(fileB)});
        const syn = await files.checkSyntax([${JSON.stringify(fileA)}, ${JSON.stringify(fileB)}]);
        const undone = await files.undoLast(${JSON.stringify(fileA)});
        const gCount = await files.grep(${JSON.stringify(tmpDir)}, "export", { count_only: true });
        const mapped = await mapLimit([1, 2, 3, 4], 2, async (x) => x * 10);
        let tries = 0;
        const retried = await retry(async () => { tries++; if (tries < 2) throw new Error("blip"); return "ok"; }, { times: 3, delay_ms: 10 });
        const blSt = await blender.status();
        return { tree, rl, outline, sym, stale, miss, okPatch, mpFail, afterRollback, syn, undone, gCount, mapped, retried, tries, blOk: typeof blSt?.ok === "boolean" };
      `,
    });
    assert.equal(r.ok, true, JSON.stringify(r.error));
    const res = r.data.result;
    assert.equal(res.tree.ok, true);
    assert.ok(!res.tree.tree.includes("node_modules"));
    assert.equal(res.rl.eol, "CRLF");
    assert.equal(res.rl.bom, true);
    assert.equal(typeof res.rl.hash_short, "string");
    assert.equal(res.rl.hash_short.length, 12);
    assert.equal(res.outline.ok, true);
    assert.ok(res.outline.symbols.some((s) => s.name === "hello"));
    assert.equal(res.sym.ok, true);
    assert.ok(res.sym.content.includes("function hello"));
    assert.equal(res.stale.ok, false);
    assert.equal(res.stale.code, "STALE_FILE");
    assert.equal(res.miss.ok, false);
    assert.ok(Array.isArray(res.miss.closest_regions) && res.miss.closest_regions.length > 0);
    assert.equal(res.okPatch.ok, true);
    assert.equal(res.okPatch.eol, "CRLF");
    assert.equal(res.okPatch.bom, true);
    assert.equal(res.mpFail.ok, false);
    assert.equal(res.mpFail.rolled_back, true);
    assert.ok(String(res.afterRollback?.data?.content || res.afterRollback?.content || "").includes("42"));
    assert.equal(res.syn.ok, true);
    assert.equal(res.undone.ok, true);
    assert.equal(res.gCount.ok, true);
    assert.deepEqual(res.mapped, [10, 20, 30, 40]);
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await files.outline('src/app.mjs')" }, isRemote: false }).icon, "pencil");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await files.readSymbol('src/app.mjs', 'foo')" }, isRemote: true }).icon, "pencil");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await files.multiPatch([])" }, isRemote: true }).icon, "pencil");
    assert.equal(detectHudForToolCall({ name: "execute", args: { code: "await files.checkSyntax(['a.mjs'])" }, isRemote: false }).icon, "pencil");
    assert.equal(res.retried, "ok");
    assert.equal(res.tries, 2);
    assert.equal(res.blOk, true);
  } finally {
    await kernel.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
