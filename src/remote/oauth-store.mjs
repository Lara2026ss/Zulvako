/**
 * ZULVAKO — OAUTH 2.1 & PIN PAIRING STORE (DPAPI-BACKED)
 * - Stores DCR clients (max 50, LRU) and SHA-256 token hashes inside LocalDpapiVault (`remote_oauth_*`).
 * - Never stores plaintext access/refresh tokens on disk.
 * - Implements refresh_token rotation with reuse detection (revokes entire token family on reuse).
 * - Implements 6-digit pairing PIN with 300s TTL, timingSafeEqual, CSRF tokens, and 15-min lockout after 5 failures.
 */

import crypto from "node:crypto";
import { LocalDpapiVault } from "../../host/src/security/vault.mjs";

const CLIENTS_KEY = "remote_oauth_clients";
const TOKENS_KEY = "remote_oauth_tokens";
const MAX_DCR_CLIENTS = 50;
const PIN_TTL_MS = 300_000;
const LOCKOUT_MS = 15 * 60_000;
const MAX_PIN_FAILURES = 5;
const AUTH_CODE_TTL_MS = 120_000;
const ACCESS_TOKEN_TTL_MS = 7_200_000; // 2h
const REFRESH_TOKEN_TTL_MS = 90 * 24 * 3600_000; // 90d
const REFRESH_GRACE_MS = 15_000; // 15s concurrency grace window for parallel refresh requests
const MAX_REFRESH_GRACE_ENTRIES = 200;

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value || ""), "utf8").digest("hex");
}

function timingSafeStrEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyPkceS256(codeVerifier, codeChallenge) {
  if (!codeVerifier || !codeChallenge) return false;
  const hash = crypto.createHash("sha256").update(String(codeVerifier), "utf8").digest("base64url");
  return timingSafeStrEqual(hash, String(codeChallenge));
}

export class OAuthStore {
  constructor({ vaultDir = null } = {}) {
    this.vault = new LocalDpapiVault(vaultDir);
    this._authCodes = new Map();
    this._csrfTokens = new Map();
    this._cache = new Map();
    this._refreshGrace = new Map(); // refreshHash -> { familyId, clientId, resource, rotatedAt, iv, tag, enc }
    this._graceKey = crypto.randomBytes(32); // Ephemeral per-process key; never written to disk
    this._pinState = null;
    this._failedAttempts = 0;
    this._lockedUntil = 0;
  }

  _readVaultJson(key, fallback) {
    if (this._cache.has(key)) return this._cache.get(key);
    try {
      const raw = this.vault.getSecret(key);
      const parsed = raw ? JSON.parse(raw) : fallback;
      this._cache.set(key, parsed);
      return parsed;
    } catch {
      return fallback;
    }
  }

  _writeVaultJson(key, value) {
    this._cache.set(key, value);
    this.vault.storeSecret(key, JSON.stringify(value));
  }

  getPairedStats() {
    const cStore = this._readVaultJson(CLIENTS_KEY, { clients: {} });
    const tStore = this._readVaultJson(TOKENS_KEY, { access: {}, refresh: {}, retiredRefresh: {} });
    const now = Date.now();
    const activeAccess = Object.values(tStore.access || {}).filter((v) => v && v.expiresAt > now);
    const activeRefresh = Object.values(tStore.refresh || {}).filter((v) => v && v.expiresAt > now);
    const activeClientIds = new Set();
    for (const v of activeAccess) if (v.clientId) activeClientIds.add(v.clientId);
    for (const v of activeRefresh) if (v.clientId) activeClientIds.add(v.clientId);
    const uniqueNames = new Set();
    for (const cid of activeClientIds) {
      const c = cStore.clients?.[cid];
      uniqueNames.add(String(c?.client_name || cid).trim().toLowerCase());
    }
    return {
      clientsCount: Object.keys(cStore.clients || {}).length,
      activeClientsCount: activeClientIds.size,
      uniqueDevicesCount: uniqueNames.size,
      activeTokensCount: activeAccess.length,
    };
  }

