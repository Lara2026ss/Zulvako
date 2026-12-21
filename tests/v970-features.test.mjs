import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PlusKernel } from "../src/plus/plus-kernel.mjs";
import {
  buildYtDlpDownloadArgs,
  buildYtDlpInfoArgs,
  parseSubtitleText,
  sanitizeTemplate,
  validateMediaUrl,
  videoDownload,
  videoInfo,
  videoSubtitles,
} from "../src/plus/media-downloader.mjs";
import { closeAllShellSessions, listShellSessions } from "../host/src/domains/shell.mjs";
import { evaluateRemotePolicy } from "../src/remote/remote-policy.mjs";
import { RiskLevel } from "../host/src/contracts.mjs";
import { filesReadBatch, workspaceBootstrap } from "../src/plus/workspace-bootstrap.mjs";
import { detectHudForSubAction } from "../src/plus/hud-icon-detector.mjs";

const REPO_ROOT = process.cwd();

test("v9.7.0 search discovery & v9.6.4 regressions", async () => {
  const kernel = new PlusKernel({ rootDir: REPO_ROOT, enableNative: false });
  await kernel.init({ lazyRobloxBridge: true, loadPlugins: false });
  try {
    const tools = kernel.listTools({ mode: "cloudflare" });
    assert.equal(tools.length, 2);

    const ocrSearch = await kernel.execute("search", { query: "desktop_ocr" });
    assert.equal(ocrSearch.ok, true);
    const ocrTop3 = ocrSearch.data.matches.slice(0, 3).map((m) => m.action);
    assert.ok(ocrTop3.includes("desktop_ocr"), `Expected desktop_ocr in top-3, got: ${ocrTop3.join(", ")}`);

    const blenderSearch = await kernel.execute("search", { query: "import_model" });
    const importMatch = blenderSearch.data.matches.find((m) => String(m.action).includes("import_model"));
    assert.ok(importMatch, "Should find import_model");
    assert.ok(!String(importMatch.call || "").includes("Blender.Blender."), "No double Blender prefix");

    const ytSearch = await kernel.execute("search", { query: "descargar video youtube" });
    const ytTop3 = ytSearch.data.matches.slice(0, 3).map((m) => m.action);
    assert.ok(
      ytTop3.some((a) => a === "video_download" || a === "video" || a === "video_info"),
      `Expected video_download in top-3, got: ${ytTop3.join(", ")}`
    );

    const psSearch = await kernel.execute("search", { query: "powershell sesion" });
    const psTop3 = psSearch.data.matches.slice(0, 3).map((m) => m.action);
    assert.ok(psTop3.includes("sh"), `Expected sh in top-3, got: ${psTop3.join(", ")}`);

    const wsSearch = await kernel.execute("search", { query: "workspace bootstrap" });
    const wsTop3 = wsSearch.data.matches.slice(0, 3).map((m) => m.action);
    assert.ok(wsTop3.includes("workspace"), `Expected workspace in top-3, got: ${wsTop3.join(", ")}`);

    const rbSearch = await kernel.execute("search", { query: "readBatch" });
    const rbTop3 = rbSearch.data.matches.slice(0, 3).map((m) => m.action);
    assert.ok(rbTop3.includes("files_readBatch"), `Expected files_readBatch in top-3, got: ${rbTop3.join(", ")}`);
  } finally {
    await kernel.shutdown();
  }
});

