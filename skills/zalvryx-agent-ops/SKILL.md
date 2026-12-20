---
name: zalvryx-agent-ops
description: "High-speed runtime operation of Zalvryx Plus MCP v10.0.1 in 4-tool compact default (Search, Code, Terminal, Plus) or opt-in cloudflare 2-tool mode, including pre-warmed PowerShell, batch() parallel execution, desktop.understand(), files.* surgical edits, jobs.*, and Gemini App remote sessions. Use when: operating Zalvryx_Plus tools for user tasks. Do NOT use when: refactoring Zalvryx source code (use zalvryx-core-dev) or modeling 3D assets (use blender-hd-mastery)."
---

# Zalvryx Agent Ops (v10.0.1)

## Trigger & Scope

Use this skill for fast, low-token execution against the `Zalvryx_Plus` MCP server from both local Antigravity and remote Gemini App (iPhone/Web) sessions.

## High-Speed Execution Patterns

1. **Discover once:** `search({ query: "..." })` queries the pre-compiled inverted index (`dts_truncated: false`, sub-millisecond).
2. **Pre-warmed PowerShell (~25-80ms):** `await sh("git status -s")` automatically reuses the warm `default_session` with isolated `cwd` and UTF-8 encoding. Use `{ shell: "cold" }` only if you explicitly need a fresh process, or `sh.session("name")` for persistent `cd`/env state.
3. **Batch parallel calls in 1 turn:** use `await batch([...])` or `Promise.all([...])` inside a single `execute({ code })` call (LRU-cached VM script compilation):

```js
const [boot, pkg, status] = await batch([
  () => workspace.bootstrap(".", { depth: 2 }),
  () => files.read("package.json"),
  () => sh("git status -s")
]);
return { boot, version: JSON.parse(pkg.content).version, status: status.stdout };
```

4. **Surgical file & code operations:**
   - Structural read: `files.tree`, `files.outline`, `files.readSymbol`, `files.readLines`, `files.readBatch`, `files.grep`.
   - Surgical write: `files.patch`, `files.editLines`, `files.insertLines`, `files.deleteLines`, `files.multiPatch`, `files.applyAndCheck`, `files.findAndReplaceBatch`, `files.undoLast`.
5. **Windows perception without pixels:** `await desktop.understand({ max_elements: 50 })` fuses UIA + OCR + `@1..@N` clickable refs.
6. **Async jobs & session state:** `jobs.start`, `jobs.status`, `jobs.logs`, `jobs.cancel`, `state.set`/`state.get` (scoped by `Mcp-Session-Id`).
7. **Diagnostics:** `debug.diagnostics({ only_errors: true })`, `debug.trace(id)`, `sys.lastErrors()`, or `Guide.diagnostics`.
8. **Safe waits:** always use `await sleep(ms)` inside `execute` (never `setTimeout`).

## Security & Personal Profile Rules

- `ZALVRYX_SECURITY_PROFILE=personal` and `ZALVRYX_REMOTE_POLICY=balanced` allow everyday PC operations (`shutdown /s /t 30`, `Restart-Computer`, HKCU settings, package managers, deep project cleanups) without friction.
- `CRITICAL_RISK` 6-char confirmation blocks remain active ONLY for catastrophic commands (`format C:`, `diskpart`, `bcdedit /delete`, `cipher /w`, `powershell -ec ...`, `irm|iex`, `HKLM:\SYSTEM` deletion, `git push --force main`, `git reset --hard`).
- If an action returns `REMOTE_POLICY_BLOCKED`, `requires_user_confirmation`, or `503 remote_paused`, stop retrying and inform the user concisely.
