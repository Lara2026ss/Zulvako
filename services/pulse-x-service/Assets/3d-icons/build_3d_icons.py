"""
Zalvryx Plus v9.9.1 — Reproducible Blender 5.3.1 3D Icon Factory for Pulse X HUD.
Reuses studio/scripts/blender_pro/ (bmesh_toolkit, pbr_shaders, studio_rig).
Generates 15 crisp, beveled 3D RGBA icons (96x96 transparent PNG, <= 3 MB total):
  gemini_star, antigravity, terminal, code, browser, files, video, blender_3d,
  vision_camera, search, security_shield, audio_music, docs, roblox, settings.

Usage (from repo root or anywhere):
  blender-launcher.exe --background --factory-startup --python services/pulse-x-service/Assets/3d-icons/build_3d_icons.py
"""

import json
import math
import os
import sys

import bpy
import bmesh
from mathutils import Vector, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PULSE_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
REPO_ROOT = os.path.abspath(os.path.join(PULSE_DIR, "..", ".."))
STUDIO_SCRIPTS = os.path.join(REPO_ROOT, "studio", "scripts")
OUT_DIR = os.path.join(PULSE_DIR, "Assets", "icons3d")

if STUDIO_SCRIPTS not in sys.path:
    sys.path.insert(0, STUDIO_SCRIPTS)

from blender_pro import bmesh_toolkit as bmt, pbr_shaders as pbr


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


def make_star_mesh(name, outer_r=0.95, inner_r=0.28, thickness=0.26, steps_per_quad=12):
    """Build a smooth beveled 3D 4-point Gemini star using superellipse/astroid profile."""
    pts_2d = []
    total = steps_per_quad * 4
    for i in range(total):
        theta = (i / float(total)) * math.tau
        ca = math.cos(theta)
        sa = math.sin(theta)
        # Concave 4-point star profile: sharp-tipped yet organically rounded
        r = inner_r + (outer_r - inner_r) * (math.pow(abs(ca), 1.9) + math.pow(abs(sa), 1.9)) * 0.56
        # Boost axial tips cleanly
        tip = math.pow(max(abs(ca), abs(sa)), 5.0)
        r = r * (0.82 + 0.34 * tip)
        pts_2d.append((ca * r, sa * r))

    bm = bmesh.new()
    top_center = bm.verts.new((0.0, 0.0, thickness))
    bot_center = bm.verts.new((0.0, 0.0, -thickness))
    ring_top = [bm.verts.new((x, y, thickness * 0.24)) for x, y in pts_2d]
    ring_mid = [bm.verts.new((x * 1.03, y * 1.03, 0.0)) for x, y in pts_2d]
    ring_bot = [bm.verts.new((x, y, -thickness * 0.24)) for x, y in pts_2d]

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
    bmt.add_subsurf(obj, levels=1, render_levels=1)
    bmt.ensure_smooth_shading(obj)
    return obj


