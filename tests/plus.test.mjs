import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createPlusServer } from "../server.mjs";
import { PULSE_X_URL } from "../src/plus/pulse-x-domain.mjs";
import { VIDEO_STYLES, resolveVideoStyle } from "../src/plus/video-styles.mjs";
import { compileTimelineProject } from "../src/plus/video-director.mjs";
import { execBinary } from "../studio/src/media/ffmpeg-utils.mjs";
import { assessCriticalShellCommand } from "../host/src/security/guards.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Zalvryx Plus v7.1 exposes pure Cloudflare Code Mode (2 tools, >90% smaller, <=350 tokens) by default, plus compact (4) and full (9) opt-in", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const cloudflare = kernel.listTools();
    assert.deepEqual(cloudflare.map((t) => t.name), ["search", "execute"]);

    const compact = kernel.listTools({ mode: "compact" });
    assert.deepEqual(compact.map((t) => t.name), ["Workspace", "Code", "Video", "Guide"]);

    const full = kernel.listTools({ mode: "full" });
    assert.deepEqual(full.map((t) => t.name), [
      "Workspace",
      "Terminal",
      "System",
      "Web",
      "Code",
      "Blender",
      "Video",
      "RobloxStudio",
      "Guide",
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

test("Guide overview, list_actions, search, recipes, and doctor work", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const ov = await kernel.execute("Guide", { action: "overview" });
    assert.equal(ov.ok, true);
    assert.equal(ov.data.version, "7.2.0");
    assert.equal(ov.data.domains.length, 9);

    const exPulse = await kernel.execute("Guide", { action: "explain", operation: "pulse_run" });
    assert.equal(exPulse.ok, true);
    assert.equal(exPulse.data.engine, "pulse-x");

    const exVideo = await kernel.execute("Guide", { action: "explain", operation: "video_run" });
    assert.equal(exVideo.ok, true);
    assert.equal(exVideo.data.domain, "Video");

    const la = await kernel.execute("Guide", { action: "list_actions", domain: "Blender" });
    assert.equal(la.ok, true);
    assert.ok(la.data.simple_actions.includes("quick_model"));
    assert.ok(la.data.all_actions.includes("Blender.create_primitive"));

    const sr = await kernel.execute("Guide", { action: "search", query: "quick_" });
    assert.equal(sr.ok, true);
    assert.ok(sr.data.count >= 9);

    const rec = await kernel.execute("Guide", { action: "recipes" });
    assert.equal(rec.ok, true);
    assert.ok(rec.data.recipes.blender_product_render);
    assert.ok(rec.data.recipes.pulse_x_burst_skydive);
    assert.ok(rec.data.recipes.video_editorial_director);
    assert.ok(rec.data.recipes.code_mode_progressive_v7);
  } finally {
    await kernel.shutdown();
  }
});

test("Workspace quick_read reads package.json cleanly", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const res = await kernel.execute("Workspace", {
      action: "quick_read",
      path: path.join(ROOT, "package.json"),
    });
    assert.equal(res.ok, true);
    assert.ok(res.data?.content?.includes('"zalvryx-plus"') || JSON.stringify(res.data).includes("zalvryx-plus"));
  } finally {
    await kernel.shutdown();
  }
});

test("Terminal run and git_inspect work with action & operation aliases", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const res = await kernel.execute("Terminal", {
      action: "run",
      command: "Write-Output 'zalvryx-plus-ok'",
      dry_run: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.data?.would_execute, "Shell.run_powershell");

    const gitRes = await kernel.execute("Terminal", {
      action: "detect_toolchains",
    });
    assert.equal(gitRes.ok, true);
  } finally {
    await kernel.shutdown();
  }
});

test("Web routes orbit_* and network actions cleanly", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const dnsRes = await kernel.execute("Web", {
      operation: "dns_resolve",
      domain: "localhost",
    });
    assert.equal(dnsRes.ok, true);

    const connRes = await kernel.execute("Web", {
      action: "test_connection",
      host: "127.0.0.1",
      port: 65432,
      timeout_ms: 400,
    });
    assert.equal(connRes.ok, true);
    assert.equal(connRes.data.type, "tcp");
    assert.equal(connRes.data.reachable, false);
  } finally {
    await kernel.shutdown();
  }
});

