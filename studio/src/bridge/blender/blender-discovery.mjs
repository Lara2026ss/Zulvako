import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function pathExistsSafe(p) {
  if (!p) return false;
  try {
    if (fs.existsSync(p)) return true;
  } catch {}
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

export function getWindowsAppAlias() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const winApps = path.join(localAppData, "Microsoft", "WindowsApps");
  for (const c of [path.join(winApps, "blender-launcher.exe"), path.join(winApps, "blender.exe")]) {
    if (pathExistsSafe(c)) return c;
  }
  if (fs.existsSync(winApps)) {
    try {
      for (const entry of fs.readdirSync(winApps, { withFileTypes: true })) {
        if (entry.isDirectory() && /^BlenderFoundation\.Blender/i.test(entry.name)) {
          for (const exeName of ["blender-launcher.exe", "blender.exe"]) {
            const p = path.join(winApps, entry.name, exeName);
            if (pathExistsSafe(p)) return p;
          }
        }
      }
    } catch {}
  }
  return null;
}

export function queryWindowsStoreVersion() {
  if (process.platform !== "win32") return null;
  try {
    const r = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "$p = Get-AppxPackage -Name '*Blender*' | Select-Object -First 1; if ($p) { Write-Output ($p.Version + '|' + $p.InstallLocation) }",
      ],
      { encoding: "utf8", windowsHide: true, timeout: 5000 }
    );
    if (r.status === 0 && r.stdout.trim()) {
      const [version, installLocation] = r.stdout.trim().split("|");
      return { version: version || null, installLocation: installLocation || null };
    }
  } catch {}
  return null;
}

export function queryRunningBlenderWindows() {
  if (process.platform !== "win32") return [];
  try {
    const r = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name LIKE 'blender%'\" | Select-Object ProcessId,Name,ExecutablePath | ConvertTo-Json -Compress",
      ],
      { encoding: "utf8", windowsHide: true, timeout: 4000 }
    );
    if (r.status === 0 && r.stdout.trim()) {
      const parsed = JSON.parse(r.stdout.trim());
      return Array.isArray(parsed) ? parsed : [parsed];
    }
  } catch {}
  return [];
}

export function findBlenderExecutable(saved = {}) {
  const candidates = [];
  if (saved.blenderPath) candidates.push({ path: saved.blenderPath, source: "saved_config" });
  if (process.env.BLENDER_PATH) candidates.push({ path: process.env.BLENDER_PATH, source: "env:BLENDER_PATH" });

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const baseDirs = [
      "C:\\Program Files\\Blender Foundation",
      "D:\\Program Files\\Blender Foundation",
      "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Blender",
      "D:\\SteamLibrary\\steamapps\\common\\Blender",
      path.join(os.homedir(), "scoop", "apps", "blender", "current"),
      path.join(localAppData, "Programs", "Blender Foundation"),
      "C:\\ProgramData\\chocolatey\\lib\\blender\\tools",
    ];
    for (const base of baseDirs) {
      if (!fs.existsSync(base)) continue;
      const direct = path.join(base, "blender.exe");
      if (fs.existsSync(direct)) candidates.push({ path: direct, source: "standard_dir" });
      try {
        const subdirs = fs
          .readdirSync(base, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => d.name)
          .sort()
          .reverse();
        for (const sub of subdirs) {
          const exe = path.join(base, sub, "blender.exe");
          if (fs.existsSync(exe)) candidates.push({ path: exe, source: "standard_subdir" });
        }
      } catch {}
    }

    const storeAlias = getWindowsAppAlias();
    if (storeAlias) {
      candidates.push({ path: storeAlias, source: "microsoft_store_alias", isStoreLauncher: true });
    }

    for (const binName of ["blender", "blender-launcher"]) {
      try {
        const res = spawnSync("where.exe", [binName], { encoding: "utf8", windowsHide: true, timeout: 4000 });
        if (res.status === 0 && res.stdout) {
          for (const line of res.stdout.split(/\r?\n/)) {
            const p = line.trim();
            if (p) {
              candidates.push({
                path: p,
                source: `PATH:${binName}`,
                isStoreLauncher: /WindowsApps/i.test(p),
              });
            }
          }
        }
      } catch {}
    }
  } else if (process.platform === "darwin") {
    candidates.push({ path: "/Applications/Blender.app/Contents/MacOS/Blender", source: "macos_app" });
  } else {
    try {
      const res = spawnSync("which", ["blender"], { encoding: "utf8", timeout: 4000 });
      if (res.status === 0 && res.stdout.trim()) {
        candidates.push({ path: res.stdout.trim().split(/\r?\n/)[0], source: "PATH" });
      }
    } catch {}
  }

  for (const c of candidates) {
    if (!c.path) continue;
    if (/\\Program Files\\WindowsApps\\/i.test(c.path)) {
      const alias = getWindowsAppAlias();
      if (alias) return { path: alias, source: "microsoft_store_alias_redirect", isStoreLauncher: true };
    }
    if (pathExistsSafe(c.path)) return c;
  }
  return null;
}

export function getBlenderVersion(found) {
  if (!found?.path) return null;
  if (found.isStoreLauncher || /blender-launcher\.exe$/i.test(found.path)) {
    const appx = queryWindowsStoreVersion();
    return appx?.version ? `Blender ${appx.version} (Microsoft Store)` : "Blender (Microsoft Store)";
  }
  try {
    const r = spawnSync(found.path, ["--version"], { encoding: "utf8", windowsHide: true, timeout: 8000 });
    if (r.status === 0 && r.stdout) return r.stdout.split(/\r?\n/)[0]?.trim() || null;
  } catch {}
  return null;
}
