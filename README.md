<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/zulvako-banner-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/zulvako-banner-light.svg" />
    <img alt="Zulvako by Saniko" src="assets/branding/zulvako-banner-dark.svg" width="100%" />
  </picture>
</p>

<p align="center">
  <strong>Unified Windows Model Context Protocol (MCP) Server by Saniko</strong><br/>
  Cloudflare Code Mode (2-tool default, 90%+ token reduction) &bull; Streamable HTTP + OAuth 2.1 &bull; Pulse X (.NET 10) &bull; 9 Mega-Domains
</p>

> **Security & Privilege Boundary:** Zulvako executes local shell, filesystem, browser (CDP), and Windows desktop operations with the active user's OS privileges. Local mode defaults to `ZULVAKO_SECURITY_PROFILE=personal` (`strict` opt-in); remote Streamable HTTP defaults to `ZULVAKO_REMOTE_POLICY=balanced` (`readonly` / `full` opt-in) with mandatory loopback-only isolation on `/ui`, `/admin/*`, and CDP bridges. See [SECURITY.md](SECURITY.md) before exposing a remote tunnel.

## Highlights

- **Cloudflare Code Mode by default (`ZULVAKO_TOOL_MODE=cloudflare`):** Exposes exactly **2 tools** (`search` and `execute`) in `tools/list`, achieving **90%+ token savings** compared to `full` mode while keeping all **617 actions** across **9 Mega-Domains** reachable through typed `.d.ts` discovery and a hardened `node:vm` sandbox. Opt-in `compact` (4 tools) and `full` (9 Mega-Domains) modes remain supported.
- **Pulse X (.NET 10 Windows Daemon):** Fast native screen capture, hybrid UIA + `Windows.Media.Ocr` perception, multi-monitor DPI awareness, STA-marshaled Sakura HUD overlay, and `Esc` / system-tray kill switches.
- **Production Remote Gateway:** MCP Streamable HTTP (`POST /mcp`, `GET /mcp` SSE, `DELETE /mcp`, `Mcp-Session-Id`), OAuth 2.1 with PKCE `S256`, RFC 9728 Protected Resource Metadata, PIN approval lockouts, and a local Sakura control dashboard at `http://127.0.0.1:<port>/ui`.

## The 9 Mega-Domains

| Mega-Domain | Core Capabilities |
| :--- | :--- |
| **Workspace** | Line-ranged reads with ETag/hash, atomic multi-block patches with `dry_run`, recursive search, Office/PDF/CSV/ZIP. |
| **Terminal** | Pre-warmed UTF-8 PowerShell sessions, direct `exec_file`, background `JobManager`, compound-command risk guards. |
| **System** | Pulse X (.NET 10) vision, UIA + OCR fusion, Set-of-Mark annotations, mouse/keyboard bursts, telemetry, processes. |
| **Web** | Loopback-only Chrome/Edge CDP automation, DOM/accessibility snapshots, explicit waits, console/network inspection. |
| **Code** | Symbol outlines, syntax verification, structured Git operations, repository diagnostics and static checks. |
| **Blender** | Headless & live Blender 5.x bridge, scene introspection, PBR shaders, multi-angle studio preview, glTF/FBX/OBJ/USD export. |
| **Video** | Remotion React 19 editorial engine (including **Sakura** preset), FFmpeg utilities, TTS word-sync, `public/_zulvako_tmp/` staging. |
| **RobloxStudio** | DataModel tree inspection, Luau script editing, `ChangeHistoryService` transactions, playtest & geometry helpers. |
| **Guide** | Dynamic ESM plugin loader, verified workflow recipes, `Guide.doctor` diagnostics, and Flight Recorder traces. |

## Quickstart (3 Steps)

1. **Install dependencies:**
   ```bash
   git clone https://github.com/Lara2026ss/Zulvako.git
   cd Zulvako
   npm install
   ```
2. **Configure your MCP client(s) automatically (idempotent merge + `.bak` backup):**
   ```bash
   npx zulvako init --clients antigravity,claude,cursor,windsurf,vscode --mode cloudflare --profile personal
   ```
3. **Verify environment health:**
   ```bash
   npm run doctor
   npm run smoke
   ```

## Remote Mode (Gemini App iPhone & Web)

Launch the Streamable HTTP + OAuth 2.1 gateway with local Sakura dashboard:

```bash
npm run remote
```

- Control panel (loopback-only): `http://127.0.0.1:8765/ui`
- Preflight diagnostics: `npm run remote:check`
- Full setup guide: [docs/REMOTE_SETUP.md](docs/REMOTE_SETUP.md)

## Client Compatibility Matrix

| Client | Transport | Default Mode | Status |
| :--- | :--- | :--- | :--- |
| **Google Antigravity** | STDIO | `cloudflare` (2 tools) | Supported |
| **Gemini App (iPhone & Web)** | Streamable HTTP + OAuth 2.1 | `cloudflare` (2 tools) | Supported |
| **Claude Desktop** | STDIO | `cloudflare` (2 tools) | Supported |
| **Cursor / Windsurf / VS Code** | STDIO / Streamable HTTP | `cloudflare` (2 tools) | Supported |

*MCP Protocol Revision:* Implements MCP `2025-11-25` Streamable HTTP (`initialize`, `Mcp-Session-Id`, `POST /mcp`, `GET /mcp`, `DELETE /mcp`) with OAuth 2.1 PKCE `S256` and RFC 9728 Protected Resource Metadata.

## Environment Variables & Security Profiles

| Variable | Default | Options | Purpose |
| :--- | :--- | :--- | :--- |
| `ZULVAKO_TOOL_MODE` | `cloudflare` | `cloudflare` \| `compact` \| `full` | Controls `tools/list` surface (2 vs 4 vs 9 tools). |
| `ZULVAKO_SECURITY_PROFILE` | `personal` | `personal` \| `strict` | Local shell and filesystem risk policy. |
| `ZULVAKO_REMOTE_POLICY` | `balanced` | `balanced` \| `readonly` \| `full` | Remote tool authorization boundary. |
| `ZULVAKO_PULSE_HUD` | `auto` | `auto` \| `always` \| `off` | Controls Pulse X Sakura HUD overlay activation. |

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) — Multi-runtime architecture & data flow
- [SECURITY.md](SECURITY.md) — Threat model, sandboxing, and vulnerability disclosure
- [CONTRIBUTING.md](CONTRIBUTING.md) — Development workflow, testing rules, and PR standards
- [CHANGELOG.md](CHANGELOG.md) — Release history starting at `v1.0.0`
- [docs/REMOTE_SETUP.md](docs/REMOTE_SETUP.md) — Streamable HTTP, OAuth 2.1, and tunnel setup
- [docs/TOOLS_REFERENCE.md](docs/TOOLS_REFERENCE.md) — Mega-Domains, Code Mode helpers, and CLI reference
- [docs/BENCHMARK_MCP_RESEARCH.md](docs/BENCHMARK_MCP_RESEARCH.md) — 50-repository GitHub MCP benchmark & official docs audit
