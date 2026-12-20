/** Native Windows DPAPI (ProtectedData CurrentUser) + AES-256-GCM Local Vault with Key Rotation & Quarantine. */

import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const VAULT_PREFIX = "zlv_dpapi_v4:";

export function defaultVaultDir() {
  if (process.env.ZALVRYX_AUTH_VAULT_DIR) {
    return path.resolve(process.env.ZALVRYX_AUTH_VAULT_DIR);
  }
  const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localApp, "ZalvryxHost", "vault");
}

function runPsEncoded(script) {
  const full = `$ProgressPreference = 'SilentlyContinue'; ${script}`;
  const encoded = Buffer.from(full, "utf16le").toString("base64");
  return execFileSync(
    "powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
    { encoding: "utf8", timeout: 25_000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
  ).trim();
}

function dpapiProtect(rawBuf) {
  const b64 = rawBuf.toString("base64");
  const ps = [
    "Add-Type -AssemblyName System.Security",
    `$raw = [Convert]::FromBase64String('${b64}')`,
    "$enc = [System.Security.Cryptography.ProtectedData]::Protect($raw, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Write([Convert]::ToBase64String($enc))",
  ].join("; ");
  return Buffer.from(runPsEncoded(ps), "base64");
}

function dpapiUnprotect(blobBuf) {
  const b64 = blobBuf.toString("base64");
  const ps = [
    "Add-Type -AssemblyName System.Security",
    `$enc = [Convert]::FromBase64String('${b64}')`,
    "$raw = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
    "[Console]::Write([Convert]::ToBase64String($raw))",
  ].join("; ");
  return Buffer.from(runPsEncoded(ps), "base64");
}

export class LocalDpapiVault {
  constructor(vaultDir = null) {
    this.vaultDir = path.resolve(vaultDir || defaultVaultDir());
    this._cachedKey = null;
  }

  get masterKeyPath() {
    return path.join(this.vaultDir, "master_key.dpapi");
  }

  get secretsStorePath() {
    return path.join(this.vaultDir, "secrets_store.json");
  }

  get quarantinePath() {
    return path.join(this.vaultDir, "quarantine.json");
  }

  getOrCreateMasterKey() {
    if (this._cachedKey && this._cachedKey.length === 32) {
      return this._cachedKey;
    }
    fs.mkdirSync(this.vaultDir, { recursive: true });
    if (fs.existsSync(this.masterKeyPath)) {
      const b64 = fs.readFileSync(this.masterKeyPath, "utf8").trim();
      const key = dpapiUnprotect(Buffer.from(b64, "base64"));
      if (key.length !== 32) {
        throw new Error("Clave maestra DPAPI inválida.");
      }
      this._cachedKey = key;
      return key;
    }

    const newKey = crypto.randomBytes(32);
    const sealed = dpapiProtect(newKey);
    const tmp = `${this.masterKeyPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, sealed.toString("base64"), "utf8");
    fs.renameSync(tmp, this.masterKeyPath);
    this._cachedKey = newKey;
    return newKey;
  }

  encrypt(plaintext) {
    if (!plaintext) return "";
    if (plaintext.startsWith(VAULT_PREFIX)) return plaintext;
    const key = this.getOrCreateMasterKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from("zalvryx-v4", "utf8"));
    const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${VAULT_PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
  }

  decrypt(payload) {
    if (!payload || !payload.startsWith(VAULT_PREFIX)) {
      throw new Error("Formato de secreto cifrado no válido.");
    }
    const parts = payload.slice(VAULT_PREFIX.length).split(":");
    if (parts.length !== 3) throw new Error("Estructura AES-GCM corrupta.");
    const [ivB64, tagB64, ctB64] = parts;
    const key = this.getOrCreateMasterKey();
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
    decipher.setAAD(Buffer.from("zalvryx-v4", "utf8"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    const plain = Buffer.concat([decipher.update(Buffer.from(ctB64, "base64")), decipher.final()]);
    return plain.toString("utf8");
  }

  storeSecret(name, value) {
    const clean = String(name ?? "").trim();
    if (!clean) throw new Error("Nombre de secreto requerido.");
    if (this.isQuarantined(clean, value)) {
      throw new Error(`La credencial '${clean}' está en cuarentena por exposición previa.`);
    }
    const data = this._readJson(this.secretsStorePath, { secrets: {} });
    data.secrets[clean] = {
      cipher: this.encrypt(value),
      updated_at: new Date().toISOString(),
    };
    this._writeJson(this.secretsStorePath, data);
    return { stored: true, name: clean, scheme: "WINDOWS_DPAPI_CURRENT_USER + AES-256-GCM" };
  }

  getSecret(name) {
    const data = this._readJson(this.secretsStorePath, { secrets: {} });
    const entry = data.secrets?.[String(name ?? "").trim()];
    if (!entry) return null;
    return this.decrypt(entry.cipher);
  }

  rotateMasterKey() {
    const data = this._readJson(this.secretsStorePath, { secrets: {} });
    const plainMap = {};
    for (const [k, meta] of Object.entries(data.secrets || {})) {
      plainMap[k] = this.decrypt(meta.cipher);
    }

    const newKey = crypto.randomBytes(32);
    const sealed = dpapiProtect(newKey);
    fs.mkdirSync(this.vaultDir, { recursive: true });
    const tmp = `${this.masterKeyPath}.rot.tmp`;
    fs.writeFileSync(tmp, sealed.toString("base64"), "utf8");
    fs.renameSync(tmp, this.masterKeyPath);
    this._cachedKey = newKey;

    const nowIso = new Date().toISOString();
    for (const [k, plain] of Object.entries(plainMap)) {
      data.secrets[k] = { cipher: this.encrypt(plain), updated_at: nowIso };
    }
    if (Object.keys(plainMap).length > 0) {
      this._writeJson(this.secretsStorePath, data);
    }

    return {
      rotated: true,
      reencrypted_entries: Object.keys(plainMap).length,
      rotated_at: nowIso,
    };
  }

  quarantine(name, rawValue = "", reason = "exposed_secret") {
    const fp = rawValue
      ? crypto.createHash("sha256").update(rawValue, "utf8").digest("hex").slice(0, 16)
      : "unspecified";
    const q = this._readJson(this.quarantinePath, { items: {} });
    q.items[name.toLowerCase()] = {
      name,
      sha256_prefix: fp,
      reason,
      quarantined_at: new Date().toISOString(),
    };
    this._writeJson(this.quarantinePath, q);
    return q.items[name.toLowerCase()];
  }

  isQuarantined(name, rawValue = "") {
    const q = this._readJson(this.quarantinePath, { items: {} });
    const entry = q.items?.[name.toLowerCase()];
    if (!entry) return false;
    if (!rawValue) return true;
    const fp = crypto.createHash("sha256").update(rawValue, "utf8").digest("hex").slice(0, 16);
    return entry.sha256_prefix === fp;
  }

  status() {
    const data = this._readJson(this.secretsStorePath, { secrets: {} });
    const q = this._readJson(this.quarantinePath, { items: {} });
    return {
      vault_dir: this.vaultDir,
      master_key_initialized: fs.existsSync(this.masterKeyPath),
      encryption: "WINDOWS_DPAPI_CURRENT_USER + AES-256-GCM",
      stored_secret_names: Object.keys(data.secrets || {}).sort(),
      quarantined_count: Object.keys(q.items || {}).length,
    };
  }

  purge() {
    this._cachedKey = null;
    let removed = false;
    if (fs.existsSync(this.vaultDir)) {
      for (const name of fs.readdirSync(this.vaultDir)) {
        const fp = path.join(this.vaultDir, name);
        if (fs.statSync(fp).isFile()) {
          fs.unlinkSync(fp);
        }
      }
      removed = true;
    }
    return { purged: removed, vault_dir: this.vaultDir };
  }

  _readJson(p, fallback) {
    if (!fs.existsSync(p)) return fallback;
    try {
      return JSON.parse(fs.readFileSync(p, "utf8"));
    } catch {
      return fallback;
    }
  }

  _writeJson(p, payload) {
    fs.mkdirSync(this.vaultDir, { recursive: true });
    const tmp = `${p}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tmp, p);
  }
}