  listClients() {
    const cStore = this._readVaultJson(CLIENTS_KEY, { clients: {} });
    const tStore = this._readVaultJson(TOKENS_KEY, { access: {}, refresh: {}, retiredRefresh: {} });
    const now = Date.now();
    const activeByClient = new Set();
    for (const v of Object.values(tStore.access || {})) {
      if (v && v.expiresAt > now && v.clientId) activeByClient.add(v.clientId);
    }
    return Object.values(cStore.clients || {})
      .map((c) => ({
        id: c.client_id,
        shortId: String(c.client_id || "").slice(-8),
        clientName: c.client_name || "MCP Client",
        createdAt: c.createdAt || 0,
        lastUsedAt: c.lastUsedAt || c.createdAt || 0,
        hasActiveToken: activeByClient.has(c.client_id),
      }))
      .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0));
  }

  revokeClient(clientId) {
    const cid = String(clientId || "").trim();
    if (!cid) return { ok: false, removed: false };
    const cStore = this._readVaultJson(CLIENTS_KEY, { clients: {} });
    const existed = Boolean(cStore.clients && cStore.clients[cid]);
    if (existed) {
      delete cStore.clients[cid];
      this._writeVaultJson(CLIENTS_KEY, cStore);
    }
    const tStore = this._readVaultJson(TOKENS_KEY, { access: {}, refresh: {}, retiredRefresh: {} });
    let tokensRemoved = 0;
    for (const bucket of ["access", "refresh"]) {
      for (const [h, rec] of Object.entries(tStore[bucket] || {})) {
        if (rec && rec.clientId === cid) {
          delete tStore[bucket][h];
          tokensRemoved += 1;
        }
      }
    }
    if (tokensRemoved > 0) this._writeVaultJson(TOKENS_KEY, tStore);
    for (const [k, v] of this._refreshGrace.entries()) {
      if (v.clientId === cid) this._refreshGrace.delete(k);
    }
    return { ok: true, removed: existed, tokensRemoved };
  }

  // --- Pairing PIN & CSRF ---
  issuePin() {
    const pin = String(crypto.randomInt(100000, 999999));
    this._pinState = {
      pin,
      createdAt: Date.now(),
      expiresAt: Date.now() + PIN_TTL_MS,
    };
    this._failedAttempts = 0;
    this._lockedUntil = 0;
    return { pin, expiresInSec: Math.round(PIN_TTL_MS / 1000) };
  }

  getActivePinInfo() {
    const now = Date.now();
    if (this._lockedUntil > now) {
      return { active: false, locked: true, lockedSecondsLeft: Math.ceil((this._lockedUntil - now) / 1000) };
    }
    if (!this._pinState || now > this._pinState.expiresAt) {
      return { active: false, locked: false, expired: true };
    }
    return {
      active: true,
      locked: false,
      pin: this._pinState.pin,
      expiresInSec: Math.ceil((this._pinState.expiresAt - now) / 1000),
    };
  }

  verifyPin(candidate) {
    const now = Date.now();
    if (this._lockedUntil > now) {
      return { ok: false, locked: true, error: "PIN bloqueado temporalmente por demasiados intentos fallidos (15 min)." };
    }
    if (!this._pinState || now > this._pinState.expiresAt) {
      return { ok: false, expired: true, error: "PIN expirado. Genera uno nuevo en el PC." };
    }
    const clean = String(candidate || "").replace(/[\s-]/g, "");
    if (timingSafeStrEqual(clean, this._pinState.pin)) {
      this._failedAttempts = 0;
      return { ok: true };
    }
    this._failedAttempts += 1;
    if (this._failedAttempts >= MAX_PIN_FAILURES) {
      this._lockedUntil = now + LOCKOUT_MS;
      this._pinState = null; // Invalidate current PIN immediately
      return {
        ok: false,
        locked: true,
        error: "Demasiados intentos fallidos (5). PIN invalidado y bloqueado por 15 minutos.",
      };
    }
    return {
      ok: false,
      remainingAttempts: MAX_PIN_FAILURES - this._failedAttempts,
      error: `PIN incorrecto. Intentos restantes: ${MAX_PIN_FAILURES - this._failedAttempts}.`,
    };
  }

  issueCsrfToken() {
    const now = Date.now();
    for (const [k, exp] of this._csrfTokens.entries()) {
      if (now > exp) this._csrfTokens.delete(k);
    }
    const token = crypto.randomBytes(24).toString("base64url");
    this._csrfTokens.set(token, now + 600_000);
    return token;
  }

  consumeCsrfToken(token) {
    const exp = this._csrfTokens.get(String(token || ""));
    this._csrfTokens.delete(String(token || ""));
    return Boolean(exp && Date.now() <= exp);
  }

  // --- DCR Clients (max 50 LRU) ---
  registerClient({ client_name, redirect_uris, token_endpoint_auth_method = "none", scope = "mcp:tools mcp:resources" }) {
    const store = this._readVaultJson(CLIENTS_KEY, { clients: {} });
    const entries = Object.values(store.clients || {});
    if (entries.length >= MAX_DCR_CLIENTS) {
      entries.sort((a, b) => (a.lastUsedAt || a.createdAt || 0) - (b.lastUsedAt || b.createdAt || 0));
      const toRemove = entries.length - MAX_DCR_CLIENTS + 1;
      for (let i = 0; i < toRemove; i++) {
        delete store.clients[entries[i].client_id];
      }
    }

    const clientId = `zlv_cli_${crypto.randomBytes(12).toString("hex")}`;
    const authMethod = token_endpoint_auth_method === "client_secret_post" ? "client_secret_post" : "none";
    const clientSecret = authMethod === "client_secret_post" ? crypto.randomBytes(24).toString("base64url") : null;
    const now = Date.now();

    const record = {
      client_id: clientId,
      client_secret_hash: clientSecret ? sha256Hex(clientSecret) : null,
      client_name: String(client_name || "MCP Client").slice(0, 120),
      redirect_uris: redirect_uris.map(String),
      token_endpoint_auth_method: authMethod,
      scope: String(scope || "mcp:tools mcp:resources"),
      createdAt: now,
      lastUsedAt: now,
    };
    store.clients[clientId] = record;
    this._writeVaultJson(CLIENTS_KEY, store);

    return {
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
      client_name: record.client_name,
      redirect_uris: record.redirect_uris,
      token_endpoint_auth_method: authMethod,
      client_id_issued_at: Math.floor(now / 1000),
    };
  }

  getClient(clientId) {
    const store = this._readVaultJson(CLIENTS_KEY, { clients: {} });
    const cli = store.clients?.[String(clientId || "")];
    if (!cli) return null;
    cli.lastUsedAt = Date.now();
    this._writeVaultJson(CLIENTS_KEY, store);
    return cli;
  }

  // --- Authorization Codes (PKCE S256) ---
  issueAuthCode({ clientId, redirectUri, codeChallenge, scope, resource = null }) {
    const now = Date.now();
    for (const [c, v] of this._authCodes.entries()) {
      if (now > v.expiresAt) this._authCodes.delete(c);
    }
    const code = crypto.randomBytes(24).toString("base64url");
    this._authCodes.set(code, {
      clientId,
      redirectUri,
      codeChallenge,
      scope,
      resource,
      expiresAt: now + AUTH_CODE_TTL_MS,
    });
    return code;
  }

  consumeAuthCode(code) {
    const key = String(code || "");
    const rec = this._authCodes.get(key);
    this._authCodes.delete(key);
    if (!rec || Date.now() > rec.expiresAt) return null;
    return rec;
  }

  // --- Tokens (SHA-256 hashed in DPAPI + Refresh Reuse Detection) ---
  issueTokenPair({ clientId, scope, resource = null, familyId = null, retiredRefreshHash = null }) {
    const store = this._readVaultJson(TOKENS_KEY, { access: {}, refresh: {}, retiredRefresh: {} });
    const now = Date.now();
    this._pruneExpiredTokens(store, now);

    const fam = familyId || `fam_${crypto.randomBytes(8).toString("hex")}`;
    const accessToken = `zlv_at_${crypto.randomBytes(32).toString("base64url")}`;
    const refreshToken = `zlv_rt_${crypto.randomBytes(32).toString("base64url")}`;
    const accessHash = sha256Hex(accessToken);
    const refreshHash = sha256Hex(refreshToken);

    if (retiredRefreshHash) {
      store.retiredRefresh[retiredRefreshHash] = { familyId: fam, expiresAt: now + REFRESH_TOKEN_TTL_MS };
    }

    store.access[accessHash] = {
      clientId,
      scope,
      resource,
      familyId: fam,
      expiresAt: now + ACCESS_TOKEN_TTL_MS,
    };
    store.refresh[refreshHash] = {
      clientId,
      scope,
      resource,
      familyId: fam,
      expiresAt: now + REFRESH_TOKEN_TTL_MS,
    };
    this._writeVaultJson(TOKENS_KEY, store);

    return {
      access_token: accessToken,
      token_type: "Bearer",
      expires_in: Math.floor(ACCESS_TOKEN_TTL_MS / 1000),
      refresh_token: refreshToken,
      scope,
    };
  }

  verifyAccessToken(bearerToken) {
    if (!bearerToken) return null;
    const hash = sha256Hex(bearerToken);
    const store = this._readVaultJson(TOKENS_KEY, { access: {}, refresh: {}, retiredRefresh: {} });
    const rec = store.access?.[hash];
    if (!rec || Date.now() > rec.expiresAt) return null;
    return rec;
  }

  _encryptGracePair(tokenResponse) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", this._graceKey, iv);
    const enc = Buffer.concat([cipher.update(JSON.stringify(tokenResponse), "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { iv, tag, enc };
  }

  _decryptGracePair(entry) {
    const decipher = crypto.createDecipheriv("aes-256-gcm", this._graceKey, entry.iv);
    decipher.setAuthTag(entry.tag);
    const raw = Buffer.concat([decipher.update(entry.enc), decipher.final()]).toString("utf8");
    return JSON.parse(raw);
  }

  _sweepRefreshGrace(now = Date.now()) {
    for (const [k, v] of this._refreshGrace.entries()) {
      if (now - v.rotatedAt > REFRESH_GRACE_MS) {
        this._refreshGrace.delete(k);
      }
    }
    while (this._refreshGrace.size > MAX_REFRESH_GRACE_ENTRIES) {
      const oldestKey = this._refreshGrace.keys().next().value;
      if (!oldestKey) break;
      this._refreshGrace.delete(oldestKey);
    }
  }

  rotateRefreshToken(refreshToken, clientId = null, resource = null) {
    const hash = sha256Hex(refreshToken);
    const now = Date.now();
    this._sweepRefreshGrace(now);

    // 15-second concurrency grace window: parallel refresh calls with the just-rotated token
    // receive the cached nextPair instead of triggering false reuse-revocation.
    const grace = this._refreshGrace.get(hash);
    if (grace && now - grace.rotatedAt <= REFRESH_GRACE_MS) {
      if (clientId && grace.clientId && grace.clientId !== clientId) {
        return { ok: false, error: "invalid_grant", error_description: "Client mismatch." };
      }
      if (resource && grace.resource && resource !== grace.resource) {
        return { ok: false, error: "invalid_target", error_description: "Resource mismatch (RFC 8707)." };
      }
      try {
        const cachedPair = this._decryptGracePair(grace);
        return { ok: true, tokenResponse: cachedPair, grace_replay: true };
      } catch {
        this._refreshGrace.delete(hash);
      }
    }

    const store = this._readVaultJson(TOKENS_KEY, { access: {}, refresh: {}, retiredRefresh: {} });

    // Reuse detection: if a rotated refresh token is presented again after grace window, revoke entire family!
    const retired = store.retiredRefresh?.[hash];
    if (retired) {
      this._revokeFamilyInStore(store, retired.familyId);
      this._writeVaultJson(TOKENS_KEY, store);
      return { ok: false, reuse_detected: true, error: "invalid_grant", error_description: "Refresh token reuse detected; token family revoked." };
    }

    const rec = store.refresh?.[hash];
    if (!rec || now > rec.expiresAt) {
      return { ok: false, error: "invalid_grant", error_description: "Refresh token invalid or expired." };
    }
    if (clientId && rec.clientId !== clientId) {
      return { ok: false, error: "invalid_grant", error_description: "Client mismatch." };
    }
    if (resource && rec.resource && resource !== rec.resource) {
      return { ok: false, error: "invalid_target", error_description: "Resource mismatch (RFC 8707)." };
    }

    delete store.refresh[hash];
    this._writeVaultJson(TOKENS_KEY, store);

    const nextPair = this.issueTokenPair({
      clientId: rec.clientId,
      scope: rec.scope,
      resource: rec.resource,
      familyId: rec.familyId,
      retiredRefreshHash: hash,
    });

    const sealed = this._encryptGracePair(nextPair);
    this._refreshGrace.set(hash, {
      familyId: rec.familyId,
      clientId: rec.clientId,
      resource: rec.resource,
      rotatedAt: now,
      ...sealed,
    });
    this._sweepRefreshGrace(now);

    return { ok: true, tokenResponse: nextPair };
  }

  revokeToken(rawToken) {
    const hash = sha256Hex(rawToken);
    const store = this._readVaultJson(TOKENS_KEY, { access: {}, refresh: {}, retiredRefresh: {} });
    const fam = store.access?.[hash]?.familyId || store.refresh?.[hash]?.familyId;
    if (fam) {
      this._revokeFamilyInStore(store, fam);
    } else {
      delete store.access[hash];
      delete store.refresh[hash];
    }
    this._writeVaultJson(TOKENS_KEY, store);
    return true;
  }

  revokeAllTokens() {
    this._writeVaultJson(TOKENS_KEY, { access: {}, refresh: {}, retiredRefresh: {} });
    this._authCodes.clear();
    this._refreshGrace.clear();
  }

  _revokeFamilyInStore(store, familyId) {
    for (const [k, v] of Object.entries(store.access || {})) {
      if (v.familyId === familyId) delete store.access[k];
    }
    for (const [k, v] of Object.entries(store.refresh || {})) {
      if (v.familyId === familyId) delete store.refresh[k];
    }
    for (const [k, v] of this._refreshGrace.entries()) {
      if (v.familyId === familyId) this._refreshGrace.delete(k);
    }
  }

  _pruneExpiredTokens(store, now) {
    for (const mapName of ["access", "refresh", "retiredRefresh"]) {
      const m = store[mapName] || {};
      for (const [k, v] of Object.entries(m)) {
        if (v.expiresAt && now > v.expiresAt) delete m[k];
      }
    }
  }
}
