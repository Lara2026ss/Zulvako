#!/usr/bin/env node
/**
 * ZALVRYX PLUS — PULSE X BINARY PACKAGING & SHA-256 MANIFEST GENERATOR
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");

function readPkgVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"));
    return String(pkg.version || "9.0.0");
  } catch {
    return "9.0.0";
  }
}

function walkFiles(dir, baseDir = dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkFiles(full, baseDir, out);
    } else if (ent.isFile()) {
      out.push({
        full,
        rel: path.relative(baseDir, full).replace(/\\/g, "/"),
      });
    }
  }
  return out;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(filePath));
  return hash.digest("hex");
}

export function generateReleaseManifest({
  publishDir = path.join(ROOT_DIR, "services", "pulse-x-service", "bin", "publish"),
  outDir = null,
  requireExe = true,
} = {}) {
  const resolvedPub = path.resolve(publishDir);
  if (!fs.existsSync(resolvedPub)) {
    return {
      ok: false,
      error: `Directorio publish no encontrado: ${resolvedPub}. Ejecuta primero 'npm run audit:all' o 'dotnet publish'.`,
    };
  }

  const exePath = path.join(resolvedPub, "ZalvryxPulseX.exe");
  if (requireExe && !fs.existsSync(exePath)) {
    return {
      ok: false,
      error: `No se encontró ZalvryxPulseX.exe en ${resolvedPub}.`,
    };
  }

  const version = readPkgVersion();
  const targetOut = path.resolve(outDir || path.join(ROOT_DIR, "artifacts", `pulse-x-v${version}`));
  fs.mkdirSync(targetOut, { recursive: true });

  const discovered = walkFiles(resolvedPub);
  if (discovered.length === 0) {
    return { ok: false, error: `No hay archivos en ${resolvedPub}.` };
  }

  let totalBytes = 0;
  const files = discovered.map((f) => {
    const st = fs.statSync(f.full);
    totalBytes += st.size;
    return {
      path: f.rel,
      size: st.size,
      sha256: sha256File(f.full),
    };
  });

  const shaSumsText = files.map((f) => `${f.sha256}  ${f.path}`).join("\n") + "\n";
  const manifest = {
    product: "ZalvryxPulseX",
    version,
    tfm: "net10.0-windows10.0.19041.0",
    arch: "win-x64",
    generated_at: new Date().toISOString(),
    total_files: files.length,
    total_bytes: totalBytes,
    files,
  };

  const shaSumsPath = path.join(targetOut, "SHA256SUMS.txt");
  const manifestPath = path.join(targetOut, "manifest.json");
  fs.writeFileSync(shaSumsPath, shaSumsText, "utf8");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  return {
    ok: true,
    version,
    publish_dir: resolvedPub,
    out_dir: targetOut,
    sha256sums_path: shaSumsPath,
    manifest_path: manifestPath,
    total_files: files.length,
    total_bytes: totalBytes,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  let publishDir;
  let outDir;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--publish-dir" && args[i + 1]) publishDir = args[++i];
    else if (args[i] === "--out" && args[i + 1]) outDir = args[++i];
  }
  const res = generateReleaseManifest({ publishDir, outDir });
  console.log(JSON.stringify(res, null, 2));
  if (!res.ok) process.exit(1);
}
