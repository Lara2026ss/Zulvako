# Security Policy — Zulvako (by Saniko)

## Threat Model & Boundaries

Zulvako operates on the user's Windows workstation with the permissions of the local user account. Security controls are organized in four layers:

1. **Local Execution Guards (`host/src/security/guards.mjs`):**
   - Default profile: `ZULVAKO_SECURITY_PROFILE=personal` (`strict` opt-in).
   - `assessCriticalShellCommand()` parses compound shell operators (`&&`, `||`, `;`, `|`, subshells), recursively decodes UTF-16LE `-EncodedCommand`/`-enc` payloads, blocks obfuscated `Invoke-Expression`/`iex`, elevation (`Start-Process -Verb RunAs`), and destructive aliases (`rm`, `ri`, `del`, `rd`, `erase`) outside validated temp paths.
   - `isTempPathOnly()` rejects traversal (`..`), symlinks, UNC paths, and NTFS Alternate Data Streams (ADS).
2. **Remote Policy & OAuth 2.1 (`src/remote/`):**
   - Default policy: `ZULVAKO_REMOTE_POLICY=balanced` (`readonly` and `full` opt-in).
   - `readonly` blocks all mutating operations, `paste_prompt`, and `pulse_record`. `balanced` blocks `paste_prompt` toward terminals and critical shell actions without explicit human confirmation.
   - OAuth 2.1 enforces PKCE `S256`, strict `redirect_uri` validation, short-lived tokens, refresh token reuse detection, and PIN lockout.
   - `/ui` and `/admin/*` are strictly loopback-only and return HTTP `403` on proxy/tunnel forwarding headers.
3. **`node:vm` Sandbox Discipline:**
   - `node:vm` is treated as an ergonomic execution boundary—not an OS sandbox. All host-to-VM values pass through `deliverInVm` to prevent prototype/realm leakage, with strict `timeout_ms`, `max_calls`, and `max_output_chars` quotas.
4. **Secret Hygiene:**
   - Output redaction strips API keys, Bearer tokens, and OAuth secrets from logs, traces, and the `/ui` dashboard.
   - `.env*`, `oauth-store*.json`, `.zulvako_backups/`, and build artifacts are permanently excluded in `.gitignore`.

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories on `Lara2026ss/Zulvako` rather than opening a public issue. Include reproduction steps, affected component, and impact assessment.
