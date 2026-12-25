# Sakiro Remote Setup Guide (Streamable HTTP + OAuth 2.1)

Sakiro (by Saniko) `v2.0.0` includes a production **Streamable HTTP + OAuth 2.1** remote gateway (`src/remote/`) designed for connecting mobile and web MCP clients—such as **Gemini App (iPhone & Web)**—safely to your Windows workstation without exposing local control planes.

All verbose HTTP/MCP/tunnel/debug logs are routed strictly to rotating `%LOCALAPPDATA%\SakiroHost\logs\remote.log` (`2 MB` max, keeping `.1`, `.2`, and `.3` backups). The terminal shows a clean 7-line minimalist Clack-style view with 4 essential hotkeys (`P` pause/resume, `C` copy URL, `U` open `/ui`, `Q` quit).

---

## 1. Architecture & Security Boundaries

- **MCP Endpoint:** `https://<public-tunnel-host>/mcp` (Streamable HTTP, OAuth 2.1 Bearer token required).
- **OAuth Discovery (RFC 9728 / OAuth 2.1):**
  - `/.well-known/oauth-protected-resource`
  - `/.well-known/oauth-authorization-server`
  - PKCE `S256` mandatory, strict `redirect_uri` validation, short-lived access tokens, refresh token reuse detection, and PIN lockout.
- **DNS Rebinding & Origin Defense:** Requests to `/mcp` and OAuth endpoints enforce strict `Origin` validation (returning HTTP `403 FORBIDDEN_ORIGIN` on untrusted origins) alongside `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`.
- **Loopback-Only Control Plane:** `http://127.0.0.1:8765/ui` and `/admin/*` reject any non-loopback origin or proxy/tunnel forwarding headers (`X-Forwarded-For`, `CF-Connecting-IP`, etc.) with HTTP `403`.

---

## 2. Preflight Check

Before launching the gateway, verify port availability, tunnel binaries, and vault readiness:

```bash
npm run remote:check
# or via CLI:
node bin/sakiro.mjs remote --check-only
```

---

## 3. Starting the Remote Gateway

```bash
# Default: balanced policy, cloudflare 2-tool mode, auto-detected tunnel
npm run remote
```

### Supported CLI Flags (`sakiro remote`)

| Flag | Default | Description |
|---|---|---|
| `--check-only` | `false` | Run preflight diagnostics and exit without starting the server |
| `--local-only` | `false` | Bind only on `127.0.0.1` without launching a public tunnel |
| `--tunnel <provider>` | `auto` | Tunnel provider: `auto`, `tailscale`, `cloudflared`, `ngrok`, or `none` |
| `--port <N\|auto>` | `8765` | Local loopback port (or `auto` for ephemeral port) |
| `--public-url <url>` | *(tunnel)* | Override external HTTPS URL when using a custom reverse proxy |
| `--policy <level>` | `balanced` | Remote security policy: `readonly`, `balanced`, or `full` |
| `--tool-mode <mode>` | `cloudflare` | MCP tool surface exposed remotely: `cloudflare`, `compact`, or `full` |
| `--tray` | `false` | Integrate status with desktop tray |
| `--new-pin` | `false` | Force-rotate the 6-digit pairing PIN on startup |
| `--json` | `false` | Emit machine-readable JSON status output |

---

## 4. Remote Policy Matrix (`SAKIRO_REMOTE_POLICY` / legacy `ZULVAKO_REMOTE_POLICY`)

| Policy | Read / Inspect / Search | Safe File & Workspace Edits | `paste_prompt` to Terminals & Critical Shell | Recommended Use |
|---|---|---|---|---|
| `readonly` | Allowed | Blocked | Blocked (also blocks `pulse_record`) | Mobile monitoring & read-only codebase audits |
| `balanced` *(default)* | Allowed | Allowed (guarded) | Blocked without explicit human confirmation | Daily Gemini App + workstation workflows |
| `full` *(opt-in)* | Allowed | Allowed | Allowed (subject to local `guards.mjs`) | Trusted single-owner autonomous engineering sessions |

---

## 5. Pairing with Gemini App (iPhone & Web)

1. Start the gateway with `npm run remote`.
2. Open the local Sakura dashboard at `http://127.0.0.1:8765/ui` on your Windows PC.
3. Copy the public HTTPS `/mcp` URL displayed in the terminal or dashboard.
4. In **Gemini App**, add a **Custom MCP Server** using that `/mcp` URL. OAuth 2.1 metadata and PKCE `S256` are discovered automatically.
5. When prompted during the browser `/authorize` step, enter the **6-digit PIN** shown in `http://127.0.0.1:8765/ui` to approve pairing.
6. Optionally attach the companion skill from [`skills/zulvako-gemini-app/SKILL.md`](../skills/zulvako-gemini-app/SKILL.md) so the model uses Sakiro's 2-tool Code Mode (`cloudflare`) idiomatically.

---

## 6. Troubleshooting

- **`403 FORBIDDEN_ORIGIN` on `/mcp`:** Ensure your client is sending a valid MCP request without spoofed browser `Origin` headers; OAuth `/authorize` browser flows remain allowed while direct cross-origin `/mcp` calls are blocked.
- **`403` on `/ui` or `/admin/*`:** Never open `/ui` through the public tunnel URL. Access it strictly via `http://127.0.0.1:<port>/ui`.
- **Inspect detailed logs:** Run `sakiro logs` (reads tail of `%LOCALAPPDATA%\SakiroHost\logs\remote.log`).
- **Tunnel fails to start:** Run `npm run remote:check` to verify `tailscale`, `cloudflared`, or `ngrok` is installed in `PATH`, or test locally with `node bin/sakiro.mjs remote --local-only`.
- **Rotate credentials or PIN:** Restart with `node bin/sakiro.mjs remote --new-pin` or revoke active OAuth sessions from the local `/ui` dashboard.
