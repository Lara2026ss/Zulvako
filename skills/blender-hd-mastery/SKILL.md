---
name: blender-hd-mastery
description: "Composable non-preset Blender 5.x authoring engine (BlenderEngine: 26 ops including scene_diff, inspect_node_graph, world_hdri_tune, diagnostic_orbit_capture, export_roundtrip_check, bmesh editing, multi-style pipelines, and audit_quality >= 85). Use when: creating, editing, sculpting, lighting, rigging, animating, auditing, or exporting any 3D model in Blender 5.x. Do NOT use when: editing non-3D code (use sakiro-agent-ops) or Remotion videos (use video-director-studio)."
---

# Blender HD Mastery (v2.0.0 - 26 Composable Ops)

## Stage 1: Trigger, Scope & Blender 5.x Hard Invariants

Use this skill for every 3D modeling, lookdev, reference reconstruction, rigging, animation, quality audit, or export task in Blender 5.x via Sakiro (`BlenderEngine.*`, backed by `studio/scripts/blender_engine/`).

- **Strict Blender 5.x API:** reference `Principled BSDF` sockets by name only; never use deprecated `mesh.use_auto_smooth`; use `AgX` view transform, `CYCLES`, and `BLENDER_EEVEE`.
- **No preset shortcuts:** never ship raw un-beveled cubes, single-primitive placeholders, flat plastic shaders (unless `npr_2d`), or floating parts (`gap_mm > 2.0`).
- **Metric lock first:** define `W x D x H` (m/cm/mm, forward `-Y`, base at `Z = 0.0`) before creating geometry.
- **Single heavy job:** iterate with `BLENDER_EEVEE` inspection sheets and run bounded `CYCLES` + OIDN only for `render_final`.

## Stage 2: 26-Op Composable Stage Pipeline (`BlenderEngine`)

1. **Workspace & diffing:** `session_init` -> versioned `.blend` stages + collections (`Reference`, `Blockout`, `Primary`, `Secondary`, `Tertiary`, `Rig`, `Lighting`, `Cameras`); `checkpoint` / `rollback` for recovery; `scene_diff` to verify exact deltas between revisions.
2. **Blueprint & primary massing:** `set_blueprint` / `load_reference` -> `mesh_create` / `mesh_edit` in gray clay (`blockout_clay`).
3. **Secondary/tertiary polish & alignment:** `add_layer_detail`, `modifier_stack` (`BEVEL`, `SUBSURF`, `SOLIDIFY`, `SHRINKWRAP`, `MIRROR`, `ARRAY`, `REMESH`, `WEIGHTED_NORMAL`), `assembly_align`, `measure_assembly` (`gap_mm <= 2.0`).
4. **Lookdev & world inspection:** `material_build`, `inspect_node_graph` (verify shader socket wiring and PBR links), `toon_outline`, `lighting_setup`, `world_hdri_tune` (balance HDRI strength, rotation, and background exposure).
5. **Diagnostics & quality gate:** `render_inspection` (`clay_2x2` / `shaded_2x2`), `diagnostic_orbit_capture` (multi-angle orbit verification), and `audit_quality` (resolve Top-5 artificial cues until `passed: true` and `score >= 85`).
6. **Rig, motion & export:** `rig_setup`, `animate_object`, `animate_camera` (`orbit`, `push_in`, `walkthrough`), `render_final` (`AgX`), `export_asset` (`.glb`/`.fbx`/`.obj`), and `export_roundtrip_check` (re-import check verifying scale, normals, and manifold integrity).

## Stage 3: Verification & Recovery

- Always visually inspect rendered previews (`read_file` locally, metrics + paths remotely) before declaring completion.
- Use `scene_diff` and `export_roundtrip_check` before handing exported assets to `roblox-studio-pipeline` or external engines.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, ops nuevas de `BlenderEngine` y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
