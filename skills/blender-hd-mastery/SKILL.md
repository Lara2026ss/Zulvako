---
name: blender-hd-mastery
description: "Studio-grade 5-stage 3D modeling pipeline for Blender 5.x (bmesh multi-part geometry, procedural PBR wear shaders, studio lighting, quality gate >= 85, and GLB/FBX/OBJ export) via Zalvryx_Plus Blender domain and studio/scripts/blender_pro/. Use when: creating, sculpting, refining, auditing, exporting, or rendering 3D models, hero props, image-to-3D assets, or Pulse X 3D icons. Do NOT use when: editing videos (use video-director-studio) or editing non-3D code (use zalvryx-agent-ops)."
---

# Blender HD Mastery (v9.9.3)

## Trigger & Scope

Use this skill for every 3D modeling, lookdev, image-to-3D, quality audit, preview render, or GLB/FBX/OBJ export task in Blender 5.x. All 3D execution runs through the `Zalvryx_Plus` MCP (`blender.*` in Cloudflare `execute` mode or `Blender` Mega-Domain).

**Zero-tolerance anti-slop rule:** Never deliver raw un-beveled cubes, single-primitive placeholders, flat single-color Principled BSDF materials, ungrounded floating meshes, or models with `score < 85`.

## Mandatory 5-Stage Studio Pipeline

Every model must pass all 5 stages (either orchestrated via `blender.hdBuild(spec, opts)` or executed step-by-step):

### Stage 1: Architectural Blueprint (`blender.plan`)
- Define real-world scale in meters (`dimensions_m: [w, d, h]`).
- Decompose the asset into **3 explicit tiers**:
  - **Primary forms:** main silhouette volumes (base, body, canopy, vessel, chassis).
  - **Secondary forms:** structural rims, collars, handles, spigots, bezels, brackets, vent grilles, glass panes.
  - **Tertiary forms:** recessed seams, radial bolts, chamfered lips, micro-fasteners, feet, trim rings.
- Choose a multi-material PBR palette (minimum 2 distinct physical materials for any multi-part prop).
- Set `target_score: 85` and `min_parts >= 4` for hero assets.

### Stage 2: Clean Multi-Part Blockout (`blender.blockout` + `bmesh_toolkit.py`)
Build every component with `studio/scripts/blender_pro/bmesh_toolkit.py` (never raw `primitive_cube_add` left un-beveled):
- `build_lathe_profile(name, profile_rz, segments=48)`: vessels, terracotta filters, lanterns, lenses, cups, trophies, columns.
- `build_beveled_box(name, size, bevel_width, segments=3)`: structural housings, bases, plinths, frames (always `clamp_overlap=True`).
- `build_panel_box(name, size, inset_depth, bevel_width)`: recessed panels, screens, terminal bezels, tech chassis.
- `build_curve_tube(name, points, radius, resolution=16)`: handles, pipes, cables, curved stems, arched ribs.
- `build_loft_mesh(name, cross_sections)`: smooth multi-section organic or architectural transitions.
- `build_vent_grille(name, size, slats=6)`: industrial louvers, speaker grilles, heat sinks.
- `build_radial_bolts(name, radius, count, bolt_radius, z)`: hardware fasteners, rivets, hex collars.
- `build_organic_subsurf(name, control_points, levels=2)`: smooth sculpted forms, ergonomic grips, jelly gems.
- Ground all parts cleanly to `Z = 0.0` with `ground_objects_to_z(objs)` and group them with `organize_into_collection(objs, name)`.

### Stage 3: Topology Refinement (`blender.refine`)
- Recalculate all face normals outward (`bmesh.ops.recalc_face_normals`).
- Apply Blender 5.x smooth shading via `ensure_smooth_shading(obj)` (NEVER use deprecated `mesh.use_auto_smooth`).
- Add multi-segment `BEVEL` modifiers (`clamp_overlap=True`) and `WEIGHTED_NORMAL` for crisp hard-surface highlights, or adaptive `SUBSURF` for curved surfaces.
- Unwrap UVs cleanly with `auto_smart_uv(obj)`.
- Eliminate non-manifold edges, loose vertices, and inverted normals.

