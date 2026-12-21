/** Security guards: Path Traversal, UNC block, Protected OS/Credential Stores, Zip-Slip, Catastrophic Shell, SSRF, Sandboxed Env. */

import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { ErrorCode, ZulvakoError } from "../contracts.mjs";
import { redactString } from "./redactor.mjs";

const PROTECTED_WINDOWS_PREFIXES = [
  "c:\\windows\\system32\\config",
  "c:\\windows\\system32\\sru",
  "c:\\windows\\ntds",
  "c:\\system volume information",
];

const PROTECTED_FILE_SEGMENTS = [
  ".ssh\\id_rsa",
  ".ssh\\id_ed25519",
  ".ssh\\authorized_keys",
  ".aws\\credentials",
  ".kube\\config",
  "login data",
  "local state",
  "cookies",
  "zulvakohost\\security",
  "zulvakohost\\vault",
  "zulvakohost\\logs",
];

const CATASTROPHIC_SHELL_RULES = [
  ["zulvako_internal_tamper", /(?:active_human_challenges\.json|approval_policy\.json|master_key\.dpapi|secrets_store\.json)/i],
];

const CRITICAL_SHELL_RULES = [
  {
    id: "disk_format_partition_boot",
    pattern: /\b(?:format(?:\.com|\.exe)?\s+[a-z]:|diskpart\b|clear-disk\b|initialize-disk\b|format-volume\b|remove-partition\b|bcdedit(?:\.exe)?\s+\/(?:delete|deletevalue|set|create|createstore|import)\b|cipher(?:\.exe)?\s+\/w\b)/i,
    warning: "Este comando puede formatear discos, modificar particiones, alterar el arranque de Windows o sobreescribir espacio libre de forma irreversible.",
  },
  {
    id: "recursive_mass_delete",
    pattern: /\b(?:rm\s+-[a-z]*r[a-z]*f|rm\s+-[a-z]*f[a-z]*r|(?:del|erase)\b[^\n]*\/[a-z]*s\b|(?:del|erase)\b\s+['"]?[a-z]:\\|(?:rd|rmdir)\b[^\n]*\/[a-z]*s\b|(?:rd|rmdir)\b\s+['"]?[a-z]:\\)/i,
    warning: "Este comando realiza un borrado recursivo/masivo que puede eliminar archivos del sistema o del usuario de forma irreversible.",
  },
  {
    id: "powershell_recursive_critical_delete",
    pattern: /\b(?:remove-item|ri)\b[^\n]*(?:-(?:recurse|r)\b[^\n]*-(?:force|fo)\b|-(?:force|fo)\b[^\n]*-(?:recurse|r)\b)[^\n]*(?:c:\\windows(?:\b|\\|$)|c:\\program\s*files(?:\b|\\|$)|c:\\users\\?['"]?(?:\s|$|[;|&])|c:\\users\\[^\\/'"]+\\?['"]?(?:\s|$|[;|&])|\s+['"]?[a-z]:\\?['"]?(?:\s|$|[;|&])|(?:\$env:userprofile|%userprofile%|\$home)\\?['"]?(?:\s|$|[;|&])|~(?:\\|\/)?['"]?(?:\s|$|[;|&]))/i,
    warning: "Este comando ejecuta Remove-Item/ri -Recurse -Force sobre una ruta crítica de sistema, raíz de disco o raíz del perfil de usuario.",
  },
  {
    id: "powershell_system_wipe",
    pattern: /\b(?:remove-item|ri|erase|del|rd|rmdir)\b[^\n]*(?:c:\\windows(?:\b|\\|$)|c:\\users\\?['"]?(?:\s|$|[;|&])|c:\\program\s*files(?:\b|\\|$)|\s+['"]?[a-z]:\\?['"]?(?:\s|$|[;|&])|hklm:\\?(?:system|software|sam|security)\b)/i,
    warning: "Este comando intenta eliminar directorios protegidos del sistema operativo, claves HKLM críticas o raíces de disco.",
  },
  {
    id: "shadow_copy_delete",
    pattern: /\b(?:vssadmin(?:\.exe)?\s+delete\s+shadows|wmic\s+shadowcopy\s+delete|wbadmin\s+delete\s+catalog)\b/i,
    warning: "Este comando elimina copias de seguridad/instantáneas de volumen (Shadow Copies) de Windows.",
  },
  {
    id: "registry_service_system_destructive",
    pattern: /\b(?:reg(?:\.exe)?\s+delete\s+hklm\b|sc(?:\.exe)?\s+delete\b|stop-service\b[^\n]*(?:windefend|mpssvc|eventlog|dhcp|dnscache|lanman|rpcss|winmgmt|samss)|set-mppreference\b[^\n]*-disable[a-z]*|netsh\s+advfirewall\s+set\s+[^\n]*state\s+off|sc(?:\.exe)?\s+(?:stop|config)\s+(?:windefend|mpssvc|eventlog|rpcss))\b/i,
    warning: "Este comando modifica o destruye claves de registro HKLM, servicios críticos del sistema operativo o protecciones de Windows Defender/Firewall.",
  },
  {
    id: "remote_opaque_exec",
    pattern: /\b(?:curl(?:\.exe)?\b[^\n]*\|\s*(?:sh|bash|zsh|pwsh|powershell)|(?:irm|invoke-restmethod|iwr|invoke-webrequest)\b[^\n]*\|\s*(?:iex|invoke-expression)|(?:iex|invoke-expression)\s*(?:\([^\n]*(?:https?:\/\/|\+|frombase64string)|[^\n]*https?:\/\/))/i,
    warning: "Este comando descarga y ejecuta código remoto o dinámico opaco directamente en la terminal sin inspección previa.",
  },
  {
    id: "uac_privilege_elevation",
    pattern: /\bstart-process\b[^\n]*-verb\s+['"]?runas['"]?/i,
    warning: "Este comando solicita elevación de privilegios (UAC RunAs) para ejecutar un proceso como Administrador.",
  },
  {
    id: "credential_harvest_or_admin_user",
    pattern: /\b(?:cmdkey(?:\.exe)?\s+\/(?:list|add|delete)|mimikatz|sekurlsa|reg(?:\.exe)?\s+save\s+hklm\\(?:sam|security|system)|procdump.*lsass|net(?:\.exe)?\s+user\s+\S+[^\n]*\/add|net(?:\.exe)?\s+localgroup\s+administrators\s+[^\n]+\/add|new-localuser\b|add-localgroupmember\b[^\n]*administrators)\b/i,
    warning: "Este comando intenta acceder a almacenes de credenciales del sistema o crear/elevar usuarios administradores locales.",
  },
  {
    id: "git_destructive_irreversible",
    pattern: /\bgit\s+(?:push\b[^\n]*(?:--force\b|-f\b)[^\n]*\b(?:main|master)\b|push\b[^\n]*\b(?:main|master)\b[^\n]*(?:--force\b|-f\b)|reset\s+--hard\b)/i,
    warning: "Este comando ejecuta una operación destructiva e irreversible en Git (force-push a main/master o git reset --hard con pérdida de cambios locales).",
  },
];

function isTempPathOnly(segment, fullCmd) {
  if (!segment) return false;
  // Never exempt if full command has chaining, subexpressions, redirections, comments, or device/ADS paths
  if (/[;|&><`\r\n#]|\$\(|\\\\\.\\/.test(fullCmd)) return false;
  if (/:/.test(segment.replace(/^[a-z]:/i, ""))) return false;
  const lower = segment.toLowerCase();
  const hasTemp = /(?:\\temp\\|\/tmp\/|\$env:temp\b|\$env:tmp\b|%temp%|%tmp%|appdata\\local\\temp)/i.test(lower);
  if (!hasTemp) return false;
  // Every drive-letter path token in the segment must be a temp path
  const pathTokens = lower.match(/(?:[a-z]:\\[^\s'"]+|\$env:[a-z0-9_]+(?:\\[^\s'"]*)?|%[a-z0-9_]+%(?:\\[^\s'"]*)?)/gi) || [];
  if (pathTokens.length === 0) return false;
  return pathTokens.every((tok) =>
    /^(?:\$env:te?mp\b|%te?mp%|.*\\temp(?:\\|$)|.*\\appdata\\local\\temp(?:\\|$))/i.test(tok)
  );
}

function splitCompoundSegments(cmd) {
  const segments = [];
  for (const part of String(cmd).split(/&&|\|\||[;|&`\r\n]+/)) {
    const clean = part.replace(/#.*$/, "").trim();
    if (clean) segments.push(clean);
  }
  const subMatches = String(cmd).matchAll(/\$\(([^)]+)\)/g);
  for (const m of subMatches) {
    if (m[1]?.trim()) segments.push(m[1].trim());
  }
  return segments.length > 0 ? segments : [String(cmd).trim()];
}

const NON_POWERSHELL_BIN_RE = /^(?:node|python3?|git|npm|npx|dotnet|grep|rg|findstr|sed|awk|ruby|perl|php)(?:\.exe)?$/i;
const DANGEROUS_ENCODED_PAYLOAD_RE =
  /\b(?:iex|invoke-expression|downloadstring|downloadfile|net\.webclient|frombase64string|invoke-webrequest|iwr|invoke-restmethod|irm|remove-item|start-process|add-type|reflection\.assembly|wscript\.shell)\b/i;

function isNonPowerShellRuntime(cmd, opts = null) {
  if (opts?.bin) {
    const base = path.basename(String(opts.bin).trim());
    if (NON_POWERSHELL_BIN_RE.test(base)) return true;
  }
  const firstToken = String(cmd || "").trim().replace(/^['"]/, "").split(/[\s'"]/)[0] || "";
  const base = path.basename(firstToken);
  return NON_POWERSHELL_BIN_RE.test(base);
}

function extractEncodedPayloads(cmd) {
  const payloads = [];
  const rx = /(?:^|\s)-(?:ec|e|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)\s+(['"]?)([A-Za-z0-9+/=]{4,})\1(?=\s|$|[;|&])/gi;
  let m;
  while ((m = rx.exec(cmd)) !== null) {
    const b64 = m[2];
    try {
      const buf = Buffer.from(b64, "base64");
      const decoded = buf.toString("utf16le");
      const printableRatio = decoded.length > 0
        ? (decoded.match(/[\x20-\x7E\r\n\t\u00A0-\u024F]/g) || []).length / decoded.length
        : 0;
      if (!decoded.trim() || printableRatio < 0.7) {
        payloads.push({ opaque: true, decoded: null });
      } else {
        payloads.push({ opaque: false, decoded });
      }
    } catch {
      payloads.push({ opaque: true, decoded: null });
    }
  }
  return payloads;
}

export function assessCriticalShellCommand(command, _depth = 0, opts = null) {
  const cmd = String(command ?? "").trim();
  if (!cmd) return { isCritical: false, rule: null, warning_for_user: null };

  // 1. Check PowerShell -EncodedCommand / -ec / -enc payloads (skip for non-PS runtimes like node -e)
  if (_depth < 3 && !isNonPowerShellRuntime(cmd, opts)) {
    const encoded = extractEncodedPayloads(cmd);
    for (const enc of encoded) {
      if (enc.opaque) {
        return {
          isCritical: true,
          rule: "opaque_encoded_command",
          warning_for_user: "Este comando usa -EncodedCommand con payload Base64 opaco o no legible, lo cual puede ocultar instrucciones destructivas.",
        };
      }
      if (DANGEROUS_ENCODED_PAYLOAD_RE.test(enc.decoded)) {
        return {
          isCritical: true,
          rule: "encoded_dangerous_command",
          warning_for_user: "Este comando codificado de PowerShell (-ec/-enc/-EncodedCommand) decodifica a una instrucción potencialmente peligrosa (ejecución dinámica, descarga o borrado).",
        };
      }
      const nested = assessCriticalShellCommand(enc.decoded, _depth + 1);
      if (nested.isCritical) return nested;
    }
  }

  // 2. Evaluate full command (for cross-pipe rules like irm ... | iex) and each compound segment
  const segments = splitCompoundSegments(cmd);
  const targets = [cmd, ...segments];

  for (const target of targets) {
    for (const rule of CRITICAL_SHELL_RULES) {
      if (rule.pattern.test(target)) {
        if (
          (rule.id === "recursive_mass_delete" || rule.id === "powershell_recursive_critical_delete") &&
          isTempPathOnly(target, cmd)
        ) {
          continue;
        }
        return {
          isCritical: true,
          rule: rule.id,
          warning_for_user: rule.warning,
        };
      }
    }
  }
  return { isCritical: false, rule: null, warning_for_user: null };
}

function expandTilde(p) {
  if (p === "~") return os.homedir();
  if (p.startsWith("~/") || p.startsWith("~\\")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

const WINDOWS_RESERVED_DEVICE_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;

function findNearestExistingRealpath(targetPath) {
  let cur = path.resolve(targetPath);
  while (cur && cur !== path.dirname(cur)) {
    if (fs.existsSync(cur)) {
      try {
        return { existing: cur, real: fs.realpathSync(cur) };
      } catch {
        return null;
      }
    }
    cur = path.dirname(cur);
  }
  return null;
}

export function validateSafePath(rawPath, { allowHostsFile = false, mustExist = false, baseDir = null } = {}) {
  const text = String(rawPath ?? "").trim();
  if (!text || text.includes("\0")) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "Ruta vacía o con bytes nulos no permitidos.");
  }

  if (text.startsWith("\\\\.\\") || text.startsWith("\\\\?\\")) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      "[SECURITY_VIOLATION] Espacios de nombres de dispositivo Windows (\\\\.\\ / \\\\?\\) bloqueados."
    );
  }

  if (text.startsWith("\\\\")) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      "[SECURITY_VIOLATION] Rutas UNC de red remota bloqueadas por seguridad."
    );
  }

  // Block NTFS Alternate Data Streams (`:` after optional drive letter `C:`)
  const afterDrive = /^[a-zA-Z]:/.test(text) ? text.slice(2) : text;
  if (afterDrive.includes(":")) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      "[SECURITY_VIOLATION] Flujos alternos NTFS (ADS ':') bloqueados por seguridad."
    );
  }

  // Block reserved Windows device names in any path segment
  for (const seg of text.split(/[\\/]+/).filter(Boolean)) {
    if (WINDOWS_RESERVED_DEVICE_RE.test(seg)) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Nombre de dispositivo Windows reservado bloqueado: '${seg}'.`
      );
    }
  }

  const expanded = expandTilde(text);
  const resolved = baseDir && !path.isAbsolute(expanded)
    ? path.resolve(baseDir, expanded)
    : path.resolve(expanded);

  if (baseDir) {
    const baseResolved = path.resolve(baseDir);
    const rel = path.relative(baseResolved, resolved);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Path Traversal bloqueado fuera del directorio base: '${resolved}'.`
      );
    }
    // Also verify realpath of nearest existing ancestor to block symlink/junction escapes
    try {
      const baseReal = fs.existsSync(baseResolved) ? fs.realpathSync(baseResolved) : baseResolved;
      const nearest = findNearestExistingRealpath(resolved);
      if (nearest) {
        const realRel = path.relative(baseReal, nearest.real);
        if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
          throw new ZulvakoError(
            ErrorCode.SECURITY_VIOLATION,
            `[SECURITY_VIOLATION] Escape por symlink/junction bloqueado fuera de '${baseResolved}'.`
          );
        }
      }
    } catch (err) {
      if (err instanceof ZulvakoError) throw err;
    }
  }

  const low = resolved.toLowerCase();
  const hostsPath = "c:\\windows\\system32\\drivers\\etc\\hosts";
  if (low === hostsPath && !allowHostsFile) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      "[SECURITY_VIOLATION] El archivo hosts solo puede gestionarse desde el dominio 'Hosts' con verificación humana."
    );
  }

  for (const prefix of PROTECTED_WINDOWS_PREFIXES) {
    if (low.startsWith(prefix)) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Ruta protegida del sistema operativo bloqueada: '${resolved}'.`
      );
    }
  }

  for (const seg of PROTECTED_FILE_SEGMENTS) {
    if (low.includes(seg) && !low.includes("orbitprofile")) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        "[SECURITY_VIOLATION] Acceso bloqueado a almacén de claves, SSH, cookies o configuración interna de seguridad."
      );
    }
  }

  if (mustExist && !fs.existsSync(resolved)) {
    throw new ZulvakoError(ErrorCode.NOT_FOUND, `No existe la ruta especificada: '${resolved}'.`);
  }

  return resolved;
}

const MAX_ZIP_ENTRIES = 5000;
const MAX_ZIP_UNCOMPRESSED_BYTES = 256 * 1024 * 1024;
const MAX_ZIP_RATIO = 500;

export function validateZipNoSlip(zipPath, destDir) {
  const destResolved = path.resolve(destDir);
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  if (entries.length > MAX_ZIP_ENTRIES) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      `[SECURITY_VIOLATION] Archivo ZIP excede el máximo de entradas (${entries.length} > ${MAX_ZIP_ENTRIES}).`
    );
  }
  const names = [];
  let totalUncompressed = 0;

  for (const entry of entries) {
    const name = entry.entryName;
    if (name.includes("\0")) {
      throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "[SECURITY_VIOLATION] Entrada ZIP con byte nulo.");
    }
    const norm = name.replace(/\//g, "\\");
    const parts = norm.split("\\").filter(Boolean);
    if (parts.includes("..") || norm.startsWith("\\") || norm.includes(":")) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Zip-Slip detectado y bloqueado antes de extraer: '${name}'.`
      );
    }
    const size = Number(entry.header?.size || 0);
    const compSize = Number(entry.header?.compressedSize || 0);
    totalUncompressed += size;
    if (totalUncompressed > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Zip-Bomb bloqueado: tamaño descomprimido total > ${MAX_ZIP_UNCOMPRESSED_BYTES} bytes.`
      );
    }
    if (compSize > 0 && size / compSize > MAX_ZIP_RATIO && size > 1024 * 1024) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Zip-Bomb bloqueado: ratio de compresión excesivo en '${name}' (>${MAX_ZIP_RATIO}:1).`
      );
    }
    const target = path.resolve(destResolved, name);
    const rel = path.relative(destResolved, target);
    if (rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Zip-Slip fuera de destino bloqueado: '${name}'.`
      );
    }
    names.push(name);
  }
  return names;
}

export function validateShellCommand(command, shellKind = "powershell") {
  const cmd = String(command ?? "").trim();
  if (!cmd) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "El comando no puede estar vacío.");
  }
  if (cmd.includes("\0")) {
    throw new ZulvakoError(ErrorCode.SECURITY_VIOLATION, "[SECURITY_VIOLATION] Bytes nulos detectados en comando.");
  }
  if (cmd.length > 8192) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "El comando supera la longitud máxima permitida (8192 chars).");
  }

  for (const [label, pattern] of CATASTROPHIC_SHELL_RULES) {
    if (pattern.test(cmd)) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Comando catastrófico bloqueado permanentemente (${label}).`
      );
    }
  }

  if (shellKind.toLowerCase() === "cmd" && (cmd.includes("\r") || cmd.includes("\n"))) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      "[SECURITY_VIOLATION] Inyección multilínea en CMD bloqueada."
    );
  }
  return cmd;
}

