/**
 * ZULVAKO v9.9.0 — 5-STAGE BLENDER HD PIPELINE
 * Orchestrates: plan -> blockout -> refine -> lookdev -> auditQuality (+ auto-repair + preview/export)
 * backed by studio/scripts/blender_pro/ (Blender 5.x safe).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateSafePath } from "../../host/src/security/guards.mjs";
import { runBlenderJsonJob, blenderExport, blenderPreview } from "./blender-pro.mjs";
import { blenderReferencePlan, blenderImageRelief, isImageReference } from "./blender-reference.mjs";
export { blenderReferencePlan };
import { blenderReferenceCompare, blenderReferenceSculpt } from "./blender-model-workflow.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUS_ROOT = path.resolve(__dirname, "..", "..");
const BLENDER_PRO_PARENT = path.join(PLUS_ROOT, "studio", "scripts");

function backupOutput(file, ctx = {}) {
  if (ctx.skipBackup || !fs.existsSync(file)) return null;
  const dir = path.join(path.dirname(file), ".zulvako_blend_backups");
  fs.mkdirSync(dir, { recursive: true });
  const backup = path.join(dir, `${path.basename(file, ".blend")}_${crypto.randomUUID()}.blend`);
  fs.copyFileSync(file, backup);
  return backup;
}

function makeTmp(prefix, ext) {
  return path.join(os.tmpdir(), `zulvako_hd_${prefix}_${crypto.randomBytes(4).toString("hex")}${ext}`);
}

const PY_HEADER = `
import sys
_BP_DIR = ${JSON.stringify(BLENDER_PRO_PARENT)}
if _BP_DIR not in sys.path:
    sys.path.insert(0, _BP_DIR)
from blender_pro import bmesh_toolkit as bmt, pbr_shaders as pbr, studio_rig as srig, quality_gate as qgate
`;

const PRESET_SPECS = {
  desk_lamp: {
    name: "ModernDeskLamp",
    dimensions_m: [0.24, 0.24, 0.56],
    parts: [
      { id: "base", kind: "lathe", profile_rz: [[0.0, 0.0], [0.115, 0.0], [0.115, 0.012], [0.105, 0.028], [0.045, 0.036], [0.022, 0.045], [0.0, 0.045]], segments: 40, material: "anodized_aluminum", role: "primary" },
      { id: "base_pad", kind: "lathe", profile_rz: [[0.0, 0.0], [0.108, 0.0], [0.108, 0.004], [0.0, 0.004]], segments: 32, material: "rubber_grip", role: "tertiary" },
      { id: "stem_arm", kind: "curve_tube", points: [[0.0, 0.0, 0.04], [0.0, 0.03, 0.24], [0.0, -0.02, 0.42], [0.0, -0.14, 0.50]], bevel_depth: 0.012, bevel_res: 10, resolution: 20, material: "brass_gold", role: "primary" },
      { id: "joint_collar", kind: "lathe", profile_rz: [[0.0, 0.038], [0.028, 0.038], [0.028, 0.068], [0.022, 0.075], [0.0, 0.075]], segments: 32, material: "brushed_metal", role: "secondary" },
      { id: "shade_outer", kind: "lathe", profile_rz: [[0.028, 0.0], [0.048, 0.018], [0.095, 0.075], [0.112, 0.135], [0.105, 0.145], [0.096, 0.140], [0.082, 0.082], [0.042, 0.028], [0.022, 0.010], [0.028, 0.0]], segments: 40, location: [0.0, -0.15, 0.51], rotation_deg: [18, 0, 0], material: "matte_ceramic", role: "primary" },
      { id: "bulb_diffuser", kind: "lathe", profile_rz: [[0.0, 0.0], [0.032, 0.010], [0.042, 0.036], [0.028, 0.062], [0.0, 0.068]], segments: 24, location: [0.0, -0.145, 0.44], rotation_deg: [18, 0, 0], material: "emissive_warm", role: "secondary" },
      { id: "power_switch", kind: "beveled_box", size: [0.026, 0.018, 0.008], location: [0.0, -0.072, 0.032], bevel_width: 0.003, segments: 3, material: "brass_gold", role: "tertiary" },
      { id: "base_bolts", kind: "radial_bolts", count: 6, radius: 0.092, z: 0.024, bolt_r: 0.0045, bolt_h: 0.0035, material: "brushed_metal", role: "tertiary" },
    ],
    lighting: "studio",
  },
  trophy: {
    name: "GeometricTrophy",
    dimensions_m: [0.18, 0.18, 0.42],
    parts: [
      { id: "plinth", kind: "panel_box", size: [0.16, 0.16, 0.06], location: [0.0, 0.0, 0.03], bevel_width: 0.010, segments: 4, inset_thickness: 0.012, recess_depth: 0.004, material: "slate_stone", role: "primary" },
      { id: "plaque", kind: "beveled_box", size: [0.096, 0.008, 0.028], location: [0.0, -0.081, 0.03], bevel_width: 0.002, segments: 3, material: "brass_gold", role: "tertiary" },
      { id: "collar", kind: "lathe", profile_rz: [[0.0, 0.06], [0.055, 0.06], [0.055, 0.085], [0.036, 0.10], [0.0, 0.10]], segments: 36, material: "anodized_aluminum", role: "secondary" },
      { id: "cup", kind: "lathe", profile_rz: [[0.0, 0.10], [0.024, 0.10], [0.018, 0.18], [0.038, 0.23], [0.078, 0.30], [0.088, 0.38], [0.082, 0.39], [0.074, 0.38], [0.064, 0.30], [0.028, 0.23], [0.0, 0.21], [0.0, 0.10]], segments: 40, material: "brass_gold", role: "primary" },
      { id: "handle_l", kind: "curve_tube", points: [[-0.07, 0.0, 0.36], [-0.125, 0.0, 0.34], [-0.115, 0.0, 0.26], [-0.045, 0.0, 0.24]], bevel_depth: 0.008, bevel_res: 8, resolution: 16, material: "brass_gold", role: "secondary" },
      { id: "handle_r", kind: "curve_tube", points: [[0.07, 0.0, 0.36], [0.125, 0.0, 0.34], [0.115, 0.0, 0.26], [0.045, 0.0, 0.24]], bevel_depth: 0.008, bevel_res: 8, resolution: 16, material: "brass_gold", role: "secondary" },
      { id: "collar_bolts", kind: "radial_bolts", count: 8, radius: 0.062, z: 0.06, bolt_r: 0.004, bolt_h: 0.003, material: "brass_gold", role: "tertiary" },
    ],
    lighting: "dramatic",
  },
  clay_water_filter: {
    name: "BrazilianClayWaterFilter",
    dimensions_m: [0.28, 0.30, 0.56],
    parts: [
      { id: "base_ring", kind: "lathe", profile_rz: [[0.0, 0.0], [0.122, 0.0], [0.126, 0.024], [0.116, 0.038], [0.0, 0.038]], segments: 44, material: "rubber_grip", role: "secondary" },
      { id: "lower_reservoir", kind: "lathe", profile_rz: [[0.0, 0.035], [0.116, 0.035], [0.128, 0.14], [0.128, 0.25], [0.120, 0.268], [0.0, 0.268]], segments: 48, material: "terracotta_clay", role: "primary" },
      { id: "mid_collar", kind: "lathe", profile_rz: [[0.0, 0.262], [0.133, 0.262], [0.135, 0.282], [0.126, 0.292], [0.0, 0.292]], segments: 48, material: "terracotta_clay", role: "secondary" },
      { id: "upper_chamber", kind: "lathe", profile_rz: [[0.0, 0.288], [0.125, 0.288], [0.128, 0.40], [0.122, 0.485], [0.112, 0.50], [0.0, 0.50]], segments: 48, material: "terracotta_clay", role: "primary" },
      { id: "ceramic_lid", kind: "lathe", profile_rz: [[0.0, 0.496], [0.126, 0.496], [0.128, 0.512], [0.095, 0.530], [0.026, 0.538], [0.0, 0.538]], segments: 44, material: "terracotta_clay", role: "primary" },
      { id: "lid_knob", kind: "lathe", profile_rz: [[0.0, 0.536], [0.018, 0.536], [0.024, 0.554], [0.018, 0.566], [0.0, 0.566]], segments: 32, material: "glossy_ceramic", role: "tertiary" },
      { id: "spigot_body", kind: "curve_tube", points: [[0.0, -0.118, 0.115], [0.0, -0.158, 0.115], [0.0, -0.172, 0.092]], bevel_depth: 0.011, bevel_res: 8, resolution: 14, material: "brushed_metal", role: "secondary" },
      { id: "spigot_lever", kind: "beveled_box", size: [0.014, 0.042, 0.010], location: [0.0, -0.154, 0.134], bevel_width: 0.003, segments: 3, material: "anodized_aluminum", role: "tertiary" },
    ],
    lighting: "studio",
  },
  architectural_lantern: {
    name: "ArchitecturalStudioLantern",
    dimensions_m: [0.30, 0.30, 0.62],
    parts: [
      { id: "plinth_base", kind: "panel_box", size: [0.26, 0.26, 0.055], location: [0.0, 0.0, 0.0275], bevel_width: 0.010, segments: 4, inset_thickness: 0.022, recess_depth: 0.006, material: "slate_stone", role: "primary" },
      { id: "lower_housing", kind: "panel_box", size: [0.19, 0.19, 0.09], location: [0.0, 0.0, 0.098], bevel_width: 0.009, segments: 3, inset_thickness: 0.018, recess_depth: 0.005, material: "anodized_aluminum", role: "secondary" },
      { id: "vent_front", kind: "vent_grille", slot_size: [0.11, 0.012, 0.007], count: 4, spacing: 0.014, location: [0.0, -0.096, 0.098], material: "brushed_metal", role: "tertiary" },
      { id: "glass_core", kind: "lathe", profile_rz: [[0.0, 0.14], [0.076, 0.14], [0.084, 0.28], [0.078, 0.43], [0.0, 0.43]], segments: 40, material: "frosted_glass", role: "primary" },
      { id: "warm_filament", kind: "lathe", profile_rz: [[0.0, 0.19], [0.026, 0.20], [0.032, 0.29], [0.022, 0.37], [0.0, 0.38]], segments: 28, material: "emissive_warm", role: "secondary" },
      { id: "corner_rib_ne", kind: "curve_tube", points: [[0.082, 0.082, 0.135], [0.092, 0.092, 0.285], [0.078, 0.078, 0.44]], bevel_depth: 0.008, bevel_res: 8, resolution: 14, material: "brass_gold", role: "secondary" },
      { id: "corner_rib_nw", kind: "curve_tube", points: [[-0.082, 0.082, 0.135], [-0.092, 0.092, 0.285], [-0.078, 0.078, 0.44]], bevel_depth: 0.008, bevel_res: 8, resolution: 14, material: "brass_gold", role: "secondary" },
      { id: "corner_rib_se", kind: "curve_tube", points: [[0.082, -0.082, 0.135], [0.092, -0.092, 0.285], [0.078, -0.078, 0.44]], bevel_depth: 0.008, bevel_res: 8, resolution: 14, material: "brass_gold", role: "secondary" },
      { id: "corner_rib_sw", kind: "curve_tube", points: [[-0.082, -0.082, 0.135], [-0.092, -0.092, 0.285], [-0.078, -0.078, 0.44]], bevel_depth: 0.008, bevel_res: 8, resolution: 14, material: "brass_gold", role: "secondary" },
      { id: "canopy_cap", kind: "lathe", profile_rz: [[0.0, 0.43], [0.138, 0.43], [0.145, 0.448], [0.088, 0.505], [0.032, 0.545], [0.0, 0.555]], segments: 44, material: "anodized_aluminum", role: "primary" },
      { id: "top_ring", kind: "curve_tube", points: [[0.028, 0.0, 0.58], [0.0, 0.0, 0.608], [-0.028, 0.0, 0.58], [0.0, 0.0, 0.552]], bevel_depth: 0.007, bevel_res: 8, resolution: 16, closed: true, material: "brass_gold", role: "tertiary" },
      { id: "deck_bolts", kind: "radial_bolts", count: 8, radius: 0.084, z: 0.143, bolt_r: 0.0045, bolt_h: 0.0035, material: "brass_gold", role: "tertiary" },
    ],
    lighting: "dramatic",
  },
  sports_car: {
    name: "StudioSportsCar",
    dimensions_m: [1.96, 4.46, 1.32],
    parts: [
      { id: "body_shell", kind: "car_chassis", length: 4.4, width: 1.88, height: 1.18, location: [0.0, 0.0, 0.24], subsurf_levels: 2, material: "car_paint_red", role: "primary" },
      { id: "cabin_glass", kind: "organic_subsurf", size: [1.46, 1.65, 0.42], location: [0.0, 0.18, 1.10], subsurf_levels: 2, taper_factor: -0.18, material: "clear_glass", role: "primary" },
      { id: "wheel_fl", kind: "wheel_assembly", outer_radius: 0.34, width: 0.24, rim_radius: 0.22, spokes: 5, location: [-0.88, -1.34, 0.34], material: "tire_rubber", role: "primary" },
      { id: "wheel_fr", kind: "wheel_assembly", outer_radius: 0.34, width: 0.24, rim_radius: 0.22, spokes: 5, location: [0.88, -1.34, 0.34], material: "tire_rubber", role: "primary" },
      { id: "wheel_rl", kind: "wheel_assembly", outer_radius: 0.35, width: 0.27, rim_radius: 0.23, spokes: 5, location: [-0.90, 1.32, 0.35], material: "tire_rubber", role: "primary" },
      { id: "wheel_rr", kind: "wheel_assembly", outer_radius: 0.35, width: 0.27, rim_radius: 0.23, spokes: 5, location: [0.90, 1.32, 0.35], material: "tire_rubber", role: "primary" },
      { id: "front_splitter", kind: "beveled_box", size: [1.74, 0.34, 0.06], location: [0.0, -2.06, 0.24], bevel_width: 0.015, segments: 3, material: "anodized_aluminum", role: "secondary" },
      { id: "rear_spoiler", kind: "beveled_box", size: [1.66, 0.28, 0.05], location: [0.0, 2.02, 1.12], bevel_width: 0.012, segments: 3, material: "anodized_aluminum", role: "secondary" },
      { id: "spoiler_strut_l", kind: "beveled_box", size: [0.05, 0.14, 0.28], location: [-0.46, 2.02, 0.98], bevel_width: 0.01, segments: 2, material: "anodized_aluminum", role: "tertiary" },
      { id: "spoiler_strut_r", kind: "beveled_box", size: [0.05, 0.14, 0.28], location: [0.46, 2.02, 0.98], bevel_width: 0.01, segments: 2, material: "anodized_aluminum", role: "tertiary" },
      { id: "headlight_l", kind: "beveled_box", size: [0.34, 0.18, 0.09], location: [-0.62, -2.08, 0.62], bevel_width: 0.02, segments: 3, material: "emissive_warm", role: "tertiary" },
      { id: "headlight_r", kind: "beveled_box", size: [0.34, 0.18, 0.09], location: [0.62, -2.08, 0.62], bevel_width: 0.02, segments: 3, material: "emissive_warm", role: "tertiary" },
      { id: "taillight_bar", kind: "beveled_box", size: [1.46, 0.08, 0.07], location: [0.0, 2.16, 0.72], bevel_width: 0.015, segments: 3, material: "taillight_emissive", role: "tertiary" },
      { id: "mirror_l", kind: "beveled_box", size: [0.22, 0.14, 0.09], location: [-0.94, -0.58, 0.96], bevel_width: 0.02, segments: 3, material: "car_paint_red", role: "tertiary" },
      { id: "mirror_r", kind: "beveled_box", size: [0.22, 0.14, 0.09], location: [0.94, -0.58, 0.96], bevel_width: 0.02, segments: 3, material: "car_paint_red", role: "tertiary" },
      { id: "exhaust_l", kind: "curve_tube", points: [[-0.42, 1.98, 0.28], [-0.42, 2.24, 0.28]], bevel_depth: 0.055, bevel_res: 10, resolution: 12, material: "chrome_polished", role: "tertiary" },
      { id: "exhaust_r", kind: "curve_tube", points: [[0.42, 1.98, 0.28], [0.42, 2.24, 0.28]], bevel_depth: 0.055, bevel_res: 10, resolution: 12, material: "chrome_polished", role: "tertiary" },
    ],
    lighting: "automotive",
  },
  metro_interior: {
    name: "RetroMetroCarriage1980s",
    dimensions_m: [2.75, 9.0, 2.45],
    parts: [
      { id: "carriage_shell", kind: "arch_room", width: 2.75, length: 9.0, height: 2.45, wall_thickness: 0.12, location: [0.0, 0.0, 0.0], open_front: true, material: "enamel_ivory_wall", role: "primary" },
      { id: "floor_runner", kind: "beveled_box", size: [2.46, 8.7, 0.03], location: [0.0, 0.0, 0.13], bevel_width: 0.005, segments: 2, material: "linoleum_floor", role: "primary" },
      { id: "seat_bank_l", kind: "panel_box", size: [0.56, 3.6, 0.44], location: [-1.02, -0.4, 0.36], bevel_width: 0.035, segments: 3, inset_thickness: 0.05, recess_depth: 0.015, material: "vinyl_upholstery", role: "secondary" },
      { id: "seat_back_l", kind: "panel_box", size: [0.12, 3.6, 0.56], location: [-1.24, -0.4, 0.84], bevel_width: 0.025, segments: 3, inset_thickness: 0.04, recess_depth: 0.012, material: "vinyl_upholstery", role: "secondary" },
      { id: "seat_bank_r", kind: "panel_box", size: [0.56, 3.6, 0.44], location: [1.02, -0.4, 0.36], bevel_width: 0.035, segments: 3, inset_thickness: 0.05, recess_depth: 0.015, material: "vinyl_upholstery", role: "secondary" },
      { id: "seat_back_r", kind: "panel_box", size: [0.12, 3.6, 0.56], location: [1.24, -0.4, 0.84], bevel_width: 0.025, segments: 3, inset_thickness: 0.04, recess_depth: 0.012, material: "vinyl_upholstery", role: "secondary" },
      { id: "handrail_top_l", kind: "curve_tube", points: [[-0.56, -4.0, 1.98], [-0.56, 4.0, 1.98]], bevel_depth: 0.022, bevel_res: 10, resolution: 14, material: "chrome_polished", role: "secondary" },
      { id: "handrail_top_r", kind: "curve_tube", points: [[0.56, -4.0, 1.98], [0.56, 4.0, 1.98]], bevel_depth: 0.022, bevel_res: 10, resolution: 14, material: "chrome_polished", role: "secondary" },
      { id: "stanchion_l1", kind: "curve_tube", points: [[-0.56, -2.0, 0.14], [-0.56, -2.0, 2.34]], bevel_depth: 0.022, bevel_res: 10, resolution: 10, material: "chrome_polished", role: "tertiary" },
      { id: "stanchion_r1", kind: "curve_tube", points: [[0.56, -2.0, 0.14], [0.56, -2.0, 2.34]], bevel_depth: 0.022, bevel_res: 10, resolution: 10, material: "chrome_polished", role: "tertiary" },
      { id: "stanchion_l2", kind: "curve_tube", points: [[-0.56, 1.4, 0.14], [-0.56, 1.4, 2.34]], bevel_depth: 0.022, bevel_res: 10, resolution: 10, material: "chrome_polished", role: "tertiary" },
      { id: "stanchion_r2", kind: "curve_tube", points: [[0.56, 1.4, 0.14], [0.56, 1.4, 2.34]], bevel_depth: 0.022, bevel_res: 10, resolution: 10, material: "chrome_polished", role: "tertiary" },
      { id: "light_bar_l", kind: "beveled_box", size: [0.16, 7.6, 0.06], location: [-0.46, 0.0, 2.30], bevel_width: 0.012, segments: 2, material: "fluorescent_tube", role: "secondary" },
      { id: "light_bar_r", kind: "beveled_box", size: [0.16, 7.6, 0.06], location: [0.46, 0.0, 2.30], bevel_width: 0.012, segments: 2, material: "fluorescent_tube", role: "secondary" },
      { id: "vent_grille_ceiling", kind: "vent_grille", slot_size: [0.42, 1.4, 0.03], count: 4, spacing: 0.06, location: [0.0, 0.0, 2.30], material: "brushed_metal", role: "tertiary" },
    ],
    lighting: "interior_cinematic",
  },
  modern_building: {
    name: "ModernUrbanBuilding",
    dimensions_m: [10.7, 8.7, 10.6],
    parts: [
      { id: "facade_core", kind: "building_facade", width: 10.0, depth: 8.0, floors: 3, floor_height: 3.2, bays: 4, location: [0.0, 0.0, 0.0], material: "concrete_architectural", role: "primary" },
      { id: "glass_strip_f1", kind: "beveled_box", size: [8.8, 0.12, 1.8], location: [0.0, -4.04, 1.8], bevel_width: 0.02, segments: 2, material: "clear_glass", role: "secondary" },
      { id: "glass_strip_f2", kind: "beveled_box", size: [8.8, 0.12, 1.7], location: [0.0, -4.04, 4.9], bevel_width: 0.02, segments: 2, material: "clear_glass", role: "secondary" },
      { id: "glass_strip_f3", kind: "beveled_box", size: [8.8, 0.12, 1.7], location: [0.0, -4.04, 8.1], bevel_width: 0.02, segments: 2, material: "clear_glass", role: "secondary" },
      { id: "entrance_canopy", kind: "panel_box", size: [3.2, 1.8, 0.22], location: [0.0, -4.9, 3.05], bevel_width: 0.03, segments: 3, inset_thickness: 0.08, recess_depth: 0.02, material: "anodized_aluminum", role: "secondary" },
      { id: "entry_stairs", kind: "staircase", steps: 4, width: 2.8, rise: 0.18, run: 0.34, location: [0.0, -5.2, 0.0], material: "slate_stone", role: "secondary" },
      { id: "roof_hvac", kind: "panel_box", size: [2.4, 1.8, 1.1], location: [1.8, 0.8, 10.15], bevel_width: 0.04, segments: 3, inset_thickness: 0.08, recess_depth: 0.03, material: "brushed_metal", role: "tertiary" },
      { id: "hvac_vent", kind: "vent_grille", slot_size: [1.4, 0.08, 0.06], count: 5, spacing: 0.14, location: [1.8, -0.12, 10.15], material: "anodized_aluminum", role: "tertiary" },
    ],
    lighting: "exterior_daylight",
  },
  stylized_character: {
    name: "StylizedGameCharacter",
    dimensions_m: [0.96, 0.42, 1.62],
    parts: [
      { id: "head_sculpt", kind: "character_head", radius: 0.20, elongate_z: 1.02, jaw_taper: 0.88, location: [0.0, 0.0, 1.32], material: "stylized_blue", role: "primary" },
      { id: "eye_l", kind: "organic_subsurf", size: [0.09, 0.06, 0.12], location: [-0.07, -0.17, 1.34], subsurf_levels: 2, material: "glossy_ceramic", role: "secondary" },
      { id: "eye_r", kind: "organic_subsurf", size: [0.09, 0.06, 0.12], location: [0.07, -0.17, 1.34], subsurf_levels: 2, material: "glossy_ceramic", role: "secondary" },
      { id: "torso", kind: "organic_subsurf", size: [0.36, 0.26, 0.46], location: [0.0, 0.0, 0.90], subsurf_levels: 2, taper_factor: 0.18, material: "stylized_blue", role: "primary" },
      { id: "chest_plate", kind: "organic_subsurf", size: [0.26, 0.14, 0.30], location: [0.0, -0.09, 0.92], subsurf_levels: 2, material: "skin_sss", role: "secondary" },
      { id: "arm_l", kind: "articulated_limb", length: 0.42, radius_top: 0.055, radius_bottom: 0.044, location: [-0.28, 0.0, 0.94], rotation_deg: [0, 32, 0], material: "stylized_blue", role: "secondary" },
      { id: "arm_r", kind: "articulated_limb", length: 0.42, radius_top: 0.055, radius_bottom: 0.044, location: [0.28, 0.0, 0.94], rotation_deg: [0, -32, 0], material: "stylized_blue", role: "secondary" },
      { id: "glove_l", kind: "organic_subsurf", size: [0.14, 0.13, 0.15], location: [-0.41, 0.0, 0.72], subsurf_levels: 2, material: "matte_ceramic", role: "tertiary" },
      { id: "glove_r", kind: "organic_subsurf", size: [0.14, 0.13, 0.15], location: [0.41, 0.0, 0.72], subsurf_levels: 2, material: "matte_ceramic", role: "tertiary" },
      { id: "leg_l", kind: "articulated_limb", length: 0.52, radius_top: 0.068, radius_bottom: 0.048, location: [-0.11, 0.0, 0.42], material: "stylized_blue", role: "primary" },
      { id: "leg_r", kind: "articulated_limb", length: 0.52, radius_top: 0.068, radius_bottom: 0.048, location: [0.11, 0.0, 0.42], material: "stylized_blue", role: "primary" },
      { id: "shoe_l", kind: "beveled_box", size: [0.16, 0.30, 0.13], location: [-0.11, -0.05, 0.07], bevel_width: 0.032, segments: 3, material: "car_paint_red", role: "secondary" },
      { id: "shoe_r", kind: "beveled_box", size: [0.16, 0.30, 0.13], location: [0.11, -0.05, 0.07], bevel_width: 0.032, segments: 3, material: "car_paint_red", role: "secondary" },
    ],
    lighting: "studio",
  },
  city_block: {
    name: "UrbanCityBlock",
    dimensions_m: [34.0, 34.0, 22.0],
    parts: [
      { id: "city_block_main", kind: "city_block", block_size_m: 28.0, road_width_m: 6.0, building_count: 4, floors_range: [3, 7], seed: 42, material: "concrete_architectural", role: "primary" },
    ],
    lighting: "studio",
  },
};

export function blenderPlan(brief = "", opts = {}) {
  const text = String(typeof brief === "string" ? brief : brief?.brief || brief?.name || "modern desk lamp").trim();
  const low = text.toLowerCase();
  const presetKey =
    opts.preset ||
    (PRESET_SPECS[low]
      ? low
      : /\b(city|ciudad|manzana|urban|urbano|street|calle|neighborhood|colonia)\b/.test(low)
      ? "city_block"
      : /\b(metro|subway|train|tren|vagon|carriage|corridor|pasillo)\b/.test(low)
      ? "metro_interior"
      : /\b(car|cars|carro|carros|auto|autos|vehicle|vehiculo|supercar|coche|sedan|suv|truck)\b/.test(low)
      ? "sports_car"
      : /\b(building|edificio|house|casa|construccion|construction|facade|fachada)\b/.test(low)
      ? "modern_building"
      : /\b(character|personaje|sonic|avatar|hero|human|humano)\b/.test(low)
      ? "stylized_character"
      : low.includes("filtro") || low.includes("barro") || low.includes("clay") || low.includes("filter")
      ? "clay_water_filter"
      : low.includes("farol") || low.includes("linterna") || low.includes("lantern") || low.includes("arquitect")
      ? "architectural_lantern"
      : low.includes("trofeo") || low.includes("trophy") || low.includes("copa")
      ? "trophy"
      : /\b(desk[ _-]?lamp|lampara|lámpara|lamp)\b/.test(low) ? "desk_lamp" : null);
  const preset = PRESET_SPECS[presetKey];
  if (!preset) return { ok: false, code: "SPEC_REQUIRED", brief: text, recommended_route: "model_edit", next_step: "Consulta blender.modelOps y construye una versión base con operaciones editables.", available_presets: Object.keys(PRESET_SPECS) };

  const exactPreset = Boolean(PRESET_SPECS[low]) || low === "modern desk lamp" || (!low && Boolean(opts.preset));
  const recommendedRoute = exactPreset ? "preset" : "model_edit";

  return {
    ok: true,
    stage: "plan",
    brief: text,
    preset: presetKey,
    recommended_route: recommendedRoute,
    requires_custom_spec: !exactPreset,
    preset_is_approximation: true,
    route_rationale:
      exactPreset
        ? "El preset es una base editable. Revisa sus proporciones y crea versiones con blender.modelEdit."
        : "El preset es orientativo. Usa blender.modelOps y modelEdit para construir la forma solicitada por etapas. Con referencias, revisa las vistas y usa referenceCompare.",
    workflow_rules: [
      "Units: metres, origin at base centre (Z=0), forward is -Y.",
      "Numbers before geometry: lock parts.json (cm dimensions, attach_to parent, material, triangle budget) before vertices.",
      "One part per script/step when complex; freeze working steps as standalone .py scripts.",
      "Measure, don't eyeball: run BlenderHD.measure_assembly to verify 0 mm parent-child gaps, bounding box cm, and triangle budget.",
      "Guarda versiones independientes con modelEdit. Revisa cada preview y corrige los defectos observados. Conserva el original.",
    ],
    blueprint: {
      name: opts.name || preset.name,
      target_dimensions_m: preset.dimensions_m,
      target_dimensions_cm: preset.dimensions_m.map((d) => Math.round(d * 1000) / 10),
      triangle_budget: opts.triangle_budget ? Number(opts.triangle_budget) : null,
      hierarchy: {
        primary: preset.parts.filter((p) => p.role === "primary").map((p) => p.id),
        secondary: preset.parts.filter((p) => p.role === "secondary").map((p) => p.id),
        tertiary: preset.parts.filter((p) => p.role === "tertiary").map((p) => p.id),
      },
      topology_strategy: [
        "Revolved lathe profiles via bmesh.ops.spin + remove_doubles for cylindrical/organic forms",
        "NURBS/Bezier curve tubes converted to clean quads/tris for arms, cables, and handles",
        "Multi-segment beveled boxes (never raw 8-vertex cubes) with clamp_overlap + WeightedNormal",
        "Exact world-space grounding at Z=0.0m and Smart UV Project",
      ],
      pbr_palette: [...new Set(preset.parts.map((p) => p.material))],
      lighting: opts.lighting || preset.lighting,
      quality_checklist: [
        "score >= 85",
        "min_parts >= 3 (primary + secondary + tertiary detail)",
        "boxy_objects === 0",
        "non_manifold === 0",
        "pbr_materials > 0 (with pointiness edge wear & micro-roughness)",
        "grounded_z === true",
        "parent_child_gap_mm <= 2.0",
      ],
      parts: preset.parts,
    },
  };
}

export async function blenderBlockout(spec = {}, opts = {}, ctx = {}) {
  const bp = spec.blueprint || spec;
  const parts = Array.isArray(bp.parts) ? bp.parts : [];
  if (!parts.length) return { ok: false, code: "PARTS_REQUIRED", error: "Se requiere una lista parts no vacía." };
  const kinds = new Set(["lathe", "curve_tube", "panel_box", "loft", "vent_grille", "radial_bolts", "organic_subsurf", "wheel_assembly", "car_chassis", "arch_room", "building_facade", "staircase", "articulated_limb", "character_head", "organic_sweep", "superellipsoid", "city_block", "vehicle_assembly", "beveled_box"]);
  const ids = new Set();
  for (const p of parts) {
    if (!p || typeof p.id !== "string" || !p.id.trim() || ids.has(p.id) || !kinds.has(p.kind)) return { ok: false, code: "INVALID_PART", error: "Cada parte necesita id único y kind reconocido.", part: p?.id };
    if (p.kind === "lathe" && (!Array.isArray(p.profile_rz) || p.profile_rz.length < 2)) return { ok: false, code: "INVALID_PART", error: `Falta profile_rz en ${p.id}` };
    if (p.kind === "curve_tube" && (!Array.isArray(p.points) || p.points.length < 2)) return { ok: false, code: "INVALID_PART", error: `Faltan points en ${p.id}` };
    if (p.kind === "loft" && !Array.isArray(p.profiles_xyz)) return { ok: false, code: "INVALID_PART", error: `Faltan profiles_xyz en ${p.id}` };
    if (p.kind === "organic_sweep" && (!Array.isArray(p.points) || p.points.length < 2 || !Array.isArray(p.radii) || p.radii.length !== p.points.length)) return { ok: false, code: "INVALID_PART", error: `organic_sweep requiere points y radii de igual longitud: ${p.id}` };
    if (p.kind === "superellipsoid" && (!Array.isArray(p.size) || p.size.length !== 3 || p.size.some(v => !Number.isFinite(v) || v <= 0))) return { ok: false, code: "INVALID_PART", error: `size debe tener tres medidas positivas: ${p.id}` };
    ids.add(p.id);
  }
  const outPath = opts.output_path || spec.output_path
    ? validateSafePath(String(opts.output_path || spec.output_path))
    : makeTmp("blockout", ".blend");
  const previewPath = opts.render_preview
    ? (opts.preview_path ? validateSafePath(String(opts.preview_path)) : makeTmp("blockout_prev", ".jpg"))
    : null;

  const pyBody = `
import math
${PY_HEADER}
from blender_pro import organic_shapes as organic
_clear_scene()
parts = PAYLOAD['parts']
out_path = PAYLOAD['out_path']
os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
created = []
for p in parts:
    start_count = len(created)
    kind = str(p.get('kind', 'beveled_box')).lower()
    name = str(p.get('id') or p.get('name') or 'Part')
    loc = tuple(p.get('location') or [0.0, 0.0, 0.0])
    rot = tuple(math.radians(float(a)) for a in (p.get('rotation_deg') or [0.0, 0.0, 0.0]))
    if kind == 'lathe':
        obj = bmt.build_lathe_profile(name, p['profile_rz'], segments=int(p.get('segments', 36)), location=loc)
    elif kind == 'curve_tube':
        obj = bmt.build_curve_tube(name, p['points'], bevel_depth=float(p.get('bevel_depth', 0.015)), bevel_res=int(p.get('bevel_res', 8)), resolution=int(p.get('resolution', 16)), closed=bool(p.get('closed', False)))
        obj.location = loc
    elif kind == 'panel_box':
        sz = tuple(p.get('size') or [0.2, 0.2, 0.1])
        obj = bmt.build_panel_box(name, size=sz, location=loc, bevel_width=float(p.get('bevel_width', 0.012)), segments=int(p.get('segments', 3)), inset_thickness=float(p.get('inset_thickness', 0.02)), recess_depth=float(p.get('recess_depth', 0.006)), panel_axes=tuple(p.get('panel_axes') or ['Y', 'Z']))
    elif kind == 'loft':
        obj = bmt.build_loft_mesh(name, p['profiles_xyz'], closed_loop=bool(p.get('closed_loop', False)), cap_ends=bool(p.get('cap_ends', True)), subsurf_levels=int(p.get('subsurf_levels', 1)), location=loc)
    elif kind == 'vent_grille':
        obj = bmt.build_vent_grille(name, slot_size=tuple(p.get('slot_size') or [0.12, 0.015, 0.008]), count=int(p.get('count', 4)), spacing=float(p.get('spacing', 0.016)), location=loc)
    elif kind == 'radial_bolts':
        obj = bmt.build_radial_bolts(name, count=int(p.get('count', 6)), radius=float(p.get('radius', 0.08)), z=float(p.get('z', 0.02)), bolt_r=float(p.get('bolt_r', 0.005)), bolt_h=float(p.get('bolt_h', 0.004)), location=loc)
    elif kind == 'organic_sweep':
        obj = organic.organic_sweep(name, p['points'], p['radii'], location=loc, steps=int(p.get('steps', 32)), sides=int(p.get('sides', 24)), subdiv=int(p.get('subsurf_levels', 1)))
    elif kind == 'superellipsoid':
        obj = organic.superellipsoid(name, p['size'], location=loc, exponent=float(p.get('exponent', 1)), taper=float(p.get('taper', 0)), skew=float(p.get('skew', 0)), segments=int(p.get('segments', 48)), rings=int(p.get('rings', 24)), subdiv=int(p.get('subsurf_levels', 1)))
    elif kind == 'organic_subsurf':
        sz = tuple(p.get('size') or [0.24, 0.24, 0.32])
        obj = bmt.build_organic_subsurf(name, size=sz, location=loc, subsurf_levels=int(p.get('subsurf_levels', 2)), taper_factor=float(p.get('taper_factor', 0.0)), twist_angle_deg=float(p.get('twist_angle_deg', 0.0)), top_crease=float(p.get('top_crease', 0.0)), bottom_crease=float(p.get('bottom_crease', 0.35)))
    elif kind == 'wheel_assembly':
        obj = bmt.build_wheel_assembly(name, outer_radius=float(p.get('outer_radius', 0.33)), width=float(p.get('width', 0.24)), rim_radius=float(p.get('rim_radius', 0.21)), spokes=int(p.get('spokes', 5)), location=loc)
    elif kind == 'car_chassis':
        obj = bmt.build_car_chassis(name, length=float(p.get('length', 4.4)), width=float(p.get('width', 1.88)), height=float(p.get('height', 1.22)), location=loc, subsurf_levels=int(p.get('subsurf_levels', 2)))
    elif kind == 'arch_room':
        obj = bmt.build_arch_room(name, width=float(p.get('width', 3.2)), length=float(p.get('length', 8.0)), height=float(p.get('height', 2.6)), wall_thickness=float(p.get('wall_thickness', 0.14)), location=loc, open_front=bool(p.get('open_front', True)))
    elif kind == 'building_facade':
        obj = bmt.build_building_facade(name, width=float(p.get('width', 10.0)), depth=float(p.get('depth', 8.0)), floors=int(p.get('floors', 3)), floor_height=float(p.get('floor_height', 3.2)), bays=int(p.get('bays', 4)), location=loc)
    elif kind == 'staircase':
        obj = bmt.build_staircase(name, steps=int(p.get('steps', 8)), width=float(p.get('width', 1.4)), rise=float(p.get('rise', 0.18)), run=float(p.get('run', 0.28)), location=loc)
    elif kind == 'articulated_limb':
        obj = bmt.build_articulated_limb(name, length=float(p.get('length', 0.32)), radius_top=float(p.get('radius_top', 0.055)), radius_bottom=float(p.get('radius_bottom', 0.042)), location=loc)
    elif kind == 'character_head':
        obj = bmt.build_character_head(name, radius=float(p.get('radius', 0.145)), elongate_z=float(p.get('elongate_z', 1.08)), jaw_taper=float(p.get('jaw_taper', 0.82)), location=loc)
    elif kind == 'city_block':
        obj = bmt.build_city_block(name, block_size_m=float(p.get('block_size_m', 28.0)), road_width_m=float(p.get('road_width_m', 6.0)), building_count=int(p.get('building_count', 4)), floors_range=tuple(p.get('floors_range') or [3, 7]), seed=int(p.get('seed', 42)))
    elif kind == 'vehicle_assembly':
        obj = bmt.build_vehicle_assembly(name, length=float(p.get('length', 4.45)), width=float(p.get('width', 1.92)), height=float(p.get('height', 1.28)), wheel_radius=float(p.get('wheel_radius', 0.35)))
    elif kind == 'beveled_box':
        sz = tuple(p.get('size') or [0.2, 0.2, 0.1])
        obj = bmt.build_beveled_box(name, size=sz, location=loc, bevel_width=float(p.get('bevel_width', 0.015)), segments=int(p.get('segments', 3)))
    if isinstance(obj, list):
        created.extend(obj)
    else:
        obj.rotation_euler = rot
        created.append(obj)
    for item in created[start_count:]:
        item['zulvako_part_id'] = name
if PAYLOAD.get('ground', True):
    bmt.ground_objects_to_z(created, 0.0)
bmt.organize_into_collection(str(PAYLOAD.get('collection_name') or 'ZulvakoHDAsset'), created)
if PAYLOAD.get('reference_path'):
    ref_col = bpy.data.collections.new('Reference')
    bpy.context.scene.collection.children.link(ref_col)
    ref_img = bpy.data.images.load(PAYLOAD['reference_path'], check_existing=True)
    ref_img.pack()
    ref_obj = bpy.data.objects.new('Reference | front image', None)
    ref_col.objects.link(ref_obj)
    ref_obj.empty_display_type = 'IMAGE'
    ref_obj.data = ref_img
    ref_obj.rotation_euler.x = math.pi / 2
    mn, mx = bmt.world_bbox(created)
    ref_obj.empty_display_size = max(mx.x-mn.x, mx.z-mn.z)
    ref_obj.location = ((mn.x+mx.x)/2, mn.y, (mn.z+mx.z)/2)
    ref_obj.hide_render = True
    ref_obj.hide_set(True)
bpy.ops.wm.save_as_mainfile(filepath=out_path)
prev_info = None
if PAYLOAD.get('preview_path'):
    prev_info = srig.render_contact_sheet_2x2(created, PAYLOAD['preview_path'], tile_w=240, tile_h=240, use_workbench=True, samples=2)
_write_result({'ok': True, 'stage': 'blockout', 'output_path': out_path, 'objects': [o.name for o in created], 'preview': prev_info})
`;
  const refInput = opts.reference_path || bp.reference_path;
  const referencePath = refInput && isImageReference(refInput) ? validateSafePath(String(refInput)) : null;
  if (referencePath && !fs.existsSync(referencePath)) return { ok: false, code: "FILE_NOT_FOUND", error: `Referencia no encontrada: ${referencePath}` };
  backupOutput(outPath, ctx);
  return runBlenderJsonJob(pyBody, { parts, out_path: outPath, preview_path: previewPath, reference_path: referencePath, ground: opts.ground ?? bp.ground ?? true }, { timeoutMs: 90_000, signal: ctx?.signal });
}

export async function blenderRefine(modelPath, ops = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const outPath = ops.output_path ? validateSafePath(String(ops.output_path)) : safeIn;
  backupOutput(outPath, ctx);
  const bevelWidth = Number(ops.bevel_width ?? 0.008);
  const bevelSegments = Math.max(2, Number(ops.bevel_segments ?? 3));
  const subsurfLevels = ops.subsurf_levels ? Math.min(2, Math.max(1, Number(ops.subsurf_levels))) : 0;

  const pyBody = `
${PY_HEADER}
_clear_scene()
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
objs = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith('ZStudio_')]
for o in objs:
    bmt.recalc_normals_outward(o)
    bmt.ensure_smooth_shading(o)
    if len(o.data.vertices) <= 12 and not any(m.type in ('BEVEL', 'SUBSURF') for m in o.modifiers):
        bmt.bevel_object(o, width=float(PAYLOAD['bevel_width']), segments=int(PAYLOAD['bevel_segments']))
    if int(PAYLOAD['subsurf_levels']) > 0 and not any(m.type == 'SUBSURF' for m in o.modifiers):
        bmt.add_subsurf(o, levels=int(PAYLOAD['subsurf_levels']), render_levels=int(PAYLOAD['subsurf_levels']))
    if PAYLOAD.get('apply_modifiers', False):
        bmt.apply_all_modifiers(o)
if PAYLOAD.get('ground', False):
    bmt.ground_objects_to_z(objs, 0.0)
uv_count = bmt.auto_smart_uv([o for o in objs if not o.data.uv_layers]) if PAYLOAD.get('generate_uv', True) else 0
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_path'])
_write_result({'ok': True, 'stage': 'refine', 'output_path': PAYLOAD['out_path'], 'objects_refined': len(objs), 'uv_unwrapped': uv_count})
`;
  return runBlenderJsonJob(
    pyBody,
    { model_path: safeIn, out_path: outPath, bevel_width: bevelWidth, bevel_segments: bevelSegments, subsurf_levels: subsurfLevels, apply_modifiers: ops.apply_modifiers === true, ground: ops.ground === true, generate_uv: ops.generate_uv !== false },
    { timeoutMs: 90_000, signal: ctx?.signal }
  );
}

export async function blenderLookdev(modelPath, materials = {}, lighting = "studio", opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const outPath = opts.output_path ? validateSafePath(String(opts.output_path)) : safeIn;

  backupOutput(outPath, ctx);
  const pyBody = `
${PY_HEADER}
_clear_scene()
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
objs = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith('ZStudio_')]
mat_map = PAYLOAD.get('materials') or {}
applied = []
for o in objs:
    key = str(o.get('zulvako_part_id', o.name))
    if key not in mat_map and 'default' not in mat_map and len(o.data.materials):
        continue
    spec = mat_map.get(key) or mat_map.get('default') or {'preset': 'anodized_aluminum'}
    if isinstance(spec, str):
        spec = {'preset': spec}
    mat_name = f"Mat_{o.name}_{spec.get('preset', 'pbr')}"
    mat = pbr.create_pbr_material(
        mat_name,
        preset=spec.get('preset', 'anodized_aluminum'),
        base_color=spec.get('base_color'),
        roughness=spec.get('roughness'),
        metallic=spec.get('metallic'),
        emission_strength=spec.get('emission_strength'),
    )
    pbr.assign_material(o, mat)
    if PAYLOAD.get('three_scale', True):
        pbr.apply_three_scale_imperfections(mat)
    applied.append({'object': o.name, 'material': mat_name, 'preset': spec.get('preset', 'anodized_aluminum')})
mins, maxs = bmt.world_bbox(objs)
center = (mins + maxs) * 0.5
radius = max(0.25, (maxs - mins).length * 0.5)
srig.setup_world(bpy.context.scene)
srig.setup_three_point_lighting(target=center, radius=radius, preset=str(PAYLOAD.get('lighting') or 'studio'))
srig.setup_cyclorama(radius=radius, z=0.0)
srig.auto_frame_camera(objs, azimuth_deg=35.0, elevation_deg=22.0)
srig.setup_eevee_lightweight(bpy.context.scene, width=320, height=320, samples=4)
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_path'])
_write_result({'ok': True, 'stage': 'lookdev', 'output_path': PAYLOAD['out_path'], 'materials_applied': applied, 'lighting': PAYLOAD.get('lighting')})
`;
  return runBlenderJsonJob(
    pyBody,
    { model_path: safeIn, out_path: outPath, materials: materials || {}, lighting: String(lighting || "studio") },
    { timeoutMs: 90_000, signal: ctx?.signal }
  );
}

export async function blenderAuditQuality(modelPath, opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const minParts = Math.max(1, Number(opts.min_parts ?? 1));
  const targetScore = Math.max(60, Math.min(100, Number(opts.target_score ?? 85)));
  const pyBody = `
${PY_HEADER}
_clear_scene()
ext = os.path.splitext(PAYLOAD['model_path'])[1].lower()
if ext == '.blend':
    bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
elif ext in ('.glb', '.gltf'):
    bpy.ops.import_scene.gltf(filepath=PAYLOAD['model_path'])
elif ext == '.fbx':
    bpy.ops.import_scene.fbx(filepath=PAYLOAD['model_path'])
elif ext == '.obj':
    bpy.ops.wm.obj_import(filepath=PAYLOAD['model_path'])
else:
    raise ValueError(f"Formato no soportado para auditoría: {ext}")
report = qgate.audit_scene(min_parts=int(PAYLOAD['min_parts']), target_score=int(PAYLOAD['target_score']), expected_min_z=PAYLOAD.get('expected_min_z'))
_write_result({'ok': True, 'model_path': PAYLOAD['model_path'], **report})
`;
  return runBlenderJsonJob(pyBody, { model_path: safeIn, min_parts: minParts, target_score: targetScore, expected_min_z: opts.expected_min_z ?? null }, { timeoutMs: 60_000, signal: ctx?.signal });
}

export async function blenderMeasureAssembly(modelPath, opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  let partsSpec = opts.parts || opts.parts_spec || null;
  if (!partsSpec && opts.parts_json_path) {
    const safeParts = validateSafePath(String(opts.parts_json_path));
    if (fs.existsSync(safeParts)) {
      const parsed = JSON.parse(fs.readFileSync(safeParts, "utf8").replace(/^\uFEFF/, ""));
      partsSpec = Array.isArray(parsed) ? parsed : parsed.parts || null;
    }
  }
  const maxGapMm = Number(opts.max_gap_mm ?? 2.0);
  const triangleBudget = opts.triangle_budget != null ? Number(opts.triangle_budget) : null;
  const targetDimensionsCm = Array.isArray(opts.target_dimensions_cm) ? opts.target_dimensions_cm : null;

  const pyBody = `
${PY_HEADER}
_clear_scene()
ext = os.path.splitext(PAYLOAD['model_path'])[1].lower()
if ext == '.blend':
    bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
elif ext in ('.glb', '.gltf'):
    bpy.ops.import_scene.gltf(filepath=PAYLOAD['model_path'])
elif ext == '.fbx':
    bpy.ops.import_scene.fbx(filepath=PAYLOAD['model_path'])
elif ext == '.obj':
    bpy.ops.wm.obj_import(filepath=PAYLOAD['model_path'])
else:
    raise ValueError(f"Formato no soportado para medición: {ext}")
report = qgate.audit_assembly(
    parts_spec=PAYLOAD.get('parts_spec'),
    max_gap_mm=float(PAYLOAD.get('max_gap_mm', 2.0)),
    triangle_budget=PAYLOAD.get('triangle_budget'),
    target_dimensions_cm=PAYLOAD.get('target_dimensions_cm'),
    expected_min_z=PAYLOAD.get('expected_min_z'),
)
_write_result({'model_path': PAYLOAD['model_path'], **report})
`;
  return runBlenderJsonJob(
    pyBody,
    {
      model_path: safeIn,
      parts_spec: partsSpec,
      max_gap_mm: maxGapMm,
      triangle_budget: triangleBudget,
      target_dimensions_cm: targetDimensionsCm,
      expected_min_z: opts.expected_min_z ?? null,
    },
    { timeoutMs: 60_000, signal: ctx?.signal }
  );
}

export async function blenderHeadlessRun(scriptPath, opts = {}, ctx = {}) {
  const safeScript = validateSafePath(String(scriptPath || ""));
  if (!fs.existsSync(safeScript)) {
    return { ok: false, code: "FILE_NOT_FOUND", error: `Script Python no encontrado: ${safeScript}` };
  }
  let safeBlend = null;
  let backupInfo = null;
  if (opts.blend_path || opts.blendFile) {
    safeBlend = validateSafePath(String(opts.blend_path || opts.blendFile));
    if (opts.backup !== false && fs.existsSync(safeBlend)) {
      const dir = path.dirname(safeBlend);
      const base = path.basename(safeBlend, path.extname(safeBlend));
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const bdir = path.join(dir, ".zulvako_blend_backups");
      fs.mkdirSync(bdir, { recursive: true });
      const bpath = path.join(bdir, `${base}_${stamp}.blend`);
      fs.copyFileSync(safeBlend, bpath);
      backupInfo = { backup_path: bpath };
    }
  }
  const code = fs.readFileSync(safeScript, "utf8").replace(/^\uFEFF/, "");
  const timeoutMs = Math.max(15_000, Math.min(300_000, Number(opts.timeout_ms ?? 150_000)));
  const pyBody = `
import io
from contextlib import redirect_stdout, redirect_stderr
if PAYLOAD.get('blend_path') and os.path.exists(PAYLOAD['blend_path']):
    bpy.ops.wm.open_mainfile(filepath=PAYLOAD['blend_path'])
else:
    _clear_scene()
stdout_buf = io.StringIO()
stderr_buf = io.StringIO()
ns = {'__name__': '__main__', '__file__': PAYLOAD['script_path'], 'bpy': bpy, 'RESULT': None}
with redirect_stdout(stdout_buf), redirect_stderr(stderr_buf):
    exec(compile(PAYLOAD['code'], PAYLOAD['script_path'], 'exec'), ns, ns)
objs = [o.name for o in bpy.data.objects]
_write_result({
    'ok': True,
    'mode': 'headless',
    'script_path': PAYLOAD['script_path'],
    'blend_path': bpy.data.filepath or PAYLOAD.get('blend_path'),
    'object_count': len(objs),
    'objects': objs[:60],
    'stdout': stdout_buf.getvalue()[-4000:],
    'stderr': stderr_buf.getvalue()[-2000:],
    'result': ns.get('RESULT'),
})
`;
  const res = await runBlenderJsonJob(
    pyBody,
    { script_path: safeScript, blend_path: safeBlend, code },
    { timeoutMs, signal: ctx?.signal }
  );
  return backupInfo ? { ...res, backup: backupInfo } : res;
}

export async function blenderHdBuild(spec = {}, opts = {}, ctx = {}) {
  const specObj = spec && typeof spec === "object" ? spec : {};
  const refPath = specObj.reference_path || opts.reference_path;
  if (refPath && isImageReference(refPath) && !specObj.parts) {
    if (specObj.reference_mode === "relief" || opts.reference_mode === "relief") return blenderImageRelief(refPath, { ...specObj, ...opts }, ctx);
    const analysis = await blenderReferencePlan(refPath, { ...specObj, ...opts }, ctx);
    return { ...analysis, ok: false, code: "REFERENCE_REQUIRES_SPEC", error: "La imagen requiere un plan de partes y profundidad para un modelo 3D. Proporciona parts o solicita reference_mode: relief para un relieve 2.5D." };
  }
  const planRes = blenderPlan(typeof spec === "string" ? spec : (specObj.brief || specObj.preset || ""), {
    preset: spec?.preset || opts?.preset,
    name: spec?.name || opts?.name,
    lighting: spec?.lighting || opts?.lighting,
  });
  if (!specObj.parts && (!planRes.ok || (planRes.requires_custom_spec && !opts.allow_preset))) return { ok: false, code: "SPEC_REQUIRED", error: "Define parts para conservar la identidad del encargo o usa allow_preset para una aproximación.", plan: planRes };
  const bp = specObj.parts ? { ...(planRes.blueprint || {}), ...specObj } : planRes.blueprint;
  const blendPath = opts.output_path || spec.output_path
    ? validateSafePath(String(opts.output_path || spec.output_path))
    : makeTmp("hd_model", ".blend");

  backupOutput(blendPath, ctx);
  const stageCtx = { ...ctx, skipBackup: true };

  // Stage 2: Blockout
  const blockRes = await blenderBlockout(bp, { output_path: blendPath, render_preview: false }, stageCtx);
  if (!blockRes.ok) return blockRes;

  // Stage 3: Refine
  const refineRes = await blenderRefine(blendPath, { output_path: blendPath, bevel_width: 0.008, bevel_segments: 3 }, stageCtx);
  if (!refineRes.ok) return refineRes;

  // Stage 4: Lookdev
  const matMap = {};
  for (const p of bp.parts || []) {
    matMap[p.id || p.name] = p.material || "anodized_aluminum";
  }
  const lookRes = await blenderLookdev(blendPath, matMap, bp.lighting || "studio", { output_path: blendPath }, stageCtx);
  if (!lookRes.ok) return lookRes;

  // Stage 5: Quality Gate (min_parts=3, target_score=85) + Iterative Auto-Refinement
  const reqMinParts = Math.max(1, Number(opts.min_parts ?? spec?.min_parts ?? 3));
  const reqTargetScore = Math.max(75, Number(opts.target_score ?? spec?.target_score ?? 85));
  let auditRes = await blenderAuditQuality(blendPath, { min_parts: reqMinParts, target_score: reqTargetScore, expected_min_z: opts.expected_min_z ?? null }, stageCtx);
  const beforeScore = auditRes.ok ? auditRes.score : 0;
  let afterScore = beforeScore;
  let repaired = false;

  // Only retry defects the refinement operation can actually address.
  const repairable = new Set(["boxy_primitive_detected", "no_bevel_or_smooth"]);
  if (auditRes.ok && !auditRes.passed && auditRes.issues?.length &&
      auditRes.issues.every(i => repairable.has(i.code))) {
    repaired = true;
    const repairRefine = await blenderRefine(
      blendPath,
      { output_path: blendPath, bevel_width: 0.011, bevel_segments: 4 },
      stageCtx
    );
    if (!repairRefine.ok) return { ok: false, code: "REFINE_FAILED", blend_path: blendPath, detail: repairRefine };
    const repairLook = await blenderLookdev(blendPath, matMap, bp.lighting || "studio", { output_path: blendPath }, stageCtx);
    if (!repairLook.ok) return { ok: false, code: "LOOKDEV_FAILED", blend_path: blendPath, detail: repairLook };
    auditRes = await blenderAuditQuality(blendPath, { min_parts: reqMinParts, target_score: reqTargetScore, expected_min_z: opts.expected_min_z ?? null }, stageCtx);
    afterScore = auditRes.ok ? auditRes.score : beforeScore;
  }

  const assemblyRes = await blenderMeasureAssembly(blendPath, { parts: bp.parts, max_gap_mm: opts.max_gap_mm ?? 2, triangle_budget: opts.triangle_budget, target_dimensions_cm: opts.target_dimensions_cm ?? specObj.target_dimensions_cm, expected_min_z: opts.expected_min_z ?? null }, stageCtx);
  const qualityPassed = Boolean(auditRes.ok && auditRes.passed && assemblyRes.ok && assemblyRes.assembly_passed);
  if (!qualityPassed && opts.allow_quality_warnings !== true) return { ok: false, code: "QUALITY_GATE_FAILED", stage: "hd_build", blend_path: blendPath, quality: auditRes, assembly: assemblyRes };

  let referenceComparison = null;
  if (refPath && isImageReference(refPath) && opts.reference_check !== false) {
    referenceComparison = await blenderReferenceCompare({
      model_path: blendPath, reference_path: refPath,
      reference_crop: opts.reference_crop || specObj.reference_crop,
      reference_view: opts.reference_view || specObj.reference_view || "front",
      min_iou: opts.reference_min_iou ?? specObj.reference_min_iou ?? .75,
      max_aspect_error: opts.max_aspect_error ?? .25,
      comparison_path: opts.comparison_path,
      object_names: opts.reference_object_names,
    }, stageCtx);
    if (!referenceComparison.ok || !referenceComparison.passed) {
      if (opts.allow_visual_warnings !== true)
        return {ok:false,code:"REFERENCE_MISMATCH",blend_path:blendPath,quality:auditRes,
          reference_comparison:referenceComparison,visual_review_required:true};
    }
  }

  let previewRes = null;
  if (opts.preview !== false) {
    const prevPath = opts.preview_path
      ? validateSafePath(String(opts.preview_path))
      : blendPath.replace(/\.blend$/i, "_preview.jpg");
    previewRes = await blenderPreview({ model_path: blendPath, output_path: prevPath, width: 280, height: 280 }, stageCtx);
    if (!previewRes.ok) return { ok: false, code: "PREVIEW_FAILED", blend_path: blendPath, detail: previewRes };
  }

  let exportRes = null;
  if (opts.export_format || specObj.export_format) {
    const fmt = String(opts.export_format || specObj.export_format).toLowerCase();
    const expPath = opts.export_path
      ? validateSafePath(String(opts.export_path))
      : blendPath.replace(/\.blend$/i, `.${fmt}`);
    exportRes = await blenderExport({ model_path: blendPath, format: fmt, output_path: expPath }, stageCtx);
    if (!exportRes.ok) return { ok: false, code: "EXPORT_FAILED", blend_path: blendPath, preview_path: previewRes?.preview_path, detail: exportRes };
  }

  return {
    ok: qualityPassed,
    stage: "hd_build",
    assembly: { passed: assemblyRes.assembly_passed, contact_check: assemblyRes.contact_check, gaps: assemblyRes.parent_child_gaps, checked: assemblyRes.parent_child_gaps?.length || 0 },
    visual_review_required: true,
    reference_comparison: referenceComparison ? {...referenceComparison, _mcp_images:undefined} : null,
    blend_path: blendPath,
    repaired,
    before_score: beforeScore,
    after_score: afterScore,
    refinement_history: {
      auto_refined: repaired,
      before_score: beforeScore,
      after_score: afterScore,
      target_score: reqTargetScore,
      min_parts: reqMinParts,
    },
    quality: auditRes.ok
      ? { score: auditRes.score, passed: auditRes.passed, issues: auditRes.issues, metrics: auditRes.metrics }
      : auditRes,
    export: exportRes,
    preview: previewRes ? { preview_path: previewRes.preview_path, bytes: previewRes.bytes, width: previewRes.width, height: previewRes.height } : null,
    ...((previewRes?._mcp_images || referenceComparison?._mcp_images) ?
      { _mcp_images: [...(previewRes?._mcp_images || []), ...(referenceComparison?._mcp_images || [])] } : {}),
  };
}

/**
 * Reference-guided reconstruction (inspired by @0xCodder):
 * Imports a reference model into a 'Reference' collection, builds a neutral gray clay
 * reconstruction collection ('Reconstruction'), and renders a side-by-side comparison JPEG.
 */
