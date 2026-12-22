# Security Policy — Zulvako (by Saniko)

## Threat Model & Boundaries

Zulvako operates on the user's Windows workstation with the permissions of the local user account. Security controls are enforced across four defense-in-depth layers:

---

## 1. Local Execution & Filesystem Guards (`host/src/security/guards.mjs`)

- **Profiles:** Default `ZULVAKO_SECURITY_PROFILE=personal` (`strict` opt-in).
- **Shell Guard (`assessCriticalShellCommand`):** Parses compound shell operators (`&&`, `||`, `;`, `|`, subshells), recursively decodes UTF-16LE `-EncodedCommand` / `-enc` payloads, and blocks obfuscated `Invoke-Expression` / `iex`, privilege elevation (`Start-Process -Verb RunAs`), and destructive aliases (`rm`, `ri`, `del`, `rd`, `erase`) outside validated temp paths.
- **Path & Archive Hardening (v1.1.0):**
  - Rejects Windows reserved device names (`CON`, `NUL`, `COM1..9`, `LPT1..9`), `\\.\` / `\\?\` namespaces, NTFS Alternate Data Streams (`:`), traversal (`..`), UNC paths, and symlink/junction escapes outside `baseDir`.
  - Rejects ZIP bombs (`>256 MB` uncompressed, `>5000` entries, or `>500:1` compression ratio).
  - Blocks CWE-88 `-`-prefixed path injection in Git/CLI arguments.
- **Domain Defenses:** CSV formula injection escaping (`documents.mjs`), sensitive URL parameter redaction and `STALE_SNAPSHOT_REF` invalidation on navigation (`cdp-bridge.mjs`).

---

## 2. Remote Policy & OAuth 2.1 (`src/remote/`)

- **Default Policy:** `ZULVAKO_REMOTE_POLICY=balanced` (`readonly` and `full` opt-in).
  - `readonly` blocks all mutating operations, `paste_prompt`, and `pulse_record`.
  - `balanced` blocks `paste_prompt` toward terminals and critical shell actions without explicit human confirmation.
- **OAuth 2.1 + PKCE `S256`:** Enforces strict `redirect_uri` validation, short-lived access tokens, refresh token reuse detection, and 6-digit PIN lockout.
- **Origin & Header Hardening:** Strict `Origin` validation returns HTTP `403 FORBIDDEN_ORIGIN` against DNS rebinding on `/mcp` and OAuth routes while permitting browser OAuth `/authorize` flows. Responses include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`.
- **Loopback Control Plane:** `/ui` and `/admin/*` are strictly loopback-only and return HTTP `403` on proxy or tunnel forwarding headers.

---

## 3. `node:vm` Sandbox Discipline

- `node:vm` is treated as an ergonomic execution boundary—not an OS sandbox.
- All host-to-VM values pass through `deliverInVm` to prevent prototype/realm leakage, bounded by `timeout_ms`, `max_calls`, and `max_output_chars`.

---

## 4. Secret & Repository Hygiene

- Output redaction strips API keys, Bearer tokens, and OAuth secrets from logs, traces, and the `/ui` dashboard.
- `.env*`, `oauth-store*.json`, `.zulvako_backups/`, build artifacts, and local binaries are excluded in `.gitignore`.

---

## Reporting a Vulnerability

Please report security issues privately through **GitHub Security Advisories** on [`Lara2026ss/Zulvako`](https://github.com/Lara2026ss/Zulvako/security/advisories) rather than opening a public issue. Include reproduction steps, affected component, and impact assessment.
