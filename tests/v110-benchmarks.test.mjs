import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { validateSafePath, validateZipNoSlip } from "../host/src/security/guards.mjs";
import { redactSensitiveUrlParams, bumpDomGeneration, validateSnapshotRef } from "../src/plus/cdp-bridge.mjs";
import { assertSafeMediaArgPath, checkFfmpegHealth } from "../studio/src/media/ffmpeg-utils.mjs";
import { JobManager } from "../src/plus/job-manager.mjs";
import { RemoteGateway } from "../src/remote/remote-gateway.mjs";
import { createPlusServer } from "../server.mjs";

test("v1.1.0 guards: blocks Windows devices, NTFS ADS, \\\\.\\ namespaces, and zip-bombs", () => {
  for (const bad of ["NUL", "CON.txt", "C:\\tmp\\COM1", "\\\\.\\PhysicalDrive0", "C:\\tmp\\file.txt:secret"]) {
    assert.throws(() => validateSafePath(bad), /SECURITY_VIOLATION/);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zlv_zipbomb_"));
  try {
    const zipPath = path.join(tmpDir, "bomb.zip");
    const zip = new AdmZip();
    // Highly compressible 2MB zero buffer (>500:1 compression ratio)
    zip.addFile("zeros.bin", Buffer.alloc(2 * 1024 * 1024, 0));
    zip.writeZip(zipPath);
    assert.throws(() => validateZipNoSlip(zipPath, tmpDir), /Zip-Bomb/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.1.0 Web/CDP & Video: URL redaction, STALE_SNAPSHOT_REF, and FFmpeg CWE-88 defense", () => {
  const red = redactSensitiveUrlParams("https://example.com/cb?code=secret123&access_token=tok999&page=1");
  assert.ok(!red.includes("secret123"));
  assert.ok(!red.includes("tok999"));
  assert.ok(red.includes("page=1"));

  const g0 = bumpDomGeneration("tab_1");
  const staleRef = `dom_${g0 - 1}_abc`;
  const chk = validateSnapshotRef("tab_1", staleRef);
  assert.equal(chk.ok, false);
  assert.equal(chk.error_code, "STALE_SNAPSHOT_REF");

  assert.throws(() => assertSafeMediaArgPath("-filter_complex"), /CWE-88/);
  const ff = checkFfmpegHealth();
  assert.equal(typeof ff.ok, "boolean");
});

test("v1.1.0 Workspace CSV formula escaping + Code Mode batch & truncated metadata", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zlv_csv_"));
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const csvPath = path.join(tmpDir, "safe.csv");
    const wRes = await kernel.execute("Workspace", {
      action: "csv_read_write",
      path: csvPath,
      rows: [["=CMD('calc')", "+1+1", "normal"]],
    });
    assert.equal(wRes.ok, true);
    const written = fs.readFileSync(csvPath, "utf8");
    assert.ok(written.includes("\"'=CMD('calc')\""));
    assert.ok(written.includes("\"'+1+1\""));

    const batchRes = await kernel.execute("Code", {
      action: "batch",
      concurrency: 2,
      stopOnError: true,
      calls: [
        { tool: "Guide", action: "overview", args: {} },
        { tool: "Workspace", action: "non_existent_action_xyz", args: {} },
        { tool: "Guide", action: "overview", args: {} },
      ],
    });
    assert.equal(batchRes.ok, false);
    assert.ok(batchRes.data.completed <= 3);

    const truncRes = await kernel.execute("execute", {
      max_output_chars: 500,
      code: "return { big: 'x'.repeat(2000) };",
    });
    assert.equal(truncRes.ok, true);
    assert.equal(truncRes.data.result.truncated, true);
    assert.ok(truncRes.data.result.omitted_chars > 0);
  } finally {
    await kernel.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v1.1.0 JobManager ring-buffer (200 cap) + RemoteGateway Origin 403", async () => {
  const jm = new JobManager();
  try {
    const started = jm.start(async ({ log }) => {
      for (let i = 0; i < 230; i++) log(`line_${i}`);
      return { done: true };
    });
    await new Promise((r) => setTimeout(r, 40));
    const logs = jm.logs(started.job_id);
    assert.equal(logs.total_logs, 200);
    assert.ok(logs.logs[logs.logs.length - 1].includes("line_229"));
  } finally {
    jm.shutdown();
  }

  const vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), "zlv_gw_v110_"));
  const gw = new RemoteGateway({ port: 0, vaultDir, kernelOpts: { lazyRobloxBridge: true, loadPlugins: false } });
  try {
    const info = await gw.start();
    const res = await fetch(`http://127.0.0.1:${info.port}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example.com",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(body.error, /FORBIDDEN_ORIGIN/);
  } finally {
    await gw.stop();
    fs.rmSync(vaultDir, { recursive: true, force: true });
  }
});
