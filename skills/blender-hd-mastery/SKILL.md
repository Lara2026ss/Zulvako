---
name: blender-hd-mastery
description: "Composable non-preset Blender 5.x authoring engine (BlenderEngine: session checkpoints, bmesh editing, modifier stack, multi-style photoreal/stylized/cute_clay/npr_2d/game_ready, inspection contact sheets, and audit_quality >= 85). Use when: creating, editing, sculpting, lighting, rigging, animating, auditing, or exporting any 3D model in Blender 5.x. Do NOT use when: editing non-3D code (use zulvako-agent-ops) or Remotion videos (use video-director-studio)."
---

# Blender HD Mastery (v2 - Composable Non-Preset Engine)

## Trigger & Scope

Use this skill for every 3D modeling, lookdev, reference reconstruction, rigging, animation, quality audit, or export task in Blender 5.x via Zulvako (`BlenderEngine.*` backed by `studio/scripts/blender_engine/`).

## Hard Invariants

- Never default to raw un-beveled cubes, single-primitive placeholders, flat single-color plastic shaders (unless `npr_2d`), or floating meshes (`gap_mm > 2.0`).
- Blender 5.x strict API: `Principled BSDF` sockets by name only; never use deprecated `mesh.use_auto_smooth`; use `AgX`, `CYCLES`, and `BLENDER_EEVEE`.
- Lock a metric dimensional spec table (`W x D x H` in m/cm/mm, forward `-Y`, base at `Z = 0.0`) before creating geometry.
- Keep one heavy Blender job running at a time (use `BLENDER_EEVEE` for iterative `render_inspection` sheets and bounded `CYCLES` + OIDN for `render_final`).

## Composable Stage Pipeline (`BlenderEngine`)

1. `session_init` -> versioned workspace (`00_reference.blend` .. `final.blend`) and collections (`Reference`, `Blockout`, `Primary`, `Secondary`, `Tertiary`, `Rig`, `Lighting`, `Cameras`).
2. `set_blueprint` / `load_reference` -> lock metric dimensions, style, and calibrated orthographic reference planes.
3. `mesh_create` / `mesh_edit` -> build primary silhouette first in gray clay (`blockout_clay` checkpoint).
4. `add_layer_detail` / `modifier_stack` -> add secondary & tertiary structure (`BEVEL`, `SUBSURF`, `SOLIDIFY`, `SHRINKWRAP`, `MIRROR`, `ARRAY`, `REMESH`, `WEIGHTED_NORMAL`).
5. `assembly_align` / `measure_assembly` -> ground to `Z = 0.0`, confirm parent-child `gap_mm <= 2.0`.
6. `material_build` / `toon_outline` / `lighting_setup` -> apply style-specific shaders (`photoreal`, `stylized`, `cute_clay`, `npr_2d`, `game_ready`) and lighting (`studio`, `dramatic`, `cute_pastel`).
7. `render_inspection` (`clay_2x2` / `shaded_2x2`) -> visually inspect contact sheets before finalizing.
8. `audit_quality` -> fix Top-5 artificial cues until `passed: true` and `score >= 85`.
9. `rig_setup` / `animate_object` / `animate_camera` -> optional rig and smooth Bezier camera (`orbit`, `push_in`, `walkthrough`).
10. `render_final` / `export_asset` -> `AgX` final render and `.glb`/`.fbx`/`.obj` export.

## Verification

- Always inspect rendered previews (`read_file` in AGY, metrics + paths in remote clients) before declaring completion.
- Use `checkpoint` and `rollback` to preserve clean recovery points between stages.
