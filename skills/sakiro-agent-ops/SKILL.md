---
name: sakiro-agent-ops
description: "High-speed runtime operation of Sakiro v2.0.0 (by Saniko) in cloudflare 2-tool default (search + execute, 90.1% reduction), opt-in compact (4 tools) and full (9 Mega-Domains), including pre-warmed PowerShell, batch() parallel execution, shunx.* / desktop.* perception, files.* surgical edits, jobs.*, and remote sessions. Use when: operating Sakiro MCP tools to accomplish user tasks. Do NOT use when: refactoring Sakiro source code (use sakiro-core-dev) or modeling 3D assets (use blender-hd-mastery)."
---

# Sakiro Agent Ops (v2.0.0)

## Stage 1: Trigger, Scope & Tool Modes

Use this skill for fast, low-token execution against **Sakiro v2.0.0** (by **Saniko**) from local Antigravity and remote Gemini App (iPhone/Web) sessions.

- **Default mode (`cloudflare`):** 2 tools (`search` + `execute`, 90.1% `tools/list` reduction).
- **Opt-in `compact`:** 4 tools for lightweight hosts without Code Mode.
- **Opt-in `full`:** 9 Mega-Domains (`Workspace`, `Terminal`, `System`, `Web`, `Code`, `Blender`, `Video`, `RobloxStudio`, `Guide`).

## Stage 2: High-Speed Execution Patterns

1. **Discover once:** `search({ query: "...", include_dts: true })` queries the pre-compiled inverted index (`dts_truncated: false`, sub-millisecond).
2. **Pre-warmed PowerShell (~25-80ms):** `await sh("git status -s")` reuses the warm `default_session` with isolated `cwd` and UTF-8 output. Pass `{ shell: "cold" }` only for a fresh process, or `sh.session("name")` for persistent state.
3. **Batch parallel calls in 1 turn:** group independent operations inside a single `execute({ code })` call with `batch()` or `Promise.all()`:

```js
const [boot, pkg, status] = await batch([
  () => workspace.bootstrap(".", { depth: 2 }),
  () => files.read("package.json"),
  () => sh("git status -s")
]);
return { boot, version: JSON.parse(pkg.content).version, status: status.stdout };
```

4. **Surgical file and code ops:**
   - Read: `files.tree`, `files.outline`, `files.readSymbol`, `files.readLines`, `files.readBatch`, `files.grep`.
   - Write: `files.patch`, `files.editLines`, `files.insertLines`, `files.deleteLines`, `files.multiPatch`, `files.applyAndCheck`, `files.findAndReplaceBatch`, `files.undoLast`.
5. **ShunX perception without pixels:** `await desktop.understand({ interactive_only: true, max_elements: 50 })` fuses UIA + OCR with versioned refs `@s<snapId>:e<n>`.
6. **Async jobs & state:** `jobs.start`, `jobs.status`, `jobs.logs`, `jobs.cancel`, `state.set` / `state.get` (scoped by `Mcp-Session-Id`).
7. **Diagnostics:** `debug.diagnostics({ only_errors: true })`, `debug.trace(id)`, `sys.lastErrors()`, or `Guide.diagnostics`.
8. **Safe waits:** always use `await sleep(ms)` inside `execute` (never `setTimeout`).

## Stage 3: Guardrails & Verification

- `personal` security profile and `balanced` remote policy allow everyday PC operations without friction; `CRITICAL_RISK` 6-char confirmation blocks stay active for catastrophic commands (`format`, `diskpart`, `bcdedit /delete`, `cipher /w`, `irm|iex`, `HKLM:\SYSTEM` deletion, `git push --force main`, `git reset --hard`).
- If an action returns `REMOTE_POLICY_BLOCKED`, `requires_user_confirmation`, or `503 remote_paused`, stop retrying and report concisely to the user.
- Verify `ok`, `executed`, and `error` fields on every call before claiming completion.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, firmas nuevas y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
