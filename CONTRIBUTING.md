# Contributing to Zulvako (by Saniko)

Thank you for helping improve Zulvako!

## Development Requirements

- **Node.js** `>= 22.0.0` (ESM)
- **.NET 10 SDK** (for `services/pulse-x-service/ZulvakoPulseX.csproj`)
- **Windows 10/11** (for Pulse X UIA/OCR/HUD integration)

## Engineering Standards

1. **Zero Hidden Failures:** Never return `ok: true` when a critical sub-operation fails. Every `dry_run: true` action must return `{ ok: true, executed: false, planned: ... }` with zero side effects.
2. **100% `.d.ts` Parity:** Any new action registered in a Mega-Domain must be indexed in `src/plus/domain-specs.mjs` and verified by `tests/dts-parity.test.mjs` and `scripts/audit-actions.mjs`.
3. **Clean Teardown:** Every `setTimeout` / `setInterval` must call `.unref?.()` and clear in `finally`. All tests in `npm test` must pass cleanly **without** `--test-force-exit`.
4. **No Hardcoded Local Paths or Secrets:** Resolve paths dynamically (`os.homedir()`, `os.tmpdir()`, `import.meta.url`). Never commit `.env`, tokens, binaries (`.exe`, `.dll`, `.pdb`), or backup folders.

## Verification Gate Before Opening a PR

```bash
npm test
npm run audit:all
```

Use clear, atomic commits following Conventional Commits (`feat:`, `fix:`, `security:`, `docs:`, `refactor:`, `test:`).
