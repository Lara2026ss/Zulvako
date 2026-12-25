---
name: roblox-studio-pipeline
description: "Roblox Studio MCP control (roblox.*) and BlenderEngine HD to Roblox asset export/roundtrip pipeline. Use when: inspecting Studio status, editing Luau scripts, managing instances, running playtests, or exporting manifold GLB/FBX assets scaled for Roblox. Do NOT use when: playing Roblox via GUI/mouse (use shunx-desktop-hud) or rendering standalone non-Roblox 3D scenes (use blender-hd-mastery)."
---

# Roblox Studio Pipeline

## Stage 1: Trigger, Scope & Connectivity Rule

Use this skill for Roblox Studio automation via `roblox.*` inside Sakiro `execute` and for transferring validated Blender 5.x models into Roblox-ready `.glb` / `.fbx` meshes.

- Always confirm live Studio connectivity first with `await roblox.status()`. If Studio is closed, report `connected: false` cleanly without retry loops.

## Stage 2: Studio & Asset Pipeline

1. **Studio DataModel operations:**
   - `await roblox.listInstances({ ... })`
   - `await roblox.getScript({ ... })` / `await roblox.setScript({ ... })`
   - `await roblox.execute("...", opts)`
   - `await roblox.playtest({ ... })`
2. **Blender 5.x HD to Roblox export:**
   - Validate in `blender-hd-mastery` first (`audit_quality` -> `score >= 85`, `non_manifold === 0`, `gap_mm <= 2.0`).
   - Run `export_asset` / `blender.export(blendPath, { format: "glb", output_path, roblox_scale: true, decimate })`.
   - Confirm scale, normals, and UVs with `export_roundtrip_check` before importing into Studio.
3. Keep meshes manifold, UV-unwrapped, and within target game triangle budgets.

## Stage 3: Guardrails & Verification

- Never hardcode local user directory paths in Luau scripts or pipeline configs.
- Check `roblox.status()` before mutating the Studio DataModel.
- Verify every exported `.glb` / `.fbx` exists, is non-empty, and passed `export_roundtrip_check`.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, APIs de Studio nuevas y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