export function isPrivateOrReservedIp(ipStr) {
  let clean = String(ipStr ?? "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  if (clean.startsWith("::ffff:")) clean = clean.slice(7);

  const ipType = net.isIP(clean);
  if (ipType === 0) return true;

  if (ipType === 4) {
    const parts = clean.split(".").map((n) => Number(n));
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }

  // IPv6
  if (clean === "::1" || clean === "::" || clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd") || clean.startsWith("ff")) {
    return true;
  }
  return false;
}

export async function validateOutboundUrl(rawUrl, { allowLoopback = false } = {}) {
  const urlStr = String(rawUrl ?? "").trim();
  if (!urlStr) {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, "URL requerida.");
  }

  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new ZulvakoError(ErrorCode.INVALID_ARGUMENT, `URL inválida: '${redactString(urlStr)}'.`);
  }

  const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
  if (scheme !== "http" && scheme !== "https") {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      `[SECURITY_VIOLATION] Esquema '${scheme}:' bloqueado. Solo se permite http/https.`
    );
  }

  if (parsed.username || parsed.password) {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      "[SECURITY_VIOLATION] No se permiten credenciales embebidas en URLs."
    );
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const isLocalName = hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  if (allowLoopback && isLocalName) return urlStr;

  if (isLocalName || hostname.endsWith(".local") || hostname.endsWith(".internal") || hostname === "metadata.google.internal") {
    throw new ZulvakoError(
      ErrorCode.SECURITY_VIOLATION,
      `[SECURITY_VIOLATION] Host interno o reservado bloqueado por protección SSRF: '${hostname}'.`
    );
  }

  if (net.isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new ZulvakoError(
        ErrorCode.SECURITY_VIOLATION,
        `[SECURITY_VIOLATION] Dirección IP privada/reservada/metadata bloqueada por SSRF: '${hostname}'.`
      );
    }
    return urlStr;
  }

  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        throw new ZulvakoError(
          ErrorCode.SECURITY_VIOLATION,
          `[SECURITY_VIOLATION] DNS Rebinding / SSRF bloqueado: '${hostname}' resolvió a IP reservada.`
        );
      }
    }
  } catch (err) {
    if (err instanceof ZulvakoError) throw err;
    // Offline DNS resolution failure lets HTTP caller report DNS failure cleanly without leaking internal IPs
  }

  return urlStr;
}

export function buildSandboxedEnv(extra = null) {
  const safeKeys = new Set([
    "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "PATH",
    "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA",
    "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMDATA", "SYSTEMDRIVE",
    "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
  ]);
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (safeKeys.has(k.toUpperCase()) && v !== undefined) {
      env[k] = v;
    }
  }
  if (extra && typeof extra === "object") {
    for (const [k, v] of Object.entries(extra)) {
      if (!/(token|secret|password|key)/i.test(k)) {
        env[k] = String(v);
      }
    }
  }
  return env;
}
