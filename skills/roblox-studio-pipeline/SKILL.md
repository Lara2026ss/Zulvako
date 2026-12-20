---
name: roblox-studio-pipeline
description: "Roblox Studio MCP control (roblox.*) and Blender HD to Roblox asset export/validation pipeline. Use when: inspecting Studio status, editing Luau scripts, managing instances, running playtests, or exporting GLB/FBX assets scaled for Roblox. Do NOT use when: playing Roblox via GUI/mouse (use pulse-x-desktop-hud) or rendering standalone non-Roblox 3D scenes (use blender-hd-mastery)."
---

# Roblox Studio Pipeline

## Trigger & Scope

Use this skill for Roblox Studio automation via `roblox.*` inside `execute` and for converting Blender HD models into Roblox-ready `.glb`/`.fbx` meshes.

## Fast Workflow

1. Always check live connectivity first: `await roblox.status()`. If Studio is closed, report `connected: false` cleanly without looping retries.
2. Common Studio operations:
   - `await roblox.listInstances({ ... })`
   - `await roblox.getScript({ ... })` / `await roblox.setScript({ ... })`
   - `await roblox.execute("...", opts)`
   - `await roblox.playtest({ ... })`
3. Blender HD to Roblox export:
   - Build and validate with `blender-hd-mastery` first (`blender.auditQuality(path)` -> `score >= 80`, `non_manifold === 0`).
   - Export with Roblox scale: `await blender.export(blendPath, { format: "glb", output_path, roblox_scale: true, decimate })`.
   - Keep meshes clean, manifold, UV-unwrapped, and within game triangle budgets.

## Guardrails & Verification

- Never hardcode local user directory paths in Luau scripts or pipeline configs.
- Always use `roblox.status()` before mutating Studio DataModel.
- Verify exported `.glb`/`.fbx` exists and is non-empty before importing.
