"""
Zalvryx Plus v9.9.3 — Studio Blender 5.3.1 3D Sculpted Icon & Animated Strip Factory.
Reuses studio/scripts/blender_pro/ (bmesh_toolkit, pbr_shaders).
Generates 16 multi-part sculpted 3D RGBA icons (256x256 HD hero PNGs) +
16 seamless 12-frame 3D turntable animated RGBA strips (1728x144, 144x144/frame):
  gemini_star, antigravity, terminal, code, browser, files, video, blender_3d,
  vision_camera, search, security_shield, audio_music, docs, roblox, settings, system.

Usage:
  blender-launcher.exe --background --factory-startup --python services/pulse-x-service/Assets/3d-icons/build_3d_icons.py
"""

import json
import math
import os
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector, Euler

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PULSE_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
REPO_ROOT = os.path.abspath(os.path.join(PULSE_DIR, "..", ".."))
STUDIO_SCRIPTS = os.path.join(REPO_ROOT, "studio", "scripts")
OUT_DIR = os.path.join(PULSE_DIR, "Assets", "icons3d")

if STUDIO_SCRIPTS not in sys.path:
    sys.path.insert(0, STUDIO_SCRIPTS)

from blender_pro import bmesh_toolkit as bmt, pbr_shaders as pbr

HERO_SIZE = 256
STRIP_TILE = 144
STRIP_FRAMES = 12


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_mat(obj, preset, color=None, roughness=None, metallic=None, emission=None):
    mat = pbr.create_pbr_material(
        f"Mat_{obj.name}",
        preset=preset,
        base_color=color,
        roughness=roughness,
        metallic=metallic,
        emission_strength=emission,
    )
    pbr.assign_material(obj, mat)
    return mat