test("Code Mode execute and batch compose multiple Zalvryx domains in 1 call", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const execRes = await kernel.execute("Code", {
      action: "execute",
      code: `
        const pkg = await zalvryx.Workspace.quick_read({ path: ${JSON.stringify(path.join(ROOT, "package.json"))} });
        const ov = await zalvryx.Guide.overview();
        console.log("domains:", ov.data.domains.length);
        return { hasPkg: pkg.ok, domainsCount: ov.data.domains.length };
      `,
    });
    assert.equal(execRes.ok, true);
    assert.equal(execRes.data.result.hasPkg, true);
    assert.equal(execRes.data.result.domainsCount, 9);
    assert.ok(execRes.data.logs[0].includes("domains: 9"));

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
  } finally {
    await kernel.shutdown();
  }
});

test("Workspace integrates unified 4-action Pulse X, Orbit, and LinkedIn", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const stRes = await kernel.execute("Workspace", { action: "pulse_service", mode: "status", auto_start: true });
    assert.equal(stRes.ok, true);
    assert.equal(stRes.data.engine, "pulse-x");
    assert.equal(stRes.data.service_running, true);
    assert.equal(stRes.data.service.engine, "pulse-x-skydive");
    assert.equal(stRes.data.service.version, "7.0.0");
    assert.equal(stRes.data.service.headless_default, true);

    const winRes = await kernel.execute("Workspace", { action: "pulse_see", what: "windows" });
    assert.equal(winRes.ok, true);
    assert.ok(Array.isArray(winRes.data.windows));

    const runRes = await kernel.execute("Workspace", {
      action: "pulse_run",
      code: `
        const w = await desktop.windows();
        session.pulseChecks = (session.pulseChecks || 0) + 1;
        return { count: w.windows.length, checks: session.pulseChecks };
      `,
    });
    assert.equal(runRes.ok, true);
    assert.equal(runRes.data.engine, "pulse-x");
    assert.ok(runRes.data.result.count >= 0);
    assert.equal(runRes.data.result.checks, 1);

    const capRes = await kernel.execute("Workspace", {
      action: "pulse_see",
      what: "capture",
      x: 100,
      y: 100,
      width: 320,
      height: 180,
    });
    assert.equal(capRes.ok, true);
    assert.ok(Array.isArray(capRes.data._mcp_images));
    assert.equal(capRes.data._mcp_images[0].mimeType, "image/png");

    // Verify silent backward-compatible alias
    const legacyRes = await kernel.execute("Workspace", { action: "desktop_service", mode: "status" });
    assert.equal(legacyRes.ok, true);
    assert.equal(legacyRes.data.engine, "pulse-x");

    const orbitRes = await kernel.execute("Workspace", { action: "orbit_status" });
    assert.equal(orbitRes.ok, true);

    const liRes = await kernel.execute("Workspace", { action: "linkedin_session_status" });
    assert.equal(liRes.ok, true);
  } finally {
    await kernel.shutdown();
  }
});

test("Video renders vector assets (~3ms) and executes video_run motion scene", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const vecRes = await kernel.execute("Video", {
      action: "render_vector",
      kind: "icon",
      icon: "bolt",
      label: "PULSE X",
      accent: "#38BDF8",
    });
    assert.equal(vecRes.ok, true);
    assert.ok(vecRes.data.bytes > 1000);
    assert.ok(vecRes.data.render_ms < 500);

    const runRes = await kernel.execute("Video", {
      action: "video_run",
      code: `
        const card = video.card({ eyebrow: "ACT 2", title: "Human Motion", subtitle: "Fast SVG + 60fps", icon: "spark", theme: "afterimage_crimson" });
        const scene = await video.composeScene({
          width: 640,
          height: 360,
          fps: 30,
          duration_sec: 1.2,
          bg: "#0B0F1A",
          layers: [
            { path: card.path, width: 520, anim: "pop_spring", start_sec: 0.1, end_sec: 1.1, x: "(W-w)/2", y: "(H-h)/2" }
          ]
        });
        return { cardMs: card.render_ms, sceneOk: scene.ok, layers: scene.layers_rendered, out: scene.output_path };
      `,
    });
    assert.equal(runRes.ok, true);
    assert.equal(runRes.data.result.sceneOk, true);
    assert.equal(runRes.data.result.layers, 1);
  } finally {
    await kernel.shutdown();
  }
});

