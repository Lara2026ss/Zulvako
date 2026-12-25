---
name: prompt-engineering-pro
description: "High-precision technical prompt authoring grounded in verified Sakiro v2.0.0 docs, explicit invariants, and concise completion criteria. Use when: drafting agent/subagent prompts, release mission specs, system instructions, or optimizing existing prompts. Do NOT use when: executing code refactors directly (use sakiro-core-dev) or running runtime MCP calls (use sakiro-agent-ops)."
---

# Prompt Engineering Pro

## Stage 1: Trigger, Scope & Discovery

Use this skill when designing technical prompts, release missions, subagent briefs, or skill instructions that execute cleanly in minimal turns.

- If purpose, target runner (Gemini App Remote vs. Antigravity), references, or Definition of Done are missing, ask up to 3-4 short clarifying questions first (`blender_3d`, `roblox_studio`, `shunx_desktop`, `technical_mcp`, or `general`).

## Stage 2: Grounded Authoring Workflow

1. **Verify official docs & real code:** check actual APIs, Blender 5.x named sockets, ShunX ref syntax (`@s<snapId>:e<n>`), tool modes (`cloudflare` default 2-tool), flags, and file paths before writing constraints.
2. **Route by domain (zero fluff, zero decoration):**
   - **Blender 5.x HD (`BlenderEngine`):** metric scale, 3-tier detail, gray clay first, 26 composable ops (`scene_diff`, `inspect_node_graph`, `world_hdri_tune`, `diagnostic_orbit_capture`, `export_roundtrip_check`), `audit_quality >= 85`, and `AgX` final render.
   - **Roblox Studio:** `roblox.status()` first, server-authoritative anti-exploit checks, `export_roundtrip_check` before import.
   - **ShunX Desktop/Live Gaming:** `interactive_only: true`, versioned refs `@s<snapId>:e<n>`, perception before clicking, honest focus reporting.
   - **Technical / MCP:** Role & Runner, Hard Invariants, File Boundaries, Ordered Blocks, Verification & Report Schema.
3. Eliminate filler prose, decorative banners, emojis, fake precision, and vague "improve everything" instructions.

## Stage 3: Guardrails & Verification

- Put destructive boundaries (no `git push --force`, no killing active gateways, no secret leaks) in Hard Invariants.
- Isolate volatile values (versions, model names, counts) in clearly labeled blocks for easy maintenance.
- Require real execution evidence (`audit:all`, `validate-skills.mjs`, tests, exit codes) before declaring completion.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, patrones de prompt nuevos y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