### Stage 4: Studio PBR Lookdev & Lighting (`blender.lookdev` + `pbr_shaders.py` + `studio_rig.py`)
- Assign procedural PBR materials from `studio/scripts/blender_pro/pbr_shaders.py` (micro-roughness noise, bump detail, `Geometry.Pointiness` edge wear, anisotropy, clearcoat, or subsurface scattering):
  - Metals: `anodized_aluminum`, `brushed_metal`, `brass_gold`, `dark_iron`
  - Ceramics & Stone: `terracotta_clay`, `matte_ceramic`, `glossy_ceramic`, `slate_stone`
  - Polymers & Organic: `satin_plastic`, `rubber_grip`, `warm_wood`, `fabric_weave`
  - Optics & Accents: `clear_glass`, `frosted_glass`, `automotive_clearcoat`, `google_iridescent`, `google_jelly_gem`, `emissive_warm`
- **Blender 5.x BSDF invariant:** ALWAYS look up `Principled BSDF` inputs by socket name (e.g. `"Base Color"`, `"Roughness"`, `"Coat Weight"`, `"Subsurface Weight"`, `"Emission Strength"`), never by numeric index.
- Light the scene with `studio_rig.py`:
  - 3-point softbox `AREA` rig (warm key, cool fill, crisp rim) + studio cyclorama backdrop.
  - Auto-framed camera with optional subtle depth of field (`dof_fstop`).
  - Render engine: `setup_render_engine(engine="BLENDER_EEVEE")` for fast RAM-safe previews, or `CYCLES` (CPU + OpenImageDenoise, capped samples) when explicitly requested for hero stills (`render_hero_still`).

### Stage 5: Automated Quality Gate, Auto-Refinement & Visual Critique (`blender.auditQuality` + `blender.preview`)
- `quality_gate.py` inspects the actual `.blend` geometry and materials:
  - Rejects `boxy_primitive_detected` (un-beveled 8-vertex cubes) and `cheap_blockout_detected` (insufficient part count or missing bevel/silhouette detail).
  - Measures `polycount`, `part_count`, `bevel_ratio`, `silhouette_detail`, `material_richness`, `non_manifold`, `grounded_z`, and overall `score` (0 to 100).
- `blender.hdBuild` runs **iterative auto-refinement** if the initial score is below `target_score` (85): it upgrades bevel segments, enriches procedural wear/roughness, re-checks normals, and reports `before_score -> after_score` with `refinement_history`.
- Generate a 2x2 multi-angle preview contact sheet (`blender.preview(modelPath)`) delivered via `_mcp_images` (JPEG `<= 280 KB`) and inspect silhouette, proportions, grounding, and reflections before shipping.

## Built-In Studio Presets (`blender.hdBuild`)

```js
// One-call 5-stage build + auto-refinement + GLB export + 2x2 preview
const res = await blender.hdBuild(
  { preset: "architectural_lantern" }, // or "clay_water_filter", "desk_lamp", "trophy"
  { export_format: "glb", preview: true, target_score: 85 }
);
return {
  passed: res.quality.passed,
  score: res.quality.score,
  before: res.before_score,
  after: res.after_score,
  glb: res.export_path
};
```

## Image-to-3D Pipeline (`blender.fromImage`)

Supported offline modes:
- `mode: "relief"`: smooth heightmap or `depth_map_path` with `max_res`, `solidify`, and UV-mapped PBR material.
- `mode: "silhouette"`: alpha/threshold contour extrusion with bevels and front texture projection.
- `mode: "reference"`: orthographic reference planes (`{ front, side, top, back }`) inside `.blend` with aspect/palette metadata.
- `mode: "depth_external"`: optional local endpoint hook; returns a clear actionable error if unconfigured.

## Guardrails & Hardware Caps

- **Microsoft Store Blender 5.3.1:** Always invoke via `blender-launcher.exe` (App Execution Alias), never the restricted `WindowsApps/.../blender.exe` binary directly.
- **Host RAM cap (~9.7 GB usable of 16 GB):** Default to `BLENDER_EEVEE` / `BLENDER_WORKBENCH` for contact sheets and automated tests. Never spawn multiple heavy Blender renders concurrently.
- **Uppercase Blender 5.x enums:** Always pass `BLENDER_EEVEE`, `CYCLES`, `BEVEL`, `SUBSURF`, `WEIGHTED_NORMAL`, `SOLIDIFY`.
- **Clean exports:** Run `blender.inspect(path)` before `blender.export(path, { format: "glb"|"fbx"|"obj", roblox_scale })` and verify `non_manifold === 0`.