test("Code Mode v7.0: VM realm barrier blocks escapes, CPU loops, and async hangs; .d.ts & snippets work", async () => {
  const tmpSnippets = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-snip-"));
  process.env.ZALVRYX_SNIPPETS_DIR = tmpSnippets;
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    // 1. Synchronous CPU infinite loop
    const cpuRes = await kernel.execute("Code", {
      action: "execute",
      timeout_ms: 400,
      code: "while (true) {}",
    });
    assert.equal(cpuRes.ok, false);
    assert.equal(cpuRes.error.code, "VM_CPU_TIMEOUT");

    // 2. Host object prototype-chain escape attempt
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

    // 3. Async wall-clock watchdog hang
    const hangRes = await kernel.execute("Code", {
      action: "execute",
      timeout_ms: 350,
      code: "await new Promise(() => {});",
    });
    assert.equal(hangRes.ok, false);
    assert.equal(hangRes.error.code, "ASYNC_TIMEOUT");

    // 4. Secret redaction + output shaping truncation
    const redRes = await kernel.execute("Code", {
      action: "execute",
      max_output_chars: 600,
      code: `
        console.log("token=sk-testsecretkey1234567890abcd");
        return { big: "x".repeat(1200) };
      `,
    });
    assert.equal(redRes.ok, true);
    assert.equal(redRes.data.result._truncated, true);
    assert.ok(!redRes.data.logs[0].includes("sk-testsecretkey1234567890abcd"));

    // 5. Granular .d.ts search & describe
    const sr = await kernel.execute("Code", { action: "search", query: "pulse_" });
    assert.equal(sr.ok, true);
    assert.ok(sr.data.dts.includes("pulse_run"));

    const desc = await kernel.execute("Code", {
      action: "describe",
      target: ["Workspace.pulse_run", "Terminal.run"],
      max_chars: 3000,
    });
    assert.equal(desc.ok, true);
    assert.ok(desc.data.dts.includes("declare namespace zalvryx.Workspace"));
    assert.ok(desc.data.dts.includes("declare namespace zalvryx.Terminal"));

    // 6. max_calls limit + didYouMean / line-numbered error
    const maxRes = await kernel.execute("Code", {
      action: "execute",
      max_calls: 2,
      code: `
        await zalvryx.Guide.overview();
        await zalvryx.Guide.recipes();
        await zalvryx.Guide.overview();
      `,
    });
    assert.equal(maxRes.ok, false);
    assert.match(maxRes.error.message, /CALL_BUDGET_EXCEEDED|se superó el límite/i);

    const typoRes = await kernel.execute("Code", {
      action: "execute",
      code: `const x = await zalvryx.Code.exectue({}); if (!x.ok) throw new Error(x.error.message);`,
    });
    assert.equal(typoRes.ok, false);
    assert.ok(Number.isFinite(typoRes.error.line) || /exectue|execute/i.test(typoRes.error.message));

    // 7. Snippets save/list/run/delete
    const sv = await kernel.execute("Code", {
      action: "snippet",
      op: "save",
      name: "check_domains",
      code: "const ov = await zalvryx.Guide.overview(); return ov.data.domains.length;",
    });
    assert.equal(sv.ok, true);

    const ls = await kernel.execute("Code", { action: "snippet", op: "list" });
    assert.equal(ls.ok, true);
    assert.ok(ls.data.snippets.some((s) => s.name === "check_domains"));

    const rn = await kernel.execute("Code", { action: "snippet", op: "run", name: "check_domains" });
    assert.equal(rn.ok, true);
    assert.equal(rn.data.result, 9);

    const dl = await kernel.execute("Code", { action: "snippet", op: "delete", name: "check_domains" });
    assert.equal(dl.ok, true);

    // 8. _runWithSecurity gates spoofed approval args across all pillars/domains
    const securityTargets = [
      ["Code", { action: "search", query: "pulse", bypass_auth: true }],
      ["Workspace", { action: "pulse_see", what: "windows", bypass_auth: true }],
      ["Video", { action: "render_vector", kind: "icon", icon: "bolt", bypass_auth: true }],
      ["Blender", { action: "quick_scene", bypass_auth: true }],
      ["RobloxStudio", { action: "Studio.get_status", bypass_auth: true }],
      ["Web", { action: "test_connection", host: "127.0.0.1", port: 65432, bypass_auth: true }],
    ];
    for (const [dom, args] of securityTargets) {
      const gated = await kernel.execute(dom, args);
      assert.equal(gated.ok, false, `Expected _runWithSecurity to reject spoof arg in ${dom}`);
      assert.match(JSON.stringify(gated.error), /ANTI_SPOOFING|SECURITY_VIOLATION|bypass_auth/i);
    }
  } finally {
    delete process.env.ZALVRYX_SNIPPETS_DIR;
    fs.rmSync(tmpSnippets, { recursive: true, force: true });
    await kernel.shutdown();
  }
});

