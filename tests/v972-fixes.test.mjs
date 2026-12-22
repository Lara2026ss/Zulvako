import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { assessCriticalShellCommand } from "../host/src/security/guards.mjs";
import { redactData } from "../host/src/security/redactor.mjs";
import { applyTailGrep } from "../host/src/domains/shell-session.mjs";
import { patchFileText, removeTempDir } from "../src/plus/file-edit-helpers.mjs";
import { filesReadBatch, workspaceBootstrap } from "../src/plus/workspace-bootstrap.mjs";
import { buildYtDlpDownloadArgs, buildYtDlpInfoArgs, videoInfo } from "../src/plus/media-downloader.mjs";
import { PlusKernel } from "../src/plus/plus-kernel.mjs";
import { searchCatalogDts } from "../src/plus/dts-generator.mjs";
import { runCodeMode } from "../src/plus/code-mode.mjs";
import { RemoteGateway } from "../src/remote/remote-gateway.mjs";

test("v9.7.2: PowerShell -ec IEX blocked even in dry_run, node -e allowed", async () => {
  const b64 = Buffer.from("IEX", "utf16le").toString("base64");
  const res = assessCriticalShellCommand("powershell -ec " + b64);
  assert.equal(res.isCritical, true);
  assert.equal(res.rule, "encoded_dangerous_command");

  const nodeRes = assessCriticalShellCommand('node -e "require(\'fs\').mkdirSync(\'tmp\', { recursive: true })"', 0, { isExecFile: true, bin: "node" });
  assert.equal(nodeRes.isCritical, false);

  const kernel = new PlusKernel();
  await kernel.init({ lazyRobloxBridge: true });
  try {
    const dry = await kernel.execute("Terminal", { action: "run", command: "powershell -ec " + b64, dry_run: true });
    assert.equal(dry.ok, false);
    assert.ok(["CRITICAL_RISK_SHELL_BLOCKED", "HUMAN_VERIFICATION_REQUIRED"].includes(dry.data?.code || dry.error?.code));
    assert.ok(Boolean(dry.data?.requires_user_confirmation || dry.error?.requires_user_confirmation || dry.data?.requires_human_verification || (dry.error?.code === "HUMAN_VERIFICATION_REQUIRED")));
  } finally {
    await kernel.shutdown?.();
  }
});

test("v9.7.2: redactor preserves generic session object and redacts real secrets", () => {
  const out = redactData({
    session: { id: "abc", active: true, cwd: "." },
    session_token: "super-secret-token-123",
    session_secret: "shh-secret-456",
    note: "Bearer eyJhbGciOiJIUzI1NiJ9.abcdef123456.xyz",
  });
  assert.deepEqual(out.session, { id: "abc", active: true, cwd: "." });
  assert.equal(out.session_token, "[REDACTED_BY_ZULVAKO_SECURITY]");
  assert.equal(out.session_secret, "[REDACTED_BY_ZULVAKO_SECURITY]");
  assert.ok(!out.note.includes("eyJhbGciOi"));
});

test("v9.7.2: files.removeTempDir restricts strictly to os.tmpdir()/zulvako_*", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_unit_"));
  fs.writeFileSync(path.join(tmpDir, "a.txt"), "ok", "utf8");
  const okRes = removeTempDir(tmpDir);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.removed, true);
  assert.equal(fs.existsSync(tmpDir), false);

  const rootRes = removeTempDir(os.tmpdir());
  assert.equal(rootRes.ok, false);
  assert.equal(rootRes.code, "SECURITY_VIOLATION");

  const badPrefix = removeTempDir(path.join(os.tmpdir(), "other_dir_123"));
  assert.equal(badPrefix.ok, false);
  assert.equal(badPrefix.code, "SECURITY_VIOLATION");

  const outside = removeTempDir(path.resolve("."));
  assert.equal(outside.ok, false);
  assert.equal(outside.code, "SECURITY_VIOLATION");
});

test("v9.7.2: applyTailGrep returns exact N lines without trailing empty line", () => {
  const raw = "L1\nL2\nL3\nL4\nL5\n";
  const tailed = applyTailGrep(raw, { tail: 3 });
  assert.equal(tailed, "L3\nL4\nL5");
});

