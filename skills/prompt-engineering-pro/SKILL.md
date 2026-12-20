---
name: prompt-engineering-pro
description: "High-precision technical prompt authoring grounded in verified docs, explicit invariants, and concise completion criteria. Use when: drafting agent/subagent prompts, release mission specs, system instructions, or optimizing existing prompts. Do NOT use when: executing code refactors directly (use zalvryx-core-dev) or running runtime MCP calls (use zalvryx-agent-ops)."
---

# Prompt Engineering Pro

## Trigger & Scope

Use this skill when designing technical prompts, release missions, subagent briefs, or skill instructions that must execute cleanly in minimal turns.

## Fast Workflow

1. Verify every claimed API, version, model name, flag, and file path against real repo files or official docs before writing the prompt.
2. Structure every prompt with:
   - **Role & Target Runner:** explicit scope and current baseline version.
   - **Objective:** 2 to 5 concrete, measurable outcomes.
   - **Hard Invariants:** forbidden actions and preserved contracts up front.
   - **Pre-Flight:** read-only inspections required before any edits.
   - **Ordered Blocks:** small verifiable increments with exact target files.
   - **Required Report:** exact metrics, command outputs, and proof required at close.
3. Keep prompts free of filler prose, fake precision, unverified assumptions, and ambiguous "improve everything" directives.

## Guardrails & Verification

- Put destructive boundaries (no `git push --force`, no killing active gateways, no secret leaks) in Hard Invariants.
- Isolate volatile values (version numbers, model names, line targets) in clearly labeled blocks so prompts stay easy to maintain.
- Require real execution evidence (`audit:all`, tests, exit codes) before declaring completion.