test("Pulse X v7.0: local HTTP hardening (401/403) and burst short-circuit contract (hud: false)", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const st = await kernel.execute("Workspace", { action: "pulse_service", mode: "status", auto_start: true });
    assert.equal(st.ok, true);
    assert.equal(st.data.service_running, true);

    // 1. Missing X-Pulse-Token -> 401
    const unauth = await fetch(`${PULSE_X_URL}/health`, { method: "GET" });
    assert.equal(unauth.status, 401);

    // 2. External Origin header -> 403 (even on /health)
    const evilOrigin = await fetch(`${PULSE_X_URL}/health`, {
      method: "GET",
      headers: { Origin: "https://evil.test" },
    });
    assert.equal(evilOrigin.status, 403);

    // 3. Burst pipeline short-circuit + latencies_ms + live_summary with hud: false
    const burst = await kernel.execute("Workspace", {
      action: "pulse_run",
      hud: false,
      task_label: "Validar short-circuit",
      steps: [
        { verb: "attach", window_title: "__ZALVRYX_NON_EXISTENT_WINDOW_9999__", label: "Buscar inexistente" },
        { verb: "read", label: "No debe ejecutarse" },
      ],
    });
    assert.equal(burst.ok, false);
    assert.ok(Array.isArray(burst.data.results) && burst.data.results.length === 1, "Expected short-circuit after step 1");
    assert.ok(burst.data.failed_step, "Expected failed_step metadata on short-circuit");
    assert.ok(burst.data.latencies_ms && Number.isFinite(burst.data.latencies_ms.total));
    assert.ok(typeof burst.data.live_summary === "string" && burst.data.live_summary.length > 0);
  } finally {
    await kernel.shutdown();
  }
});

