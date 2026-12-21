import { PLUS_VERSION } from "../src/plus/plus-kernel.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPlusServer } from "../server.mjs";
import { saveSnippet } from "../src/plus/snippet-store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("MCP Tool Modes: compact default (4 tools: Search, Code, Terminal, Plus), cloudflare (2, >=90% smaller) and full (9)", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const defTools = kernel.listTools();
    assert.deepEqual(defTools.map((t) => t.name).sort(), ["execute", "search"]);

    const cloudflare = kernel.listTools({ mode: "cloudflare" });
    assert.deepEqual(cloudflare.map((t) => t.name), ["search", "execute"]);

    const compact = kernel.listTools({ mode: "compact" });
    assert.deepEqual(compact.map((t) => t.name), ["Search", "Code", "Terminal", "Plus"]);

    const full = kernel.listTools({ mode: "full" });
    assert.deepEqual(full.map((t) => t.name), [
      "Workspace", "Terminal", "System", "Web", "Code", "Blender", "Video", "RobloxStudio", "Guide",
    ]);

    const cfChars = JSON.stringify(cloudflare).length;
    const fullChars = JSON.stringify(full).length;
    const reduction = 1 - cfChars / fullChars;
    assert.ok(reduction >= 0.9, `Expected >=90% reduction, got ${(reduction * 100).toFixed(1)}%`);
    assert.ok(Math.ceil(cfChars / 4) <= 350, `Expected <=350 tokens, got ~${Math.ceil(cfChars / 4)}`);
  } finally {
    await kernel.shutdown();
  }
});

test("Guide, Workspace quick_read, Terminal and Web routing work cleanly", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const ov = await kernel.execute("Guide", { action: "overview" });
    assert.equal(ov.ok, true);
    assert.equal(ov.data.version, PLUS_VERSION);
    assert.equal(ov.data.domains.length, 9);

    const exPulse = await kernel.execute("Guide", { action: "explain", operation: "pulse_run" });
    assert.equal(exPulse.ok, true);
    assert.equal(exPulse.data.engine, "pulse-x");

    const la = await kernel.execute("Guide", { action: "list_actions", domain: "Blender" });
    assert.equal(la.ok, true);
    assert.ok(la.data.simple_actions.includes("quick_model"));

    const pkg = await kernel.execute("Workspace", { action: "quick_read", path: path.join(ROOT, "package.json") });
    assert.equal(pkg.ok, true);
    assert.ok(JSON.stringify(pkg.data).includes("zulvako"));

    const termDry = await kernel.execute("Terminal", { action: "run", command: "Write-Output 'ok'", dry_run: true });
    assert.equal(termDry.ok, true);
    assert.equal(termDry.data?.would_execute, "Shell.run_powershell");

    const dnsRes = await kernel.execute("Web", { operation: "dns_resolve", domain: "localhost" });
    assert.equal(dnsRes.ok, true);

    const tcpRes = await kernel.execute("Web", { action: "test_connection", host: "127.0.0.1", port: 65432, timeout_ms: 300 });
    assert.equal(tcpRes.ok, true);
    assert.equal(tcpRes.data.reachable, false);
  } finally {
    await kernel.shutdown();
  }
});

