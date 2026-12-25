# Zulvako Blender Engine v2 — Non-Preset Composable Architecture & Reference Teardown

> **Target Runtime:** Blender 5.3.1 (strict socket-name API, zero `mesh.use_auto_smooth`, `AgX`, `CYCLES` / `BLENDER_EEVEE`)
> **Constraint:** Zero preset crutches as the primary architecture. Every asset (photorealistic, stylized, cute/chibi/clay, 2D/NPR/Grease Pencil, rigged/animated) is authored incrementally from scratch using composable primitives, checkpoints, multi-view inspection, and style-aware quality auditing.

---

## 1. Frame-by-Frame Reference Teardown (Verified via Browser Inspection)

All three X/Twitter URLs loaded without login wall and were inspected directly:

### A. `@semichenkko` — Samurai Scene (`2135860304667930762`, Dec 23 2026)
- **Visual breakdown (0:00, 0:04, 0:07, 0:11, 0:14):**
  - *0:04 3-strip technical wipe:* Left strip = matte grey clay + AO (exposes weathered timber planks, diagonal fence slats, hanging iron lantern, multi-card foliage); Center strip = gold wireframe on hero cloth-sim garment + cyan wireframe on stone stairs/lanterns; Right strip = final wet PBR render with mossy reflections.
  - *Silhouette & layering:* Layered conical woven *kasa* hat with frayed brim, draped cloth cloak with natural folds, segmented waist tassets (*kusazuri*), wrapped bracers, crooked timber fencing, stepped mossy flagstones, carved stone *toro* lanterns, *torii* gate with *shide* paper zigzags.
  - *Why "First Prompt" looked cheap:* Faceted octagonal lanterns emitting flat yellow, boxy un-beveled buildings with dark rectangle cutouts, flat grey uniform slabs/stairs, repetitive short grass tufts, stiff character silhouette, uniform haze.
- **Core rule extracted:** *"Art direction sets the target, but specific materials, layering, micro-imperfections, and lighting make it convincing. 'Make it AAA' is a goal, not an instruction."* Always inspect clay + wireframe + shaded strips.

### B. `@patch2ptach` — Beginner Quality Loop & VRoid/Tripo (`2124027005129851055`, Nov 21 2026 + quoted `2123377190100517152`)
- **Visual breakdown (0:00–0:17 turntable, `A Before` vs `B After`):**
  - *0:00–0:04 cyan x-ray wireframe:* `After` separates hair layers/strands, side braid + bow, sleeve cuffs, and fitted garment edges with cleaner subdivision and shell thickness (`Solidify`).
  - *0:09–0:17 shaded turntable:* `After` adds warm subsurface skin tone, anisotropic/specular hair highlights, crisp purple trim + zipper/collar detail, belt loops/silver buckle, buckled arm/garter straps, and stronger rim/key contrast.
- **Core rules extracted:**
  1. Translate vague beginner complaints into exact Blender operations (`Solidify`, `Bevel`, `Subsurf`, `Shrinkwrap`, `Voxel Remesh`).
  2. Use **dual-perspective review**: (a) fresh 3D-creator critique on rendered contact sheets (not raw scene data) + (b) human anatomical/silhouette check.
  3. Support repeatable headless CLI/script execution (`blender -b file.blend --python script.py`) for low-token, reproducible iteration.

### C. `@semichenkko` — 13-Rule Article (`2125607927939551327`, Nov 25 2026)
- **Key production rules verified across embedded examples (`@hayashimon1`, `@rewind02`, `@0xKense1`, `@everestchris6`, `@arafune`):**
  1. **Two execution paths:** Live MCP (`127.0.0.1:9876`) for viewport inspection + Headless CLI for repeatable staged `.py` builds.
  2. **Route by object:** Code/`bmesh` for ruler-measurable assets (props, furniture, buildings, cities, vehicles); organic generators/reference sculpt + Blender cleanup/rigging for characters/creatures.
  3. **Numbers before geometry:** Lock explicit metric dimensions (`W x D x H` in m/cm/mm), `parts.json` (attachment parent, material, triangle budget), origin at base center (`Z=0.0`), forward `-Y`.
  4. **One part / stage per checkpoint:** Save independent stage `.blend` files and compare against orthographic reference planes (`Front`, `Side`, `Back`, `Top`).
  5. **Measure, don't eyeball:** Verify parent-child `gap_mm <= 2.0`, bounding dimensions vs. blueprint tolerance, triangle budget, silhouette fill, and `non_manifold === 0`.
  6. **Security:** Guard arbitrary Python against OS/network escapes in remote `balanced` mode; treat untrusted `.blend` object names as data (prompt-injection awareness noted by `@SlavaOPs`).

---

## 2. Root-Cause Diagnosis of Current Zulvako Blender Stack

| Defect | Root Cause in Current Stack | Fix in Rebuild v2 |
| :--- | :--- | :--- |
| Flat / boxy / repetitive output | Agents jump straight to `hdBuild` presets (`sports_car`, `city_block`, etc.) or ad-hoc `execute_python` without locking dimensional blueprints or gray-clay silhouettes. | Non-preset composable engine (`studio/scripts/blender_engine/`) with mandatory checkpointed stages (`00_reference` -> `01_blockout_clay` -> `02_secondary` -> `03_tertiary_polish` -> `04_lookdev` -> `05_animated` -> `final`). |
| Monolithic Python & JS files | `bmesh_toolkit.py` (1,238 LOC), `pbr_shaders.py` (634 LOC), `blender-hd.mjs` (978 LOC), `zulvako_blender_daemon.py` (1,855 LOC). | Clean modular Python package `studio/scripts/blender_engine/` (6 focused modules) + modular JS domain handlers under `studio/src/domains/blender/` (each `<= 450 LOC`). |
| No multi-style authoring | Lookdev assumes a single PBR style. No first-class 2D/NPR/cel/inverted-hull outline or Grease Pencil workflow, nor cute/chibi/clay tuning. | `style_pipelines.py` supporting: `photoreal`, `stylized`, `cute_clay`, `npr_2d`, `game_ready`. |
| Missing inspection strip suite | Only a basic 2x2 shaded preview exists; no dedicated clay-only, wireframe overlay, or side-by-side reference comparison suite. | `lighting_render.py` provides `clay_2x2`, `wireframe_2x2`, `shaded_2x2`, and `reference_side_by_side`. |
| Duplicate AO node slowdown | Earlier `apply_three_scale_imperfections` layered a second `AmbientOcclusion` node on top of shaders that already had AO + Bump. | Smart single-pass 3-scale node builder that checks existing `AMBIENT_OCCLUSION` / `BUMP` nodes before inserting. |

