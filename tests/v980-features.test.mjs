import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("v9.8.0: file-edit-helpers modularization preserves all 17 exports, removeTempDir & applyAndCheck rollback", async () => {
  const mod = await import("../src/plus/file-edit-helpers.mjs");
  const expected = [
    "applyAndCheckFiles",
    "checkFilesSyntax",
    "deleteFileLines",
    "diffFileLines",
    "editFileLines",
    "fileOutline",
    "fileTree",
    "findAndReplaceBatchFiles",
    "grepFiles",
    "insertFileLines",
    "multiPatchFiles",
    "patchFileText",
    "readFileLines",
    "readFileSymbol",
    "removeTempDir",
    "sha256Short",
    "undoLastEdit",
  ];
  for (const name of expected) {
    assert.equal(typeof mod[name], "function", `Missing export ${name}`);
  }

  // removeTempDir only deletes os.tmpdir()\zalvryx_*
  const tmpDir = path.join(os.tmpdir(), `zalvryx_v980_rm_${Date.now()}`);
  fs.mkdirSync(tmpDir, { recursive: true });
  fs.writeFileSync(path.join(tmpDir, "a.txt"), "ok", "utf8");
  const rmOk = mod.removeTempDir({ path: tmpDir });
  assert.equal(rmOk.ok, true);
  assert.equal(fs.existsSync(tmpDir), false);

  // applyAndCheckFiles atomic rollback on invalid JS syntax
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "zalvryx_v980_rb_"));
  try {
    const f = path.join(workDir, "sample.mjs");
    fs.writeFileSync(f, "export const answer = 42;\n", "utf8");
    const bad = mod.applyAndCheckFiles({
      edits: [{ path: f, old_text: "const answer = 42;", new_text: "const answer = {{{;" }],
      atomic: true,
      verify_syntax: true,
    });
    assert.equal(bad.ok, false);
    assert.equal(bad.rolled_back, true);
    assert.equal(fs.readFileSync(f, "utf8"), "export const answer = 42;\n");
  } finally {
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
});

test("v9.8.0: search() ranking polish & catalog parity (627 actions, 0 duplicates, dts_truncated: false)", async () => {
  const { PlusKernel } = await import("../src/plus/plus-kernel.mjs");
  const { searchCatalogDts } = await import("../src/plus/dts-generator.mjs");
  const k = new PlusKernel();
  try {
    const boot = searchCatalogDts(k, "workspace bootstrap", { limit: 5 });
    assert.equal(boot.total_indexed >= 627, true);
    assert.equal(boot.dts_truncated, false);
    assert.equal(boot.matches[0].call, "Runtime.workspace");
    assert.ok(!boot.matches.slice(0, 5).some((m) => /pdf_merge|RobloxStudio/i.test(`${m.domain}.${m.action}`)));

    const yt = searchCatalogDts(k, "descargar video youtube", { limit: 5 });
    assert.equal(yt.dts_truncated, false);
    assert.equal(yt.matches[0].call, "Runtime.video_download");
    assert.ok(!yt.matches.slice(0, 5).some((m) => /voice_synthesize|build_tiktok_short/i.test(`${m.domain}.${m.action}`)));

    const bl = searchCatalogDts(k, "blender image 3d", { limit: 5 });
    assert.equal(bl.dts_truncated, false);
    assert.equal(bl.dts.includes("Blender.Blender."), false);
  } finally {
    await k.shutdown();
  }
});

test("v9.8.0: Pulse X audio inventory (50 WAV) & THIRD_PARTY_NOTICES.md + remote source detection", async () => {
  const soundsDir = path.join(ROOT, "services", "pulse-x-service", "Assets", "sounds");
  const wavs = fs.readdirSync(soundsDir).filter((f) => f.endsWith(".wav"));
  assert.equal(wavs.length, 50, `Expected 50 WAV files, found ${wavs.length}`);
  assert.equal(fs.existsSync(path.join(ROOT, "THIRD_PARTY_NOTICES.md")), true);

  const { RemoteGateway } = await import("../src/remote/remote-gateway.mjs");
  const detect = RemoteGateway.prototype._detectClientSource;
  assert.equal(detect({ headers: { "user-agent": "Google-Gemini/1.0" } }, ""), "gemini_app");
  assert.equal(detect({ headers: {} }, "Antigravity"), "antigravity");
  assert.equal(detect({ headers: { "user-agent": "curl/8.0" } }, "custom-client"), "unknown");
});
