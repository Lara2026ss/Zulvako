# Changelog

All notable changes to **Zulvako** (by **Saniko**) are documented in this file.

## [1.0.0] - 2026-12-21

### Highlights
- **Official Launch of Zulvako v1.0.0 by Saniko:** Complete rebranding across kernel, CLI (`zulvako`), Pulse X (.NET 10 `ZulvakoPulseX.exe`), Remotion studio, Blender/Roblox bridges, skills catalog, and GitHub repository metadata.
- **Japanese Minimalist Sakura Identity:** New light/dark SVG banners and logos (`assets/branding/`), Sakura tokens (`sakura-theme.json`), Sakura-themed local `/ui` control dashboard, Pulse X HUD/Tray accents, and `sakura` Remotion video preset.
- **Cloudflare Code Mode Default Restored:** `ZULVAKO_TOOL_MODE=cloudflare` is now the default across STDIO, Streamable HTTP, and CLI `init`, exposing exactly 2 tools (`search`, `execute`) with **90%+ token reduction** over `full` mode and automated 100% `.d.ts` <-> runtime parity testing (`tests/dts-parity.test.mjs`).

### Security & Stability
- Hardened `.gitignore` to exclude backup directories, `oauth-store*.json`, and Remotion temporary staging (`public/_zulvako_tmp/`).
- Added `X-Content-Type-Options: nosniff` hardening to `remote-gateway.mjs` alongside existing loopback-only `/ui` and `/admin/*` guards and OAuth 2.1 PKCE `S256`.
- Verified 0 live secrets, 0 hardcoded local user paths, and 0 UTF-8 mojibake across tracked files.
- Fixed baseline test regressions across Studio domain counts, HUD icon detection, skill catalog validation (`11` skills, `0` issues), and clean teardown without `--test-force-exit`.

### Research & Documentation
- Published 50-repository GitHub MCP benchmark and official documentation audit (`docs/BENCHMARK_MCP_RESEARCH.md`).
- Added `ARCHITECTURE.md`, `SECURITY.md`, `CONTRIBUTING.md`, `docs/REMOTE_SETUP.md`, `docs/TOOLS_REFERENCE.md`, GitHub issue/PR templates, `.github/release.yml`, and Windows CI workflow.
