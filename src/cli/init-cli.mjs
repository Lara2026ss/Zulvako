import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isBinaryAvailable } from "../remote/tunnel-adapter.mjs";
import { generateReleaseManifest } from "../../scripts/package-pulse-x.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..", "..");

const VALID_CLIENTS = ["antigravity", "claude", "cursor", "windsurf"];
const VALID_PROFILES = ["personal", "strict"];
const VALID_MODES = ["cloudflare", "compact", "full"];

export function detectClientConfigs({ homeDir = os.homedir(), env = process.env, overrides = {} } = {}) {
  const appData = env.APPDATA || path.join(homeDir, "AppData", "Roaming");
  const claudeDefault =
    process.platform === "win32"
      ? path.join(appData, "Claude", "claude_desktop_config.json")
      : process.platform === "darwin"
      ? path.join(homeDir, "Library", "Application Support", "Claude", "claude_desktop_config.json")
      : path.join(homeDir, ".config", "Claude", "claude_desktop_config.json");

  return {
    antigravity: overrides.antigravity || path.join(homeDir, ".gemini", "antigravity", "mcp_config.json"),
    claude: overrides.claude || claudeDefault,
    cursor: overrides.cursor || path.join(homeDir, ".cursor", "mcp.json"),
    windsurf: overrides.windsurf || path.join(homeDir, ".codeium", "windsurf", "mcp_config.json"),
  };
}

export function mergeMcpConfig(
  existingObj = {},
  {
    serverPath = path.join(ROOT_DIR, "server.mjs"),
    profile = "personal",
    mode = "cloudflare",
    serverName = "Sakiro",
  } = {}
) {
  const base = existingObj && typeof existingObj === "object" && !Array.isArray(existingObj) ? { ...existingObj } : {};
  const existingServers =
    base.mcpServers && typeof base.mcpServers === "object" && !Array.isArray(base.mcpServers)
      ? { ...base.mcpServers }
      : {};

  existingServers[serverName] = {
    command: "node",
    args: [serverPath],
    env: {
      SAKIRO_TOOL_MODE: mode,
      SAKIRO_SECURITY_PROFILE: profile,
      SAKIRO_PULSE_HUD: "auto",
    },
  };

  return {
    ...base,
    mcpServers: existingServers,
  };
}

export function runInit({
  clients = ["antigravity"],
  profile = "personal",
  mode = "cloudflare",
  dryRun = false,
  clientPaths = null,
  serverPath = path.join(ROOT_DIR, "server.mjs"),
} = {}) {
  const cleanProfile = String(profile || "personal").trim().toLowerCase();
  const cleanMode = String(mode || "cloudflare").trim().toLowerCase();
  if (!VALID_PROFILES.includes(cleanProfile)) {
    return { ok: false, error: `Perfil inválido '${profile}'. Usa: ${VALID_PROFILES.join(" | ")}.` };
  }
  if (!VALID_MODES.includes(cleanMode)) {
    return { ok: false, error: `Modo inválido '${mode}'. Usa: ${VALID_MODES.join(" | ")}.` };
  }

  const detected = clientPaths || detectClientConfigs();
  const targetClients = (Array.isArray(clients) ? clients : String(clients || "").split(","))
    .map((c) => String(c).trim().toLowerCase())
    .filter(Boolean);

  if (targetClients.length === 0) {
    return { ok: false, error: `Especifica al menos un cliente: ${VALID_CLIENTS.join(", ")}.` };
  }

  const results = [];
  for (const client of targetClients) {
    const cfgPath = detected[client];
    if (!cfgPath) {
      results.push({ client, ok: false, error: `Cliente desconocido '${client}'.` });
      continue;
    }

    let existing = {};
    const existed = fs.existsSync(cfgPath);
    if (existed) {
      try {
        const raw = fs.readFileSync(cfgPath, "utf8").replace(/^\uFEFF/, "");
        existing = raw.trim() ? JSON.parse(raw) : {};
      } catch (err) {
        results.push({ client, path: cfgPath, ok: false, error: `JSON inválido en ${cfgPath}: ${err.message}` });
        continue;
      }
    }

    const merged = mergeMcpConfig(existing, {
      serverPath,
      profile: cleanProfile,
      mode: cleanMode,
    });

    if (dryRun) {
      results.push({
        client,
        path: cfgPath,
        ok: true,
        action: existed ? "would_merge" : "would_create",
        config_preview: merged,
      });
      continue;
    }

    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    let backupPath = null;
    if (existed) {
      backupPath = `${cfgPath}.bak`;
      fs.copyFileSync(cfgPath, backupPath);
    }
    fs.writeFileSync(cfgPath, JSON.stringify(merged, null, 2) + "\n", "utf8");
    results.push({
      client,
      path: cfgPath,
      ok: true,
      action: existed ? "merged" : "created",
      ...(backupPath ? { backup_path: backupPath } : {}),
    });
  }

  return {
    ok: results.every((r) => r.ok),
    dry_run: Boolean(dryRun),
    profile: cleanProfile,
    mode: cleanMode,
    results,
  };
}

