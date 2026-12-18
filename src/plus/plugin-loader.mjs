/**
 * ZALVRYX PLUS — USER ESM PLUGIN LOADER
 * Loads user-defined `.mjs` plugins from `ZALVRYX_PLUGINS_DIR` or `~/.zalvryx/plugins`.
 * - Fault-tolerant: malformed/throwing plugins are isolated in `failed[]` without crashing startup.
 * - Security: blocks overwriting core domains, maps action risk levels into `_runWithSecurity`,
 *   and validates plugin contract strictly.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { RiskLevel } from "../../host/src/contracts.mjs";

export const CORE_DOMAIN_NAMES = new Set([
  "workspace",
  "video",
  "code",
  "terminal",
  "blender",
  "robloxstudio",
  "system",
  "web",
  "guide",
]);

const PLUGIN_NAME_RE = /^[A-Za-z][A-Za-z0-9_-]{1,39}$/;
const ACTION_NAME_RE = /^[a-zA-Z0-9_.-]{1,64}$/;

export function getPluginsDir(customDir = null) {
  if (customDir) return path.resolve(customDir);
  if (process.env.ZALVRYX_PLUGINS_DIR) return path.resolve(process.env.ZALVRYX_PLUGINS_DIR);
  return path.join(os.homedir(), ".zalvryx", "plugins");
}

export function mapPluginRisk(rawRisk) {
  const r = String(rawRisk || "low").trim().toLowerCase();
  if (r === "critical" || r === "destructive") return RiskLevel.DESTRUCTIVE;
  if (r === "sensitive" || r === "high") return RiskLevel.SENSITIVE;
  if (r === "write" || r === "medium") return RiskLevel.WRITE;
  return RiskLevel.READ;
}

export function validatePluginModule(mod, filePath = "<inline>") {
  const plugin = mod?.default && typeof mod.default === "object" ? mod.default : mod;
  if (!plugin || typeof plugin !== "object") {
    throw new Error(`El plugin '${filePath}' debe exportar un objeto por defecto (export default { name, actions, ... }).`);
  }
  const name = String(plugin.name || "").trim();
  if (!PLUGIN_NAME_RE.test(name)) {
    throw new Error(`Nombre de plugin inválido '${name}'. Usa 2-40 chars [A-Za-z0-9_-] empezando por letra.`);
  }
  if (CORE_DOMAIN_NAMES.has(name.toLowerCase())) {
    throw new Error(`El plugin '${name}' no puede sobrescribir el dominio core '${name}'.`);
  }
  if (!plugin.actions || typeof plugin.actions !== "object" || Array.isArray(plugin.actions)) {
    throw new Error(`El plugin '${name}' debe definir un objeto 'actions'.`);
  }

  const normalizedActions = {};
  const actionNames = Object.keys(plugin.actions);
  if (actionNames.length === 0) {
    throw new Error(`El plugin '${name}' debe definir al menos 1 acción.`);
  }

  for (const actName of actionNames) {
    if (!ACTION_NAME_RE.test(actName)) {
      throw new Error(`Nombre de acción inválido '${actName}' en plugin '${name}'.`);
    }
    const def = plugin.actions[actName];
    if (!def || typeof def !== "object" || typeof def.handler !== "function") {
      throw new Error(`La acción '${name}.${actName}' debe definir una función 'handler(args, ctx)'.`);
    }
    normalizedActions[actName] = {
      name: actName,
      description: String(def.description || `Acción ${actName} del plugin ${name}`).slice(0, 240),
      risk: mapPluginRisk(def.risk),
      rawRisk: String(def.risk || "low").toLowerCase(),
      params: def.params && typeof def.params === "object" ? def.params : {},
      handler: def.handler,
    };
  }

  return {
    name,
    version: String(plugin.version || "1.0.0"),
    description: String(plugin.description || `Plugin de usuario ${name}`).slice(0, 300),
    filePath,
    actions: normalizedActions,
    actionNames,
  };
}

export async function loadUserPlugins({ pluginsDir = null } = {}) {
  const dir = getPluginsDir(pluginsDir);
  if (!fs.existsSync(dir)) {
    return { ok: true, plugins_dir: dir, loaded: [], failed: [] };
  }

  const loaded = [];
  const failed = [];
  const seenNames = new Set();

  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return {
      ok: true,
      plugins_dir: dir,
      loaded: [],
      failed: [{ file: dir, error: err?.message || String(err) }],
    };
  }

  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".mjs")) continue;
    const fullPath = path.join(dir, entry.name);
    try {
      const url = `${pathToFileURL(fullPath).href}?t=${Date.now()}`;
      const mod = await import(url);
      const valid = validatePluginModule(mod, fullPath);
      const low = valid.name.toLowerCase();
      if (seenNames.has(low)) {
        throw new Error(`Nombre de plugin duplicado '${valid.name}'.`);
      }
      seenNames.add(low);
      loaded.push(valid);
    } catch (err) {
      failed.push({
        file: entry.name,
        path: fullPath,
        error: err?.message || String(err),
      });
    }
  }

  return { ok: true, plugins_dir: dir, loaded, failed };
}
