---
name: bug-triage-and-qa
description: "Fast root-cause bug triage, Flight Recorder inspection (Guide.diagnostics / debug.trace), action auditing (scripts/audit-actions.mjs), isolated regression tests, and security/secret hygiene checks. Use when: diagnosing failures, tracing slow calls, running QA audits, or adding regression tests. Do NOT use when: writing new 3D models (use blender-hd-mastery) or authoring office documents (use docs-office-pdf)."
---

# Bug Triage & QA

## Trigger & Scope

Use this skill to diagnose and fix Zalvryx Plus bugs in one turn using the Flight Recorder, action auditor, and clean isolated test runs.

## Fast Workflow

1. Capture evidence first:
   - Inside `execute`: `await debug.diagnostics({ only_errors: true, limit: 10 })`, `await debug.trace(traceId)`, or `await sys.lastErrors()`.
   - Via CLI or direct call: `Guide.diagnostics({ limit: 20 })`.
2. Audit catalog integrity:
   - Run `node scripts/audit-actions.mjs --json` to confirm 0 duplicate actions, 0 missing handlers, valid Zod schemas, and 0 double prefixes in `.d.ts`.
3. Reproduce in isolation:
   - Use temporary directories under `os.tmpdir()/zalvryx_*` and clean them up in `finally` (or `files.removeTempDir`).
4. Add a minimal regression test in `tests/` and run `node --test <file>` (never use `--test-force-exit`).
5. Before closing, run `npm run audit:all` (exit 0) and confirm zero local user paths or secrets in staged diffs.

## Guardrails & Verification

- Never swallow errors or claim a fix without re-running the failing test and seeing it pass.
- Ensure Flight Recorder payloads remain redacted (`redactData()`); never print tokens, PINs, or Bearer values.
- Always clean timers with `.unref?.()` and `clearTimeout` in `finally` so test processes exit naturally.