export async function blenderReconstruct(referencePath, opts = {}, ctx = {}) {
  if (isImageReference(referencePath)) {
    if (opts.mode === "relief") return blenderImageRelief(referencePath, opts, ctx);
    return blenderReferenceSculpt({...opts, reference_path:referencePath}, ctx);
  }
  const safeRef = validateSafePath(String(referencePath || ""));
  if (!fs.existsSync(safeRef)) return { ok: false, code: "FILE_NOT_FOUND", error: `Referencia no encontrada: ${safeRef}` };
  const outBlend = opts.output_path ? validateSafePath(String(opts.output_path)) : makeTmp("reconstruct", ".blend");
  const compPath = opts.comparison_path ? validateSafePath(String(opts.comparison_path)) : outBlend.replace(/\.blend$/i, "_compare.jpg");
  const clayFirst = opts.clay_first !== false;

  const pyBody = `
${PY_HEADER}
_clear_scene()
ext = os.path.splitext(PAYLOAD['ref_path'])[1].lower()
if ext == '.blend':
    bpy.ops.wm.open_mainfile(filepath=PAYLOAD['ref_path'])
elif ext in ('.glb', '.gltf'):
    bpy.ops.import_scene.gltf(filepath=PAYLOAD['ref_path'])
elif ext == '.fbx':
    bpy.ops.import_scene.fbx(filepath=PAYLOAD['ref_path'])
elif ext == '.obj':
    bpy.ops.wm.obj_import(filepath=PAYLOAD['ref_path'])
else:
    raise ValueError(f'Formato de referencia no soportado: {ext}')

ref_objs = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith('ZStudio_')]
if not ref_objs:
    raise RuntimeError('El archivo de referencia no contiene mallas.')
bmt.organize_into_collection('Reference', ref_objs)

# Clone into editable Reconstruction collection for clay-first silhouette sculpt refinement
recon_objs = []
for ro in ref_objs:
    co = ro.copy()
    co.data = ro.data.copy()
    co.name = f"Recon_{ro.name}"
    bpy.context.scene.collection.objects.link(co)
    recon_objs.append(co)
bmt.organize_into_collection('Reconstruction', recon_objs)

if PAYLOAD.get('clay_first', True):
    clay = bmt.build_clay_material('ClaySculptMat')
    for co in recon_objs:
        bmt.recalc_normals_outward(co)
        bmt.ensure_smooth_shading(co)
        if len(co.data.materials) == 0:
            co.data.materials.append(clay)
        else:
            co.data.materials[0] = clay

mins, maxs = bmt.world_bbox(ref_objs)
center = (mins + maxs) * 0.5
radius = max(0.35, (maxs - mins).length * 0.5)
srig.setup_world(bpy.context.scene)
srig.setup_three_point_lighting(target=center, radius=radius, preset='studio')
srig.setup_eevee_lightweight(bpy.context.scene, width=512, height=512)
comp = srig.render_side_by_side_comparison(ref_objs, recon_objs, PAYLOAD['comp_path'], width=1024, height=512)
for ro in ref_objs:
    ro.hide_render = True
    ro.hide_set(True)
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_blend'])

diag = qgate.diagnose_top_cues(objects=recon_objs, limit=5)
_write_result({
    'ok': True,
    'stage': 'reconstruct',
    'output_path': PAYLOAD['out_blend'],
    'reference_count': len(ref_objs),
    'reconstruction_count': len(recon_objs),
    'method': 'editable_copy_of_3d_reference',
    'clay_first': bool(PAYLOAD.get('clay_first', True)),
    'comparison': comp,
    'diagnosis': diag,
})
`;
  const res = await runBlenderJsonJob(
    pyBody,
    { ref_path: safeRef, out_blend: outBlend, comp_path: compPath, clay_first: clayFirst },
    { timeoutMs: 120_000, signal: ctx?.signal }
  );
  if (res.ok && res.comparison?.comparison_path && fs.existsSync(res.comparison.comparison_path)) {
    const b64 = fs.readFileSync(res.comparison.comparison_path).toString("base64");
    res._mcp_images = [{ data: b64, mimeType: "image/jpeg" }];
  }
  return res;
}

