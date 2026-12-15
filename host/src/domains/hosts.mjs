/** Domain 6: Hosts — MCP clients inspection and atomic hosts file management preserving sibling hostnames. */

import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { ErrorCode, RiskLevel, ZalvryxError } from "../contracts.mjs";
import { DomainDefinition } from "../engine.mjs";
import { redactData, validateSafePath } from "../security/index.mjs";

const SYSTEM_HOSTS = "C:\\Windows\\System32\\drivers\\etc\\hosts";
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const BLOCKED_DOMAINS = ["windowsupdate.com", "microsoft.com", "google.com", "github.com"];

function resolveHostsTarget(customPath) {
  return customPath ? validateSafePath(customPath, { allowHostsFile: true }) : SYSTEM_HOSTS;
}

function parseHostsLines(text) {
  const entries = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const stripped = lines[i].trim();
    if (!stripped || stripped.startsWith("#")) continue;
    const hashIdx = stripped.indexOf("#");
    const codePart = hashIdx >= 0 ? stripped.slice(0, hashIdx) : stripped;
    const comment = hashIdx >= 0 ? stripped.slice(hashIdx + 1).trim() : "";
    const tokens = codePart.trim().split(/\s+/).filter(Boolean);
    if (tokens.length >= 2) {
      entries.push({ line: i + 1, ip: tokens[0], hostnames: tokens.slice(1), comment });
    }
  }
  return entries;
}

function validateHostEntry(ip, hostname) {
  const cleanIp = String(ip || "").trim();
  if (net.isIP(cleanIp) === 0) {
    throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, `Dirección IP inválida para hosts: '${ip}'.`);
  }
  const h = String(hostname || "").trim().toLowerCase();
  if (!HOSTNAME_RE.test(h)) {
    throw new ZalvryxError(ErrorCode.INVALID_ARGUMENT, `Hostname sintácticamente inválido: '${hostname}'.`);
  }
  if (BLOCKED_DOMAINS.some((bd) => h === bd || h.endsWith(`.${bd}`))) {
    throw new ZalvryxError(
      ErrorCode.SECURITY_VIOLATION,
      `[SECURITY_VIOLATION] Prohibido redirigir dominios críticos del sistema o proveedores en hosts: '${h}'.`
    );
  }
  return { ip: cleanIp, hostname: h };
}

function backupHosts(target) {
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const bakDir = path.join(localApp, "ZalvryxHost", "backups", "hosts");
  fs.mkdirSync(bakDir, { recursive: true });
  const bakFile = path.join(bakDir, `hosts.${Date.now()}.bak`);
  if (fs.existsSync(target)) fs.copyFileSync(target, bakFile);
  return bakFile;
}

