/**
 * ZALVRYX ROBLOX STUDIO MCP — CROSS-CLIENT INSTALLER & DOCTOR
 * Atomically installs/updates/removes MCP server entries for Antigravity,
 * Claude Desktop, Cursor, and Codex, plus Roblox Studio plugin verification.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const DEFAULT_SERVER_NAME = "Zalvryx_Studio";
export const DEFAULT_BRIDGE_PORT = 44755;

export function getRobloxPluginsDir() {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Documents", "Roblox", "Plugins");
  }
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "Roblox", "Plugins");
}

export function getClientConfigPaths() {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
  return {
    antigravity: path.join(home, ".gemini", "config", "mcp_config.json"),
    antigravity_legacy: path.join(home, ".gemini", "antigravity", "mcp_config.json"),
    claude:
      process.platform === "darwin"
        ? path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json")
        : path.join(appData, "Claude", "claude_desktop_config.json"),
    cursor: path.join(home, ".cursor", "mcp.json"),
    codex: path.join(home, ".codex", "mcp.json"),
  };
}

function sha256File(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function toForwardSlashes(p) {
  return path.resolve(p).replace(/\\/g, "/");
}

export function buildServerEntry(rootDir, options = {}) {
  const nodeBin = toForwardSlashes(options.nodePath || process.execPath);
  const serverScript = toForwardSlashes(path.join(rootDir, "server.mjs"));
  const cwd = toForwardSlashes(rootDir);
  const env = {
    BLENDER_MCP_HOST: "127.0.0.1",
    BLENDER_MCP_PORT: String(options.blenderPort || 9876),
  };
  if (options.port && Number(options.port) !== DEFAULT_BRIDGE_PORT) {
    env.ROBLOX_BRIDGE_PORT = String(options.port);
  }
  return {
    command: nodeBin,
    args: [serverScript],
    cwd,
    env,
  };
}

export function installStudioPlugin(rootDir, bridgePort = Number(process.env.ROBLOX_BRIDGE_PORT || DEFAULT_BRIDGE_PORT)) {
  const srcPath = path.join(rootDir, "plugin", "ZalvryxRobloxBridge.lua");
  if (!fs.existsSync(srcPath)) {
    return { ok: false, error: `No se encontró el archivo del plugin en ${srcPath}` };
  }
  try {
    const pluginsDir = getRobloxPluginsDir();
    fs.mkdirSync(pluginsDir, { recursive: true });
    const destPath = path.join(pluginsDir, "ZalvryxRobloxBridge.lua");
    const tmpPath = path.join(pluginsDir, `.ZalvryxRobloxBridge.${process.pid}.tmp`);

    // Atomic write so Roblox Studio never reads a half-written plugin file
    fs.copyFileSync(srcPath, tmpPath);
    fs.renameSync(tmpPath, destPath);

    const stat = fs.statSync(destPath);
    return {
      ok: true,
      source: srcPath,
      installedTo: destPath,
      sizeBytes: stat.size,
      sha256: sha256File(destPath),
      bridgeUrl: `http://127.0.0.1:${bridgePort}`,
      nextSteps: [
        "Abre (o reinicia) Roblox Studio.",
        "El plugin 'Zalvryx MCP' se cargará automáticamente en la pestaña Plugins.",
        `Si Roblox Studio pregunta permiso de HttpRequests para http://127.0.0.1:${bridgePort}, haz clic en Allow.`,
        "Verifica la conexión con Studio(operation='list_sessions') o Studio(operation='ping').",
      ],
    };
  } catch (err) {
    return { ok: false, error: `Error instalando plugin en Roblox Studio: ${err.message}` };
  }
}

export function uninstallStudioPlugin() {
  const destPath = path.join(getRobloxPluginsDir(), "ZalvryxRobloxBridge.lua");
  if (!fs.existsSync(destPath)) {
    return { ok: true, removed: false, path: destPath, note: "El plugin no estaba instalado." };
  }
  try {
    fs.unlinkSync(destPath);
    return { ok: true, removed: true, path: destPath };
  } catch (err) {
    return { ok: false, error: err.message, path: destPath };
  }
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return { exists: false, data: {} };
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "").trim();
  if (!raw) return { exists: true, data: {} };
  return { exists: true, data: JSON.parse(raw) };
}

function writeJsonAtomicWithBackup(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  let backupPath = null;
  if (fs.existsSync(filePath)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    backupPath = `${filePath}.bak_roblox_suite_${stamp}`;
    fs.copyFileSync(filePath, backupPath);
  }
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmpPath, filePath);
  return backupPath;
}

export function installMcpClient(rootDir, client = "antigravity", options = {}) {
  const paths = getClientConfigPaths();
  const key = String(client || "antigravity").toLowerCase();
  if (!Object.hasOwn(paths, key)) {
    return {
      ok: false,
      error: `Cliente MCP desconocido: '${client}'. Soportados: ${Object.keys(paths).join(", ")}`,
    };
  }

  const configPath = paths[key];
  const serverName = options.serverName || DEFAULT_SERVER_NAME;
  try {
    const { data } = readJsonSafe(configPath);
    if (!data.mcpServers || typeof data.mcpServers !== "object" || Array.isArray(data.mcpServers)) {
      data.mcpServers = {};
    }
    const previous = data.mcpServers[serverName] || null;
    const entry = buildServerEntry(rootDir, options);
    data.mcpServers[serverName] = entry;
    // Remove legacy/duplicate entries so Zalvryx_Studio is the single unified MCP
    const removedLegacyBlender = Boolean(data.mcpServers.Blender_Studio_MCP);
    if (removedLegacyBlender) delete data.mcpServers.Blender_Studio_MCP;
    const removedLegacyRoblox = Boolean(data.mcpServers.Roblox_Studio);
    if (removedLegacyRoblox) delete data.mcpServers.Roblox_Studio;
    const removedOldZalvryx = serverName !== "Zalvryx_Roblox_Studio" && Boolean(data.mcpServers.Zalvryx_Roblox_Studio);
    if (removedOldZalvryx) delete data.mcpServers.Zalvryx_Roblox_Studio;

    const backupPath = writeJsonAtomicWithBackup(configPath, data);
    return {
      ok: true,
      client: key,
      serverName,
      configPath,
      backupPath,
      action: previous ? "updated" : "installed",
      consolidatedLegacyBlenderMcp: removedLegacyBlender,
      consolidatedLegacyRobloxMcp: removedLegacyRoblox,
      entry,
      note: "Reinicia o recarga los servidores MCP en tu cliente para activar los cambios.",
    };
  } catch (err) {
    return {
      ok: false,
      client: key,
      configPath,
      error: `Error escribiendo configuración de ${key}: ${err.message}`,
    };
  }
}

export function uninstallMcpClient(client = "antigravity", options = {}) {
  const paths = getClientConfigPaths();
  const key = String(client || "antigravity").toLowerCase();
  if (!Object.hasOwn(paths, key)) {
    return { ok: false, error: `Cliente MCP desconocido: '${client}'.` };
  }
  const configPath = paths[key];
  const serverName = options.serverName || DEFAULT_SERVER_NAME;
  if (!fs.existsSync(configPath)) {
    return { ok: true, client: key, removed: false, configPath, note: "Archivo de configuración no existe." };
  }
  try {
    const { data } = readJsonSafe(configPath);
    if (!data.mcpServers || !Object.hasOwn(data.mcpServers, serverName)) {
      return { ok: true, client: key, removed: false, configPath, note: `'${serverName}' no estaba registrado.` };
    }
    delete data.mcpServers[serverName];
    const backupPath = writeJsonAtomicWithBackup(configPath, data);
    return { ok: true, client: key, serverName, removed: true, configPath, backupPath };
  } catch (err) {
    return { ok: false, client: key, configPath, error: err.message };
  }
}

export function inspectInstallationDoctor(rootDir, options = {}) {
  const serverName = options.serverName || DEFAULT_SERVER_NAME;
  const serverScript = path.join(rootDir, "server.mjs");
  const nodeModulesDir = path.join(rootDir, "node_modules", "@modelcontextprotocol", "sdk");
  const pluginSrc = path.join(rootDir, "plugin", "ZalvryxRobloxBridge.lua");
  const pluginDest = path.join(getRobloxPluginsDir(), "ZalvryxRobloxBridge.lua");

  const srcHash = sha256File(pluginSrc);
  const destHash = sha256File(pluginDest);
  const pluginInstalled = Boolean(destHash);
  const pluginUpToDate = Boolean(srcHash && destHash && srcHash === destHash);

  const clientPaths = getClientConfigPaths();
  const clients = {};
  for (const [name, cfgPath] of Object.entries(clientPaths)) {
    if (!fs.existsSync(cfgPath)) {
      clients[name] = { configExists: false, registered: false, configPath: cfgPath };
      continue;
    }
    try {
      const { data } = readJsonSafe(cfgPath);
      const entry = data?.mcpServers?.[serverName];
      const configuredScript = Array.isArray(entry?.args) ? entry.args[0] : null;
      const pointsToThisSuite =
        Boolean(configuredScript) &&
        path.resolve(configuredScript).toLowerCase() === path.resolve(serverScript).toLowerCase();
      clients[name] = {
        configExists: true,
        configPath: cfgPath,
        registered: Boolean(entry),
        pointsToThisSuite,
        configuredScript,
        commandExists: entry?.command ? fs.existsSync(entry.command) || !path.isAbsolute(entry.command) : false,
      };
    } catch (err) {
      clients[name] = { configExists: true, configPath: cfgPath, parseError: err.message };
    }
  }

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  const issues = [];
  if (nodeMajor < 20) issues.push(`Node.js >= 20 requerido (actual: ${process.version}).`);
  if (!fs.existsSync(serverScript)) issues.push(`Falta server.mjs en ${serverScript}.`);
  if (!fs.existsSync(nodeModulesDir)) issues.push("Dependencias no instaladas (ejecuta npm install).");
  if (!pluginInstalled) issues.push("Plugin ZalvryxRobloxBridge.lua no instalado en Roblox Studio.");
  else if (!pluginUpToDate) issues.push("Plugin ZalvryxRobloxBridge.lua desactualizado respecto al repositorio.");
  if (!clients.antigravity?.registered) issues.push(`'${serverName}' no registrado en Antigravity.`);
  else if (!clients.antigravity?.pointsToThisSuite) {
    issues.push(
      `Antigravity apunta a '${clients.antigravity.configuredScript}' en lugar de '${toForwardSlashes(serverScript)}'.`
    );
  }

  return {
    ok: issues.length === 0,
    healthy: issues.length === 0,
    nodeVersion: process.version,
    platform: process.platform,
    rootDir: toForwardSlashes(rootDir),
    dependenciesInstalled: fs.existsSync(nodeModulesDir),
    plugin: {
      installed: pluginInstalled,
      upToDate: pluginUpToDate,
      sourcePath: pluginSrc,
      installedPath: pluginDest,
    },
    clients,
    issues,
  };
}