test("v9.7.0 terminal: dry_run, UTF-8, persistent session, execFile, tail/grep, CRITICAL_RISK guard", async () => {
  const kernel = new PlusKernel({ rootDir: REPO_ROOT, enableNative: false });
  await kernel.init({ lazyRobloxBridge: true, loadPlugins: false });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-sh-test-"));
  try {
    // dry_run check
    const dryRes = await kernel.execute("execute", {
      code: `return await sh("Write-Output 'ok'", { dry_run: true });`,
    });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.data.result.data.executed, false);
    assert.equal(dryRes.data.result.data.dry_run, true);

    // sh.exec fast-path (no shell interpolation)
    const execRes = await kernel.execute("execute", {
      code: `return await sh.exec("node", ["-e", "console.log('fast_ok_áñ')"]);`,
    });
    assert.equal(execRes.ok, true);
    assert.equal(execRes.data.result.data.exit_code, 0);
    assert.ok(execRes.data.result.data.stdout.includes("fast_ok_áñ"));

    // Persistent session preserves cwd & variable + UTF-8
    const sRes = await kernel.execute("execute", {
      code: `
        const s = sh.session("unit_test_v970");
        const r1 = await s.run("$global:zlv_var = 'canción_ñandú'; Set-Location -LiteralPath '" + ${JSON.stringify(tmpDir)}.replace(/'/g, "''") + "'");
        const r2 = await s.run('Write-Output ($global:zlv_var + "|" + (Get-Location).Path)');
        const crit = await s.run("Format-Volume -DriveLetter C");
        const closed = await s.close();
        return { r1: r1.data, r2: r2.data, crit, closed: closed.data };
      `,
      timeout_ms: 45_000,
    });
    assert.equal(sRes.ok, true, JSON.stringify(sRes.error));
    assert.equal(sRes.data.result.r1.ok, true);
    assert.equal(sRes.data.result.r2.ok, true);
    assert.ok(sRes.data.result.r2.stdout.includes("canción_ñandú"), `UTF-8 mismatch: ${sRes.data.result.r2.stdout}`);
    assert.ok(sRes.data.result.r2.stdout.toLowerCase().includes(path.basename(tmpDir).toLowerCase()));
    assert.equal(sRes.data.result.crit.ok, false);
    assert.ok(
      sRes.data.result.crit.data?.code === "CRITICAL_RISK_SHELL_BLOCKED" ||
      /HUMAN_VERIFICATION|CRITICAL_RISK/i.test(String(sRes.data.result.crit.error?.code || "")),
      JSON.stringify(sRes.data.result.crit)
    );
    assert.equal(sRes.data.result.closed.closed, true);

    // Ensure no leftover session
    assert.equal(listShellSessions().filter((s) => s.name === "unit_test_v970").length, 0);

    // tail & grep on sh.exec
    const tgRes = await kernel.execute("execute", {
      code: `return await sh.exec("node", ["-e", ["a","match_1","b","match_2","match_3"].join(String.fromCharCode(10)) ? "console.log(['a','match_1','b','match_2','match_3'].join(String.fromCharCode(10)))" : ""], { grep: "match_", tail: 2 });`,
    });
    assert.equal(tgRes.data.result.data.stdout, "match_2\nmatch_3");
  } finally {
    closeAllShellSessions();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    await kernel.shutdown();
  }
});

