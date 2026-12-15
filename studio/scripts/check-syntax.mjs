#!/usr/bin/env node
/**
 * Syntax-checks server.mjs and every .mjs file in src/, scripts/, and tests/.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function collectMjs(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectMjs(full, out);
    else if (entry.name.endsWith(".mjs")) out.push(full);
  }
  return out;
}

const files = [
  path.join(ROOT, "server.mjs"),
  ...collectMjs(path.join(ROOT, "src")),
  ...collectMjs(path.join(ROOT, "scripts")),
  ...collectMjs(path.join(ROOT, "tests")),
];

for (const file of files) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}
console.log(`Syntax check passed for ${files.length} .mjs files.`);
