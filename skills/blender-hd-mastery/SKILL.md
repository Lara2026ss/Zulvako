---
name: blender-hd-mastery
description: "Mandatory 5-stage HD 3D modeling pipeline for Blender 5.x (EEVEE, Principled BSDF by socket name) using studio/scripts/blender_pro/ and BlenderHD. Use when: creating, refining, auditing, exporting, or rendering 3D models, image-to-3D assets, or Pulse X 3D icons. Do NOT use when: editing videos (use video-director-studio) or modifying non-3D code (use zalvryx-agent-ops)."
---

# Blender HD Mastery

## Trigger & Scope

Use this skill for all Blender 5.x modeling, lookdev, image-to-3D, quality auditing, and GLB/FBX/OBJ export. Raw un-beveled cubes and flat single-color materials are prohibited.

## Fast Workflow

1. **Plan (`blender.plan`):** define real dimensions in meters, primary/secondary/tertiary hierarchy, topology strategy, PBR palette, and checklist (`score >= 80`).
2. **Blockout (`blender.blockout`):** build clean volumes via `bmesh_toolkit.py` (`build_lathe_profile`, `build_curve_tube`, `build_beveled_box` with `clamp_overlap=True`). Ground everything to `Z = 0.0` with `ground_objects_to_z()`.
3. **Refine (`blender.refine`):** recalculate normals outward, apply Blender 5.x smooth shading (`ensure_smooth_shading`, never `use_auto_smooth`), add multi-segment bevels/weighted normals or adaptive subsurf, and unwrap via `auto_smart_uv()`.
4. **Lookdev (`blender.lookdev`):** assign procedural presets from `pbr_shaders.py` (`anodized_aluminum`, `brushed_metal`, `brass_gold`, `matte_ceramic`, `glossy_ceramic`, `satin_plastic`, `rubber_grip`, `warm_wood`, `fabric_weave`, `slate_stone`, `frosted_glass`, `google_iridescent`, `emissive_warm`). Look up `Principled BSDF` sockets by name only. Light with `studio_rig.py` (3-point `AREA` + cyclorama + auto-framed camera).
5. **Audit & Preview (`blender.auditQuality` + `blender.preview`):** require `passed: true`, `score >= 80`, `boxy_objects === 0`, `non_manifold === 0`, `pbr_materials > 0`, and `grounded_z === true`. Or run all 5 stages with `blender.hdBuild(spec, { export_format: "glb", preview: true })`.

## Guardrails & Verification

- Use lightweight `BLENDER_EEVEE` or `BLENDER_WORKBENCH` previews (host usable RAM ~9.7 GB); never run multiple heavy Blender renders concurrently.
- Use uppercase enum IDs (`BLENDER_EEVEE`, `CYCLES`, `BEVEL`, `SUBSURF`).
- Image-to-3D (`blender.fromImage`) supports `relief`, `silhouette`, `reference`, and explicit error for unconfigured `depth_external`.
