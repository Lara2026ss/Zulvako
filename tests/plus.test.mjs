import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPlusServer } from "../server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("Zalvryx Plus exposes 9 compressed Mega-Domains with Gemini Workspace", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const tools = kernel.listTools();
    const names = tools.map((t) => t.name);
    assert.deepEqual(names, [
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
  } finally {
    await kernel.shutdown();
  }
});

test("Guide overview, list_actions, search, recipes, and doctor work", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const ov = await kernel.execute("Guide", { action: "overview" });
    assert.equal(ov.ok, true);
    assert.equal(ov.data.version, "6.0.0");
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
    assert.ok(rec.data.recipes.pulse_x_background_workflow);
    assert.ok(rec.data.recipes.video_motion_code_mode);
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
    assert.equal(stRes.data.service.engine, "pulse-x");
    assert.equal(stRes.data.service.version, "6.0.0");
    assert.equal(stRes.data.service.headless, true);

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