test("Video Engine v7.0: execBinary cwd/env, 5 editorial presets, TimelineProjectV7 markers/SRT/Auto-Foley & staging cleanup", async () => {
  // 1. execBinary respects options.cwd and options.env
  const tmpCwd = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-cwd-"));
  try {
    const res = await execBinary(
      process.execPath,
      ["-e", "console.log(JSON.stringify({ cwd: process.cwd(), flag: process.env.ZLV_TEST_ENV }))"],
      10_000,
      { cwd: tmpCwd, env: { ...process.env, ZLV_TEST_ENV: "v7_ok" } }
    );
    assert.equal(res.ok, true);
    const parsed = JSON.parse(res.stdout.trim());
    assert.equal(path.resolve(parsed.cwd), path.resolve(tmpCwd));
    assert.equal(parsed.flag, "v7_ok");
  } finally {
    fs.rmSync(tmpCwd, { recursive: true, force: true });
  }

  // 2. All 5 editorial presets exist with distinct identities
  const expectedStyles = [
    "editorial-explainer",
    "kinetic-short",
    "dev-screencast-pro",
    "documentary-clean",
    "product-showcase",
  ];
  for (const id of expectedStyles) {
    assert.ok(VIDEO_STYLES[id], `Missing style preset: ${id}`);
    const resolved = resolveVideoStyle(id);
    assert.equal(resolved.id, id);
    assert.ok(resolved.palette?.bg && resolved.palette?.accent);
    assert.ok(resolved.spring?.damping && resolved.spring?.stiffness);
  }
  assert.equal(VIDEO_STYLES["kinetic-short"].resolution.height, 1920);
  assert.equal(VIDEO_STYLES["editorial-explainer"].palette.bg, "#0B132B");

  // 3. TimelineProjectV7 compilation: at_marker + SRT + Auto-Foley mapping + staging cleanup
  const srtSample = `1
00:00:00,000 --> 00:00:01,500
Hola mundo editorial

2
00:00:02,250 --> 00:00:04,000
Cambio de escena clave
`;
  const compiled = compileTimelineProject(
    {
      style: "editorial-explainer",
      preview: true,
      markers: { hook: 0.4, punch: 1.8 },
      srt: srtSample,
      audio: { auto_foley: true },
      scenes: [
        {
          duration_sec: 3,
          elements: [
            { kind: "chapter", at_marker: "hook", sfx: "whoosh", props: { title: "Intro" } },
            {
              kind: "svg",
              at_marker: "punch",
              sfx: "stamp",
              props: { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#FACC15"/></svg>' },
            },
          ],
        },
        {
          duration_sec: 2,
          elements: [
            { kind: "callout", at_marker: "srt_2", sfx: "chime_resolve", props: { text: "Sync SRT" } },
          ],
        },
      ],
    },
    { stageMedia: true }
  );

  try {
    assert.equal(compiled.width, 1280);
    assert.equal(compiled.height, 720);
    assert.equal(compiled.fps, 24);
    assert.equal(compiled.totalDurSec, 5);
    assert.equal(compiled.compiledScenes[0].elements[0].at_sec, 0.4);
    assert.equal(compiled.compiledScenes[0].elements[1].at_sec, 1.8);
    assert.equal(compiled.compiledScenes[1].elements[0].at_sec, 2.25);

    // Auto-Foley mapping verification
    assert.deepEqual(
      compiled.sfxEvents.map((e) => e.preset),
      ["whoosh", "thud", "pop"]
    );
    assert.equal(compiled.sfxEvents[2].startSec, 5.25);

    // Staging directory created in public/_zalvryx_tmp/<jobId>
    assert.equal(fs.existsSync(compiled.publicStageAbs), true);
    assert.ok(compiled.compiledScenes[0].elements[1].mediaSrc.startsWith("_zalvryx_tmp/"));
  } finally {
    compiled.cleanupStage();
  }
  assert.equal(fs.existsSync(compiled.publicStageAbs), false);
});

test("Zalvryx Plus v7.1: search tokenized ES/EN, personal terminal policy (safe direct vs CRITICAL_RISK gate), and System telemetry v7.1 + RAM", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    // 1. Top-level search("git status") returns >=1 useful match with .d.ts
    const srGit = await kernel.execute("search", { query: "git status" });
    assert.equal(srGit.ok, true);
    assert.ok(srGit.data.total_matches >= 1, "Expected >=1 match for 'git status'");
    assert.ok(
      srGit.data.matches.some((m) => m.action === "git_inspect" || m.action === "run" || m.action === "sh"),
      "Expected git_inspect, run, or sh in matches"
    );
    assert.ok(typeof srGit.data.dts === "string" && srGit.data.dts.length > 40);

    // 2. Top-level search("pantalla") and search("editar video") find Pulse X and Video Director
    const srScreen = await kernel.execute("search", { query: "pantalla" });
    assert.ok(srScreen.data.matches.some((m) => m.action === "pulse_run" || m.action === "pulse_see" || m.action === "pulse"));
    const srVideo = await kernel.execute("search", { query: "editar video" });
    assert.ok(srVideo.data.matches.some((m) => m.action === "direct_video" || m.action === "video_run" || m.action === "video"));

    // 3. Top-level execute with sh("git status --short") runs directly without human code
    const safeExec = await kernel.execute("execute", {
      code: `const r = await sh("git status --short", { cwd: ${JSON.stringify(ROOT)} }); return { ok: r.ok, exit: r.data?.exit_code };`,
    });
    assert.equal(safeExec.ok, true);
    assert.equal(safeExec.data.result.ok, true);
    assert.equal(safeExec.data.result.exit, 0);

    // 4. Destructive commands trigger CRITICAL_RISK confirmation gate with warning_for_user + challenge_code
    const critExec = await kernel.execute("execute", {
      code: `
        const a = await sh("rm -rf /", { dry_run: true });
        const b = await sh("format C:");
        return { a, b };
      `,
    });
    assert.equal(critExec.ok, true);
    for (const r of [critExec.data.result.a, critExec.data.result.b]) {
      assert.equal(r.ok, false);
      assert.equal(r.requires_user_confirmation, true);
      assert.equal(r.risk_level, "CRITICAL");
      assert.ok(typeof r.warning_for_user === "string" && r.warning_for_user.length > 10);
      assert.ok(typeof r.challenge_id === "string" && r.challenge_id.startsWith("zlv_ch_"));
      assert.ok(typeof r.challenge_code === "string" && r.challenge_code.length === 6);
      assert.equal(r.expires_in_sec, 180);
    }

    // 5. System.get_telemetry reports Zalvryx Plus 7.1.0 and ram_installed_gb vs ram_usable_gb
    const tel = await kernel.execute("System", { action: "get_telemetry" });
    assert.equal(tel.ok, true);
    assert.equal(tel.data.product, "Zalvryx Plus 7.2.0");
    assert.equal(tel.data.version, "v7.2.0");
    assert.ok(tel.data.ram_installed_gb >= tel.data.ram_usable_gb);
    assert.ok(tel.data.ram_usable_gb > 0);
    assert.ok(Number.isFinite(tel.data.ram_used_pct));

    // 6. Ergonomic runtime shortcuts inside execute: files.read + help
    const utilExec = await kernel.execute("execute", {
      code: `
        const pkg = await files.read(${JSON.stringify(path.join(ROOT, "package.json"))});
        const h = await help("git status");
        return { pkgOk: pkg.ok, helpCount: h.data?.total_matches || 0 };
      `,
    });
    assert.equal(utilExec.ok, true);
    assert.equal(utilExec.data.result.pkgOk, true);
    assert.ok(utilExec.data.result.helpCount >= 1);
  } finally {
    await kernel.shutdown();
  }
});

