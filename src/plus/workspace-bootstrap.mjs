/**
 * ZALVRYX PLUS v9.7.0 — WORKSPACE BOOTSTRAP & PARALLEL BATCH FILE READER
 * Single-call startup context for Gemini App: tree, git state, manifests, local rules, skills, and runtime health.
 * Parallel multi-file reader with hash_short ready for atomic files.multiPatch chaining.
 */

import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { validateSafePath } from "../../host/src/security/guards.mjs";
import { detectPwsh } from "../../host/src/domains/shell-session.mjs";
import { fileTree, readFileSymbol, sha256Short } from "./file-edit-helpers.mjs";

const execFileAsync = promisify(execFile);

async function probeBin(cmd, args = ["--version"], timeout = 2500) {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      timeout,
      windowsHide: true,
      encoding: "utf8",
    });
    const line = String(stdout || stderr || "").trim().split(/\r?\n/)[0] || "ok";
    return { available: true, version: line.slice(0, 80) };
  } catch {
    return { available: false, version: null };
  }
}

async function probeGitState(root) {
  try {
    const [branchRes, statusRes, logRes] = await Promise.all([
      execFileAsync("git", ["branch", "--show-current"], { cwd: root, timeout: 3000, windowsHide: true, encoding: "utf8" }).catch(() => null),
      execFileAsync("git", ["status", "--short"], { cwd: root, timeout: 3000, windowsHide: true, encoding: "utf8" }).catch(() => null),
      execFileAsync("git", ["log", "-n", "1", "--oneline"], { cwd: root, timeout: 3000, windowsHide: true, encoding: "utf8" }).catch(() => null),
    ]);
    if (!branchRes && !statusRes && !logRes) return { is_repo: false };
    const statusLines = String(statusRes?.stdout || "").trim().split(/\r?\n/).filter(Boolean);
    return {
      is_repo: true,
      branch: String(branchRes?.stdout || "").trim() || "DETACHED",
      last_commit: String(logRes?.stdout || "").trim() || null,
      dirty_count: statusLines.length,
      status_short: statusLines.slice(0, 25),
      status_truncated: statusLines.length > 25,
    };
  } catch {
    return { is_repo: false };
  }
}

function detectManifests(root) {
  const found = [];
  const pkgPath = path.join(root, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      found.push({
        type: "package.json",
        name: pkg.name || null,
        version: pkg.version || null,
        scripts: Object.keys(pkg.scripts || {}),
      });
    } catch {
      found.push({ type: "package.json", parse_error: true });
    }
  }
  const pyproj = path.join(root, "pyproject.toml");
  if (fs.existsSync(pyproj)) found.push({ type: "pyproject.toml" });
  if (fs.existsSync(path.join(root, "Cargo.toml"))) found.push({ type: "Cargo.toml" });
  if (fs.existsSync(path.join(root, "go.mod"))) found.push({ type: "go.mod" });

  try {
    const entries = fs.readdirSync(root, { withFileTypes: true });
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith(".csproj")) {
        found.push({ type: "csproj", file: e.name });
      } else if (e.isDirectory() && (e.name === "services" || e.name === "src")) {
        const sub = path.join(root, e.name);
        try {
          for (const d of fs.readdirSync(sub, { withFileTypes: true })) {
            if (!d.isDirectory()) continue;
            const nested = path.join(sub, d.name);
            for (const f of fs.readdirSync(nested, { withFileTypes: true })) {
              if (f.isFile() && f.name.endsWith(".csproj")) {
                found.push({ type: "csproj", file: `${e.name}/${d.name}/${f.name}` });
              }
            }
          }
        } catch {}
      }
    }
  } catch {}
  return found.slice(0, 12);
}

function readRuleSummaries(root, maxPerFile = 600) {
  const candidates = ["AGENTS.md", "GEMINI.md", "README.md"];
  const rules = {};
  for (const name of candidates) {
    const p = path.join(root, name);
    if (!fs.existsSync(p)) continue;
    try {
      const txt = fs.readFileSync(p, "utf8").replace(/^\uFEFF/, "").trim();
      rules[name] = txt.length > maxPerFile ? `${txt.slice(0, maxPerFile)}...` : txt;
    } catch {}
  }
  return rules;
}

function listLocalSkills(root) {
  const dirs = [
    path.join(root, "skills"),
    path.join(os.homedir(), ".gemini", "skills"),
  ];
  const names = new Set();
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    try {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) names.add(e.name);
      }
    } catch {}
  }
  return [...names].slice(0, 30);
}

