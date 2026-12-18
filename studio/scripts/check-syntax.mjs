#!/usr/bin/env node
/**
 * Syntax-checks server.mjs and every .mjs file in src/, host/src/, studio/src/, studio/scripts/, and tests/.
 * Also fails on hardcoded user paths (C:\Users\ or C:/Users/) or obvious mojibake in versioned files.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

function collectFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "bin" || entry.name === "obj") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(full, exts, out);
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

const mjsFiles = [
  path.join(ROOT, "server.mjs"),
  ...collectFiles(path.join(ROOT, "src"), [".mjs"]),
  ...collectFiles(path.join(ROOT, "host", "src"), [".mjs"]),
  ...collectFiles(path.join(ROOT, "studio", "src"), [".mjs"]),
  ...collectFiles(path.join(ROOT, "studio", "scripts"), [".mjs"]),
  ...collectFiles(path.join(ROOT, "tests"), [".mjs"]),
];

for (const file of mjsFiles) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}

const textFiles = [
  ...mjsFiles,
  ...collectFiles(path.join(ROOT, "services"), [".cs", ".csproj"]),
  path.join(ROOT, "package.json"),
  path.join(ROOT, "README.md"),
];

const HARDCODED_USER_RE = /C:(?:\\|\/)Users(?:\\|\/)[a-zA-Z0-9._-]+/i;
const MOJIBAKE_RE = /\u00C3[\u0080-\u00BF]|\u00E2\u20AC|\uFFFD/;

const hygieneErrors = [];
for (const file of textFiles) {
  if (!fs.existsSync(file)) continue;
  const rel = path.relative(ROOT, file);
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (HARDCODED_USER_RE.test(line) && !rel.endsWith("check-syntax.mjs")) {
      hygieneErrors.push(`${rel}:${i + 1}: Ruta local hardcodeada detectada`);
    }
    if (MOJIBAKE_RE.test(line) && !rel.endsWith("check-syntax.mjs")) {
      hygieneErrors.push(`${rel}:${i + 1}: Mojibake evidente detectado`);
    }
  }
}

if (hygieneErrors.length > 0) {
  console.error("Hygiene check failed:\n" + hygieneErrors.join("\n"));
  process.exit(1);
}

console.log(`Syntax & hygiene check passed for ${mjsFiles.length} .mjs files (${textFiles.length} total scanned).`);