export function createHostsDomain() {
  const dom = new DomainDefinition(
    "Hosts",
    "Diagnóstico de clientes MCP locales (Antigravity, Claude, Codex, Cursor) y gestión atómica del archivo hosts con respaldo."
  );

  dom.register({
    name: "list_mcp_clients",
    description: "Detecta clientes MCP instalados y sus servidores registrados (sin exponer secretos).",
    risk: RiskLevel.READ,
    inputSchema: z.object({}).strict(),
    handler: async () => {
      const home = os.homedir();
      const appdata = process.env.APPDATA || path.join(home, "AppData", "Roaming");
      const candidates = [
        ["Antigravity", path.join(home, ".gemini", "antigravity", "mcp_config.json")],
        ["Claude Desktop", path.join(appdata, "Claude", "claude_desktop_config.json")],
        ["Codex", path.join(home, ".codex", "mcp.json")],
        ["Cursor", path.join(home, ".cursor", "mcp.json")],
      ];
      const clients = candidates.map(([client, cfgPath]) => {
        const exists = fs.existsSync(cfgPath);
        let servers = [];
        if (exists) {
          try {
            const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
            servers = Object.keys(parsed.mcpServers || {}).sort();
          } catch {
            servers = [];
          }
        }
        return { client, config_path: cfgPath, configured: exists, servers };
      });
      return { clients: redactData(clients) };
    },
  });

  dom.register({
    name: "read_hosts_file",
    description: "Lee y analiza las entradas activas del archivo hosts.",
    risk: RiskLevel.READ,
    inputSchema: z.object({ custom_hosts_path: z.string().optional() }).strict(),
    handler: async (args) => {
      const target = resolveHostsTarget(args.custom_hosts_path);
      if (!fs.existsSync(target)) throw new ZalvryxError(ErrorCode.NOT_FOUND, `Archivo hosts no encontrado: ${target}`);
      const entries = parseHostsLines(fs.readFileSync(target, "utf8"));
      return { path: target, entries_count: entries.length, entries };
    },
  });

  dom.register({
    name: "upsert_host_entry",
    description: "Agrega o actualiza atómicamente una entrada en hosts preservando alias hermanos.",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({
      ip: z.string().min(1),
      hostname: z.string().min(1),
      comment: z.string().default("ZALVRYX-MANAGED"),
      custom_hosts_path: z.string().optional(),
    }).strict(),
    handler: async (args) => {
      const { ip, hostname } = validateHostEntry(args.ip, args.hostname);
      const target = resolveHostsTarget(args.custom_hosts_path);
      const original = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
      const bakFile = backupHosts(target);
      const safeComment = args.comment.replace(/[\r\n]/g, " ").trim();
      const newEntry = `${ip}\t${hostname}${safeComment ? ` # ${safeComment}` : ""}`;

      const outLines = [];
      let replaced = false;
      for (const line of original.split(/\r?\n/)) {
        const stripped = line.trim();
        if (stripped && !stripped.startsWith("#")) {
          const hashIdx = stripped.indexOf("#");
          const codePart = hashIdx >= 0 ? stripped.slice(0, hashIdx) : stripped;
          const tail = hashIdx >= 0 ? ` ${stripped.slice(hashIdx)}` : "";
          const tokens = codePart.trim().split(/\s+/).filter(Boolean);
          if (tokens.length >= 2 && tokens.slice(1).some((t) => t.toLowerCase() === hostname)) {
            const remaining = tokens.slice(1).filter((t) => t.toLowerCase() !== hostname);
            if (remaining.length > 0) {
              outLines.push(`${tokens[0]}\t${remaining.join(" ")}${tail}`);
            }
            if (!replaced) {
              outLines.push(newEntry);
              replaced = true;
            }
            continue;
          }
        }
        outLines.push(line);
      }
      if (!replaced) outLines.push(newEntry);

      try {
        const tmp = `${target}.zlv.tmp`;
        fs.writeFileSync(tmp, `${outLines.join("\n").trimEnd()}\n`, "utf8");
        fs.renameSync(tmp, target);
      } catch (err) {
        if (err.code === "EPERM" || err.code === "EACCES") {
          throw new ZalvryxError(ErrorCode.PERMISSION_DENIED, "Se requieren privilegios de Administrador para modificar el archivo hosts del sistema.");
        }
        throw err;
      }
      return { updated: true, ip, hostname, backup_path: bakFile };
    },
  });

  dom.register({
    name: "remove_host_entry",
    description: "Elimina un hostname del archivo hosts preservando otros alias en la misma línea.",
    risk: RiskLevel.DESTRUCTIVE,
    inputSchema: z.object({
      hostname: z.string().min(1),
      custom_hosts_path: z.string().optional(),
    }).strict(),
    handler: async (args) => {
      const h = args.hostname.trim().toLowerCase();
      const target = resolveHostsTarget(args.custom_hosts_path);
      if (!fs.existsSync(target)) throw new ZalvryxError(ErrorCode.NOT_FOUND, `No existe: ${target}`);
      const original = fs.readFileSync(target, "utf8");
      const bakFile = backupHosts(target);

      const kept = [];
      let removed = 0;
      for (const line of original.split(/\r?\n/)) {
        const stripped = line.trim();
        if (stripped && !stripped.startsWith("#")) {
          const hashIdx = stripped.indexOf("#");
          const codePart = hashIdx >= 0 ? stripped.slice(0, hashIdx) : stripped;
          const tail = hashIdx >= 0 ? ` ${stripped.slice(hashIdx)}` : "";
          const tokens = codePart.trim().split(/\s+/).filter(Boolean);
          if (tokens.length >= 2 && tokens.slice(1).some((t) => t.toLowerCase() === h)) {
            removed++;
            const remaining = tokens.slice(1).filter((t) => t.toLowerCase() !== h);
            if (remaining.length > 0) {
              kept.push(`${tokens[0]}\t${remaining.join(" ")}${tail}`);
            }
            continue;
          }
        }
        kept.push(line);
      }

      try {
        const tmp = `${target}.zlv.tmp`;
        fs.writeFileSync(tmp, `${kept.join("\n").trimEnd()}\n`, "utf8");
        fs.renameSync(tmp, target);
      } catch (err) {
        if (err.code === "EPERM" || err.code === "EACCES") {
          throw new ZalvryxError(ErrorCode.PERMISSION_DENIED, "Se requieren permisos elevados para modificar el archivo hosts.");
        }
        throw err;
      }
      return { removed_lines: removed, hostname: h, backup_path: bakFile };
    },
  });

  return dom;
}
