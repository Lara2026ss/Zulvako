/**
 * ZULVAKO — OAUTH 2.1 HTTP ROUTER (RFC 9728, RFC 8414, RFC 7591, RFC 8707, PKCE S256)
 */

import { sha256Hex, verifyPkceS256 } from "./oauth-store.mjs";

const MAX_OAUTH_BODY_BYTES = 64 * 1024;

export class OAuthBodyError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function readBoundedBody(req, maxBytes = MAX_OAUTH_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.destroy();
        fail(new OAuthBodyError(`Payload too large (>${maxBytes} bytes)`, 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("aborted", () => fail(new OAuthBodyError("Request aborted", 400)));
    req.on("error", (err) => fail(new OAuthBodyError(err.message, 400)));
  });
}

function parseFormOrJson(raw, contentType = "") {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("application/x-www-form-urlencoded")) {
    return Object.fromEntries(new URLSearchParams(raw));
  }
  const trimmed = raw.trim();
  if (!trimmed) return {};
  return JSON.parse(trimmed);
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Frame-Options": "DENY",
  });
  res.end(html);
}

function escapeHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isValidRedirectUri(raw) {
  try {
    const u = new URL(String(raw || ""));
    return u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function normalizeResourceMatches(requestedResource, expectedMcpUrl) {
  if (!requestedResource) return true;
  try {
    const reqUrl = new URL(String(requestedResource));
    const expUrl = new URL(expectedMcpUrl);
    return reqUrl.origin === expUrl.origin && (reqUrl.pathname === expUrl.pathname || reqUrl.pathname === "/");
  } catch {
    return false;
  }
}

function renderAuthorizeHtml({ clientName, scope, csrf, hiddenFields, error = "" }) {
  const hiddenInputs = Object.entries(hiddenFields)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(v)}" />`)
    .join("\n      ");

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Zulvako — Autorizar Conector</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 16px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 24px; max-width: 400px; width: 100%; box-shadow: 0 20px 40px rgba(0,0,0,.4); }
    h1 { font-size: 1.2rem; margin: 0 0 8px; }
    p { font-size: .92rem; color: #cbd5e1; line-height: 1.45; }
    .err { background: #7f1d1d; border: 1px solid #ef4444; color: #fecaca; padding: 10px 12px; border-radius: 8px; margin-bottom: 14px; font-size: .88rem; }
    label { display: block; font-size: .85rem; color: #94a3b8; margin-bottom: 6px; }
    input[type="text"] { width: 100%; box-sizing: border-box; font-size: 1.4rem; letter-spacing: .25em; text-align: center; padding: 12px; border-radius: 10px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; margin-bottom: 16px; }
    button { width: 100%; padding: 12px; border: 0; border-radius: 10px; background: #2563eb; color: #fff; font-size: 1rem; font-weight: 600; cursor: pointer; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Autorizar Zulvako</h1>
    <p><strong>${escapeHtml(clientName)}</strong> solicita acceso remoto (<code>${escapeHtml(scope)}</code>). Ingresa el PIN de 6 dígitos mostrado en tu PC.</p>
    ${error ? `<div class="err">${escapeHtml(error)}</div>` : ""}
    <form method="POST" action="/authorize">
      <input type="hidden" name="csrf_token" value="${escapeHtml(csrf)}" />
      ${hiddenInputs}
      <label for="pin">PIN de emparejamiento (6 dígitos)</label>
      <input id="pin" name="pin" type="text" inputmode="numeric" pattern="[0-9\\s-]{6,8}" autocomplete="one-time-code" required autofocus />
      <button type="submit">Approve Access</button>
    </form>
  </div>
</body>
</html>`;
}

export function createOAuthRouter({ store, getPublicBaseUrl, onPinIssued = null, onLog = null }) {
  return async function handleOAuthRoute(req, res, url) {
    const pathname = url.pathname;
    const method = req.method || "GET";
    const baseUrl = getPublicBaseUrl().replace(/\/+$/, "");
    const mcpResourceUrl = `${baseUrl}/mcp`;

    if (
      method === "GET" &&
      (pathname === "/.well-known/oauth-protected-resource" ||
        pathname === "/.well-known/oauth-protected-resource/mcp")
    ) {
      return sendJson(res, 200, {
        resource: mcpResourceUrl,
        authorization_servers: [baseUrl],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp:tools", "mcp:resources"],
        resource_name: "Zulvako Remote MCP",
      });
    }

    if (
      method === "GET" &&
      (pathname === "/.well-known/oauth-authorization-server" ||
        pathname === "/.well-known/oauth-authorization-server/mcp" ||
        pathname === "/.well-known/openid-configuration")
    ) {
      return sendJson(res, 200, {
        issuer: baseUrl,
        authorization_endpoint: `${baseUrl}/authorize`,
        token_endpoint: `${baseUrl}/token`,
        registration_endpoint: `${baseUrl}/register`,
        revocation_endpoint: `${baseUrl}/revoke`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post", "client_secret_basic"],
        scopes_supported: ["mcp:tools", "mcp:resources"],
      });
    }

    if (method === "POST" && pathname === "/register") {
      const raw = await readBoundedBody(req, MAX_OAUTH_BODY_BYTES);
      let body;
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return sendJson(res, 400, { error: "invalid_client_metadata", error_description: "JSON inválido." });
      }
      const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
      if (redirectUris.length === 0 || !redirectUris.every(isValidRedirectUri)) {
        onLog?.(`DCR rechazado: redirect_uris=${JSON.stringify(redirectUris).slice(0, 200)}`);
        return sendJson(res, 400, { error: "invalid_redirect_uri", error_description: "Se requieren redirect_uris https:// o loopback." });
      }
      const client = store.registerClient({
        client_name: body.client_name,
        redirect_uris: redirectUris,
        token_endpoint_auth_method: body.token_endpoint_auth_method,
        scope: body.scope,
      });
      return sendJson(res, 201, client);
    }

    if (method === "GET" && pathname === "/authorize") {
      const q = url.searchParams;
      const clientId = q.get("client_id");
      const redirectUri = q.get("redirect_uri");
      const responseType = q.get("response_type");
      const codeChallenge = q.get("code_challenge");
      const codeChallengeMethod = q.get("code_challenge_method");
      const state = q.get("state") || "";
      const scope = q.get("scope") || "mcp:tools mcp:resources";
      const resource = q.get("resource") || "";

      const client = store.getClient(clientId);
      if (!client || !redirectUri || !client.redirect_uris.includes(redirectUri)) {
        onLog?.(`authorize rechazado: client=${clientId} redirect=${redirectUri}`);
        return sendJson(res, 400, { error: "invalid_request", error_description: "client_id o redirect_uri no registrado." });
      }
      if (responseType !== "code" || codeChallengeMethod !== "S256" || !codeChallenge) {
        return sendJson(res, 400, { error: "invalid_request", error_description: "Se requiere response_type=code y PKCE S256." });
      }
      if (!normalizeResourceMatches(resource, mcpResourceUrl)) {
        return sendJson(res, 400, { error: "invalid_target", error_description: "Parámetro resource inválido (RFC 8707)." });
      }

      // Only issue a Pairing PIN when a user is actively opening GET /authorize (never on background/refresh requests)
      const activePin = store.getActivePinInfo();
      if (!activePin.active && !activePin.locked && store.getPairedStats().activeTokensCount === 0) {
        const issued = store.issuePin();
        try { onPinIssued?.(issued); } catch {}
      } else if (!activePin.active && !activePin.locked) {
        const issued = store.issuePin();
        try { onPinIssued?.(issued); } catch {}
      }
      const csrf = store.issueCsrfToken();
      return sendHtml(
        res,
        200,
        renderAuthorizeHtml({
          clientName: client.client_name,
          scope,
          csrf,
          hiddenFields: {
            client_id: clientId,
            redirect_uri: redirectUri,
            code_challenge: codeChallenge,
            code_challenge_method: codeChallengeMethod,
            state,
            scope,
            resource,
          },
        })
      );
    }

    if (method === "POST" && pathname === "/authorize") {
      const raw = await readBoundedBody(req, MAX_OAUTH_BODY_BYTES);
      let body;
      try {
        body = parseFormOrJson(raw, req.headers["content-type"]);
      } catch {
        return sendJson(res, 400, { error: "invalid_request" });
      }

      const client = store.getClient(body.client_id);
      if (!client || !body.redirect_uri || !client.redirect_uris.includes(body.redirect_uri)) {
        return sendJson(res, 400, { error: "invalid_request", error_description: "client_id o redirect_uri inválido." });
      }
      if (body.code_challenge_method !== "S256" || !body.code_challenge) {
        return sendJson(res, 400, { error: "invalid_request", error_description: "Se requiere PKCE S256." });
      }
      if (!normalizeResourceMatches(body.resource, mcpResourceUrl)) {
        return sendJson(res, 400, { error: "invalid_target", error_description: "Parámetro resource inválido." });
      }
      if (!store.consumeCsrfToken(body.csrf_token)) {
        const nextCsrf = store.issueCsrfToken();
        return sendHtml(
          res,
          403,
          renderAuthorizeHtml({
            clientName: client.client_name,
            scope: body.scope || "mcp:tools mcp:resources",
            csrf: nextCsrf,
            hiddenFields: { ...body, pin: undefined, csrf_token: undefined },
            error: "Token CSRF inválido o expirado. Intenta de nuevo.",
          })
        );
      }

      const pinRes = store.verifyPin(body.pin);
      if (!pinRes.ok) {
        const nextCsrf = store.issueCsrfToken();
        return sendHtml(
          res,
          pinRes.locked ? 429 : 403,
          renderAuthorizeHtml({
            clientName: client.client_name,
            scope: body.scope || "mcp:tools mcp:resources",
            csrf: nextCsrf,
            hiddenFields: { ...body, pin: undefined, csrf_token: undefined },
            error: pinRes.error,
          })
        );
      }

      const code = store.issueAuthCode({
        clientId: client.client_id,
        redirectUri: body.redirect_uri,
        codeChallenge: body.code_challenge,
        scope: body.scope || "mcp:tools mcp:resources",
        resource: body.resource || null,
      });

      const redir = new URL(body.redirect_uri);
      redir.searchParams.set("code", code);
      if (body.state) redir.searchParams.set("state", body.state);
      res.writeHead(302, { Location: redir.href, "Cache-Control": "no-store" });
      res.end();
      return true;
    }

    if (method === "POST" && pathname === "/token") {
      const raw = await readBoundedBody(req, MAX_OAUTH_BODY_BYTES);
      let body;
      try {
        body = parseFormOrJson(raw, req.headers["content-type"]);
      } catch {
        return sendJson(res, 400, { error: "invalid_request" });
      }

      const grantType = String(body.grant_type || "");
      const client = body.client_id ? store.getClient(body.client_id) : null;
      if (client && client.token_endpoint_auth_method === "client_secret_post") {
        if (!body.client_secret || sha256Hex(body.client_secret) !== client.client_secret_hash) {
          return sendJson(res, 401, { error: "invalid_client" });
        }
      }

      if (grantType === "authorization_code") {
        const rec = store.consumeAuthCode(body.code);
        if (!rec) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "Código inválido o expirado." });
        }
        if (body.client_id && rec.clientId !== body.client_id) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "client_id no coincide." });
        }
        const recClient = client || store.getClient(rec.clientId);
        if (recClient && recClient.token_endpoint_auth_method === "client_secret_post") {
          if (!body.client_id || body.client_id !== rec.clientId || !body.client_secret || sha256Hex(body.client_secret) !== recClient.client_secret_hash) {
            return sendJson(res, 401, { error: "invalid_client" });
          }
        }
        if (body.redirect_uri && rec.redirectUri !== body.redirect_uri) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "redirect_uri no coincide." });
        }
        if (body.resource && rec.resource && body.resource !== rec.resource) {
          return sendJson(res, 400, { error: "invalid_target", error_description: "resource no coincide (RFC 8707)." });
        }
        if (!verifyPkceS256(body.code_verifier, rec.codeChallenge)) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE code_verifier inválido." });
        }
        const pair = store.issueTokenPair({
          clientId: rec.clientId,
          scope: rec.scope,
          resource: rec.resource,
        });
        return sendJson(res, 200, pair);
      }

      if (grantType === "refresh_token") {
        const rot = store.rotateRefreshToken(body.refresh_token, body.client_id || null, body.resource || null);
        if (!rot.ok) {
          return sendJson(res, 400, { error: rot.error, error_description: rot.error_description });
        }
        return sendJson(res, 200, rot.tokenResponse);
      }

      return sendJson(res, 400, { error: "unsupported_grant_type" });
    }

    if (method === "POST" && pathname === "/revoke") {
      const raw = await readBoundedBody(req, MAX_OAUTH_BODY_BYTES);
      let body = {};
      try {
        body = parseFormOrJson(raw, req.headers["content-type"]);
      } catch {}
      if (body.token) store.revokeToken(body.token);
      return sendJson(res, 200, { ok: true });
    }

    return false;
  };
}