test("v9.7.2: files.readBatch supports start/end, patch dry_run returns diff, bootstrap exposes truncated", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_files_"));
  try {
    const f = path.join(tmpDir, "sample.txt");
    fs.writeFileSync(f, "line1\nline2\nline3\nline4\nline5\n", "utf8");
    const rb = await filesReadBatch([{ path: f, start: 2, end: 4 }]);
    assert.equal(rb.ok, true);
    assert.equal(rb.files[0].start_line, 2);
    assert.equal(rb.files[0].end_line, 4);
    assert.equal(rb.files[0].content, "line2\nline3\nline4");

    const pr = patchFileText({ path: f, old_text: "line3", new_text: "LINE3", dry_run: true });
    assert.equal(pr.ok, true);
    assert.equal(pr.dry_run, true);
    assert.ok(typeof pr.diff === "string" && pr.diff.includes("LINE3"));

    const wb = await workspaceBootstrap(".", { depth: 1, include_rules: false, include_skills: false });
    assert.equal(wb.ok, true);
    assert.equal(typeof wb.truncated, "boolean");
  } finally {
    removeTempDir(tmpDir);
  }
});

test("v9.7.2: docs.* (csv/pdf/xlsx/docx), jobs.logs post-completed & roblox.status via Code Mode", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_docs_"));
  const kernel = new PlusKernel();
  await kernel.init({ lazyRobloxBridge: true });
  try {
    const csvPath = path.join(tmpDir, "t.csv");
    const pdfPath = path.join(tmpDir, "t.pdf");
    const xlsxPath = path.join(tmpDir, "t.xlsx");
    const docxPath = path.join(tmpDir, "t.docx");
    const res = await runCodeMode(kernel, {
      code: `
        const cW = await docs.csv(${JSON.stringify(csvPath)}, [["a","b"],["1","2"]]);
        const cR = await docs.csv(${JSON.stringify(csvPath)}, "read");
        const pW = await docs.pdfCreate(${JSON.stringify(pdfPath)}, { title: "Demo", text: "Hello PDF" });
        const pR = await docs.pdfRead(${JSON.stringify(pdfPath)});
        const xW = await docs.excelWrite(${JSON.stringify(xlsxPath)}, [["k","v"],["x","1"]]);
        const xR = await docs.excelRead(${JSON.stringify(xlsxPath)});
        const wW = await docs.wordCreate(${JSON.stringify(docxPath)}, { title: "Doc", paragraphs: ["Hola"] });
        const wR = await docs.wordRead(${JSON.stringify(docxPath)});
        const rb = await roblox.status();
        const job = await sh.bg("Write-Output 'JOB_LOG_OK'");
        let st = null;
        for (let i = 0; i < 20; i++) {
          await sleep(150);
          st = await jobs.status(job.job_id);
          if (st.status === "completed" || st.status === "failed") break;
        }
        const jLogs = await jobs.logs(job.job_id, { tail: 5 });
        return {
          cW: cW.ok, cR: cR.ok, pW: pW.ok, pR: pR.ok,
          xW: xW.ok, xR: xR.ok, wW: wW.ok, wR: wR.ok,
          rbOk: rb.ok, rbConn: rb.connected,
          jStatus: st?.status,
          jLogsOk: jLogs.ok && (jLogs.logs || []).some(l => l.includes("JOB_LOG_OK")),
        };
      `
    });
    assert.equal(res.ok, true);
    const r = res.data.result;
    assert.equal(r.cW, true);
    assert.equal(r.cR, true);
    assert.equal(r.pW, true);
    assert.equal(r.pR, true);
    assert.equal(r.xW, true);
    assert.equal(r.xR, true);
    assert.equal(r.wW, true);
    assert.equal(r.wR, true);
    assert.equal(r.rbOk, true);
    assert.equal(typeof r.rbConn, "boolean");
    assert.equal(r.jStatus, "completed");
    assert.equal(r.jLogsOk, true);
  } finally {
    await kernel.shutdown?.();
    removeTempDir(tmpDir);
  }
});