---

## 3. Target Non-Preset Architecture

### A. Python Engine (`studio/scripts/blender_engine/`)
1. `session_manager.py` — Versioned stage workspaces (`00_reference.blend` .. `final.blend`), atomic rollback, strict collections (`Reference`, `Blockout`, `Primary`, `Secondary`, `Tertiary`, `Rig`, `Lighting`, `Cameras`), blueprint JSON persistence, calibrated orthographic reference planes.
2. `geometry_ops.py` — Composable `bmesh` operations (primitives, loop cuts/subdivide, inset, extrude, bridge loops, loft, lathe/spin, mirror, merge/dissolve/recalc normals, voxel remesh + Laplacian smooth), non-destructive modifier stack (`BEVEL`, `SUBSURF`, `SOLIDIFY`, `SHRINKWRAP`, `MIRROR`, `ARRAY`, `CURVE`, `BOOLEAN`, `WEIGHTED_NORMAL`, `LATTICE`, `DECIMATE`, `REMESH`), bbox alignment, Z=0 grounding, and `gap_mm` clearance measurement.
3. `style_pipelines.py` — Multi-style shader & outline builder:
   - `photoreal`: single-pass 3-scale PBR (macro noise + AO contact wear + micro bump), calibrated recipes (clearcoat paint, brushed/anodized/chrome metal, rubber, wood, fabric, concrete, linoleum, glass `IOR 1.52`, emissive).
   - `cute_clay`: soft matte/pastel shaders with controlled `Subsurface Weight`, gentle roughness breakup, micro-bevel friendly.
   - `npr_2d`: `ShaderToRGB` + stepped `ColorRamp` cel shading, Fresnel rim light, inverted-hull `Solidify` ink outline material, and Blender 5.x Grease Pencil line-art helper.
   - `stylized` / `game_ready`: clean roughness/color hierarchy, smart UV unwrap, optional poly-budget guidance.
4. `rig_anim_camera.py` — Armature builder, bone hierarchy, parent/auto-weight binding, shape keys, Bezier object keyframes, and smooth continuous-curve camera animation (`orbit`, `push_in`, `walkthrough`, `follow_path`).
5. `lighting_render.py` — 3-point studio, interior GI area lights, Nishita sky/exterior, rim-lit cute backdrop, inspection suite (`clay_2x2`, `wireframe_2x2`, `shaded_2x2`, `reference_side_by_side`), and `AgX` final render (`CYCLES` + OIDN or `BLENDER_EEVEE`).
6. `quality_auditor.py` — Style-aware quality gate returning `{ ok, score (0..100), passed, style, dimensional_audit, metrics, top_defects[], actionable_fixes[] }`. Rejects raw un-beveled cubes, flat unstyled plastic (unless `npr_2d`), floating parts (`gap_mm > 2.0`), non-manifold edges, inverted normals, missing UVs, and blueprint dimension drift.

### B. MCP Domain & Code Mode Bridge (`studio/src/domains/blender/` + `src/plus/blender-engine.mjs`)
All new/edited JS files stay strictly `<= 450 LOC`:
- `src/plus/blender-engine.mjs` — Thin Node bridge delegating all composable operations to `studio/scripts/blender_engine/` via `runBlenderJsonJob` (Blender 5.3.1 headless safe).
- `studio/src/domains/blender/blender-engine-domain.mjs` — Registers `BlenderEngine` actions:
  - Session & Blueprint: `session_init`, `set_blueprint`, `load_reference`, `checkpoint`, `rollback`
  - Modeling & Layering: `mesh_create`, `mesh_edit`, `modifier_stack`, `assembly_align`, `measure_assembly`, `add_layer_detail`
  - Multi-Style & Lighting: `material_build`, `toon_outline`, `lighting_setup`
  - Rigging & Animation: `rig_setup`, `animate_object`, `animate_camera`
  - Inspection & Export: `render_inspection`, `audit_quality`, `render_final`, `export_asset`, `headless_run`
- Legacy domains (`Blender`, `BlenderStudio`, `Pipeline`, `BlenderHD`) remain wired for backward compatibility without forcing presets.

### C. Blender 5.x Strict API Contract
- `Principled BSDF` inputs accessed strictly by name (`Base Color`, `Roughness`, `Metallic`, `Coat Weight`, `Coat Roughness`, `Subsurface Weight`, `Transmission Weight`, `IOR`, `Emission Strength`).
- Zero `mesh.use_auto_smooth` calls anywhere in `blender_engine/`.
- View transform: `AgX` (fallback `Filmic`).
- Engines: `CYCLES` (CPU + `OPENIMAGEDENOISE` + adaptive sampling) and `BLENDER_EEVEE`.
- Grease Pencil: `GREASE_PENCIL` / `GPENCIL` checked dynamically via `hasattr` for Blender 5.x safety.