test("MCP Protocol v7.3: Resources, Resource Templates (jobs/snippets), Prompts, Logging & _mcp_images on error", async () => {
  const tmpSnippets = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-mcp-snip-"));
  const prevSnipDir = process.env.ZULVAKO_SNIPPETS_DIR;
  process.env.ZULVAKO_SNIPPETS_DIR = tmpSnippets;

  const { server, kernel } = await createPlusServer({ lazyRobloxBridge: true });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-mcp-client", version: PLUS_VERSION }, { capabilities: {} });

  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    // 1. Static Resources
    const resList = await client.listResources();
    const uris = resList.resources.map((r) => r.uri);
    for (const u of ["zulvako://plus/overview", "zulvako://pulse/windows", "zulvako://security/status", "zulvako://jobs/active", "zulvako://sessions/active"]) {
      assert.ok(uris.includes(u), `Missing resource ${u}`);
    }
    const ov = JSON.parse((await client.readResource({ uri: "zulvako://plus/overview" })).contents[0].text);
    assert.equal(ov.version, PLUS_VERSION);
    const sessRes = JSON.parse((await client.readResource({ uri: "zulvako://sessions/active" })).contents[0].text);
    assert.equal(sessRes.ok, true);
    assert.ok(Array.isArray(sessRes.sessions));

    const srCdp = await kernel.execute("search", { query: "chrome dom" });
    assert.ok(srCdp.data.dts.includes("declare const browser") || srCdp.data.dts.includes("cdp_dom"));
    const srState = await kernel.execute("search", { query: "session state" });
    assert.ok(srState.data.dts.includes("declare const state"));
    const sec = JSON.parse((await client.readResource({ uri: "zulvako://security/status" })).contents[0].text);
    assert.equal(sec.critical_guards_active, true);

    // 2. Resource Templates
    const tmplList = await client.listResourceTemplates();
    const tmplUris = tmplList.resourceTemplates.map((t) => t.uriTemplate);
    assert.ok(tmplUris.includes("zulvako://jobs/{id}"));
    assert.ok(tmplUris.includes("zulvako://snippets/{name}"));

    const jobInfo = kernel.jobManager.start(async ({ log }) => {
      log("milestone 1");
      return { done: true };
    }, { label: "mcp-tmpl-job" });
    await new Promise((r) => setTimeout(r, 30));

    const jobRes = JSON.parse((await client.readResource({ uri: `zulvako://jobs/${jobInfo.job_id}` })).contents[0].text);
    assert.equal(jobRes.job_id, jobInfo.job_id);
    assert.equal(jobRes.status, "completed");
    assert.ok(Array.isArray(jobRes.logs) && jobRes.logs.some((l) => l.includes("milestone 1")));

    await assert.rejects(() => client.readResource({ uri: "zulvako://jobs/job_nonexistent_999" }));

    saveSnippet({ name: "hello_v73", code: "return 42;", description: "Test snippet" });
    const snipRes = JSON.parse((await client.readResource({ uri: "zulvako://snippets/hello_v73" })).contents[0].text);
    assert.equal(snipRes.name, "hello_v73");
    assert.equal(snipRes.code, "return 42;");

    await assert.rejects(() => client.readResource({ uri: "zulvako://snippets/missing_snip_999" }));

    // 3. Prompts
    const prompts = (await client.listPrompts()).prompts.map((p) => p.name);
    for (const pn of ["audit_security", "create_editorial_video", "automate_desktop", "code_mode_workflow"]) {
      assert.ok(prompts.includes(pn), `Missing prompt ${pn}`);
    }
    const gotPrompt = await client.getPrompt({ name: "audit_security", arguments: { scope: "policy" } });
    assert.ok(gotPrompt.messages[0].content.text.includes("policy"));

    // 4. check-syntax.mjs passes cleanly
    execFileSync(process.execPath, [path.join(ROOT, "studio", "scripts", "check-syntax.mjs")], { stdio: "pipe" });
  } finally {
    await client.close();
    await server.close();
    await kernel.shutdown();
    if (prevSnipDir === undefined) delete process.env.ZULVAKO_SNIPPETS_DIR;
    else process.env.ZULVAKO_SNIPPETS_DIR = prevSnipDir;
    fs.rmSync(tmpSnippets, { recursive: true, force: true });
  }
});