def build_icon(name):
    objs = []
    if name == "gemini_star":
        s = make_star_mesh("GeminiStar", outer_r=1.02, inner_r=0.30, thickness=0.30)
        set_mat(s, "google_iridescent", color="#4285F4", roughness=0.14, metallic=0.22, emission=0.28)
        objs.append(s)

    elif name == "antigravity":
        ring = bmt.build_curve_tube(
            "AGY_Orbit",
            [[math.cos(i * math.tau / 16) * 0.72, math.sin(i * math.tau / 16) * 0.72, 0.0] for i in range(16)],
            bevel_depth=0.075,
            bevel_res=8,
            resolution=12,
            closed=True,
        )
        ring.rotation_euler = (math.radians(52), math.radians(-22), 0)
        set_mat(ring, "google_iridescent", color="#24C1E0", roughness=0.15, metallic=0.35, emission=0.22)
        core = make_star_mesh("AGY_Core", outer_r=0.66, inner_r=0.24, thickness=0.22)
        set_mat(core, "google_iridescent", color="#9B72CB", roughness=0.12, metallic=0.30, emission=0.30)
        objs.extend([ring, core])

    elif name == "terminal":
        body = bmt.build_beveled_box("Term_Body", (1.42, 0.34, 1.06), (0, 0, 0), bevel_width=0.12, segments=4)
        set_mat(body, "anodized_aluminum", color="#1A222D", roughness=0.26, metallic=0.82)
        chev = bmt.build_curve_tube(
            "Term_Prompt",
            [[-0.36, -0.22, 0.24], [-0.04, -0.22, 0.0], [-0.36, -0.22, -0.24]],
            bevel_depth=0.068,
            bevel_res=6,
            resolution=8,
        )
        set_mat(chev, "emissive_warm", color="#34D399", roughness=0.18, emission=1.2)
        bar = bmt.build_beveled_box("Term_Bar", (0.44, 0.12, 0.11), (0.24, -0.21, -0.20), bevel_width=0.03, segments=2)
        set_mat(bar, "emissive_warm", color="#10B981", roughness=0.18, emission=1.1)
        objs.extend([body, chev, bar])

    elif name == "code":
        left = bmt.build_curve_tube(
            "Code_L",
            [[-0.22, 0.0, 0.42], [-0.66, 0.0, 0.0], [-0.22, 0.0, -0.42]],
            bevel_depth=0.11,
            bevel_res=8,
            resolution=10,
        )
        right = bmt.build_curve_tube(
            "Code_R",
            [[0.22, 0.0, 0.42], [0.66, 0.0, 0.0], [0.22, 0.0, -0.42]],
            bevel_depth=0.11,
            bevel_res=8,
            resolution=10,
        )
        slash = bmt.build_curve_tube(
            "Code_S",
            [[-0.12, -0.06, -0.52], [0.12, -0.06, 0.52]],
            bevel_depth=0.085,
            bevel_res=8,
            resolution=8,
        )
        set_mat(left, "glossy_ceramic", color="#F59E0B", roughness=0.16, metallic=0.35, emission=0.20)
        set_mat(right, "glossy_ceramic", color="#FBBF24", roughness=0.16, metallic=0.35, emission=0.20)
        set_mat(slash, "brushed_metal", color="#FDE68A", roughness=0.20, metallic=0.65, emission=0.25)
        objs.extend([left, right, slash])

    elif name == "browser":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=36, ring_count=20, radius=0.72, location=(0, 0, 0))
        globe = bpy.context.active_object
        globe.name = "Browser_Globe"
        bmt.ensure_smooth_shading(globe)
        set_mat(globe, "google_iridescent", color="#06B6D4", roughness=0.14, metallic=0.25, emission=0.18)
        ring1 = bmt.build_curve_tube(
            "Browser_Eq",
            [[math.cos(i * math.tau / 20) * 0.78, math.sin(i * math.tau / 20) * 0.78, 0.0] for i in range(20)],
            bevel_depth=0.052,
            bevel_res=6,
            resolution=10,
            closed=True,
        )
        ring1.rotation_euler = (math.radians(78), math.radians(18), 0)
        set_mat(ring1, "glossy_ceramic", color="#E0F2FE", roughness=0.12, metallic=0.4)
        objs.extend([globe, ring1])

    elif name == "files":
        back = bmt.build_beveled_box("Files_Back", (1.36, 0.24, 0.96), (0, 0.08, -0.04), bevel_width=0.09, segments=3)
        tab = bmt.build_beveled_box("Files_Tab", (0.52, 0.22, 0.24), (-0.36, 0.08, 0.44), bevel_width=0.06, segments=3)
        front = bmt.build_beveled_box("Files_Front", (1.36, 0.16, 0.78), (0, -0.14, -0.12), bevel_width=0.08, segments=3)
        set_mat(back, "satin_plastic", color="#2563EB", roughness=0.28, metallic=0.1)
        set_mat(tab, "satin_plastic", color="#3B82F6", roughness=0.25, metallic=0.1)
        set_mat(front, "glossy_ceramic", color="#60A5FA", roughness=0.18, metallic=0.15, emission=0.10)
        objs.extend([back, tab, front])

    elif name == "video":
        body = bmt.build_beveled_box("Video_Body", (1.38, 0.34, 0.96), (0, 0, 0), bevel_width=0.16, segments=4)
        set_mat(body, "satin_plastic", color="#E11D48", roughness=0.22, metallic=0.12, emission=0.14)
        bm = bmesh.new()
        tri_pts = [(-0.18, -0.24, 0.26), (-0.18, -0.24, -0.26), (0.30, -0.24, 0.0)]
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
        bmt.bevel_object(play, width=0.04, segments=3)
        set_mat(play, "glossy_ceramic", color="#FFFFFF", roughness=0.10, emission=0.28)
        objs.extend([body, play])

    elif name == "blender_3d":
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.66, location=(0, 0, 0))
        core = bpy.context.active_object
        core.name = "Blender_Core"
        bmt.ensure_smooth_shading(core)
        set_mat(core, "glossy_ceramic", color="#EA580C", roughness=0.16, metallic=0.25, emission=0.22)
        ring = bmt.build_curve_tube(
            "Blender_Ring",
            [[math.cos(i * math.tau / 20) * 0.88, math.sin(i * math.tau / 20) * 0.88, 0.0] for i in range(20)],
            bevel_depth=0.075,
            bevel_res=8,
            resolution=12,
            closed=True,
        )
        ring.rotation_euler = (math.radians(65), math.radians(-20), 0)
        set_mat(ring, "brushed_metal", color="#38BDF8", roughness=0.18, metallic=0.72, emission=0.15)
        objs.extend([core, ring])

    elif name == "vision_camera":
        body = bmt.build_beveled_box("Cam_Body", (1.38, 0.42, 0.90), (0, 0, -0.05), bevel_width=0.12, segments=4)
        hump = bmt.build_beveled_box("Cam_Top", (0.54, 0.36, 0.24), (0, 0, 0.40), bevel_width=0.06, segments=3)
        lens = bmt.build_lathe_profile(
            "Cam_Lens",
            [[0.0, 0.0], [0.32, 0.0], [0.32, 0.22], [0.26, 0.28], [0.0, 0.28]],
            segments=32,
            location=(0, -0.20, -0.04),
        )
        lens.rotation_euler = (math.radians(90), 0, 0)
        set_mat(body, "anodized_aluminum", color="#334155", roughness=0.26, metallic=0.80)
        set_mat(hump, "brushed_metal", color="#94A3B8", roughness=0.22, metallic=0.88)
        set_mat(lens, "frosted_glass", color="#38BDF8", roughness=0.08, metallic=0.30, emission=0.25)
        objs.extend([body, hump, lens])

    elif name == "search":
        rim = bmt.build_curve_tube(
            "Search_Rim",
            [[math.cos(i * math.tau / 24) * 0.52 - 0.14, 0.0, math.sin(i * math.tau / 24) * 0.52 + 0.16] for i in range(24)],
            bevel_depth=0.095,
            bevel_res=8,
            resolution=12,
            closed=True,
        )
        glass = bmt.build_lathe_profile(
            "Search_Glass",
            [[0.0, -0.05], [0.46, -0.05], [0.46, 0.05], [0.0, 0.05]],
            segments=28,
            location=(-0.14, 0.0, 0.16),
        )
        glass.rotation_euler = (math.radians(90), 0, 0)
        handle = bmt.build_curve_tube(
            "Search_Handle",
            [[0.22, 0.0, -0.20], [0.68, 0.0, -0.66]],
            bevel_depth=0.11,
            bevel_res=8,
            resolution=8,
        )
        set_mat(rim, "brushed_metal", color="#60A5FA", roughness=0.18, metallic=0.82)
        set_mat(glass, "frosted_glass", color="#93C5FD", roughness=0.08, emission=0.16)
        set_mat(handle, "anodized_aluminum", color="#1E3A8A", roughness=0.26, metallic=0.55)
        objs.extend([rim, glass, handle])

    elif name == "security_shield":
        pts = [
            (0.0, 0.0, 0.78),
            (0.58, 0.0, 0.52),
            (0.50, 0.0, -0.10),
            (0.0, 0.0, -0.76),
            (-0.50, 0.0, -0.10),
            (-0.58, 0.0, 0.52),
        ]
        bm = bmesh.new()
        vf = [bm.verts.new((x, -0.14, z)) for x, _, z in pts]
        vb = [bm.verts.new((x, 0.14, z)) for x, _, z in pts]
        bm.faces.new(vf)
        bm.faces.new(list(reversed(vb)))
        for i in range(len(pts)):
            j = (i + 1) % len(pts)
            bm.faces.new((vf[i], vb[i], vb[j], vf[j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new("Shield")
        bm.to_mesh(me)
        bm.free()
        shield = bpy.data.objects.new("Shield", me)
        bpy.context.collection.objects.link(shield)
        bmt.bevel_object(shield, width=0.07, segments=3)
        set_mat(shield, "google_iridescent", color="#10B981", roughness=0.16, metallic=0.45, emission=0.20)
        objs.append(shield)

    elif name == "audio_music":
        bar_l = bmt.build_beveled_box("Audio_L", (0.20, 0.22, 0.76), (-0.42, 0, -0.02), bevel_width=0.08, segments=3)
        bar_m = bmt.build_beveled_box("Audio_M", (0.22, 0.24, 1.24), (0.0, 0, 0.0), bevel_width=0.09, segments=3)
        bar_r = bmt.build_beveled_box("Audio_R", (0.20, 0.22, 0.62), (0.42, 0, -0.04), bevel_width=0.08, segments=3)
        set_mat(bar_l, "google_iridescent", color="#EC4899", roughness=0.14, emission=0.22)
        set_mat(bar_m, "google_iridescent", color="#A855F7", roughness=0.12, emission=0.26)
        set_mat(bar_r, "google_iridescent", color="#38BDF8", roughness=0.14, emission=0.22)
        objs.extend([bar_l, bar_m, bar_r])

    elif name == "docs":
        page = bmt.build_beveled_box("Docs_Page", (1.06, 0.18, 1.38), (0, 0, 0), bevel_width=0.09, segments=3)
        set_mat(page, "glossy_ceramic", color="#3B82F6", roughness=0.18, metallic=0.12, emission=0.12)
        for i, z in enumerate((0.28, 0.0, -0.28)):
            ln = bmt.build_beveled_box(f"Docs_Line{i}", (0.64, 0.08, 0.09), (0.0, -0.11, z), bevel_width=0.03, segments=2)
            set_mat(ln, "glossy_ceramic", color="#EFF6FF", roughness=0.12, emission=0.20)
            objs.append(ln)
        objs.append(page)

    elif name == "roblox":
        body = bmt.build_beveled_box("Rbx_Body", (1.16, 0.34, 1.16), (0, 0, 0), bevel_width=0.14, segments=4)
        body.rotation_euler = (0, math.radians(-16), 0)
        set_mat(body, "brushed_metal", color="#F43F5E", roughness=0.20, metallic=0.65, emission=0.18)
        hole = bmt.build_beveled_box("Rbx_Center", (0.36, 0.42, 0.36), (0, 0, 0), bevel_width=0.06, segments=2)
        hole.rotation_euler = (0, math.radians(-16), 0)
        set_mat(hole, "anodized_aluminum", color="#0F172A", roughness=0.30, metallic=0.80)
        objs.extend([body, hole])

    elif name == "settings":
        outer = bmt.build_curve_tube(
            "Gear_Ring",
            [[math.cos(i * math.tau / 24) * 0.56, 0.0, math.sin(i * math.tau / 24) * 0.56] for i in range(24)],
            bevel_depth=0.15,
            bevel_res=8,
            resolution=12,
            closed=True,
        )
        set_mat(outer, "brushed_metal", color="#A78BFA", roughness=0.20, metallic=0.85, emission=0.16)
        objs.append(outer)
        for i in range(8):
            ang = i * (math.tau / 8.0)
            tooth = bmt.build_beveled_box(
                f"Gear_T{i}",
                (0.24, 0.28, 0.28),
                (math.cos(ang) * 0.72, 0.0, math.sin(ang) * 0.72),
                bevel_width=0.05,
                segments=2,
            )
            tooth.rotation_euler = (0, -ang, 0)
            set_mat(tooth, "brushed_metal", color="#C4B5FD", roughness=0.20, metallic=0.85)
            objs.append(tooth)

    return objs


def setup_render(scene, size=96):
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = size
    scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 6
    try:
        scene.view_settings.view_transform = "Standard"
    except Exception:
        pass

    world = bpy.data.worlds.new("IconWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (0.12, 0.14, 0.20, 1.0)
        bg.inputs[1].default_value = 0.55

    # Studio 3-point AREA lighting for rich specular depth
    for nm, loc, energy, col, sz in [
        ("Key", (2.4, -3.4, 2.8), 110.0, (1.0, 0.98, 0.94), 2.2),
        ("Fill", (-2.8, -2.2, 1.2), 55.0, (0.76, 0.88, 1.0), 3.0),
        ("Rim", (0.2, 3.0, 2.4), 125.0, (0.86, 0.92, 1.0), 2.4),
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
    cam_d.lens = 48.0
    cam = bpy.data.objects.new("IconCam", cam_d)
    cam.location = Vector((0.42, -4.15, 0.38))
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
]


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    generated = []
    total_bytes = 0
    for name in ICON_NAMES:
        clear_scene()
        setup_render(bpy.context.scene, size=96)
        build_icon(name)
        out_path = os.path.join(OUT_DIR, f"{name}.png")
        bpy.context.scene.render.filepath = out_path
        bpy.ops.render.render(write_still=True)
        sz = os.path.getsize(out_path)
        total_bytes += sz
        generated.append({"name": name, "bytes": sz})

    manifest = {
        "version": "9.9.1",
        "count": len(generated),
        "total_bytes": total_bytes,
        "icons": generated,
    }
    with open(os.path.join(OUT_DIR, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"[build_3d_icons] Generated {len(generated)} 3D icons ({total_bytes / 1024:.1f} KB total).")


if __name__ == "__main__":
    main()