export async function workspaceBootstrap(targetPath, opts = {}, deps = {}) {
  const root = validateSafePath(String(targetPath || process.cwd()), { mustExist: true });
  const depth = Math.min(Math.max(Number(opts.depth || 2), 1), 4);
  const includeRules = opts.include_rules !== false;
  const includeSkills = opts.include_skills !== false;

  const treeRes = fileTree({ path: root, depth, include_sizes: false });
  const [gitState, python, ffmpeg, ytdlp, dotnet, blender] = await Promise.all([
    probeGitState(root),
    probeBin("python", ["--version"]),
    probeBin("ffmpeg", ["-version"]),
    probeBin("yt-dlp", ["--version"]),
    probeBin("dotnet", ["--version"]),
    probeBin("blender", ["--version"]),
  ]);

  let ytdlpInfo = ytdlp;
  if (!ytdlpInfo.available && python.available) {
    const pyYt = await probeBin("python", ["-m", "yt_dlp", "--version"]);
    if (pyYt.available) ytdlpInfo = { available: true, version: pyYt.version, via: "python -m yt_dlp" };
  }
  let dotnetInfo = dotnet;
  if (!dotnetInfo.available) {
    const localApp = process.env.LOCALAPPDATA || path.join(process.env.USERPROFILE || "", "AppData", "Local");
    const fallbackDotnet = path.join(localApp, "Microsoft", "dotnet", "dotnet.exe");
    if (fs.existsSync(fallbackDotnet)) {
      const fb = await probeBin(fallbackDotnet, ["--version"]);
      if (fb.available) dotnetInfo = { ...fb, path: fallbackDotnet, source: "localappdata" };
    }
  }

  let pulseStatus = { available: false };
  if (typeof deps.getPulseStatus === "function") {
    try {
      const ps = await deps.getPulseStatus();
      pulseStatus = {
        available: Boolean(ps?.running || ps?.service_exe_exists),
        running: Boolean(ps?.running),
        exe_exists: Boolean(ps?.service_exe_exists),
      };
    } catch {}
  }

  let cdpStatus = { available: false };
  if (typeof deps.getCdpStatus === "function") {
    try {
      const cs = await deps.getCdpStatus();
      cdpStatus = { available: Boolean(cs?.available || cs?.connected || cs?.running) };
    } catch {}
  }

  const pwsh = detectPwsh();

  return {
    ok: true,
    root,
    truncated: Boolean(treeRes?.truncated),
    tree: treeRes?.tree || treeRes?.entries || treeRes,
    git: gitState,
    manifests: detectManifests(root),
    ...(includeRules ? { rules: readRuleSummaries(root) } : {}),
    ...(includeSkills ? { skills: listLocalSkills(root) } : {}),
    runtimes: {
      node: process.version,
      pwsh: pwsh.available ? { available: true, version: pwsh.version } : { available: false, fallback: "powershell.exe 5.1" },
      python,
      ffmpeg,
      yt_dlp: ytdlpInfo,
      dotnet: dotnetInfo,
      blender,
      pulse_x: pulseStatus,
      cdp: cdpStatus,
    },
  };
}

export async function filesReadBatch(requests = [], opts = {}) {
  const items = Array.isArray(requests) ? requests : [];
  if (items.length === 0) {
    return { ok: false, error: "Se requiere un arreglo 'requests' no vacío." };
  }
  const maxTotalChars = Math.min(Math.max(Number(opts.max_total_chars || 48_000), 1_000), 200_000);
  const perFileCap = Math.min(Math.max(Number(opts.max_chars_per_file || 16_000), 500), maxTotalChars);

  const rawResults = await Promise.all(
    items.slice(0, 24).map(async (req) => {
      const r = typeof req === "string" ? { path: req } : (req || {});
      const target = String(r.path || "").trim();
      if (!target) return { path: "", ok: false, error: "Falta 'path'." };
      let safePath;
      try {
        safePath = validateSafePath(target, { mustExist: true });
      } catch (err) {
        return { path: target, ok: false, error: err?.message || String(err) };
      }

      try {
        if (r.symbol) {
          const sym = readFileSymbol({ path: safePath, name: String(r.symbol), context: r.context || 0 });
          if (!sym?.ok) return { path: safePath, ok: false, error: sym?.error || `Símbolo '${r.symbol}' no encontrado.` };
          const text = String(sym.content || "");
          return {
            path: safePath,
            ok: true,
            symbol: r.symbol,
            hash_short: sym.hash_short || sha256Short(await fsp.readFile(safePath)),
            start_line: sym.start_line,
            end_line: sym.end_line,
            content: text,
            truncated: false,
          };
        }

        const buf = await fsp.readFile(safePath);
        const hashShort = sha256Short(buf);
        const fullText = buf.toString("utf8").replace(/^\uFEFF/, "");
        const lines = fullText.split(/\r?\n/);
        let content = fullText;
        let startLine = 1;
        let endLine = lines.length;

        const reqStart = r.start_line ?? r.startLine ?? r.start;
        const reqEnd = r.end_line ?? r.endLine ?? r.end;
        if (reqStart !== undefined || reqEnd !== undefined) {
          startLine = Math.max(1, Number(reqStart || 1));
          endLine = reqEnd !== undefined ? Math.min(lines.length, Number(reqEnd)) : lines.length;
          content = lines.slice(startLine - 1, endLine).join("\n");
        }

        const limit = Math.min(Number(r.max_chars || perFileCap), perFileCap);
        let truncated = false;
        if (content.length > limit) {
          content = content.slice(0, limit);
          truncated = true;
        }

        return {
          path: safePath,
          ok: true,
          hash_short: hashShort,
          line_count: lines.length,
          start_line: startLine,
          end_line: endLine,
          truncated,
          content,
        };
      } catch (err) {
        return { path: safePath, ok: false, error: err?.message || String(err) };
      }
    })
  );

  let usedChars = 0;
  let batchTruncated = false;
  const finalItems = rawResults.map((entry) => {
    if (!entry.ok || typeof entry.content !== "string") return entry;
    const remaining = maxTotalChars - usedChars;
    if (remaining <= 0) {
      batchTruncated = true;
      return { ...entry, content: "", truncated: true, note: "max_total_chars alcanzado" };
    }
    if (entry.content.length > remaining) {
      usedChars += remaining;
      batchTruncated = true;
      return { ...entry, content: entry.content.slice(0, remaining), truncated: true };
    }
    usedChars += entry.content.length;
    return entry;
  });

  return {
    ok: true,
    count: finalItems.length,
    total_chars: usedChars,
    truncated: batchTruncated,
    files: finalItems,
  };
}