test("v9.7.2: search() has no double-prefix example and dts_truncated: false on 7 standard queries", async () => {
  const kernel = new PlusKernel();
  await kernel.init({ lazyRobloxBridge: true });
  try {
    const queries = [
      "ocr boxes",
      "descargar video youtube",
      "workspace bootstrap",
      "powershell sesion",
      "blender image 3d",
      "editar codigo lineas",
      "crear documento pdf excel",
    ];
    for (const q of queries) {
      const r = searchCatalogDts(kernel, q);
      assert.equal(r.dts_truncated, false, `Expected dts_truncated: false for query: ${q}`);
      if (q === "blender image 3d") {
        assert.ok(!JSON.stringify(r.matches).includes('Blender["Blender.import_model"]'));
        assert.ok(!String(r.dts).includes('Blender["Blender.import_model"]'));
      }
    }
  } finally {
    await kernel.shutdown?.();
  }
});

test("v9.7.2: media-downloader validates cookies_from_browser whitelist & bot-check hint", async () => {
  const args = buildYtDlpInfoArgs("https://www.youtube.com/watch?v=dQw4w9WgXcQ", { cookies_from_browser: "edge" });
  assert.ok(args.includes("--cookies-from-browser"));
  assert.ok(args.includes("edge"));

  assert.throws(
    () => buildYtDlpDownloadArgs("https://www.youtube.com/watch?v=dQw4w9WgXcQ", { cookies_from_browser: "safari" }),
    /cookies_from_browser/i
  );

  await assert.rejects(
    () => videoInfo("https://www.youtube.com/watch?v=dQw4w9WgXcQ", {
      _ytdlpInvocation: { exe: "yt-dlp", prefixArgs: [], method: "mock" },
      _runProcess: async () => ({ code: 1, stdout: "", stderr: "ERROR: Sign in to confirm you're not a bot" }),
    }),
    /cookies_from_browser/i
  );
});

test("v9.7.2: Streamable HTTP auto-persists state by Mcp-Session-Id and clears on DELETE /mcp", async () => {
  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_v972_gw_"));
  const gw = new RemoteGateway({
    port: 0,
    vaultDir: tmpVault,
    remotePolicy: "balanced",
  });
  const info = await gw.start();
  const base = `http://127.0.0.1:${info.port}`;
  try {
    const reg = gw.store.registerClient({ client_name: "v972-state-test", redirect_uris: ["https://example.com/cb"] });
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const authUrl = new URL(`${base}/authorize`);
    authUrl.searchParams.set("client_id", reg.client_id);
    authUrl.searchParams.set("redirect_uri", "https://example.com/cb");
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");
    authUrl.searchParams.set("state", "st972");
    authUrl.searchParams.set("resource", `${base}/mcp`);
    const getAuth = await fetch(authUrl);
    const csrfMatch = (await getAuth.text()).match(/name="csrf_token"\s+value="([^"]+)"/);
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
        state: "st972",
        resource: `${base}/mcp`,
        pin: info.pin,
      }),
    });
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
    const tok = await tokRes.json();
    const hdrs = (sid) => ({
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${tok.access_token}`,
      ...(sid ? { "Mcp-Session-Id": sid } : {}),
    });
    const parseSseOrJson = async (resp) => {
      const txt = await resp.text();
      if (txt.includes("data:")) {
        const line = txt.split(/\r?\n/).find((l) => l.startsWith("data:"));
        return JSON.parse(line.slice(5).trim());
      }
      return JSON.parse(txt);
    };

    const initRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: hdrs(),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "v972-test", version: "1.0" } },
      }),
    });
    const sid = initRes.headers.get("mcp-session-id");
    assert.ok(sid);

    const setRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: hdrs(sid),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "execute", arguments: { code: 'await state.set("persist_key", { ok: 972 }); return true;' } },
      }),
    });
    assert.equal(setRes.status, 200);

    const getRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: hdrs(sid),
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "execute", arguments: { code: 'return await state.get("persist_key", null);' } },
      }),
    });
    const getBody = await parseSseOrJson(getRes);
    const parsedInner = JSON.parse(getBody.result.content[0].text);
    assert.deepEqual(parsedInner.data.result, { ok: 972 });

    const delRes = await fetch(`${base}/mcp`, { method: "DELETE", headers: hdrs(sid) });
    assert.equal(delRes.status, 200);
    assert.equal(gw.kernel?.sessionStore?.keys(sid)?.length || 0, 0);
  } finally {
    await gw.stop();
    removeTempDir(tmpVault);
  }
});
