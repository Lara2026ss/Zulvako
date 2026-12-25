<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/branding/generated/saniko-zulvako-banner.png" />
  <source media="(prefers-color-scheme: light)" srcset="assets/branding/generated/saniko-zulvako-banner.png" />
  <img src="assets/branding/generated/saniko-zulvako-banner.png" alt="Sakiro by Saniko — Unified Windows MCP Server" width="100%" />
</picture>

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/branding/generated/zulvako-logo-z-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="assets/branding/generated/zulvako-logo-z-light.png" />
    <img src="assets/branding/generated/zulvako-logo-z-dark.png" alt="Sakiro Mark by Saniko" width="76" />
  </picture>
</p>

# Sakiro

**Unified Windows Model Context Protocol (MCP) Server by [Saniko](docs/BRAND_GUIDELINES.md)**

Cloudflare Code Mode (`search` + `execute`) · 9 Mega-Domains · 617 Audited Actions · Streamable HTTP + OAuth 2.1 · ShunX (75 FPS .NET 10 HUD)

[![Version](https://img.shields.io/badge/version-2.0.0-F7A8B8?style=flat-square&labelColor=16131A)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.0.0-7EE0B8?style=flat-square&labelColor=16131A)](package.json)
[![Actions](https://img.shields.io/badge/actions-617%20audited-F48FB1?style=flat-square&labelColor=16131A)](docs/TOOLS_REFERENCE.md)
[![License](https://img.shields.io/badge/license-MIT-D8436A?style=flat-square&labelColor=16131A)](LICENSE)

[Quickstart](#quickstart) · [Architecture](ARCHITECTURE.md) · [Tools & CLI Reference](docs/TOOLS_REFERENCE.md) · [Remote Setup](docs/REMOTE_SETUP.md) · [Security](SECURITY.md) · [Brand Guidelines](docs/BRAND_GUIDELINES.md)

</div>

---

## Why Sakiro?

Most desktop MCP servers expose dozens or hundreds of individual JSON schemas, consuming thousands of context tokens before the model runs a single command. **Sakiro** (by **Saniko**) unifies Windows desktop perception, pre-warmed shell execution, code editing, Chrome/Edge CDP automation, Blender 5.x HD pipelines, Remotion/FFmpeg video production, and Roblox Studio engineering behind **Cloudflare Code Mode**:

- **2-tool default surface (`search` + `execute`):** Cuts `tools/list` token overhead by **>90%** compared to exposing 9 Mega-Domains or hundreds of flat tools directly.
- **100% `.d.ts` contract parity:** Every one of the **617 audited actions** across **9 Mega-Domains** is verified by `scripts/audit-actions.mjs` and `tests/dts-parity.test.mjs`.
- **Single-roundtrip orchestration:** Chain file reads, pre-warmed PowerShell (~25–80 ms), UIA+OCR perception, CDP inspection, and parallel batches inside an isolated `node:vm` realm (`deliverInVm`) with bounded `timeout_ms`, `max_calls`, and `max_output_chars`.
- **Local STDIO + Remote Streamable HTTP:** Connect locally from Google Antigravity, Claude Desktop, Cursor, Windsurf, or VS Code, or remotely from **Gemini App (iPhone & Web)** via OAuth 2.1 (PKCE `S256`, RFC 9728) and a loopback-only Sakura dashboard.

### Code Mode in Action

```js
// 1. Discover exact TypeScript signatures on demand via search({ query: "desktop understand" })
// 2. Execute multi-step workflows in a single execute({ code }) call:
const [info, status, screen] = await parallel([
  () => sys.info(),
  () => sh("git status -s"),
  () => desktop.understand({ include_ocr: true })
]);
return { os: info.data?.os, git: status.data?.stdout, activeWindow: screen.data?.active_window };
```

---

## 9 Mega-Domains (617 Audited Actions)

Verified programmatically via `node scripts/audit-actions.mjs --json`:

| Mega-Domain | Audited Actions | Core Capabilities |
|---|---:|---|
| **Workspace** | 59 | ShunX (`SakiroShunX.exe`, 75 FPS .NET 10) UIA + Windows.Media.Ocr perception, background window control, compact HUD, Office/PDF/CSV docs, filesystem & search |
| **Terminal** | 28 | Pre-warmed PowerShell session (~25–80 ms, UTF-8), direct `execFile` without shell injection, `JobManager` background jobs with 200-line ring buffer |
| **System** | 27 | Windows CPU/RAM/disk/process/service telemetry, clipboard, environment, DPAPI credential vault, security policy inspection |
| **Web** | 21 | Native Chrome/Edge DevTools Protocol (CDP) in isolated profiles, SSRF-protected HTTP requests, network & connectivity diagnostics |
| **Code** | 5 | Cloudflare Code Mode `node:vm` execution with realm isolation (`deliverInVm`), cached compilation, `parallel`, `batch`, `mapLimit`, `retry`, state & snippets |
| **Blender** | 135 | Blender 5.x HD 5-stage pipeline (plan -> blockout -> refine -> PBR lookdev -> audit), image-to-3D, procedural geometry, lighting & renders |
| **Video** | 75 | Editorial video & audio studio: `TimelineProject` -> Remotion 4, FFmpeg, `yt-dlp` downloads/subtitles, word-sync TTS, Auto-Foley, BGM -14 LUFS |
| **RobloxStudio** | 258 | Live Roblox Studio bridge across 16 subdomains: instances, Luau scripts, world, terrain, lighting, UI, physics, rigging, and playtesting |
| **Guide** | 9 | Live 9-domain map, tokenized `.d.ts` catalog search, executable recipes, `doctor` diagnostics, user plugins & skills |

> **Tool Modes (`SAKIRO_TOOL_MODE` / legacy `ZULVAKO_TOOL_MODE`):** `cloudflare` (**default**, 2 tools: `search`, `execute`), `compact` (4 tools: `Search`, `Code`, `Terminal`, `Plus`), or `full` (9 Mega-Domain tools).

---

## Quickstart

### Prerequisites

- **Windows 10 / 11** (full ShunX UIA/OCR/HUD support at 75 FPS)
- **Node.js `>= 22.0.0`** (ESM; tested on Node.js 24 LTS)
- **.NET 10 SDK** *(optional — only needed to rebuild `services/shunx-service` / `SakiroShunX.exe`)*
- **Optional studio runtimes:** Chrome/Edge (CDP), FFmpeg & `yt-dlp` (Video), Blender 5.x (Blender), Roblox Studio (RobloxStudio)

### Install & Configure

```bash
git clone https://github.com/Lara2026ss/Zulvako.git
cd Zulvako
npm install

# Auto-configure local MCP clients (supports --dry-run)
node bin/sakiro.mjs init --clients antigravity,claude,cursor,windsurf,vscode --mode cloudflare --profile personal

# Verify runtime health & contracts
npm run doctor
npm run smoke
```

### Connect Remotely (Gemini App iPhone & Web)

```bash
# 1. Run preflight checks (tunnel binary, port, OAuth vault)
npm run remote:check

# 2. Launch Streamable HTTP + OAuth 2.1 gateway + loopback Sakura dashboard
npm run remote
```

Open the local-only dashboard at `http://127.0.0.1:8765/ui` to inspect your public HTTPS `/mcp` URL, 6-digit pairing PIN, active sessions, and policy controls. See [`docs/REMOTE_SETUP.md`](docs/REMOTE_SETUP.md) for the complete guide.

---

## Supported MCP Clients

| Client | Transport | Setup |
|---|---|---|
| **Google Antigravity** | STDIO | `sakiro init --clients antigravity` |
| **Gemini App (iPhone & Web)** | Streamable HTTP + OAuth 2.1 | `npm run remote` + [`skills/zulvako-gemini-app/SKILL.md`](skills/zulvako-gemini-app/SKILL.md) |
| **Claude Desktop** | STDIO | `sakiro init --clients claude` |
| **Cursor** | STDIO | `sakiro init --clients cursor` |
| **Windsurf** | STDIO | `sakiro init --clients windsurf` |
| **VS Code (MCP)** | STDIO | `sakiro init --clients vscode` |

---

## CLI & NPM Scripts

| Command | Purpose |
|---|---|
| `npm start` | Start the Sakiro STDIO MCP server (`node server.mjs`) |
| `npm run init` | Interactive / flag-based MCP client configurator (`src/cli/init-cli.mjs`) |
| `npm run remote` | Start the Streamable HTTP + OAuth 2.1 remote gateway (`src/remote/remote-cli.mjs`) |
| `npm run remote:check` | Verify remote gateway preflight checks without starting the tunnel |
| `npm run doctor` | Run full environment, runtime, and bridge diagnostics (`sakiro doctor`) |
| `npm run status` | Print active gateway, ShunX, and tool-mode status (`sakiro status`) |
| `npm run smoke` | Fast server boot & contract smoke check (`node server.mjs --smoke-check`) |
| `npm run bench` | Execute Code Mode & token-efficiency benchmarks (`scripts/benchmark.mjs`) |
| `npm test` | Run the full Node.js test suite cleanly without `--test-force-exit` |
| `npm run audit:all` | Run action contract, schema, and studio audits (`studio/scripts/audit-all.mjs`) |

Full CLI flags (including `sakiro hud` / `sakiro shunx`, `sakiro logs`, `sakiro pin`, `sakiro bench`, `sakiro audit`, `sakiro release-manifest`) are documented in [`docs/TOOLS_REFERENCE.md`](docs/TOOLS_REFERENCE.md).

---

## Key Environment Variables

`SAKIRO_*` is primary; `ZULVAKO_*` remains supported as a backward-compatible fallback:

| Variable | Default | Description |
|---|---|---|
| `SAKIRO_TOOL_MODE` (`ZULVAKO_TOOL_MODE`) | `cloudflare` | MCP tool surface: `cloudflare` (2 tools), `compact` (4), or `full` (9) |
| `SAKIRO_SECURITY_PROFILE` (`ZULVAKO_SECURITY_PROFILE`) | `personal` | Local guard profile: `personal` or `strict` |
| `SAKIRO_REMOTE_POLICY` (`ZULVAKO_REMOTE_POLICY`) | `balanced` | Remote OAuth policy: `readonly`, `balanced`, or `full` |
| `SAKIRO_REMOTE_PORT` (`ZULVAKO_REMOTE_PORT`) | `8765` | Loopback port for Streamable HTTP gateway & `/ui` dashboard |
| `SAKIRO_REMOTE_TOOL_MODE` (`ZULVAKO_REMOTE_TOOL_MODE`) | `cloudflare` | Tool mode exposed over the remote Streamable HTTP endpoint |
| `SAKIRO_PULSE_HUD` (`ZULVAKO_PULSE_HUD`) | `1` | Enable/disable ShunX desktop HUD overlay (75 FPS) |
| `SAKIRO_PULSE_HUD_MUTE` (`ZULVAKO_PULSE_HUD_MUTE`) | `0` | Mute ShunX HUD audio feedback (`1` to mute) |
| `SAKIRO_NO_SHELL_PREWARM` (`ZULVAKO_NO_SHELL_PREWARM`) | `0` | Set to `1` to disable background PowerShell pre-warming |

See the complete environment variable reference in [`docs/TOOLS_REFERENCE.md`](docs/TOOLS_REFERENCE.md#environment-variables).

---

## Documentation Map

- [`ARCHITECTURE.md`](ARCHITECTURE.md) — System topology, `node:vm` realm isolation, Pulse X STA/COM lifecycle, and invariants
- [`docs/TOOLS_REFERENCE.md`](docs/TOOLS_REFERENCE.md) — Tool modes, 9 Mega-Domains, `execute` helpers, CLI subcommands, and all `ZULVAKO_*` env vars
- [`docs/REMOTE_SETUP.md`](docs/REMOTE_SETUP.md) — Streamable HTTP, OAuth 2.1 PKCE, tunnel providers, PIN pairing, and remote policies
- [`SECURITY.md`](SECURITY.md) — Threat model, shell/path/ZIP guards, Origin `403` DNS-rebinding defense, and vulnerability reporting
- [`docs/BRAND_GUIDELINES.md`](docs/BRAND_GUIDELINES.md) — Saniko / Zulvako Japanese minimalist Sakura palette, typography, and official logo assets
- [`docs/BENCHMARK_MCP_RESEARCH.md`](docs/BENCHMARK_MCP_RESEARCH.md) — 50-repository MCP architecture benchmark & adopted patterns
- [`CONTRIBUTING.md`](CONTRIBUTING.md) — Engineering standards, verification gates, and PR checklist
- [`CHANGELOG.md`](CHANGELOG.md) — Release history and breaking/security changes
- [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) — Asset provenance and third-party notices
