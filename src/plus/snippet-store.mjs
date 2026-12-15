/**
 * ZALVRYX PLUS v7.0 — REUSABLE CODE MODE SNIPPETS / MACROS STORE
 * Stores validated Code Mode JS snippets under %LOCALAPPDATA%\ZalvryxHost\snippets
 * with strict name validation and path-traversal protection.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;

export function getSnippetsDir() {
  if (process.env.ZALVRYX_SNIPPETS_DIR) {
    return path.resolve(process.env.ZALVRYX_SNIPPETS_DIR);
  }
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "ZalvryxHost", "snippets");
}

function assertValidName(name) {
  const clean = String(name || "").trim();
  if (!NAME_RE.test(clean)) {
    throw new Error(`Nombre de snippet inválido '${clean}'. Usa solo [a-zA-Z0-9_-] (1-64 chars).`);
  }
  return clean;
}

export function saveSnippet({ name, code, description = "", tags = [] }) {
  const cleanName = assertValidName(name);
  const src = String(code || "").trim();
  if (!src) throw new Error("Falta 'code' para guardar el snippet.");

  const dir = getSnippetsDir();
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${cleanName}.json`);
  const payload = {
    name: cleanName,
    description: String(description || "").slice(0, 300),
    tags: Array.isArray(tags) ? tags.map(String).slice(0, 10) : [],
    code: src,
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  return { ok: true, name: cleanName, path: filePath, updated_at: payload.updated_at };
}

export function listSnippets() {
  const dir = getSnippetsDir();
  if (!fs.existsSync(dir)) return { ok: true, count: 0, snippets: [] };
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  const snippets = [];
  for (const f of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      snippets.push({
        name: data.name || f.replace(/\.json$/, ""),
        description: data.description || "",
        tags: data.tags || [],
        updated_at: data.updated_at || null,
      });
    } catch {
      // skip malformed file
    }
  }
  return { ok: true, count: snippets.length, snippets };
}

export function getSnippet(name) {
  const cleanName = assertValidName(name);
  const filePath = path.join(getSnippetsDir(), `${cleanName}.json`);
  if (!fs.existsSync(filePath)) {
    return { ok: false, error: `Snippet '${cleanName}' no encontrado.` };
  }
  const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
  return { ok: true, snippet: data };
}

export function deleteSnippet(name) {
  const cleanName = assertValidName(name);
  const filePath = path.join(getSnippetsDir(), `${cleanName}.json`);
  if (!fs.existsSync(filePath)) {
    return { ok: false, error: `Snippet '${cleanName}' no encontrado.` };
  }
  fs.unlinkSync(filePath);
  return { ok: true, deleted: cleanName };
}
