import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectClientConfigs, parseCliArgs, runInit, runStatus } from "../src/cli/init-cli.mjs";
import { generateReleaseManifest } from "../scripts/package-pulse-x.mjs";

test("CLI Onboarding: --dry-run, idempotent merge with .bak, strict/personal & cloudflare", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_init_test_"));
  try {
    const clientPaths = detectClientConfigs({
      homeDir: tmpRoot,
      env: { APPDATA: path.join(tmpRoot, "AppData") },
    });

    // Seed existing Claude config with another MCP server
    fs.mkdirSync(path.dirname(clientPaths.claude), { recursive: true });
    fs.writeFileSync(
      clientPaths.claude,
      JSON.stringify({
        theme: "dark",
        mcpServers: {
          OtherServer: { command: "npx", args: ["other-mcp"] },
        },
      }),
      "utf8"
    );

    // 1. --dry-run does not create Antigravity file or touch Claude file
    const dry = runInit({
      clients: ["antigravity", "claude"],
      profile: "strict",
      mode: "cloudflare",
      dryRun: true,
      clientPaths,
    });
    assert.equal(dry.ok, true);
    assert.equal(dry.dry_run, true);
    assert.equal(fs.existsSync(clientPaths.antigravity), false);
    assert.equal(fs.existsSync(`${clientPaths.claude}.bak`), false);
    const claudePreview = dry.results.find((r) => r.client === "claude").config_preview;
    assert.equal(claudePreview.theme, "dark");
    assert.ok(claudePreview.mcpServers.OtherServer);
    assert.equal(claudePreview.mcpServers.Zulvako_Plus.env.ZULVAKO_SECURITY_PROFILE, "strict");
    assert.equal(claudePreview.mcpServers.Zulvako_Plus.env.ZULVAKO_TOOL_MODE, "cloudflare");

    // 2. Real merge creates .bak and preserves OtherServer
    const real = runInit({
      clients: ["antigravity", "claude", "cursor"],
      profile: "personal",
      mode: "cloudflare",
      dryRun: false,
      clientPaths,
    });
    assert.equal(real.ok, true);
    assert.ok(fs.existsSync(clientPaths.antigravity));
    assert.ok(fs.existsSync(`${clientPaths.claude}.bak`));
    const mergedClaude = JSON.parse(fs.readFileSync(clientPaths.claude, "utf8"));
    assert.ok(mergedClaude.mcpServers.OtherServer);
    assert.equal(mergedClaude.mcpServers.Zulvako_Plus.env.ZULVAKO_SECURITY_PROFILE, "personal");

    // 3. Idempotent second run keeps OtherServer intact
    const second = runInit({
      clients: ["claude"],
      profile: "personal",
      mode: "cloudflare",
      dryRun: false,
      clientPaths,
    });
    assert.equal(second.ok, true);
    const mergedAgain = JSON.parse(fs.readFileSync(clientPaths.claude, "utf8"));
    assert.equal(Object.keys(mergedAgain.mcpServers).length, 2);

    // 4. Status & arg parser
    const st = runStatus({ clientPaths });
    assert.equal(st.ok, true);
    assert.equal(st.clients.claude.configured, true);
    assert.equal(st.clients.windsurf.configured, false);

    const parsed = parseCliArgs(["init", "--clients", "antigravity,cursor", "--profile", "strict", "--dry-run"]);
    assert.equal(parsed.command, "init");
    assert.deepEqual(parsed.clients, ["antigravity", "cursor"]);
    assert.equal(parsed.profile, "strict");
    assert.equal(parsed.dryRun, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Release Manifest: generates SHA256SUMS.txt and manifest.json on temp publish dir", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_pkg_test_"));
  try {
    const pubDir = path.join(tmpRoot, "publish");
    const outDir = path.join(tmpRoot, "out");
    fs.mkdirSync(pubDir, { recursive: true });
    const fakeExe = path.join(pubDir, "ZulvakoPulseX.exe");
    const fakeCfg = path.join(pubDir, "ZulvakoPulseX.runtimeconfig.json");
    fs.writeFileSync(fakeExe, Buffer.from("MZ_FAKE_BINARY_FOR_HASH_TEST"));
    fs.writeFileSync(fakeCfg, '{"runtimeOptions":{}}');

    const res = generateReleaseManifest({ publishDir: pubDir, outDir });
    assert.equal(res.ok, true);
    assert.equal(res.total_files, 2);
    assert.ok(fs.existsSync(res.sha256sums_path));
    assert.ok(fs.existsSync(res.manifest_path));

    const expectedSha = crypto.createHash("sha256").update(fs.readFileSync(fakeExe)).digest("hex");
    const sums = fs.readFileSync(res.sha256sums_path, "utf8");
    assert.ok(sums.includes(`${expectedSha}  ZulvakoPulseX.exe`));

    const manifest = JSON.parse(fs.readFileSync(res.manifest_path, "utf8"));
    assert.equal(manifest.product, "ZulvakoPulseX");
    assert.equal(manifest.arch, "win-x64");
    assert.equal(manifest.files.length, 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