export function runStatus({ clientPaths = null } = {}) {
  const detected = clientPaths || detectClientConfigs();
  const clients = {};
  for (const [name, cfgPath] of Object.entries(detected)) {
    const exists = fs.existsSync(cfgPath);
    let configured = false;
    if (exists) {
      try {
        const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
        configured = Boolean(parsed?.mcpServers?.Sakiro || parsed?.mcpServers?.Zulvako_Plus);
      } catch {}
    }
    clients[name] = { path: cfgPath, exists, configured };
  }

  const shunxExe = path.join(ROOT_DIR, "services", "shunx-service", "bin", "publish", "SakiroShunX.exe");
  const legacyPulseExe = path.join(ROOT_DIR, "services", "pulse-x-service", "bin", "publish", "ZulvakoPulseX.exe");
  const resolvedExe = fs.existsSync(shunxExe) ? shunxExe : legacyPulseExe;
  const motionModules = path.join(ROOT_DIR, "studio", "scripts", "motionweb", "node_modules");

  return {
    ok: true,
    root_dir: ROOT_DIR,
    clients,
    shunx_exe: { path: resolvedExe, exists: fs.existsSync(resolvedExe) },
    pulse_x_exe: { path: resolvedExe, exists: fs.existsSync(resolvedExe) },
    motionweb_deps: { path: motionModules, installed: fs.existsSync(motionModules) },
    tunnels: {
      tailscale: isBinaryAvailable("tailscale"),
      cloudflared: isBinaryAvailable("cloudflared"),
      ngrok: isBinaryAvailable("ngrok"),
    },
  };
}

export function parseCliArgs(argv) {
  const args = [...argv];
  let command = "init";
  if (args[0] && !args[0].startsWith("-")) {
    command = args.shift().toLowerCase();
  }
  const opts = {
    command,
    clients: ["antigravity"],
    profile: "personal",
    mode: "cloudflare",
    dryRun: false,
    json: false,
    help: false,
    outDir: undefined,
    publishDir: undefined,
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--clients" && args[i + 1]) opts.clients = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--profile" && args[i + 1]) opts.profile = args[++i];
    else if (a === "--mode" && args[i + 1]) opts.mode = args[++i];
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else if (a === "--out" && args[i + 1]) opts.outDir = args[++i];
    else if (a === "--publish-dir" && args[i + 1]) opts.publishDir = args[++i];
  }
  return opts;
}

export async function runCli(argv = process.argv.slice(2)) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    console.log(`
Sakiro CLI (by Saniko)

Uso:
  sakiro init [--clients antigravity,claude,cursor,windsurf] [--profile personal|strict] [--mode cloudflare|compact|full] [--dry-run] [--json]
  sakiro status [--json]
  sakiro release-manifest [--publish-dir <dir>] [--out <dir>] [--json]
`);
    return { ok: true };
  }

  let res;
  if (opts.command === "status") {
    res = runStatus();
  } else if (opts.command === "release-manifest") {
    res = generateReleaseManifest({ publishDir: opts.publishDir, outDir: opts.outDir });
  } else if (opts.command === "init") {
    res = runInit({
      clients: opts.clients,
      profile: opts.profile,
      mode: opts.mode,
      dryRun: opts.dryRun,
    });
  } else {
    res = { ok: false, error: `Subcomando desconocido '${opts.command}'. Usa --help.` };
  }

  console.log(JSON.stringify(res, null, 2));
  return res;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  runCli(process.argv.slice(2))
    .then((res) => {
      if (!res?.ok) process.exit(1);
    })
    .catch((err) => {
      console.error(`[sakiro] Fatal: ${err?.message || err}`);
      process.exit(1);
    });
}
