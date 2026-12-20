---
name: blender-hd-mastery
description: >-
  Pipeline obligatorio de 5 etapas para modelado 3D HD en Blender 5.x (EEVEE, Principled BSDF por nombre)
  usando la librería studio/scripts/blender_pro/ y el dominio BlenderHD. Prohíbe modelos cuadrados/planos.
---

# Blender HD Mastery (Pipeline Anti-Cajas de 5 Etapas)

**Regla de oro:** Prohibido entregar modelos hechos de cubos o cilindros crudos sin bisel, sin topología suave o con materiales planos de un solo color.

## Flujo Obligatorio

1. **Plan (`blender.plan`)**
   - Define proporciones reales en metros, jerarquía (`primary` / `secondary` / `tertiary`), estrategia topológica, paleta PBR y checklist (`score >= 80`).
2. **Blockout (`blender.blockout`)**
   - Construye volúmenes limpios con `bmesh_toolkit.py`: `build_lathe_profile`, `build_curve_tube`, `build_beveled_box` (con `clamp_overlap=True`), nunca cubos crudos de 8 vértices.
   - Ancla siempre el conjunto a `Z = 0.0` con `ground_objects_to_z()`.
3. **Refinamiento (`blender.refine`)**
   - Recalcula normales (`recalc_normals_outward`), activa suavizado compatible con Blender 4.1+/5.x (`ensure_smooth_shading`, nunca `use_auto_smooth`), añade biseles multi-segmento / `WEIGHTED_NORMAL` o `SUBSURF` adaptativo y despliega `auto_smart_uv()`.
4. **Lookdev PBR + Estudio (`blender.lookdev`)**
   - Usa únicamente presets procedurales de `pbr_shaders.py` (`anodized_aluminum`, `brushed_metal`, `brass_gold`, `matte_ceramic`, `glossy_ceramic`, `satin_plastic`, `rubber_grip`, `warm_wood`, `fabric_weave`, `slate_stone`, `frosted_glass`, `google_iridescent`, `emissive_warm`).
   - Busca sockets de `Principled BSDF` **por nombre**, nunca por índice numérico.
   - Ilumina con `studio_rig.py` (Key/Fill/Rim `AREA` + ciclorama + cámara `auto_frame_camera`).
5. **Auditoría + Preview (`blender.auditQuality` + `blender.preview`)**
   - Si `auditQuality().score < 80` o `passed === false`, corrige las causas reportadas (`boxy_primitive_detected`, `flat_material_detected`, `non_manifold_edges`, `floating_above_ground`) antes de entregar.
   - Exporta `.blend` + `.glb`/`.fbx` y contact sheet 2×2 ligero en `BLENDER_EEVEE` (respetando el presupuesto de ~9.7 GB RAM utilizables).

## Librería Reutilizable (`studio/scripts/blender_pro/`)

- `bmesh_toolkit.py` — Constructores paramétricos, bevels, subsurf, booleanos limpios, Smart UV y grounding `Z=0`.
- `pbr_shaders.py` — Materiales PBR procedurales ricos (Noise/AO/Bump/MapRange/ColorRamp).
- `studio_rig.py` — Iluminación de 3 puntos, ciclorama, cámara y contact sheet 2×2.
- `quality_gate.py` — Auditor automático `0..100` con detección de primitivas cuadradas y materiales planos.