/**
 * One-call polish pass: bevels sharp edges, recalcs normals, applies 3-scale PBR imperfections,
 * grounds to Z=0, unwraps UVs, and returns the Top-5 artificial cues + symptom-to-fix table.
 */
export async function blenderPolish(modelPath, opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const outPath = opts.output_path ? validateSafePath(String(opts.output_path)) : safeIn;
  backupOutput(outPath, ctx);
  const bevelWidth = Math.max(0.001, Number(opts.bevel_width ?? 0.008));
  const bevelSegments = Math.min(6, Math.max(2, Number(opts.bevel_segments ?? 3)));
  const wearStrength = Math.max(0.0, Math.min(0.6, Number(opts.wear_strength ?? 0.16)));
  const microBump = Math.max(0.0, Math.min(0.2, Number(opts.micro_bump ?? 0.045)));

  const pyBody = `
${PY_HEADER}
_clear_scene()
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
objs = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith('ZStudio_')]
if not objs:
    raise RuntimeError('La escena no contiene mallas editables.')

polished = 0
for o in objs:
    bmt.recalc_normals_outward(o)
    bmt.ensure_smooth_shading(o)
    if len(o.data.vertices) <= 24 and not any(m.type in ('BEVEL', 'SUBSURF') for m in o.modifiers):
        bmt.bevel_object(o, width=float(PAYLOAD['bevel_width']), segments=int(PAYLOAD['bevel_segments']))
    if PAYLOAD.get('apply_modifiers', False):
        bmt.apply_all_modifiers(o)
    for slot in o.material_slots:
        if slot.material:
            pbr.apply_three_scale_imperfections(
                slot.material,
                wear_strength=float(PAYLOAD['wear_strength']),
                micro_bump=float(PAYLOAD['micro_bump']),
            )
    polished += 1

if PAYLOAD.get('ground', False):
    bmt.ground_objects_to_z(objs, 0.0)
uv_count = bmt.auto_smart_uv([o for o in objs if not o.data.uv_layers]) if PAYLOAD.get('generate_uv', True) else 0

diag = qgate.diagnose_top_cues(objects=objs, limit=5)
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_path'])
_write_result({
    'ok': True,
    'stage': 'polish',
    'output_path': PAYLOAD['out_path'],
    'objects_polished': polished,
    'uv_unwrapped': uv_count,
    'diagnosis': diag,
})
`;
  return runBlenderJsonJob(
    pyBody,
    {
      model_path: safeIn,
      out_path: outPath,
      bevel_width: bevelWidth,
      bevel_segments: bevelSegments,
      wear_strength: wearStrength,
      micro_bump: microBump,
      apply_modifiers: opts.apply_modifiers === true, ground: opts.ground === true, generate_uv: opts.generate_uv !== false,
    },
    { timeoutMs: 120_000, signal: ctx?.signal }
  );
}