test("MCP Vision: nested _mcp_images -> ImageContent, VM strip, desktop.see() ocr_text, security & limits", async () => {
  const { server, kernel } = await createPlusServer({ lazyRobloxBridge: true });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "vision-test-client", version: PLUS_VERSION });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_vision_test_"));
  const tinyJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
  const jpgPaths = [0, 1, 2, 3, 4].map((i) => {
    const p = path.join(tmpDir, `cap_${i}.jpg`);
    fs.writeFileSync(p, tinyJpg);
    return p;
  });
  const bigJpg = path.join(tmpDir, "big.jpg");
  fs.writeFileSync(bigJpg, Buffer.alloc(4 * 1024 * 1024 + 128, 0xaa));
  const outsidePath = path.join(ROOT, "package.json");
  const missingPath = path.join(tmpDir, "does_not_exist.jpg");

  const origExecute = kernel.execute.bind(kernel);
  kernel.execute = async (domain, params, ctx) => {
    if (domain === "Workspace" && params?.action === "pulse_see") {
      const what = params?.args?.what;
      if (what === "windows") return { ok: true, success: true, data: { windows: [{ title: "Roblox" }] } };
      if (what === "capture") {
        return {
          ok: true,
          success: true,
          data: {
            ok: true,
            width: 1280,
            height: 720,
            mime_type: "image/jpeg",
            path: jpgPaths[0],
            _mcp_images: [{ path: jpgPaths[0], mimeType: "image/jpeg" }],
          },
        };
      }
      if (what === "ocr") {
        assert.equal(params.args.include_text, true, "desktop.see() must request include_text: true");
        return { ok: true, success: true, data: { ok: true, text: "Construye un Barco Para El Tesoro" } };
      }
    }
    return origExecute(domain, params, ctx);
  };

  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    // 1. Nested capture._mcp_images emitted as ImageContent & ocr_text populated & stripped inside VM
    const seeCall = await client.callTool({
      name: "execute",
      arguments: { code: "const s = await desktop.see(); return { hasImgInVm: Boolean(s.capture && s.capture._mcp_images), ocr_text: s.ocr_text, capOk: s.capture && s.capture.ok, w: s.capture && s.capture.width };" },
    });
    assert.equal(seeCall.isError, false);
    const seeJson = JSON.parse(seeCall.content[0].text);
    assert.equal(seeJson.data.result.hasImgInVm, false, "_mcp_images must be stripped before entering VM");
    assert.equal(seeJson.data.result.ocr_text, "Construye un Barco Para El Tesoro");
    assert.equal(seeJson.data.result.capOk, true);
    assert.equal(seeJson.data.result.w, 1280);
    assert.equal(seeJson.data._mcp_images, undefined, "_mcp_images removed from root JSON");
    const imgBlocks = seeCall.content.filter((c) => c.type === "image");
    assert.equal(imgBlocks.length, 1);
    assert.equal(imgBlocks[0].mimeType, "image/jpeg");
    assert.equal(imgBlocks[0].data, tinyJpg.toString("base64"));

    // 2. Error after capture still emits image block
    const errCall = await client.callTool({
      name: "execute",
      arguments: { code: "await desktop.see(); throw new Error('BOOM_AFTER_CAPTURE');" },
    });
    assert.equal(errCall.isError, true);
    const errImgs = errCall.content.filter((c) => c.type === "image");
    assert.equal(errImgs.length, 1);
    assert.equal(errImgs[0].mimeType, "image/jpeg");

    // 3. Deduplication + max cap (4) inside execute
    const capCall = await client.callTool({
      name: "execute",
      arguments: {
        code: `return { nested: { _mcp_images: [
          { path: ${JSON.stringify(jpgPaths[0])}, mimeType: "image/jpeg" },
          { path: ${JSON.stringify(jpgPaths[0])}, mimeType: "image/jpeg" },
          { path: ${JSON.stringify(jpgPaths[1])}, mimeType: "image/jpeg" },
          { path: ${JSON.stringify(jpgPaths[2])}, mimeType: "image/jpeg" },
          { path: ${JSON.stringify(jpgPaths[3])}, mimeType: "image/jpeg" },
          { path: ${JSON.stringify(jpgPaths[4])}, mimeType: "image/jpeg" }
        ] } };`,
      },
    });
    assert.equal(capCall.isError, false);
    assert.equal(capCall.content.filter((c) => c.type === "image").length, 4);

    // 4. Security: path outside temp, traversal, missing, oversized degrade cleanly with warnings
    const secCall = await client.callTool({
      name: "execute",
      arguments: {
        code: `return { _mcp_images: [
          { path: ${JSON.stringify(outsidePath)}, mimeType: "image/png" },
          { path: ${JSON.stringify(path.join(tmpDir, "..", "..", "secret.png"))}, mimeType: "image/png" },
          { path: ${JSON.stringify(missingPath)}, mimeType: "image/jpeg" },
          { path: ${JSON.stringify(bigJpg)}, mimeType: "image/jpeg" }
        ] };`,
      },
    });
    assert.equal(secCall.isError, false);
    assert.equal(secCall.content.filter((c) => c.type === "image").length, 0);
    const secJson = JSON.parse(secCall.content[0].text);
    assert.ok(Array.isArray(secJson.image_warnings) && secJson.image_warnings.length >= 3);

    // 5. desktop.viewImage() lets agent re-open and inspect saved screenshots
    const viewCall = await client.callTool({
      name: "execute",
      arguments: { code: `return await desktop.viewImage(${JSON.stringify(jpgPaths[0])});` },
    });
    assert.equal(viewCall.isError, false);
    const viewImgs = viewCall.content.filter((c) => c.type === "image");
    assert.equal(viewImgs.length, 1);
    assert.equal(viewImgs[0].mimeType, "image/jpeg");
    assert.equal(viewImgs[0].data, tinyJpg.toString("base64"));
  } finally {
    kernel.execute = origExecute;
    await client.close();
    await server.close();
    await kernel.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
