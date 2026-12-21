#!/usr/bin/env node
/**
 * Unified audit runner (`npm run audit:all`):
 * 1. node studio/scripts/check-syntax.mjs
 * 2. dotnet publish services/pulse-x-service/ZulvakoPulseX.csproj
 * 3. npx tsc --noEmit in studio/scripts/motionweb
 * 4. npm run smoke
 * 5. npm test
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function resolveDotnet() {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const localDotnet = path.join(localApp, "Microsoft", "dotnet", "dotnet.exe");
  if (fs.existsSync(localDotnet)) {
    const chk = spawnSync(localDotnet, ["--list-sdks"], { encoding: "utf8", windowsHide: true });
    if (chk.status === 0 && /10\./.test(chk.stdout)) return localDotnet;
  }
  return "dotnet";
}

function run(cmd, args, cwd = ROOT) {
  const isWinCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd);
  console.log(`\n=== [audit:all] ${path.basename(cmd)} ${args.join(" ")} ===`);
  execFileSync(cmd, args, {
    cwd,
    stdio: "inherit",
    windowsHide: true,
    ...(isWinCmd ? { shell: true } : {}),
  });
}

// 1. Syntax & hygiene
run(process.execPath, [path.join(ROOT, "studio", "scripts", "check-syntax.mjs")]);

// 1b. Programmatic action & contract auditor (9 Mega-Domains, 0 dupes, 0 missing handlers)
run(process.execPath, [path.join(ROOT, "scripts", "audit-actions.mjs")]);

// 1c. Skill catalog validator (YAML frontmatter, <=300 lines, 0 duplicates, 0 local paths)
run(process.execPath, [path.join(ROOT, "scripts", "validate-skills.mjs")]);

// 2. Pulse X .NET 10 publish
const dotnetBin = resolveDotnet();
const pulseDir = path.join(ROOT, "services", "pulse-x-service");
try {
  if (process.platform === "win32") {
    spawnSync("taskkill.exe", ["/IM", "ZulvakoPulseX.exe", "/F"], { stdio: "ignore", windowsHide: true });
  }
} catch {}
run(dotnetBin, ["publish", pulseDir, "-c", "Release", "-r", "win-x64", "--self-contained", "true", "-o", path.join(pulseDir, "bin", "publish")]);

// 3. MotionWeb TypeScript check
const npxBin = process.platform === "win32" ? "npx.cmd" : "npx";
run(npxBin, ["tsc", "--noEmit"], path.join(ROOT, "studio", "scripts", "motionweb"));

// 4. Smoke check
run(process.execPath, [path.join(ROOT, "server.mjs"), "--smoke-check"]);

// 5. Full modular test suite (no --test-force-exit)
const testDir = path.join(ROOT, "tests");
const testFiles = fs
  .readdirSync(testDir)
  .filter((f) => f.endsWith(".test.mjs"))
  .sort()
  .map((f) => path.join("tests", f));
run(process.execPath, ["--test", ...testFiles]);

console.log("\n✔ [audit:all] ALL CHECKS PASSED.");