/**
 * Configure smooth continuous-curve camera animation (orbit, push_in, or walkthrough).
 */
export async function blenderAnimateCamera(modelPath, opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const outPath = opts.output_path ? validateSafePath(String(opts.output_path)) : safeIn;
  const mode = String(opts.mode || "orbit").toLowerCase();
  const durationSec = Math.max(1.0, Math.min(60.0, Number(opts.duration_sec ?? 6.0)));
  const fps = Math.max(12, Math.min(60, Number(opts.fps ?? 24)));
  const lensMm = Math.max(14, Math.min(135, Number(opts.lens_mm ?? 28)));

  const pyBody = `
${PY_HEADER}
_clear_scene()
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
objs = [o for o in bpy.data.objects if o.type == 'MESH' and not o.name.startswith('ZStudio_')]
cam_info = srig.setup_animated_camera(
    objects=objs,
    mode=str(PAYLOAD['mode']),
    duration_sec=float(PAYLOAD['duration_sec']),
    fps=int(PAYLOAD['fps']),
    lens_mm=float(PAYLOAD['lens_mm']),
)
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out_path'])
_write_result({'ok': True, 'stage': 'animate_camera', 'output_path': PAYLOAD['out_path'], 'camera': cam_info})
`;
  return runBlenderJsonJob(
    pyBody,
    { model_path: safeIn, out_path: outPath, mode, duration_sec: durationSec, fps, lens_mm: lensMm },
    { timeoutMs: 90_000, signal: ctx?.signal }
  );
}

