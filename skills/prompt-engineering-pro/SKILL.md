---
name: prompt-engineering-pro
description: "High-precision technical prompt authoring grounded in verified docs, explicit invariants, and concise completion criteria. Use when: drafting agent/subagent prompts, release mission specs, system instructions, or optimizing existing prompts. Do NOT use when: executing code refactors directly (use zulvako-core-dev) or running runtime MCP calls (use zulvako-agent-ops)."
---

# Prompt Engineering Pro

## Trigger & Scope

Use this skill when designing technical prompts, release missions, subagent briefs, or skill instructions that must execute cleanly in minimal turns.

## Fast Workflow (Prompt Master)

1. **Context Discovery:** If the purpose, target runner (Gemini App Remote vs. Antigravity), references, or Definition of Done are missing, ask up to 3-4 short clarifying questions first (`blender_3d`, `roblox_studio`, `live_gaming`, `technical_mcp`, or `general`).
2. **Verify official docs:** Check real APIs, model prompting rules, Blender 5.x sockets, versions, flags, and file paths before writing constraints.
3. **Route by domain (zero fluff, zero decoration):**
   - **Blender 3D HD:** metric scale, 3-tier detail, gray clay first + front/side/3-4 comparison (`reconstruct`), bevel/solidify/remesh (`polish`), 3-scale PBR imperfections, Top-5 artificial cues loop (`auditQuality`), continuous camera physics (`animateCamera`), and `AgX` final render (`renderFinal`).
   - **Roblox Studio:** exact `roblox.*` / `Studio.*` ops, server-authoritative anti-exploit checks, `Playtest.audit_scripts_errors`.
   - **Live Gaming:** explicit coordinate space, perception before clicking, state-verification loop.
   - **Technical / MCP:** Role & Runner, Hard Invariants, Pre-Flight, Ordered Blocks, Verification & Report Schema.
4. Keep prompts free of filler prose, decorative banners, emojis, fake precision, and ambiguous "improve everything" directives.

## Guardrails & Verification

- Put destructive boundaries (no `git push --force`, no killing active gateways, no secret leaks) in Hard Invariants.
- Isolate volatile values (version numbers, model names, line targets) in clearly labeled blocks so prompts stay easy to maintain.
- Require real execution evidence (`audit:all`, tests, exit codes) before declaring completion.