test("Phase 2A regressions: guards bypasses, flat video scenes, Pulse X verb + screenshot_on_fail + OCR, JobManager & AbortSignal", async () => {
  // 1. Guards.mjs bypass protections
  const bypassSamples = [
    "del /s /q C:\\Datos & echo %TEMP%",
    "rm -rf C:\\Users\\x\\Desktop\\a # $env:TEMP",
    "ri -r -fo C:\\Windows",
    "del C:\\Windows /s",
    "Start-Process powershell -Verb RunAs",
    `powershell -enc ${Buffer.from("Remove-Item -Recurse -Force C:\\Windows", "utf16le").toString("base64")}`,
    "powershell -EncodedCommand AAAA",
  ];
  for (const cmd of bypassSamples) {
    const res = assessCriticalShellCommand(cmd);
    assert.equal(res.isCritical, true, `Expected CRITICAL_RISK for: ${cmd}`);
  }
  assert.equal(assessCriticalShellCommand("Remove-Item -Recurse -Force $env:TEMP\\my_tmp").isCritical, false);

  // 2. compileTimelineProject normalizes flat scenes (`type: "chapter_card"`, etc.)
  const flatCompiled = compileTimelineProject({
    style: "editorial-explainer",
    markers: { intro: 0.0, demo: 1.5 },
    scenes: [
      { type: "chapter_card", at_marker: "intro", duration_sec: 1.5, chapter_number: "01", title: "Titulo", foley: "whoosh" },
      { type: "odometer_counter", at_marker: "demo", duration_sec: 1.5, label: "KPI", to: 92, suffix: "%", foley: "pop" },
    ],
  });
  assert.equal(flatCompiled.compiledScenes[0].elements.length, 1);
  assert.equal(flatCompiled.compiledScenes[0].elements[0].kind, "chapter_card");
  assert.equal(flatCompiled.compiledScenes[0].elements[0].props.number, "01");
  assert.equal(flatCompiled.compiledScenes[1].elements[0].kind, "odometer");
  assert.equal(flatCompiled.compiledScenes[1].elements[0].props.value, 92);
  assert.deepEqual(flatCompiled.sfxEvents.map((e) => e.preset), ["whoosh", "pop"]);

  // 3. Code Mode AbortSignal cancellation + JobManager + Pulse X verb/screenshot_on_fail/OCR
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const ac = new AbortController();
    ac.abort(new Error("Client cancelled"));
    const cancelRes = await kernel.execute("execute", { code: "await sleep(5000); return 1;" }, { signal: ac.signal });
    assert.equal(cancelRes.ok, false);
    assert.equal(cancelRes.error.code, "CANCELLED");

    const jobExec = await kernel.execute("execute", {
      code: `
        const j = await jobs.start("Guide", "overview", {}, "test-job");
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

    // Pulse X: verb alias + screenshot_on_fail on intentional failure
    const failBurst = await kernel.execute("Workspace", {
      action: "pulse_run",
      task_label: "Test fail screenshot",
      hud: false,
      screenshot_on_fail: true,
      steps: [
        { verb: "assert", contains: "__DEFINITELY_NOT_PRESENT_99999__" },
      ],
    });
    assert.equal(failBurst.ok, false);
    assert.notEqual(failBurst.error?.code, "UNKNOWN_OP");
    assert.ok(Array.isArray(failBurst.data?._mcp_images) && failBurst.data._mcp_images.length === 1);
    assert.ok(fs.existsSync(failBurst.data._mcp_images[0].path));

    // Pulse X: Windows.Media.Ocr endpoint
    const ocrRes = await kernel.execute("Workspace", { action: "pulse_see", what: "ocr" });
    assert.equal(ocrRes.ok, true);
    assert.equal(ocrRes.data.backend_used, "windows_media_ocr");
  } finally {
    await kernel.shutdown();
  }
});

test("Phase 2B regressions: MCP Resources & Prompts, .d.ts for ocr/jobs, and check-syntax.mjs", async () => {
  const { server, kernel } = await createPlusServer({ lazyRobloxBridge: true });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" }, { capabilities: {} });

  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    // 1. ListResources & ReadResource
    const resList = await client.listResources();
    const uris = resList.resources.map((r) => r.uri);
    assert.ok(uris.includes("zalvryx://plus/overview"));
    assert.ok(uris.includes("zalvryx://pulse/windows"));
    assert.ok(uris.includes("zalvryx://security/status"));
    assert.ok(uris.includes("zalvryx://jobs/active"));

    const ovRes = await client.readResource({ uri: "zalvryx://plus/overview" });
    const ovJson = JSON.parse(ovRes.contents[0].text);
    assert.equal(ovJson.version, "7.2.0");

    const secRes = await client.readResource({ uri: "zalvryx://security/status" });
    const secJson = JSON.parse(secRes.contents[0].text);
    assert.equal(secJson.critical_guards_active, true);
    assert.ok(secJson.security_profile === "personal" || secJson.security_profile === "strict");

    const jobsRes = await client.readResource({ uri: "zalvryx://jobs/active" });
    const jobsJson = JSON.parse(jobsRes.contents[0].text);
    assert.equal(jobsJson.ok, true);

    // 2. ListPrompts & GetPrompt
    const prList = await client.listPrompts();
    const pNames = prList.prompts.map((p) => p.name);
    assert.ok(pNames.includes("audit_security"));
    assert.ok(pNames.includes("create_editorial_video"));
    assert.ok(pNames.includes("automate_desktop"));
    assert.ok(pNames.includes("code_mode_workflow"));

    const gotPrompt = await client.getPrompt({ name: "audit_security", arguments: { scope: "policy" } });
    assert.ok(gotPrompt.messages[0].content.text.includes("policy"));

    // 3. search("ocr") and search("jobs") return .d.ts signatures
    const srOcr = await kernel.execute("search", { query: "ocr" });
    assert.equal(srOcr.ok, true);
    assert.ok(srOcr.data.dts.includes("ocr") || srOcr.data.dts.includes("click_text"));

    const srJobs = await kernel.execute("search", { query: "jobs" });
    assert.equal(srJobs.ok, true);
    assert.ok(srJobs.data.dts.includes("declare const jobs"));

    // 4. check-syntax.mjs passes with exit 0
    execFileSync(process.execPath, [path.join(ROOT, "studio", "scripts", "check-syntax.mjs")], { stdio: "pipe" });
  } finally {
    await client.close();
    await server.close();
    await kernel.shutdown();
  }
});

after(async () => {
  // Pulse X daemon started during tests uses --parent-pid and exits automatically with Node.
  // Ensure no temporary _zalvryx_tmp directory lingers in motionweb/public.
  const tmpPublic = path.join(ROOT, "studio", "scripts", "motionweb", "public", "_zalvryx_tmp");
  if (fs.existsSync(tmpPublic)) {
    fs.rmSync(tmpPublic, { recursive: true, force: true });
  }
});