/**
 * Final studio render with AgX color management (Cycles + OpenImageDenoise or EEVEE).
 */
export async function blenderRenderFinal(modelPath, opts = {}, ctx = {}) {
  const safeIn = validateSafePath(String(modelPath || ""));
  if (!fs.existsSync(safeIn)) return { ok: false, code: "FILE_NOT_FOUND", error: `Modelo no encontrado: ${safeIn}` };
  const outPath = opts.output_path ? validateSafePath(String(opts.output_path)) : safeIn.replace(/\.blend$/i, "_final.png");
  const engine = String(opts.engine || "CYCLES").toUpperCase() === "EEVEE" ? "BLENDER_EEVEE" : "CYCLES";
  const samples = Math.max(8, Math.min(256, Number(opts.samples ?? 48)));
  const width = Math.max(320, Math.min(2560, Number(opts.width ?? 1280)));
  const height = Math.max(240, Math.min(1440, Number(opts.height ?? 720)));

  const pyBody = `
${PY_HEADER}
_clear_scene()
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['model_path'])
render_info = srig.render_final_agx(
    PAYLOAD['out_path'],
    engine=str(PAYLOAD['engine']),
    samples=int(PAYLOAD['samples']),
    width=int(PAYLOAD['width']),
    height=int(PAYLOAD['height']),
)
_write_result({'ok': True, 'stage': 'render_final', **render_info})
`;
  const res = await runBlenderJsonJob(
    pyBody,
    { model_path: safeIn, out_path: outPath, engine, samples, width, height },
    { timeoutMs: 180_000, signal: ctx?.signal }
  );
  if (res.ok && res.render_path && fs.existsSync(res.render_path) && res.bytes > 0 && res.bytes <= 380_000) {
    const ext = path.extname(res.render_path).toLowerCase();
    const mime = ext === ".png" ? "image/png" : "image/jpeg";
    res._mcp_images = [{ data: fs.readFileSync(res.render_path).toString("base64"), mimeType: mime }];
  }
  return res;
}
