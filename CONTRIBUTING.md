# Contributing to Zulvako (by Saniko)

Thank you for helping improve **Zulvako**!

---

## Development Requirements

- **Node.js** `>= 22.0.0` (ESM; tested on Node.js 24 LTS)
- **.NET 10 SDK** *(required only when modifying `services/pulse-x-service/ZulvakoPulseX.csproj`)*
- **Windows 10 / 11** *(for full Pulse X UIA/OCR/HUD integration)*

## Repository Structure

| Path | Responsibility |
|---|---|
| `server.mjs`, `bin/zulvako.mjs` | MCP server bootstrap and CLI entrypoint |
| `src/plus/` | PlusKernel, 9 Mega-Domains (`domain-specs.mjs`), `.d.ts` generator, Code Mode VM |
| `src/remote/` | Streamable HTTP transport, OAuth 2.1, remote policy, loopback Sakura `/ui` |
| `host/src/` | Host filesystem, shell, security guards (`guards.mjs`), and CDP bridges |
| `studio/` | Blender 5.x, Remotion/FFmpeg Video, and Roblox Studio pipelines |
| `services/pulse-x-service/` | Native .NET 10 Pulse X desktop perception & HUD daemon |
| `assets/branding/` | Sakura theme tokens, SVG marks, and generated PNG brand assets |
| `docs/` & `skills/` | Architecture, remote, tools, brand docs, and agent skill definitions |
| `tests/` | Automated Node.js test suite (`node --test`) |

---

## Engineering Standards

1. **Zero Hidden Failures:** Never return `ok: true` when a critical sub-operation fails. Every `dry_run: true` action must return `{ ok: true, executed: false, planned: ... }` with zero side effects.
2. **100% `.d.ts` Parity:** Any new or modified action in a Mega-Domain must be reflected in `src/plus/domain-specs.mjs` and pass `tests/dts-parity.test.mjs` and `scripts/audit-actions.mjs`.
3. **Clean Teardown:** Every `setTimeout` / `setInterval` must call `.unref?.()` and clear in `finally`. All tests in `npm test` must exit cleanly **without** `--test-force-exit`.
4. **No Hardcoded Local Paths or Secrets:** Resolve paths dynamically (`os.homedir()`, `os.tmpdir()`, `import.meta.url`). Never commit `.env`, tokens, private tunnel URLs, binaries (`.exe`, `.dll`, `.pdb`), or backup directories.
5. **Clean UTF-8:** All Markdown, JSON, and source files must be clean UTF-8 without BOM or mojibake.

---

## Verification Gate Before Opening a PR

```bash
npm test
npm run audit:all
npm run smoke
```

Use clear, atomic commits following [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `security:`, `docs:`, `refactor:`, `test:`).
