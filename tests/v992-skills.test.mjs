import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

test("v9.9.2 scripts/validate-skills.mjs validates all 10 repo skills with 0 issues", () => {
  const out = execFileSync(process.execPath, ["scripts/validate-skills.mjs", "--json"], {
    encoding: "utf8",
    windowsHide: true,
  });
  const report = JSON.parse(out);
  assert.equal(report.ok, true);
  assert.equal(report.issues_count, 0);
  assert.equal(report.repo.count, 11);
  assert.ok(report.repo.meta_chars < 6000, `Expected compact metadata budget < 6000 chars, got ${report.repo.meta_chars}`);
  for (const req of [
    "sakiro-core-dev",
    "sakiro-agent-ops",
    "sakiro-gemini-app",
    "shunx-desktop-hud",
    "blender-hd-mastery",
    "video-director-studio",
    "browser-cdp-automation",
    "docs-office-pdf",
    "roblox-studio-pipeline",
    "prompt-engineering-pro",
    "bug-triage-and-qa",
  ]) {
    assert.ok(report.repo.skills.some((s) => s.name === req), `Missing repo skill: ${req}`);
  }
});
