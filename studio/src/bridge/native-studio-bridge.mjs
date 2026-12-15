/**
 * ZALVRYX ROBLOX + BLENDER SUITE v4.0 — NATIVE ROBLOX STUDIO BRIDGE
 *
 * Wraps Roblox's official C++ `StudioMCP.exe` over stdio JSON-RPC AND provides:
 * 1. Zero-popup native connection to all open Roblox Studio windows (Edit, Server, Client DataModels).
 * 2. Automatic live injection of `ZalvryxRobloxBridge.lua` (`_G.__ZALVRYX_DISPATCH`) into Studio
 *    via `execute_luau` so ALL 200+ Zalvryx domain handlers work WITHOUT HTTP permissions or Studio restarts!
 * 3. Direct access to all official C++ StudioMCP tools (`save_place`, `screen_capture`, `start_stop_play`,
 *    `user_keyboard_input`, `user_mouse_input`, `character_navigation`, `open_cloud_invoke`, AI generators, etc.).
 * 4. Windows 11 `RobloxStudioBeta.exe` launcher, window focus/maximize, and clean `Baseplate.rbxlx` generator.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { logger } from "../logger.mjs";

export function generateCleanBaseplateRbxlx(placeTitle = "Zalvryx Baseplate") {
  return `<roblox xmlns:xmime="http://www.w3.org/2005/05/xmlmime" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="http://www.roblox.com/roblox.xsd" version="4">
  <External>null</External>
  <External>nil</External>
  <Item class="Workspace" referent="RBX0001">
    <Properties>
      <string name="Name">Workspace</string>
      <float name="Gravity">196.2</float>
      <bool name="StreamingEnabled">true</bool>
    </Properties>
    <Item class="Camera" referent="RBX0002">
      <Properties>
        <string name="Name">Camera</string>
        <CoordinateFrame name="CFrame">
          <X>0</X><Y>22</Y><Z>32</Z>
          <R00>1</R00><R01>0</R01><R02>0</R02>
          <R10>0</R10><R11>0.89442718</R11><R12>0.44721359</R12>
          <R20>0</R20><R21>-0.44721359</R21><R22>0.89442718</R22>
        </CoordinateFrame>
        <float name="FieldOfView">70</float>
      </Properties>
    </Item>
    <Item class="Terrain" referent="RBX0003">
      <Properties>
        <string name="Name">Terrain</string>
        <bool name="Anchored">true</bool>
      </Properties>
    </Item>
    <Item class="Part" referent="RBX0004">
      <Properties>
        <string name="Name">Baseplate</string>
        <bool name="Anchored">true</bool>
        <bool name="Locked">true</bool>
        <Vector3 name="size"><X>2048</X><Y>16</Y><Z>2048</Z></Vector3>
        <CoordinateFrame name="CFrame">
          <X>0</X><Y>-8</Y><Z>0</Z>
          <R00>1</R00><R01>0</R01><R02>0</R02>
          <R10>0</R10><R11>1</R11><R12>0</R12>
          <R20>0</R20><R21>0</R21><R22>1</R22>
        </CoordinateFrame>
        <Color3uint8 name="Color3uint8">4284702562</Color3uint8>
        <token name="Material">256</token>
      </Properties>
      <Item class="Texture" referent="RBX0005">
        <Properties>
          <string name="Name">Texture</string>
          <Content name="Texture"><url>rbxassetid://6372755229</url></Content>
          <token name="Face">1</token>
          <float name="StudsPerTileU">8</float>
          <float name="StudsPerTileV">8</float>
          <float name="Transparency">0.8</float>
        </Properties>
      </Item>
    </Item>
    <Item class="SpawnLocation" referent="RBX0006">
      <Properties>
        <string name="Name">SpawnLocation</string>
        <bool name="Anchored">true</bool>
        <bool name="Neutral">true</bool>
        <int name="Duration">0</int>
        <Vector3 name="size"><X>12</X><Y>1</Y><Z>12</Z></Vector3>
        <CoordinateFrame name="CFrame">
          <X>0</X><Y>0.5</Y><Z>0</Z>
          <R00>1</R00><R01>0</R01><R02>0</R02>
          <R10>0</R10><R11>1</R11><R12>0</R12>
          <R20>0</R20><R21>0</R21><R22>1</R22>
        </CoordinateFrame>
      </Properties>
      <Item class="Decal" referent="RBX0007">
        <Properties>
          <string name="Name">Decal</string>
          <Content name="Texture"><url>rbxasset://textures/SpawnLocation.png</url></Content>
          <token name="Face">1</token>
        </Properties>
      </Item>
    </Item>
  </Item>
  <Item class="Lighting" referent="RBX0010">
    <Properties>
      <string name="Name">Lighting</string>
      <float name="Brightness">3</float>
      <float name="ClockTime">14.5</float>
      <bool name="GlobalShadows">true</bool>
      <Color3 name="Ambient"><R>0.27</R><G>0.27</G><B>0.27</B></Color3>
      <Color3 name="OutdoorAmbient"><R>0.5</R><G>0.5</G><B>0.5</B></Color3>
    </Properties>
    <Item class="Atmosphere" referent="RBX0011">
      <Properties>
        <string name="Name">Atmosphere</string>
        <float name="Density">0.3</float>
      </Properties>
    </Item>
    <Item class="Sky" referent="RBX0012">
      <Properties><string name="Name">Sky</string></Properties>
    </Item>
  </Item>
  <Item class="ReplicatedFirst" referent="RBX0020"><Properties><string name="Name">ReplicatedFirst</string></Properties></Item>
  <Item class="ReplicatedStorage" referent="RBX0021"><Properties><string name="Name">ReplicatedStorage</string></Properties></Item>
  <Item class="ServerScriptService" referent="RBX0022"><Properties><string name="Name">ServerScriptService</string></Properties></Item>
  <Item class="ServerStorage" referent="RBX0023"><Properties><string name="Name">ServerStorage</string></Properties></Item>
  <Item class="StarterGui" referent="RBX0024"><Properties><string name="Name">StarterGui</string></Properties></Item>
  <Item class="StarterPack" referent="RBX0025"><Properties><string name="Name">StarterPack</string></Properties></Item>
  <Item class="StarterPlayer" referent="RBX0026">
    <Properties><string name="Name">StarterPlayer</string></Properties>
    <Item class="StarterPlayerScripts" referent="RBX0027"><Properties><string name="Name">StarterPlayerScripts</string></Properties></Item>
    <Item class="StarterCharacterScripts" referent="RBX0028"><Properties><string name="Name">StarterCharacterScripts</string></Properties></Item>
  </Item>
  <Item class="SoundService" referent="RBX0029"><Properties><string name="Name">SoundService</string></Properties></Item>
  <Item class="Teams" referent="RBX0030"><Properties><string name="Name">Teams</string></Properties></Item>
  <Item class="TextChatService" referent="RBX0031"><Properties><string name="Name">TextChatService</string></Properties></Item>
</roblox>
`;
}

export class NativeStudioBridge {
  constructor(options = {}) {
    this.rootDir = options.rootDir;
    this.enabled = options.enabled !== false;
    this.child = null;
    this.startingPromise = null;
    this.nextRpcId = 1;
    this.pendingRpc = new Map();
    this.stdoutBuf = "";
    this.activeStudioId = null;
    this.injectedStudios = new Set();
  }

  findRobloxBinaries() {
    if (process.platform === "darwin") {
      const studioApp = "/Applications/RobloxStudio.app/Contents/MacOS/RobloxStudio";
      const mcpBin = "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP";
      return {
        studioExe: fs.existsSync(studioApp) ? studioApp : null,
        studioMcpExe: fs.existsSync(mcpBin) ? mcpBin : null,
      };
    }

    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const versionsDirs = [
      path.join(localAppData, "Roblox", "Versions"),
      "C:\\Program Files (x86)\\Roblox\\Versions",
      "C:\\Program Files\\Roblox\\Versions",
    ];

    const foundVersions = [];
    for (const vDir of versionsDirs) {
      if (!fs.existsSync(vDir)) continue;
      try {
        for (const entry of fs.readdirSync(vDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const fullDir = path.join(vDir, entry.name);
          const studioExe = path.join(fullDir, "RobloxStudioBeta.exe");
          if (fs.existsSync(studioExe)) {
            const stat = fs.statSync(studioExe);
            const mcpExe = path.join(fullDir, "StudioMCP.exe");
            foundVersions.push({
              dir: fullDir,
              studioExe,
              studioMcpExe: fs.existsSync(mcpExe) ? mcpExe : null,
              mtimeMs: stat.mtimeMs,
            });
          }
        }
      } catch {}
    }

    foundVersions.sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (foundVersions.length > 0) {
      return {
        studioExe: foundVersions[0].studioExe,
        studioMcpExe: foundVersions[0].studioMcpExe,
        versionDir: foundVersions[0].dir,
      };
    }
    return { studioExe: null, studioMcpExe: null, versionDir: null };
  }

  windowControl(action = "focus") {
    if (process.platform !== "win32") return { ok: false, error: "Windows 11 only." };
    const act = String(action || "focus").toLowerCase();
    const swMap = { minimize: 6, maximize: 3, restore: 9, focus: 9, bring_to_front: 9 };
    const swCode = swMap[act] ?? 9;
    const psScript = `
$procs = Get-Process -Name "RobloxStudioBeta" -ErrorAction SilentlyContinue
if (-not $procs) {
  Write-Output '{"ok":false,"running":false,"windows":[]}'
  exit 0
}
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ZalvryxRbxWin32 {
  [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$list = @()
foreach ($p in $procs) {
  if ($p.MainWindowHandle -ne 0 -and "${act}" -ne "list") {
    [ZalvryxRbxWin32]::ShowWindowAsync($p.MainWindowHandle, ${swCode}) | Out-Null
    if ("${act}" -in @("focus","bring_to_front","maximize","restore")) {
      [ZalvryxRbxWin32]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
    }
  }
  $list += @{ pid = $p.Id; title = $p.MainWindowTitle; hasWindow = ($p.MainWindowHandle -ne 0) }
}
@{ ok = $true; running = $true; action = "${act}"; windows = $list } | ConvertTo-Json -Compress
`;
    try {
      const r = spawnSync("powershell.exe", ["-NoProfile", "-Command", psScript], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 5000,
      });
      if (r.status === 0 && r.stdout.trim()) return JSON.parse(r.stdout.trim());
      return { ok: false, error: r.stderr || "PowerShell windowControl failed" };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  async launchStudio({ placeFile = null, waitForConnect = true } = {}) {
    const bins = this.findRobloxBinaries();
    if (!bins.studioExe) {
      return { ok: false, errorCode: "STUDIO_NOT_INSTALLED", error: "No se encontró RobloxStudioBeta.exe en esta PC." };
    }
    const args = [];
    if (placeFile) args.push(path.resolve(placeFile));

    const child = spawn(bins.studioExe, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();

    await this.ensureStarted();

    if (waitForConnect) {
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 500));
        const studios = await this.listStudios({ waitIfEmpty: false });
        if (studios.ok && studios.studios.length > 0) {
          this.windowControl("focus");
          return {
            ok: true,
            pid: child.pid,
            executable: bins.studioExe,
            openedFile: placeFile ? path.resolve(placeFile) : null,
            connectedStudios: studios.studios,
          };
        }
      }
    }

    this.windowControl("focus");
    return {
      ok: true,
      pid: child.pid,
      executable: bins.studioExe,
      openedFile: placeFile ? path.resolve(placeFile) : null,
      note: "Roblox Studio iniciado; terminando de cargar Place.",
    };
  }

  async ensureStarted() {
    if (!this.enabled) return false;
    if (this.child && !this.child.killed) return true;
    if (this.startingPromise) return this.startingPromise;

    this.startingPromise = (async () => {
      try {
        const bins = this.findRobloxBinaries();
        if (!bins.studioMcpExe) return false;

        const child = spawn(bins.studioMcpExe, [], {
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        });
        this.child = child;
        this.stdoutBuf = "";

        child.stdout.on("data", (chunk) => {
          this.stdoutBuf += chunk.toString("utf8");
          const lines = this.stdoutBuf.split(/\r?\n/);
          this.stdoutBuf = lines.pop() || "";
          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed) continue;
            try {
              const msg = JSON.parse(trimmed);
              if (msg.id !== undefined && this.pendingRpc.has(msg.id)) {
                const entry = this.pendingRpc.get(msg.id);
                clearTimeout(entry.timer);
                this.pendingRpc.delete(msg.id);
                entry.resolve(msg);
              }
            } catch {}
          }
        });

        child.stderr.on("data", () => {});

        child.on("close", () => {
          this.child = null;
          this.injectedStudios.clear();
          for (const [id, entry] of this.pendingRpc.entries()) {
            clearTimeout(entry.timer);
            entry.reject(new Error("StudioMCP.exe exited"));
            this.pendingRpc.delete(id);
          }
        });

        await this._sendRpc(
          "initialize",
          {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "zalvryx-hybrid-bridge", version: "4.0.0" },
          },
          6000
        );
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        logger.info("Native StudioMCP.exe bridge started", { pid: child.pid, exe: bins.studioMcpExe });
        return true;
      } catch (err) {
        logger.warn("Native StudioMCP.exe failed to start", { error: err.message });
        return false;
      } finally {
        this.startingPromise = null;
      }
    })();

    return this.startingPromise;
  }

  async stop() {
    if (this.child) {
      try {
        this.child.kill();
      } catch {}
      this.child = null;
    }
    this.injectedStudios.clear();
  }

  _sendRpc(method, params = {}, timeoutMs = 30_000) {
    return new Promise((resolve, reject) => {
      if (!this.child || !this.child.stdin.writable) {
        return reject(new Error("StudioMCP.exe is not running"));
      }
      const id = this.nextRpcId++;
      const timer = setTimeout(() => {
        this.pendingRpc.delete(id);
        reject(new Error(`Timeout (${timeoutMs}ms) calling StudioMCP ${method}`));
      }, timeoutMs);
      this.pendingRpc.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  async callNativeTool(toolName, args = {}, timeoutMs = 45_000) {
    const started = await this.ensureStarted();
    if (!started) {
      return { ok: false, errorCode: "NATIVE_STUDIOMCP_UNAVAILABLE", error: "StudioMCP.exe no disponible." };
    }
    try {
      const rpcRes = await this._sendRpc("tools/call", { name: toolName, arguments: args }, timeoutMs);
      if (rpcRes.error) {
        return { ok: false, errorCode: "NATIVE_RPC_ERROR", error: rpcRes.error.message || JSON.stringify(rpcRes.error) };
      }
      const result = rpcRes.result || {};
      const isErr = Boolean(result.isError);
      const content = Array.isArray(result.content) ? result.content : [];
      const textParts = content.filter((c) => c.type === "text").map((c) => c.text);
      const imageParts = content.filter((c) => c.type === "image");
      const rawText = textParts.join("\n").trim();

      let parsed = rawText;
      if (rawText.startsWith("{") || rawText.startsWith("[")) {
        try {
          parsed = JSON.parse(rawText);
        } catch {}
      }

      if (isErr) {
        return { ok: false, errorCode: "STUDIO_NATIVE_TOOL_ERROR", toolName, error: rawText || "Native StudioMCP error" };
      }
      return { ok: true, toolName, data: parsed, rawText, images: imageParts };
    } catch (err) {
      return { ok: false, errorCode: "NATIVE_CALL_FAILED", toolName, error: err.message };
    }
  }

  async listStudios({ waitIfEmpty = true } = {}) {
    const started = await this.ensureStarted();
    if (!started) return { ok: false, studios: [] };

    const winInfo = this.windowControl("list");
    const studioProcessRunning = Boolean(winInfo.running);

    // Studio reconnects its WebSocket to localhost:13469 every ~5s!
    const maxAttempts = waitIfEmpty && studioProcessRunning ? 13 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const res = await this.callNativeTool("list_roblox_studios", {}, 8000);
      const studios = Array.isArray(res.data?.studios) ? res.data.studios : [];
      if (studios.length > 0) {
        if (!this.activeStudioId || !studios.some((s) => s.id === this.activeStudioId)) {
          this.activeStudioId = studios[0].id;
        }
        return { ok: true, studios, activeStudioId: this.activeStudioId, studioProcessRunning };
      }
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    return { ok: true, studios: [], activeStudioId: null, studioProcessRunning };
  }

  async resolveStudioId(requestedId) {
    const list = await this.listStudios({ waitIfEmpty: true });
    if (!list.ok || list.studios.length === 0) return null;
    if (requestedId) {
      const exact = list.studios.find(
        (s) =>
          s.id === requestedId ||
          String(s.placeId) === String(requestedId) ||
          s.name.toLowerCase().includes(String(requestedId).toLowerCase())
      );
      if (exact) return exact.id;
    }
    if (this.activeStudioId && list.studios.some((s) => s.id === this.activeStudioId)) {
      return this.activeStudioId;
    }
    this.activeStudioId = list.studios[0].id;
    return this.activeStudioId;
  }

  async ensureZalvryxInjected(studioId, datamodelType = "Edit") {
    const key = `${studioId}:${datamodelType}`;
    const check = await this.callNativeTool(
      "execute_luau",
      {
        studio_id: studioId,
        datamodel_type: datamodelType,
        code: `return type(_G.__ZALVRYX_DISPATCH) == "function" and tostring(_G.__ZALVRYX_VERSION or "loaded") or "missing"`,
      },
      10_000
    );

    if (check.ok && String(check.rawText).includes("4.0.0")) {
      this.injectedStudios.add(key);
      return { ok: true, alreadyLoaded: true };
    }

    const luaPath = path.join(this.rootDir, "plugin", "ZalvryxRobloxBridge.lua");
    if (!fs.existsSync(luaPath)) {
      return { ok: false, error: `Missing ${luaPath}` };
    }
    const luaSource = fs.readFileSync(luaPath, "utf8").replace(/^\uFEFF/, "");
    // Strip top `--!nocheck` and wrap so it registers `_G.__ZALVRYX_DISPATCH` cleanly without creating duplicate toolbar buttons
    const injectionCode = `_G.__ZALVRYX_HEADLESS_INJECT = true\ndo\n${luaSource}\nend\nreturn tostring(_G.__ZALVRYX_VERSION or "injected")`;

    const injRes = await this.callNativeTool(
      "execute_luau",
      {
        studio_id: studioId,
        datamodel_type: datamodelType,
        code: injectionCode,
      },
      25_000
    );
    if (!injRes.ok) return injRes;
    this.injectedStudios.add(key);
    return { ok: true, injected: true, version: injRes.rawText };
  }

  async dispatchZalvryxHandler(domain, operation, args = {}, options = {}) {
    const datamodelType = options.datamodelType || args?.datamodelType || "Edit";
    const studioId = await this.resolveStudioId(options.sessionId || args?.studioId);
    if (!studioId) {
      const winInfo = this.windowControl("list");
      return {
        ok: false,
        errorCode: "NO_STUDIO_SESSION",
        retryable: true,
        studioProcessRunning: Boolean(winInfo.running),
        error: winInfo.running
          ? "Roblox Studio está abierto pero en la pantalla de inicio (sin ningún Place abierto) o tiene 'Enable Studio as MCP server' desactivado. Usa Studio(operation='open_new_baseplate') para abrir un Baseplate listo, o abre un Place en Roblox Studio."
          : "Roblox Studio no está abierto. Usa Studio(operation='open_new_baseplate') o Studio(operation='launch_studio') para abrirlo automáticamente.",
      };
    }

    const inj = await this.ensureZalvryxInjected(studioId, datamodelType);
    if (!inj.ok) return inj;

    const argsJson = JSON.stringify(args ?? {}, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    // Safe Luau long-bracket string literal for arbitrary JSON
    let eq = "=";
    while (argsJson.includes(`]${eq}]`) || argsJson.includes(`[${eq}[`)) eq += "=";
    const callCode = `return _G.__ZALVRYX_DISPATCH(${JSON.stringify(domain)}, ${JSON.stringify(operation)}, [${eq}[${argsJson}]${eq}])`;

    const startedAt = Date.now();
    const execRes = await this.callNativeTool(
      "execute_luau",
      {
        studio_id: studioId,
        datamodel_type: datamodelType,
        code: callCode,
      },
      options.timeoutMs || 45_000
    );

    if (!execRes.ok) return execRes;

    const durationMs = Date.now() - startedAt;
    const payload = typeof execRes.data === "object" && execRes.data !== null ? execRes.data : null;
    if (payload && Object.hasOwn(payload, "ok")) {
      if (payload.ok) {
        return {
          ok: true,
          transport: "native_studiomcp",
          sessionId: studioId,
          datamodelType,
          domain,
          operation,
          durationMs,
          data: payload.data ?? null,
        };
      }
      return {
        ok: false,
        transport: "native_studiomcp",
        errorCode: "STUDIO_EXECUTION_ERROR",
        sessionId: studioId,
        datamodelType,
        domain,
        operation,
        durationMs,
        error: payload.error || "Error inside Roblox Studio handler",
      };
    }

    return {
      ok: true,
      transport: "native_studiomcp",
      sessionId: studioId,
      datamodelType,
      domain,
      operation,
      durationMs,
      data: execRes.data,
    };
  }

  async captureScreenToDisk({ studioId, outputPath, cameraPosition, lookAtPosition } = {}) {
    const resolvedId = await this.resolveStudioId(studioId);
    if (!resolvedId) {
      return { ok: false, errorCode: "NO_STUDIO_SESSION", error: "No connected Roblox Studio Place found." };
    }
    const callArgs = {
      studio_id: resolvedId,
      capture_id: `ZalvryxCapture_${crypto.randomBytes(3).toString("hex")}`,
    };
    if (Array.isArray(cameraPosition) && cameraPosition.length >= 3) callArgs.camera_position = cameraPosition.slice(0, 3).map(Number);
    if (Array.isArray(lookAtPosition) && lookAtPosition.length >= 3) callArgs.look_at_position = lookAtPosition.slice(0, 3).map(Number);

    const res = await this.callNativeTool("screen_capture", callArgs, 30_000);
    if (!res.ok) return res;

    let savedPath = null;
    if (res.images && res.images.length > 0 && res.images[0].data) {
      const target = path.resolve(outputPath || path.join(os.tmpdir(), `roblox_viewport_${Date.now()}.png`));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.from(res.images[0].data, "base64"));
      savedPath = target;
    }

    return {
      ok: true,
      studioId: resolvedId,
      outputPath: savedPath,
      mimeType: res.images?.[0]?.mimeType || "image/png",
      note: savedPath ? "Screenshot saved to disk (inspectable with read_file)." : res.rawText,
    };
  }
}
