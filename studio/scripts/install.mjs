#!/usr/bin/env node
/**
 * ZULVAKO ROBLOX STUDIO SUITE v2.1 — CLI INSTALLER & DOCTOR
 *
 * Usage:
 *   node scripts/install.mjs                         # Install Roblox plugin + register in Antigravity
 *   node scripts/install.mjs --client all            # Install plugin + Antigravity, Claude, Cursor, Codex
 *   node scripts/install.mjs --client antigravity    # Install plugin + Antigravity only
 *   node scripts/install.mjs --doctor                # Run healthcheck without modifying files
 *   node scripts/install.mjs --uninstall             # Remove Antigravity entry + Studio plugin
 *   node scripts/install.mjs --port 44755 --json     # Custom bridge port + JSON output
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BRIDGE_PORT,
  DEFAULT_SERVER_NAME,
  installStudioPlugin,
  uninstallStudioPlugin,
  installMcpClient,
  uninstallMcpClient,
  inspectInstallationDoctor,
} from "../src/installer/client-installer.mjs";
import { BlenderBridge } from "../src/bridge/blender-bridge.mjs";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const opts = {
    client: "antigravity",
    serverName: DEFAULT_SERVER_NAME,
    port: DEFAULT_BRIDGE_PORT,
    doctor: false,
    uninstall: false,
    skipPlugin: false,
    pluginOnly: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--doctor" || a === "--status") opts.doctor = true;
    else if (a === "--uninstall" || a === "--remove") opts.uninstall = true;
    else if (a === "--skip-plugin") opts.skipPlugin = true;
    else if (a === "--plugin-only") opts.pluginOnly = true;
    else if (a === "--json") opts.json = true;
    else if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--client" && argv[i + 1]) opts.client = argv[++i];
    else if (a.startsWith("--client=")) opts.client = a.slice("--client=".length);
    else if (a === "--server-name" && argv[i + 1]) opts.serverName = argv[++i];
    else if (a.startsWith("--server-name=")) opts.serverName = a.slice("--server-name=".length);
    else if (a === "--port" && argv[i + 1]) opts.port = Number(argv[++i]) || DEFAULT_BRIDGE_PORT;
    else if (a.startsWith("--port=")) opts.port = Number(a.slice("--port=".length)) || DEFAULT_BRIDGE_PORT;
  }
  return opts;
}

function resolveClients(clientArg) {
  const raw = String(clientArg || "antigravity").toLowerCase();
  if (raw === "all") return ["antigravity", "claude", "cursor", "codex"];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function printHumanSummary(title, payload) {
  console.log(`\n=== ${title} ===`);
  console.log(JSON.stringify(payload, null, 2));
}

const opts = parseArgs(process.argv.slice(2));

if (opts.help) {
  console.log(`Zulvako Roblox Studio Suite — Installer & Doctor

Usage:
  node scripts/install.mjs [options]

Options:
  --client <name>       antigravity (default), claude, cursor, codex, or all
  --server-name <name>  MCP server key name (default: ${DEFAULT_SERVER_NAME})
  --port <number>       HTTP Bridge port (default: ${DEFAULT_BRIDGE_PORT})
  --skip-plugin         Skip installing ZulvakoRobloxBridge.lua into Roblox Studio
  --plugin-only         Only install ZulvakoRobloxBridge.lua into Roblox Studio
  --doctor              Inspect installation health without making changes
  --uninstall           Remove MCP client entries and Studio plugin
  --json                Output pure JSON
`);
  process.exit(0);
}

if (opts.doctor) {
  const report = inspectInstallationDoctor(ROOT_DIR, { serverName: opts.serverName });
  if (opts.json) console.log(JSON.stringify(report, null, 2));
  else printHumanSummary("Zulvako Roblox Studio Suite — Doctor", report);
  process.exit(report.healthy ? 0 : 1);
}

const clients = opts.pluginOnly ? [] : resolveClients(opts.client);
const results = { ok: true, mode: opts.uninstall ? "uninstall" : "install", plugin: null, clients: [] };

if (opts.uninstall) {
  if (!opts.skipPlugin) {
    results.plugin = uninstallStudioPlugin();
    if (!results.plugin.ok) results.ok = false;
  }
  for (const c of clients) {
    const r = uninstallMcpClient(c, { serverName: opts.serverName });
    results.clients.push(r);
    if (!r.ok) results.ok = false;
  }
} else {
  if (!opts.skipPlugin) {
    results.plugin = installStudioPlugin(ROOT_DIR, opts.port);
    if (!results.plugin.ok) results.ok = false;
    const blenderBridge = new BlenderBridge({ rootDir: ROOT_DIR });
    results.blenderStartupBridge = blenderBridge.installStartupBridge();
  }
  for (const c of clients) {
    const r = installMcpClient(ROOT_DIR, c, { serverName: opts.serverName, port: opts.port });
    results.clients.push(r);
    if (!r.ok) results.ok = false;
  }
  results.doctor = inspectInstallationDoctor(ROOT_DIR, { serverName: opts.serverName });
}

if (opts.json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  printHumanSummary(
    opts.uninstall ? "Zulvako Roblox Studio Suite — Uninstall" : "Zulvako Roblox Studio Suite — Install",
    results
  );
}

process.exit(results.ok ? 0 : 1);
