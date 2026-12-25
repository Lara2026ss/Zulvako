/**
 * ZULVAKO BLENDER + ROBLOX STUDIO SUITE v3.1 — WINDOWS 11 NATIVE BLENDER BRIDGE
 *
 * Full Windows 11 discovery & control:
 * 1. Persisted override (`data/blender-config.json`) or `BLENDER_PATH` env var
 * 2. Microsoft Store / MSIX App Execution Alias (`%LOCALAPPDATA%\Microsoft\WindowsApps\blender-launcher.exe`)
 *    NOTE: Windows 11 blocks spawning raw `C:\Program Files\WindowsApps\...\blender.exe` with EACCES;
 *    we automatically resolve Store installs to `blender-launcher.exe` which works for --background AND GUI!
 * 3. `where.exe blender` / `where.exe blender-launcher`
 * 4. Standard Program Files, Steam, Scoop, Chocolatey, LocalAppData\Programs, and Registry App Paths / .blend
 * 5. Active running Blender process inspection (`Get-CimInstance Win32_Process`)
 * 6. Auto-installable Blender startup bridge (`zulvako_blender_startup.py`) so manually opened
 *    Blender windows ALSO connect automatically to the MCP on port 9876!
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { logger } from "../logger.mjs";
import {
  findBlenderExecutable,
  getBlenderVersion,
  getWindowsAppAlias,
  pathExistsSafe,
  queryRunningBlenderWindows,
  queryWindowsStoreVersion,
} from "./blender/blender-discovery.mjs";

const DEFAULT_BLENDER_HOST = process.env.BLENDER_MCP_HOST || "127.0.0.1";
const DEFAULT_BLENDER_PORT = Number(process.env.BLENDER_MCP_PORT || 9876);

export class BlenderBridge {
  constructor(options = {}) {
    this.rootDir = options.rootDir;
    this.host = options.host || DEFAULT_BLENDER_HOST;
    this.port = Number(options.port || DEFAULT_BLENDER_PORT);
    this.daemonScript = path.join(this.rootDir, "blender", "zulvako_blender_daemon.py");
    this.configFile = path.join(this.rootDir, "data", "blender-config.json");
    this.managedChild = null;
  }

  _readSavedConfig() {
    try {
      if (!fs.existsSync(this.configFile)) return {};
      return JSON.parse(fs.readFileSync(this.configFile, "utf8").replace(/^\uFEFF/, ""));
    } catch {
      return {};
    }
  }

  setBlenderPath(customPath) {
    const resolved = customPath ? path.resolve(String(customPath)) : null;
    if (resolved && !pathExistsSafe(resolved)) {
      return { ok: false, error: `No existe el archivo especificado: ${resolved}` };
    }
    const cfg = this._readSavedConfig();
    if (resolved) cfg.blenderPath = resolved;
    else delete cfg.blenderPath;
    fs.mkdirSync(path.dirname(this.configFile), { recursive: true });
    fs.writeFileSync(this.configFile, JSON.stringify(cfg, null, 2) + "\n", "utf8");
    return { ok: true, blenderPath: resolved, configFile: this.configFile };
  }

  _getWindowsAppAlias() {
    return getWindowsAppAlias();
  }

  _queryWindowsStoreVersion() {
    return queryWindowsStoreVersion();
  }

  _queryRunningBlenderWindows() {
    return queryRunningBlenderWindows();
  }

  findExecutable() {
    return findBlenderExecutable(this._readSavedConfig());
  }

  resolveBlenderPath() {
    return this.findExecutable()?.path || null;
  }

  getVersion(found) {
    return getBlenderVersion(found);
  }

  installStartupBridge() {
    if (process.platform !== "win32") {
      return { ok: false, error: "Startup bridge auto-installer is tailored for Windows 11." };
    }
    const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const startupRoots = [];

    // 1. Standard %APPDATA%\Blender Foundation\Blender\<ver>\scripts\startup (ALWAYS include even if folder doesn't exist yet!)
    const appxInfo = this._queryWindowsStoreVersion();
    const detectedMinor = appxInfo?.version ? appxInfo.version.split(".").slice(0, 2).join(".") : "5.3";
    const stdBase = path.join(appData, "Blender Foundation", "Blender");
    startupRoots.push(path.join(stdBase, detectedMinor, "scripts", "startup"));
    if (fs.existsSync(stdBase)) {
      for (const d of fs.readdirSync(stdBase, { withFileTypes: true })) {
        if (d.isDirectory() && /^\d+\.\d+/.test(d.name)) {
          startupRoots.push(path.join(stdBase, d.name, "scripts", "startup"));
        }
      }
    }

    // 2. Microsoft Store MSIX virtualized Roaming
    const pkgsDir = path.join(localAppData, "Packages");
    if (fs.existsSync(pkgsDir)) {
      try {
        for (const pkg of fs.readdirSync(pkgsDir, { withFileTypes: true })) {
          if (pkg.isDirectory() && /^BlenderFoundation\.Blender/i.test(pkg.name)) {
            const msixBase = path.join(pkgsDir, pkg.name, "LocalCache", "Roaming", "Blender Foundation", "Blender");
            if (fs.existsSync(msixBase)) {
              for (const d of fs.readdirSync(msixBase, { withFileTypes: true })) {
                if (d.isDirectory() && /^\d+\.\d+/.test(d.name)) {
                  startupRoots.push(path.join(msixBase, d.name, "scripts", "startup"));
                }
              }
            }
          }
        }
      } catch {}
    }

    if (startupRoots.length === 0) {
      // Fallback: derive major.minor from Store version if available
      const appx = this._queryWindowsStoreVersion();
      const mm = appx?.version ? appx.version.split(".").slice(0, 2).join(".") : "5.3";
      startupRoots.push(path.join(stdBase, mm, "scripts", "startup"));
    }

    const daemonPathLiteral = JSON.stringify(this.daemonScript);
    const loaderSource = `"""
Zulvako Blender Auto-Start Bridge (loaded automatically by Blender on startup).
Starts the Zulvako TCP JSON-RPC bridge on 127.0.0.1:${this.port} if not already bound.
"""
import importlib.util
import os
import socket

DAEMON_PATH = ${daemonPathLiteral}
HOST = os.environ.get("BLENDER_MCP_HOST", "127.0.0.1")
PORT = int(os.environ.get("BLENDER_MCP_PORT", "${this.port}"))

def _port_in_use(host, port):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.3)
    try:
        return s.connect_ex((host, port)) == 0
    finally:
        s.close()

def _deferred_start():
    if _port_in_use(HOST, PORT):
        return None
    try:
        spec = importlib.util.spec_from_file_location("zulvako_blender_daemon", DAEMON_PATH)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        mod.main()
    except Exception as exc:
        print(f"[Zulvako Blender Startup] Failed to start bridge: {exc}")
    return None

def register():
    if not os.path.exists(DAEMON_PATH):
        return
    if _port_in_use(HOST, PORT):
        return
    try:
        import bpy
        if bpy.app.background:
            # In --background mode when --python zulvako_blender_daemon.py is passed, let --python handle startup
            return
        bpy.app.timers.register(_deferred_start, first_interval=1.0)
    except Exception as exc:
        print(f"[Zulvako Blender Startup] Timer registration failed: {exc}")

def unregister():
    pass
`;

    const installed = [];
    for (const dir of [...new Set(startupRoots)]) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        const dest = path.join(dir, "zulvako_blender_startup.py");
        fs.writeFileSync(dest, loaderSource, "utf8");
        installed.push(dest);
      } catch {}
    }

    return {
      ok: installed.length > 0,
      installedPaths: installed,
      daemonScript: this.daemonScript,
      port: this.port,
      note: "Al abrir Blender normalmente en Windows 11, el puente Zulvako se activará automáticamente en el puerto " + this.port + ".",
    };
  }

  sendCommand(action, params = {}, timeoutMs = 120_000) {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      let buf = "";
      let settled = false;

      const finish = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) reject(err);
        else resolve(val);
      };

      const timer = setTimeout(() => {
        socket.destroy();
        finish(new Error(`Timeout (${timeoutMs}ms) waiting for Blender daemon on ${this.host}:${this.port}`));
      }, timeoutMs);
      timer.unref?.();

      socket.on("connect", () => {
        socket.write(JSON.stringify({ action, params }) + "\n");
      });

      socket.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const idx = buf.indexOf("\n");
        if (idx !== -1) {
          const line = buf.slice(0, idx);
          socket.end();
          try {
            finish(null, JSON.parse(line));
          } catch {
            finish(new Error(`Invalid JSON from Blender daemon: ${line.slice(0, 200)}`));
          }
        }
      });

      socket.on("error", (err) => finish(err));
      socket.on("close", () => finish(new Error("Blender daemon closed connection before responding")));
    });
  }

  async isAlive() {
    try {
      const res = await this.sendCommand("ping", {}, 2500);
      return res && res.ok ? res : null;
    } catch {
      return null;
    }
  }

  async _isPortOpen(timeoutMs = 600) {
    return new Promise((resolve) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        try { sock.destroy(); } catch {}
        resolve(val);
      };
      const t = setTimeout(() => finish(false), timeoutMs);
      t.unref?.();
      sock.once("connect", () => { clearTimeout(t); finish(true); });
      sock.once("error", () => { clearTimeout(t); finish(false); });
    });
  }

  backupBlend(blendPath) {
    if (!blendPath || !fs.existsSync(blendPath)) {
      return { ok: false, error: `Archivo .blend no encontrado para respaldo: ${blendPath}` };
    }
    const resolved = path.resolve(blendPath);
    const dir = path.dirname(resolved);
    const base = path.basename(resolved, path.extname(resolved));
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const backupDir = path.join(dir, ".zulvako_blend_backups");
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `${base}_${stamp}.blend`);
    fs.copyFileSync(resolved, backupPath);
    return { ok: true, originalPath: resolved, backupPath, bytes: fs.statSync(backupPath).size };
  }

  async getStatus(opts = {}) {
    const force = Boolean(opts?.refresh);
    const now = Date.now();
    if (force || !this._statusCache || now - this._statusCacheAt > 300_000) {
      const found = this.findExecutable();
      const version = this.getVersion(found);
      this._statusCache = { found, version };
      this._statusCacheAt = now;
    }
    const { found, version } = this._statusCache;
    const daemon = await this.isAlive();
    const portConflict = !daemon && (await this._isPortOpen(500));
    const runningProcesses = daemon ? this._queryRunningBlenderWindows() : [];
    const daemonExists = fs.existsSync(this.daemonScript);
    return {
      ok: true,
      installed: Boolean(found),
      executable: found?.path || null,
      detectionSource: found?.source || null,
      isStoreInstall: Boolean(found?.isStoreLauncher),
      version: daemon?.blender_version ? `Blender ${daemon.blender_version}` : version,
      daemonRunning: Boolean(daemon),
      daemonScriptExists: daemonExists,
      daemonInfo: daemon,
      portConflict,
      conflictHint: portConflict
        ? `El puerto ${this.port} está ocupado por otro proceso (p. ej. Blender Lab MCP oficial o mcp-for-blender). Desactiva uno de los dos add-ons o cambia BLENDER_MCP_PORT.`
        : null,
      runningBlenderProcesses: runningProcesses.length,
      host: this.host,
      port: this.port,
      daemonScript: this.daemonScript,
      installHint: found
        ? null
        : "Instala Blender con: winget install BlenderFoundation.Blender (o configura la ruta con Blender(operation='set_blender_path')).",
    };
  }

  windowControl(action = "focus") {
    if (process.platform !== "win32") {
      return { ok: false, error: "windowControl is Windows 11 native." };
    }
    const rawAct = String(action || "focus").toLowerCase();
    const swMap = { minimize: 6, maximize: 3, restore: 9, focus: 9, bring_to_front: 9, list: 9 };
    const act = Object.hasOwn(swMap, rawAct) ? rawAct : "focus";
    const swCode = swMap[act];
    const psScript = `
$procs = Get-Process -Name "blender" -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
if (-not $procs) {
  Write-Output '{"ok":false,"windows":0,"error":"No visible Blender GUI window found."}'
  exit 0
}
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ZulvakoWin32 {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$list = @()
foreach ($p in $procs) {
  if ("${act}" -ne "list") {
    [ZulvakoWin32]::ShowWindowAsync($p.MainWindowHandle, ${swCode}) | Out-Null
    if ("${act}" -in @("focus","bring_to_front","maximize","restore")) {
      [ZulvakoWin32]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
    }
  }
  $list += @{ pid = $p.Id; title = $p.MainWindowTitle }
}
@{ ok = $true; action = "${act}"; windows = $list } | ConvertTo-Json -Compress
`;
    try {
      const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", psScript], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 6000,
      });
      if (r.status === 0 && r.stdout.trim()) {
        return JSON.parse(r.stdout.trim());
      }
      return { ok: false, error: r.stderr || "PowerShell windowControl failed" };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async launch({ blendFile = null, gui = false, bringToFront = true } = {}) {
    const alive = await this.isAlive();
    if (alive) {
      // CRITICAL FIX: If caller wants LIVE GUI (`gui: true`) and existing daemon is hidden `--background`,
      // automatically shut down the hidden daemon and launch a REAL visible GUI window!
      if (gui && alive.background === true) {
        logger.info("Switching Blender bridge from hidden background mode to LIVE GUI window...");
        await this.stop();
        await new Promise((r) => setTimeout(r, 600));
      } else {
        if (gui && bringToFront && process.platform === "win32") {
          this.windowControl("focus");
        }
        return { ok: true, alreadyRunning: true, ...alive };
      }
    }
    const found = this.findExecutable();
    if (!found) {
      return {
        ok: false,
        errorCode: "BLENDER_NOT_INSTALLED",
        error: "No se encontró Blender en esta máquina Windows 11.",
        installHint:
          "Instala Blender con `winget install BlenderFoundation.Blender` o define la ruta con Blender(operation='set_blender_path', path='...').",
      };
    }
    if (!fs.existsSync(this.daemonScript)) {
      return { ok: false, error: `No se encontró el daemon de Blender en ${this.daemonScript}` };
    }

    const args = [];
    if (!gui) args.push("--background");
    if (blendFile && fs.existsSync(blendFile)) args.push(path.resolve(blendFile));
    args.push("--python", this.daemonScript);

    const beforePids = new Set(this._queryRunningBlenderWindows().map((p) => Number(p.ProcessId)));
    const logPath = !gui ? path.join(os.tmpdir(), `zulvako_blender_${Date.now()}.log`) : null;
    let logFd = null;
    if (logPath) {
      try { logFd = fs.openSync(logPath, "w"); } catch { logFd = null; }
    }

    const child = spawn(found.path, args, {
      detached: true,
      stdio: logFd !== null ? ["ignore", logFd, logFd] : "ignore",
      windowsHide: !gui,
      env: { ...process.env, BLENDER_MCP_HOST: this.host, BLENDER_MCP_PORT: String(this.port) },
    });
    if (logFd !== null) {
      try { fs.closeSync(logFd); } catch {}
    }
    child.unref();
    this.managedChild = child;

    logger.info("Launched Blender process", { pid: child.pid, gui, port: this.port, exe: found.path, source: found.source });

    for (let i = 0; i < 55; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const ping = await this.isAlive();
      if (ping) {
        let resolvedPid = child.pid;
        if (found.isStoreLauncher) {
          const afterProcs = this._queryRunningBlenderWindows();
          const realProc = afterProcs.find((p) => !beforePids.has(Number(p.ProcessId))) || afterProcs[0];
          if (realProc?.ProcessId) resolvedPid = Number(realProc.ProcessId);
        }
        if (gui && bringToFront && process.platform === "win32") {
          this.windowControl("focus");
        }
        if (logPath) {
          try { fs.unlinkSync(logPath); } catch {}
        }
        return {
          ok: true,
          started: true,
          pid: resolvedPid,
          launcherPid: found.isStoreLauncher ? child.pid : undefined,
          gui,
          executable: found.path,
          detectionSource: found.source,
          ...ping,
        };
      }
    }
    let startupLogTail = "";
    if (logPath && fs.existsSync(logPath)) {
      try {
        startupLogTail = fs.readFileSync(logPath, "utf8").split(/\r?\n/).slice(-12).join("\n");
      } catch {}
      try { fs.unlinkSync(logPath); } catch {}
    }
    return {
      ok: false,
      errorCode: "BLENDER_DAEMON_TIMEOUT",
      error: `Blender inició (pid=${child.pid}, exe=${found.path}) pero el daemon remoto no respondió en ${this.host}:${this.port}.${startupLogTail ? `\nLog:\n${startupLogTail}` : ""}`,
    };
  }

  async stop() {
    const alive = await this.isAlive();
    if (!alive) return { ok: true, stopped: false, message: "Blender daemon is not running." };
    try {
      return await this.sendCommand("shutdown", {}, 5000);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async ensureAndSend(action, params = {}, timeoutMs = 120_000, launchOpts = {}) {
    const alive = await this.isAlive();
    if (!alive) {
      const started = await this.launch(launchOpts);
      if (!started.ok) return started;
    }
    try {
      return await this.sendCommand(action, params, timeoutMs);
    } catch (err) {
      return { ok: false, errorCode: "BLENDER_RPC_ERROR", error: err.message };
    }
  }
}