test("v9.7.0 media-downloader: URL/flag anti-injection, template guard, mocked yt-dlp, JobManager & remote policy", async () => {
  // Reject dangerous URLs
  assert.throws(() => validateMediaUrl("file:///C:/Windows/win.ini"));
  assert.throws(() => validateMediaUrl("javascript:alert(1)"));
  assert.throws(() => validateMediaUrl("-f best https://youtube.com/watch?v=123"));
  assert.throws(() => validateMediaUrl("https://user:pass@example.com/v.mp4"));
  assert.equal(validateMediaUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");

  // Reject path traversal template
  assert.throws(() => sanitizeTemplate("../../evil.mp4"));
  assert.throws(() => sanitizeTemplate("C:\\Windows\\evil.mp4"));

  // Verify info & download args include '--' separator
  const infoArgs = buildYtDlpInfoArgs("https://www.youtube.com/watch?v=abc123");
  assert.equal(infoArgs[infoArgs.length - 2], "--");

  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-dl-test-"));
  try {
    const dlSpec = buildYtDlpDownloadArgs("https://www.youtube.com/watch?v=abc123", {
      output_dir: tmpOut,
      format: "audio_mp3",
      subtitles: ["es", "invalid lang; rm -rf"],
    });
    assert.equal(dlSpec.format, "audio_mp3");
    assert.ok(dlSpec.args.includes("--audio-format"));
    assert.ok(dlSpec.args.includes("mp3"));
    assert.ok(dlSpec.args.includes("--"));
    assert.ok(dlSpec.args.includes("es"));
    assert.ok(!dlSpec.args.some((a) => String(a).includes("rm -rf")));

    // Subtitle parser deduplicates rolling cues
    const parsed = parseSubtitleText(`WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n<c>Hola</c> mundo\n\n00:00:02.000 --> 00:00:04.000\nHola mundo\n\n00:00:04.000 --> 00:00:06.000\nSegunda línea\n`);
    assert.equal(parsed.text, "Hola mundo Segunda línea");
    assert.equal(parsed.segment_count, 2);

    // Mocked videoInfo
    const info = await videoInfo("https://www.youtube.com/watch?v=abc123", {
      _ytdlpInvocation: { exe: "yt-dlp", prefixArgs: [], method: "mock" },
      _runProcess: async () => ({
        code: 0,
        stdout: JSON.stringify({
          id: "abc123",
          title: "Demo Video",
          uploader: "SANIKO",
          duration: 120,
          formats: [{ format_id: "18", ext: "mp4", height: 720, resolution: "1280x720", filesize: 123456 }],
          subtitles: { es: [], en: [] },
        }),
        stderr: "",
      }),
    });
    assert.equal(info.ok, true);
    assert.equal(info.title, "Demo Video");
    assert.equal(info.duration_sec, 120);
    assert.deepEqual(info.subtitles, ["es", "en"]);

    // Mocked videoDownload with background JobManager
    const fakeJobMgr = {
      calls: 0,
      start(fn, meta) {
        this.calls += 1;
        return { ok: true, job_id: "job_mock_dl", status: "running", label: meta.label };
      },
    };
    const bgRes = await videoDownload("https://www.youtube.com/watch?v=abc123", { output_dir: tmpOut, background: true }, { jobManager: fakeJobMgr });
    assert.equal(bgRes.ok, true);
    assert.equal(bgRes.job_id, "job_mock_dl");
    assert.equal(fakeJobMgr.calls, 1);

    // HUD icon mapping for YouTube download
    const hud = detectHudForSubAction({
      kind: "shortcut",
      action: "video.download",
      args: { url: "https://www.youtube.com/watch?v=abc123" },
    });
    assert.equal(hud.icon, "youtube");

    // Remote policy: balanced allows Video.video_download, readonly blocks it
    const bal = evaluateRemotePolicy({ domain: "Video", action: "video_download", risk: RiskLevel.WRITE, remotePolicy: "balanced" });
    assert.equal(bal.allowed, true);
    const ro = evaluateRemotePolicy({ domain: "Video", action: "video_download", risk: RiskLevel.WRITE, remotePolicy: "readonly" });
    assert.equal(ro.allowed, false);
  } finally {
    try { fs.rmSync(tmpOut, { recursive: true, force: true }); } catch {}
  }
});

test("v9.7.0 workspace.bootstrap() & files.readBatch()", async () => {
  const boot = await workspaceBootstrap(REPO_ROOT, { depth: 1, include_rules: true, include_skills: true });
  assert.equal(boot.ok, true);
  assert.ok(boot.manifests.some((m) => m.type === "package.json"));
  assert.ok(boot.runtimes.node);
  assert.ok("yt_dlp" in boot.runtimes);
  assert.ok("pwsh" in boot.runtimes);

  const batch = await filesReadBatch([
    { path: path.join(REPO_ROOT, "package.json"), start_line: 1, end_line: 6 },
    { path: path.join(REPO_ROOT, "host", "src", "version.mjs"), start_line: 1, end_line: 10 },
  ], { max_total_chars: 4000 });
  assert.equal(batch.ok, true);
  assert.equal(batch.count, 2);
  assert.equal(batch.files[0].ok, true);
  assert.ok(batch.files[0].hash_short && batch.files[0].hash_short.length >= 8);
  assert.equal(batch.files[1].ok, true);
});

test("v9.7.1: guards -ec/-enc/-EncodedCommand, shell-session FIFO recovery, batch edits & clean search()", async () => {
  const { assessCriticalShellCommand } = await import("../host/src/security/guards.mjs");
  // 1. Encoded PowerShell flags blocked vs node -e / python -c allowed
  const badB64 = Buffer.from("Remove-Item -Recurse -Force C:\\Windows", "utf16le").toString("base64");
  for (const flag of ["-EncodedCommand", "-ec", "-enc", "-enco", "-encoded", "-EnC"]) {
    const r = assessCriticalShellCommand(`powershell ${flag} ${badB64}`);
    assert.equal(r.isCritical, true, `Expected ${flag} to be blocked`);
  }
  assert.equal(assessCriticalShellCommand("powershell -ec ////").isCritical, true);
  assert.equal(assessCriticalShellCommand('node -e "console.log(1)"').isCritical, false);
  assert.equal(assessCriticalShellCommand('python -c "print(1)"').isCritical, false);

  // 2. shell-session: exit_code, stderr, multiline UTF-8 & FIFO recovery
  const { getOrCreateShellSession, closeShellSession } = await import("../host/src/domains/shell-session.mjs");
  const sName = `v971_fifo_${Date.now()}`;
  try {
    const sess = getOrCreateShellSession(sName, { cwd: REPO_ROOT });
    const errRes = await sess.run('Write-Error "boom_v971"; cmd /c exit 9');
    assert.equal(errRes.exit_code, 9);
    assert.ok(String(errRes.stderr || "").includes("boom_v971"));
    const recRes = await sess.run('$a = "línea 1"\n$b = "año 2026"\nWrite-Output "$a | $b"');
    assert.equal(recRes.exit_code, 0);
    assert.ok(String(recRes.stdout || "").includes("línea 1 | año 2026"));
  } finally {
    await closeShellSession(sName);
  }

  // 3. files.applyAndCheck & files.findAndReplaceBatch (dry_run default + apply)
  const { applyAndCheckFiles, findAndReplaceBatchFiles } = await import("../src/plus/file-edit-helpers.mjs");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-v971-batch-"));
  try {
    const f1 = path.join(tmpDir, "a.mjs");
    fs.writeFileSync(f1, "export const val = 'OLD_TOKEN';\n", "utf8");
    const preview = findAndReplaceBatchFiles({ dir: tmpDir, find: "OLD_TOKEN", replace: "NEW_TOKEN", ext: "mjs" });
    assert.equal(preview.ok, true);
    assert.equal(preview.dry_run, true);
    assert.equal(preview.total_matches, 1);
    assert.ok(fs.readFileSync(f1, "utf8").includes("OLD_TOKEN"));

    const applied = findAndReplaceBatchFiles({ dir: tmpDir, find: "OLD_TOKEN", replace: "NEW_TOKEN", ext: "mjs", dry_run: false });
    assert.equal(applied.ok, true);
    assert.equal(applied.dry_run, false);
    assert.ok(fs.readFileSync(f1, "utf8").includes("NEW_TOKEN"));

    const ac = applyAndCheckFiles({ edits: [{ path: f1, old_text: "NEW_TOKEN", new_text: "FINAL_TOKEN" }] });
    assert.equal(ac.ok, true);
    assert.equal(ac.undo_available, true);
    assert.equal(ac.changed_files.length, 1);
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }

  // 4. Clean search ranking + dts_truncated: false on all 6 canonical queries
  const { PlusKernel } = await import("../src/plus/plus-kernel.mjs");
  const { searchCatalogDts } = await import("../src/plus/dts-generator.mjs");
  const k = new PlusKernel();
  try {
    const q1 = searchCatalogDts(k, "descargar video youtube", { limit: 5 });
    assert.equal(q1.dts_truncated, false);
    assert.equal(q1.matches[0].call, "Runtime.video_download");
    assert.ok(!q1.matches.slice(0, 5).some((m) => /cache_clear|cache_stats/.test(m.action)));

    const q2 = searchCatalogDts(k, "workspace bootstrap", { limit: 5 });
    assert.equal(q2.dts_truncated, false);
    assert.equal(q2.matches[0].call, "Runtime.workspace");
    assert.ok(!q2.matches.slice(0, 5).some((m) => /^pulse_/.test(m.action)));

    const q3 = searchCatalogDts(k, "powershell sesion", { limit: 5 });
    assert.equal(q3.dts_truncated, false);
    assert.equal(q3.matches[0].call, "Runtime.sh");

    const q4 = searchCatalogDts(k, "blender image 3d", { limit: 5 });
    assert.equal(q4.dts_truncated, false);
    assert.equal(q4.matches[0].call, "Runtime.blender");
    assert.equal(q4.dts.includes("Blender.Blender."), false);

    const q5 = searchCatalogDts(k, "ocr boxes", { limit: 5 });
    assert.equal(q5.dts_truncated, false);
    assert.equal(q5.matches[0].call, "Runtime.desktop_ocr");

    const q6 = searchCatalogDts(k, "editar codigo lineas", { limit: 5 });
    assert.equal(q6.dts_truncated, false);
    assert.equal(q6.matches[0].call, "Runtime.files");
  } finally {
    await k.shutdown();
  }
});
