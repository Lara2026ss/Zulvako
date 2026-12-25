---
name: bug-triage-and-qa
description: "Fast root-cause bug triage, Flight Recorder inspection (Guide.diagnostics / debug.trace), action auditing (scripts/audit-actions.mjs), skill validation (scripts/validate-skills.mjs), isolated regression tests, and secret hygiene checks for Sakiro v2.0.0. Use when: diagnosing failures, tracing slow calls, running QA audits, or adding regression tests. Do NOT use when: writing new 3D models (use blender-hd-mastery) or authoring office documents (use docs-office-pdf)."
---

# Bug Triage & QA (Sakiro v2.0.0)

## Stage 1: Trigger, Scope & Evidence-First Rule

Use this skill to diagnose and fix Sakiro or ShunX bugs cleanly using the Flight Recorder, action auditor, ratchet skill validator, and isolated Node tests.

- Never swallow errors or claim a fix without re-running the failing test and seeing exit code `0`.

## Stage 2: Triage & Audit Workflow

1. **Capture evidence first:**
   - Inside `execute`: `await debug.diagnostics({ only_errors: true, limit: 10 })`, `await debug.trace(traceId)`, or `await sys.lastErrors()`.
   - Direct/CLI: `Guide.diagnostics({ limit: 20 })`.
2. **Audit catalog & skills:**
   - `node scripts/audit-actions.mjs --json` (0 duplicates, 0 missing handlers, valid Zod schemas, 0 double prefixes in `.d.ts`).
   - `node scripts/validate-skills.mjs` (valid frontmatter, <= 300 lines, no long dashes, no local paths, no mojibake, no legacy brand strings).
3. **Reproduce in isolation:**
   - Use temp directories under `os.tmpdir()/sakiro_*` and remove them in `finally` (or via `files.removeTempDir`).
4. **Minimal regression test:** add to `tests/` and run `node --test <file>` (never use `--test-force-exit`).
5. **Final gate:** run `npm run audit:all` (exit `0`) and confirm zero local paths or secrets in staged diffs.

## Stage 3: Guardrails & Verification

- Keep Flight Recorder payloads redacted (`redactData()`); never print tokens, PINs, or Bearer values.
- Always clean timers with `.unref?.()` and `clearTimeout` in `finally` so test processes exit naturally.
- For OAuth 2.1 bugs, verify the **15s refresh grace window** and `AgentRegistry` slot assignments (`main` / `worker-1` / `worker-2`).

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, regresiones nuevas y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
