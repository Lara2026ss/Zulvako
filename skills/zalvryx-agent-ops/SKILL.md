---
name: zalvryx-agent-ops
description: "Runtime operation of Zalvryx Plus MCP in Cloudflare 2-tool mode (search + execute), including Gemini App remote sessions. Use when: calling search/execute, workspace.bootstrap, files.* batch edits, sh.session/exec/bg, jobs.*, state by Mcp-Session-Id, snippets, or Guide.diagnostics. Do NOT use when: refactoring Zalvryx source code (use zalvryx-core-dev) or automating Windows GUI pixels (use pulse-x-desktop-hud)."
---

# Zalvryx Agent Ops

## Trigger & Scope

Use this skill for fast, low-token runtime execution against the Zalvryx Plus MCP server (both local Antigravity and remote Gemini App iPhone/Web clients).

## Fast Workflow

1. Discover once with `search({ query: "..." })` (pre-compiled inverted index, `dts_truncated: false`).
2. Chain multi-step work inside a single `execute({ code })` call instead of many round trips:
   - Project context: `await workspace.bootstrap(".", { depth: 2 })`
   - Batch reads: `await files.readBatch([{ path: "package.json" }, { path: "server.mjs", start_line: 1, end_line: 60 }])`
   - Surgical edits: `files.patch`, `files.multiPatch`, `files.applyAndCheck`, `files.findAndReplaceBatch`, `files.undoLast`, `files.removeTempDir`
   - Fast shell: `sh.exec("git", ["status", "-s"])`, persistent `sh.session("dev")`, background `sh.bg(cmd)`, or `sh.pipeline([...])`
   - Async jobs: `jobs.start`, `jobs.status`, `jobs.logs`, `jobs.cancel`
   - Session state: `state.set` / `state.get` (auto-scoped by `Mcp-Session-Id`)
   - Diagnostics: `debug.diagnostics()`, `debug.trace(id)`, `sys.lastErrors()`, or `Guide.diagnostics`
3. Wait safely inside `execute` using `await sleep(ms)` (never `setTimeout`).

## Guardrails & Verification

- Respect `ZALVRYX_REMOTE_POLICY=balanced`: if an action returns `REMOTE_POLICY_BLOCKED` or `requires_user_confirmation`, stop retrying and ask the user in 1 to 2 lines.
- If the gateway returns `503 remote_paused`, report that remote access is paused from the local tray or `/ui`.
- Use `sh(..., { dry_run: true })` to verify sensitive commands; note that `CRITICAL_RISK` commands always stay blocked without human confirmation.