def make_plump_gemini_star(name, outer_r=1.05, inner_r=0.32, thickness=0.38, steps_per_quad=16):
    """Sculpt a plump, liquid-glass beveled 4-point Gemini gem star with Subsurf smoothing."""
    pts_2d = []
    total = steps_per_quad * 4
    for i in range(total):
        theta = (i / float(total)) * math.tau
        ca = math.cos(theta)
        sa = math.sin(theta)
        r = inner_r + (outer_r - inner_r) * (math.pow(abs(ca), 1.85) + math.pow(abs(sa), 1.85)) * 0.56
        tip = math.pow(max(abs(ca), abs(sa)), 4.6)
        r = r * (0.84 + 0.34 * tip)
        pts_2d.append((ca * r, sa * r))

    bm = bmesh.new()
    top_center = bm.verts.new((0.0, 0.0, thickness))
    bot_center = bm.verts.new((0.0, 0.0, -thickness))
    ring_top = [bm.verts.new((x * 0.88, y * 0.88, thickness * 0.52)) for x, y in pts_2d]
    ring_mid = [bm.verts.new((x * 1.03, y * 1.03, 0.0)) for x, y in pts_2d]
    ring_bot = [bm.verts.new((x * 0.88, y * 0.88, -thickness * 0.52)) for x, y in pts_2d]

    n = len(pts_2d)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((top_center, ring_top[i], ring_top[j]))
        bm.faces.new((ring_top[i], ring_mid[i], ring_mid[j], ring_top[j]))
        bm.faces.new((ring_mid[i], ring_bot[i], ring_bot[j], ring_mid[j]))
        bm.faces.new((bot_center, ring_bot[j], ring_bot[i]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    bmt.add_subsurf(obj, levels=2, render_levels=2)
    bmt.ensure_smooth_shading(obj)
    return obj


def build_icon(name):
    objs = []
    if name == "gemini_star":
        s = make_plump_gemini_star("GeminiStar", outer_r=1.08, inner_r=0.33, thickness=0.40)
        s.rotation_euler = (math.radians(90), 0, 0)
        set_mat(s, "google_jelly_gem", emission=0.35)
        objs.append(s)

    elif name == "antigravity":
        arch = bmt.build_curve_tube(
            "AGY_Arch",
            [[-0.68, 0.0, -0.58], [-0.36, 0.0, 0.16], [0.0, 0.0, 0.78], [0.36, 0.0, 0.16], [0.68, 0.0, -0.58]],
            bevel_depth=0.14,
            bevel_res=10,
            resolution=18,
        )
        set_mat(arch, "google_jelly_gem", emission=0.30)
        ring = bmt.build_curve_tube(
            "AGY_Orbit",
            [[math.cos(i * math.tau / 24) * 0.86, math.sin(i * math.tau / 24) * 0.86, 0.0] for i in range(24)],
            bevel_depth=0.068,
            bevel_res=8,
            resolution=14,
            closed=True,
        )
        ring.rotation_euler = (math.radians(66), math.radians(-22), 0)
        set_mat(ring, "brushed_metal", color="#38BDF8", roughness=0.12, metallic=0.85, emission=0.20)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=18, radius=0.22, location=(0, -0.04, 0.04))
        orb = bpy.context.active_object
        orb.name = "AGY_Core"
        bmt.ensure_smooth_shading(orb)
        set_mat(orb, "google_iridescent", color="#A855F7", roughness=0.08, emission=0.42)
        objs.extend([arch, ring, orb])

    elif name == "terminal":
        body = bmt.build_panel_box(
            "Term_Chassis", (1.46, 0.42, 1.08), (0, 0, 0),
            bevel_width=0.13, segments=4, inset_thickness=0.12, recess_depth=0.08, panel_axes=("Y",),
        )
        set_mat(body, "anodized_aluminum", color="#182230", roughness=0.22, metallic=0.84)
        trim = bmt.build_beveled_box("Term_TopBar", (1.24, 0.08, 0.12), (0, -0.20, 0.40), bevel_width=0.03, segments=3)
        set_mat(trim, "brushed_metal", color="#334155", roughness=0.24, metallic=0.88)
        chev = bmt.build_curve_tube(
            "Term_Prompt",
            [[-0.38, -0.23, 0.16], [-0.04, -0.23, -0.06], [-0.38, -0.23, -0.28]],
            bevel_depth=0.072,
            bevel_res=8,
            resolution=10,
        )
        set_mat(chev, "emissive_warm", color="#34D399", roughness=0.12, emission=1.35)
        bar = bmt.build_beveled_box("Term_Bar", (0.44, 0.11, 0.11), (0.24, -0.23, -0.25), bevel_width=0.035, segments=3)
        set_mat(bar, "emissive_warm", color="#10B981", roughness=0.12, emission=1.25)
        objs.extend([body, trim, chev, bar])

    elif name == "code":
        left = bmt.build_curve_tube(
            "Code_L",
            [[-0.24, 0.0, 0.48], [-0.74, 0.0, 0.0], [-0.24, 0.0, -0.48]],
            bevel_depth=0.125,
            bevel_res=10,
            resolution=14,
        )
        right = bmt.build_curve_tube(
            "Code_R",
            [[0.24, 0.0, 0.48], [0.74, 0.0, 0.0], [0.24, 0.0, -0.48]],
            bevel_depth=0.125,
            bevel_res=10,
            resolution=14,
        )
        slash = bmt.build_curve_tube(
            "Code_S",
            [[-0.14, -0.08, -0.58], [0.14, -0.08, 0.58]],
            bevel_depth=0.095,
            bevel_res=10,
            resolution=12,
        )
        set_mat(left, "glossy_ceramic", color="#F59E0B", roughness=0.12, metallic=0.40, emission=0.22)
        set_mat(right, "glossy_ceramic", color="#FBBF24", roughness=0.12, metallic=0.40, emission=0.22)
        set_mat(slash, "brass_gold", color="#FEF08A", roughness=0.14, metallic=0.82, emission=0.28)
        objs.extend([left, right, slash])

    elif name == "browser":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=44, ring_count=24, radius=0.72, location=(0, 0, 0))
        globe = bpy.context.active_object
        globe.name = "Browser_Globe"
        bmt.ensure_smooth_shading(globe)
        set_mat(globe, "google_iridescent", color="#0EA5E9", roughness=0.10, metallic=0.22, emission=0.20)
        for idx, rot in enumerate([(math.radians(78), math.radians(16), 0), (math.radians(14), math.radians(72), 0)]):
            ring = bmt.build_curve_tube(
                f"Browser_Ring_{idx}",
                [[math.cos(i * math.tau / 24) * 0.80, math.sin(i * math.tau / 24) * 0.80, 0.0] for i in range(24)],
                bevel_depth=0.052,
                bevel_res=8,
                resolution=12,
                closed=True,
            )
            ring.rotation_euler = rot
            set_mat(ring, "glossy_ceramic", color="#E0F2FE", roughness=0.10, metallic=0.55, emission=0.12)
            objs.append(ring)
        needle = bmt.build_beveled_box("Browser_Pin", (0.18, 0.14, 0.56), (0, -0.68, 0), bevel_width=0.04, segments=3)
        needle.rotation_euler = (0, math.radians(-35), 0)
        set_mat(needle, "glossy_ceramic", color="#38BDF8", roughness=0.10, emission=0.35)
        objs.extend([globe, needle])

    elif name == "files":
        back = bmt.build_beveled_box("Files_Back", (1.42, 0.24, 1.00), (0, 0.12, -0.04), bevel_width=0.10, segments=4)
        tab = bmt.build_beveled_box("Files_Tab", (0.56, 0.24, 0.28), (-0.36, 0.12, 0.46), bevel_width=0.07, segments=3)
        sheet1 = bmt.build_beveled_box("Files_Sheet1", (1.16, 0.08, 0.82), (0.02, -0.02, 0.08), bevel_width=0.03, segments=2)
        front = bmt.build_beveled_box("Files_Front", (1.44, 0.18, 0.80), (0, -0.18, -0.14), bevel_width=0.09, segments=4)
        front.rotation_euler = (math.radians(-8), 0, 0)
        set_mat(back, "satin_plastic", color="#1D4ED8", roughness=0.22, metallic=0.15)
        set_mat(tab, "satin_plastic", color="#2563EB", roughness=0.20, metallic=0.15)
        set_mat(sheet1, "glossy_ceramic", color="#F8FAFC", roughness=0.14, emission=0.10)
        set_mat(front, "google_iridescent", color="#3B82F6", roughness=0.12, metallic=0.20, emission=0.16)
        objs.extend([back, tab, sheet1, front])

    elif name == "video":
        body = bmt.build_panel_box(
            "Video_Body", (1.42, 0.38, 0.96), (0, 0, -0.10),
            bevel_width=0.14, segments=4, inset_thickness=0.10, recess_depth=0.05, panel_axes=("Y",),
        )
        set_mat(body, "automotive_clearcoat", color="#E11D48", roughness=0.14, metallic=0.35, emission=0.16)
        clap = bmt.build_beveled_box("Video_Clapper", (1.36, 0.34, 0.22), (0, 0, 0.48), bevel_width=0.06, segments=3)
        clap.rotation_euler = (0, math.radians(-10), 0)
        set_mat(clap, "anodized_aluminum", color="#1E293B", roughness=0.22, metallic=0.80)
        bm = bmesh.new()
        tri_pts = [(-0.20, -0.26, 0.24), (-0.20, -0.26, -0.34), (0.34, -0.26, -0.05)]
        vf = [bm.verts.new(p) for p in tri_pts]
        vb = [bm.verts.new((p[0], -0.12, p[2])) for p in tri_pts]
        bm.faces.new(vf)
        bm.faces.new(list(reversed(vb)))
        for i in range(3):
            j = (i + 1) % 3
            bm.faces.new((vf[i], vb[i], vb[j], vf[j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new("Video_Play")
        bm.to_mesh(me)
        bm.free()
        play = bpy.data.objects.new("Video_Play", me)
        bpy.context.collection.objects.link(play)
        bmt.bevel_object(play, width=0.045, segments=3)
        set_mat(play, "glossy_ceramic", color="#FFFFFF", roughness=0.08, emission=0.34)
        objs.extend([body, clap, play])

    elif name == "blender_3d":
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.58, location=(0, 0, 0))
        core = bpy.context.active_object
        core.name = "Blender_Core"
        bmt.ensure_smooth_shading(core)
        set_mat(core, "automotive_clearcoat", color="#EA580C", roughness=0.12, metallic=0.45, emission=0.24)
        ring1 = bmt.build_curve_tube(
            "Blender_Ring1",
            [[math.cos(i * math.tau / 24) * 0.88, math.sin(i * math.tau / 24) * 0.88, 0.0] for i in range(24)],
            bevel_depth=0.088,
            bevel_res=10,
            resolution=14,
            closed=True,
        )
        ring1.rotation_euler = (math.radians(66), math.radians(-20), 0)
        set_mat(ring1, "brushed_metal", color="#38BDF8", roughness=0.14, metallic=0.85, emission=0.18)
        ring2 = bmt.build_curve_tube(
            "Blender_Ring2",
            [[math.cos(i * math.tau / 24) * 0.76, math.sin(i * math.tau / 24) * 0.76, 0.0] for i in range(24)],
            bevel_depth=0.055,
            bevel_res=8,
            resolution=12,
            closed=True,
        )
        ring2.rotation_euler = (math.radians(-58), math.radians(28), 0)
        set_mat(ring2, "brass_gold", color="#FB923C", roughness=0.16, metallic=0.92, emission=0.15)
        objs.extend([core, ring1, ring2])

    elif name == "vision_camera":
        body = bmt.build_panel_box(
            "Cam_Body", (1.42, 0.50, 0.92), (0, 0.06, -0.06),
            bevel_width=0.13, segments=4, inset_thickness=0.10, recess_depth=0.04, panel_axes=("Y",),
        )
        hump = bmt.build_beveled_box("Cam_Top", (0.58, 0.40, 0.28), (0, 0.06, 0.42), bevel_width=0.07, segments=3)
        shutter = bmt.build_lathe_profile("Cam_Shutter", [[0.0, 0.0], [0.10, 0.0], [0.10, 0.08], [0.0, 0.08]], segments=24, location=(-0.46, 0.04, 0.40))
        barrel = bmt.build_lathe_profile(
            "Cam_Barrel",
            [[0.0, 0.0], [0.38, 0.0], [0.38, 0.24], [0.34, 0.30], [0.0, 0.30]],
            segments=36,
            location=(0, -0.18, -0.04),
        )
        barrel.rotation_euler = (math.radians(90), 0, 0)
        optic = bmt.build_lathe_profile(
            "Cam_Optic",
            [[0.0, 0.0], [0.27, 0.0], [0.27, 0.08], [0.20, 0.14], [0.0, 0.16]],
            segments=32,
            location=(0, -0.44, -0.04),
        )
        optic.rotation_euler = (math.radians(90), 0, 0)
        set_mat(body, "anodized_aluminum", color="#1E293B", roughness=0.22, metallic=0.84)
        set_mat(hump, "brushed_metal", color="#64748B", roughness=0.18, metallic=0.90)
        set_mat(shutter, "brass_gold", color="#F43F5E", roughness=0.16, emission=0.25)
        set_mat(barrel, "anodized_aluminum", color="#334155", roughness=0.18, metallic=0.92)
        set_mat(optic, "google_iridescent", color="#38BDF8", roughness=0.04, metallic=0.25, emission=0.35)
        objs.extend([body, hump, shutter, barrel, optic])

    elif name == "search":
        rim = bmt.build_curve_tube(
            "Search_Rim",
            [[math.cos(i * math.tau / 28) * 0.56 - 0.14, 0.0, math.sin(i * math.tau / 28) * 0.56 + 0.16] for i in range(28)],
            bevel_depth=0.11,
            bevel_res=10,
            resolution=14,
            closed=True,
        )
        glass = bmt.build_lathe_profile(
            "Search_Glass",
            [[0.0, -0.08], [0.49, -0.04], [0.49, 0.04], [0.0, 0.08]],
            segments=32,
            location=(-0.14, 0.0, 0.16),
        )
        glass.rotation_euler = (math.radians(90), 0, 0)
        collar = bmt.build_beveled_box("Search_Collar", (0.20, 0.20, 0.18), (0.24, 0, -0.22), bevel_width=0.05, segments=3)
        collar.rotation_euler = (0, math.radians(-45), 0)
        handle = bmt.build_curve_tube(
            "Search_Handle",
            [[0.26, 0.0, -0.24], [0.72, 0.0, -0.70]],
            bevel_depth=0.125,
            bevel_res=10,
            resolution=10,
        )
        set_mat(rim, "brushed_metal", color="#60A5FA", roughness=0.14, metallic=0.88)
        set_mat(glass, "clear_glass", color="#7DD3FC", roughness=0.05, emission=0.22)
        set_mat(collar, "brushed_metal", color="#CBD5E1", roughness=0.16, metallic=0.92)
        set_mat(handle, "automotive_clearcoat", color="#1D4ED8", roughness=0.18, metallic=0.45)
        objs.extend([rim, glass, collar, handle])

    elif name == "security_shield":
        pts = [
            (0.0, 0.0, 0.84),
            (0.64, 0.0, 0.56),
            (0.56, 0.0, -0.10),
            (0.0, 0.0, -0.82),
            (-0.56, 0.0, -0.10),
            (-0.64, 0.0, 0.56),
        ]
        bm = bmesh.new()
        vf = [bm.verts.new((x, -0.18, z)) for x, _, z in pts]
        vb = [bm.verts.new((x, 0.18, z)) for x, _, z in pts]
        bm.faces.new(vf)
        bm.faces.new(list(reversed(vb)))
        for i in range(len(pts)):
            j = (i + 1) % len(pts)
            bm.faces.new((vf[i], vb[i], vb[j], vf[j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new("Shield_Body")
        bm.to_mesh(me)
        bm.free()
        shield = bpy.data.objects.new("Shield_Body", me)
        bpy.context.collection.objects.link(shield)
        bmt.bevel_object(shield, width=0.09, segments=4)
        set_mat(shield, "google_iridescent", color="#10B981", roughness=0.12, metallic=0.45, emission=0.22)
        check = bmt.build_curve_tube(
            "Shield_Check",
            [[-0.28, -0.22, -0.02], [-0.06, -0.22, -0.24], [0.32, -0.22, 0.24]],
            bevel_depth=0.075,
            bevel_res=8,
            resolution=10,
        )
        set_mat(check, "glossy_ceramic", color="#ECFDF5", roughness=0.08, emission=0.35)
        objs.extend([shield, check])

    elif name == "audio_music":
        bar_l = bmt.build_beveled_box("Audio_L", (0.24, 0.26, 0.80), (-0.48, 0, -0.04), bevel_width=0.10, segments=4)
        bar_m = bmt.build_beveled_box("Audio_M", (0.28, 0.30, 1.32), (0.0, 0, 0.0), bevel_width=0.12, segments=4)
        bar_r = bmt.build_beveled_box("Audio_R", (0.24, 0.26, 0.68), (0.48, 0, -0.06), bevel_width=0.10, segments=4)
        arc = bmt.build_curve_tube(
            "Audio_Arc",
            [[-0.70, 0.14, -0.10], [-0.52, 0.14, 0.62], [0.0, 0.14, 0.84], [0.52, 0.14, 0.62], [0.70, 0.14, -0.10]],
            bevel_depth=0.065,
            bevel_res=8,
            resolution=16,
        )
        set_mat(bar_l, "google_iridescent", color="#EC4899", roughness=0.10, emission=0.25)
        set_mat(bar_m, "google_iridescent", color="#A855F7", roughness=0.08, emission=0.30)
        set_mat(bar_r, "google_iridescent", color="#38BDF8", roughness=0.10, emission=0.25)
        set_mat(arc, "brushed_metal", color="#E9D5FF", roughness=0.16, metallic=0.80)
        objs.extend([bar_l, bar_m, bar_r, arc])

    elif name == "docs":
        page = bmt.build_panel_box(
            "Docs_Page", (1.12, 0.24, 1.44), (0, 0, 0),
            bevel_width=0.10, segments=4, inset_thickness=0.09, recess_depth=0.03, panel_axes=("Y",),
        )
        set_mat(page, "google_iridescent", color="#3B82F6", roughness=0.14, metallic=0.16, emission=0.16)
        fold = bmt.build_beveled_box("Docs_Fold", (0.34, 0.26, 0.34), (0.38, -0.03, 0.54), bevel_width=0.05, segments=3)
        set_mat(fold, "glossy_ceramic", color="#93C5FD", roughness=0.12, emission=0.18)
        for i, (w, z) in enumerate([(0.64, 0.24), (0.64, -0.04), (0.44, -0.32)]):
            ln = bmt.build_beveled_box(f"Docs_Line{i}", (w, 0.10, 0.10), (-0.06 if i == 2 else 0.0, -0.15, z), bevel_width=0.035, segments=3)
            set_mat(ln, "glossy_ceramic", color="#EFF6FF", roughness=0.08, emission=0.26)
            objs.append(ln)
        objs.extend([page, fold])

    elif name == "roblox":
        body = bmt.build_panel_box(
            "Rbx_Body", (1.22, 0.40, 1.22), (0, 0, 0),
            bevel_width=0.15, segments=4, inset_thickness=0.12, recess_depth=0.05, panel_axes=("Y",),
        )
        body.rotation_euler = (0, math.radians(-16), 0)
        set_mat(body, "automotive_clearcoat", color="#F43F5E", roughness=0.14, metallic=0.55, emission=0.22)
        hole = bmt.build_beveled_box("Rbx_Center", (0.38, 0.48, 0.38), (0, 0, 0), bevel_width=0.06, segments=3)
        hole.rotation_euler = (0, math.radians(-16), 0)
        set_mat(hole, "anodized_aluminum", color="#0F172A", roughness=0.24, metallic=0.88)
        objs.extend([body, hole])

    elif name == "settings":
        outer = bmt.build_curve_tube(
            "Gear_Ring",
            [[math.cos(i * math.tau / 28) * 0.58, 0.0, math.sin(i * math.tau / 28) * 0.58] for i in range(28)],
            bevel_depth=0.165,
            bevel_res=10,
            resolution=14,
            closed=True,
        )
        set_mat(outer, "brushed_metal", color="#A78BFA", roughness=0.16, metallic=0.88, emission=0.16)
        inner = bmt.build_curve_tube(
            "Gear_Inner",
            [[math.cos(i * math.tau / 20) * 0.28, -0.02, math.sin(i * math.tau / 20) * 0.28] for i in range(20)],
            bevel_depth=0.065,
            bevel_res=8,
            resolution=12,
            closed=True,
        )
        set_mat(inner, "brass_gold", color="#FDE047", roughness=0.14, metallic=0.95)
        objs.extend([outer, inner])
        for i in range(8):
            ang = i * (math.tau / 8.0)
            tooth = bmt.build_beveled_box(
                f"Gear_T{i}",
                (0.25, 0.32, 0.28),
                (math.cos(ang) * 0.74, 0.0, math.sin(ang) * 0.74),
                bevel_width=0.06,
                segments=3,
            )
            tooth.rotation_euler = (0, -ang, 0)
            set_mat(tooth, "brushed_metal", color="#C4B5FD", roughness=0.16, metallic=0.88)
            objs.append(tooth)

    elif name == "system":
        substrate = bmt.build_panel_box(
            "Sys_Sub", (1.28, 0.30, 1.28), (0, 0.04, 0),
            bevel_width=0.12, segments=4, inset_thickness=0.14, recess_depth=0.06, panel_axes=("Y",),
        )
        set_mat(substrate, "anodized_aluminum", color="#0F172A", roughness=0.22, metallic=0.82)
        die = bmt.build_beveled_box("Sys_Die", (0.66, 0.22, 0.66), (0, -0.14, 0), bevel_width=0.08, segments=4)
        set_mat(die, "google_iridescent", color="#0EA5E9", roughness=0.08, metallic=0.60, emission=0.30)
        bolts = bmt.build_radial_bolts("Sys_Pins", count=8, radius=0.46, z=0.0, bolt_r=0.06, bolt_h=0.16, location=(0, -0.12, 0))
        bolts.rotation_euler = (math.radians(90), 0, 0)
        set_mat(bolts, "brass_gold", color="#38BDF8", roughness=0.14, metallic=0.92, emission=0.22)
        objs.extend([substrate, die, bolts])

    return objs


def setup_render(scene, size=HERO_SIZE, samples=10):
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = size
    scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = max(4, int(samples))
    try:
        scene.view_settings.view_transform = "Standard"
    except Exception:
        pass

    world = bpy.data.worlds.new("IconWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.14, 0.18, 0.28, 1.0)
        bg.inputs[1].default_value = 0.72

    # 4-point studio lighting with top specular softbox for liquid-glass / metallic reflections
    for nm, loc, energy, col, sz in [
        ("Key", (2.4, -3.5, 2.9), 155.0, (1.0, 0.98, 0.95), 2.2),
        ("Fill", (-3.0, -2.2, 1.0), 75.0, (0.72, 0.88, 1.0), 3.0),
        ("Rim", (0.4, 3.2, 2.6), 165.0, (0.84, 0.94, 1.0), 2.4),
        ("TopSpec", (-0.8, -1.6, 4.2), 115.0, (1.0, 1.0, 1.0), 1.8),
    ]:
        ld = bpy.data.lights.new(nm, type="AREA")
        ld.energy = energy
        ld.color = col
        ld.size = sz
        lo = bpy.data.objects.new(nm, ld)
        lo.location = Vector(loc)
        lo.rotation_euler = (Vector((0, 0, 0)) - lo.location).to_track_quat("-Z", "Y").to_euler()
        bpy.context.collection.objects.link(lo)

    cam_d = bpy.data.cameras.new("IconCam")
    cam_d.lens = 50.0
    cam = bpy.data.objects.new("IconCam", cam_d)
    cam.location = Vector((0.68, -4.25, 0.56))
    cam.rotation_euler = (Vector((0, 0, 0)) - cam.location).to_track_quat("-Z", "Y").to_euler()
    bpy.context.collection.objects.link(cam)
    scene.camera = cam


ICON_NAMES = [
    "gemini_star",
    "antigravity",
    "terminal",
    "code",
    "browser",
    "files",
    "video",
    "blender_3d",
    "vision_camera",
    "search",
    "security_shield",
    "audio_music",
    "docs",
    "roblox",
    "settings",
    "system",
]


def render_icon_and_strip(name):
    clear_scene()
    scene = bpy.context.scene
    setup_render(scene, size=HERO_SIZE, samples=10)
    objs = build_icon(name)

    pivot = bpy.data.objects.new("IconPivot", None)
    bpy.context.collection.objects.link(pivot)
    for o in objs:
        o.parent = pivot

    # 1. Render 256x256 supersampled RGBA HD hero in dynamic 3/4 pose
    pivot.rotation_euler = Euler((math.radians(8.0), math.radians(-10.0), math.radians(14.0)), "XYZ")
    hero_path = os.path.join(OUT_DIR, f"{name}.png")
    scene.render.filepath = hero_path
    bpy.ops.render.render(write_still=True)
    hero_bytes = os.path.getsize(hero_path)

    # 2. Render 12-frame seamless 3D animated turntable/float strip (144x144 per frame -> 1728x144 RGBA)
    scene.render.resolution_x = STRIP_TILE
    scene.render.resolution_y = STRIP_TILE
    if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 6

    frames = []
    tmp_frame = os.path.join(OUT_DIR, f".tmp_{name}_frame.png")
    try:
        for f_idx in range(STRIP_FRAMES):
            phase = (f_idx / float(STRIP_FRAMES)) * math.tau
            yaw = math.radians(math.sin(phase) * 24.0)
            pitch = math.radians(8.0 + math.cos(phase) * 9.0)
            roll = math.radians(math.sin(phase) * -7.0)
            bob_z = math.sin(phase) * 0.065
            pivot.rotation_euler = Euler((pitch, roll, yaw), "XYZ")
            pivot.location = Vector((0.0, 0.0, bob_z))
            scene.render.filepath = tmp_frame
            bpy.ops.render.render(write_still=True)
            im = bpy.data.images.load(tmp_frame, check_existing=False)
            px = np.array(im.pixels[:], dtype=np.float32).reshape((STRIP_TILE, STRIP_TILE, 4))
            frames.append(px)
            bpy.data.images.remove(im)
    finally:
        if os.path.exists(tmp_frame):
            try:
                os.remove(tmp_frame)
            except Exception:
                pass

    strip_arr = np.concatenate(frames, axis=1)
    strip_w = STRIP_TILE * STRIP_FRAMES
    strip_img = bpy.data.images.new(f"{name}_strip", width=strip_w, height=STRIP_TILE, alpha=True)
    strip_img.pixels[:] = strip_arr.ravel().tolist()
    strip_path = os.path.join(OUT_DIR, f"{name}_strip.png")
    scene.render.resolution_x = strip_w
    scene.render.resolution_y = STRIP_TILE
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    strip_img.save_render(filepath=strip_path, scene=scene)
    bpy.data.images.remove(strip_img)
    strip_bytes = os.path.getsize(strip_path)

    return {
        "name": name,
        "hero_resolution": HERO_SIZE,
        "hero_bytes": hero_bytes,
        "bytes": hero_bytes,
        "strip_file": f"{name}_strip.png",
        "strip_frames": STRIP_FRAMES,
        "strip_tile": STRIP_TILE,
        "strip_bytes": strip_bytes,
    }


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    generated = []
    hero_total = 0
    strip_total = 0
    for name in ICON_NAMES:
        info = render_icon_and_strip(name)
        hero_total += info["hero_bytes"]
        strip_total += info["strip_bytes"]
        generated.append(info)
        print(f"[build_3d_icons] {name}: hero={info['hero_bytes']/1024:.1f}KB strip({STRIP_FRAMES}f)={info['strip_bytes']/1024:.1f}KB")

    manifest = {
        "version": "9.9.3",
        "count": len(generated),
        "hero_resolution": HERO_SIZE,
        "strip_frames": STRIP_FRAMES,
        "strip_tile": STRIP_TILE,
        "hero_bytes": hero_total,
        "strip_bytes": strip_total,
        "total_bytes": hero_total + strip_total,
        "icons": generated,
    }
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(
        f"[build_3d_icons] Generated {len(generated)} HD 3D icons ({hero_total / 1024:.1f} KB heroes + "
        f"{strip_total / 1024:.1f} KB animated 3D strips = {(hero_total + strip_total) / (1024 * 1024):.2f} MB total)."
    )


if __name__ == "__main__":
    main()
