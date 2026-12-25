"""
Zulvako Blender Pro — Studio-Grade Sonic the Hedgehog Builder v4 (Blender 5.x safe).
Uses Voxel Remesh + Laplacian Smooth (fuse_and_remesh_organic) to fuse head+quills+ears
and torso+spines+tail into SEAMLESS continuous sculpted meshes with zero sphere-bashing seams,
plus AmbientOcclusion crevice darkening, curved L-cyclorama compatibility, and Mixamo rig.
"""

import math
import bpy
import bmesh
from mathutils import Vector, Euler

from . import bmesh_toolkit as bmt
from . import pbr_shaders as pbr


def _make_uv_sphere(name, radius=0.1, scale=(1, 1, 1), location=(0, 0, 0), rotation_deg=(0, 0, 0), segments=32, rings=20):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=float(radius))
    for v in bm.verts:
        v.co.x *= float(scale[0])
        v.co.y *= float(scale[1])
        v.co.z *= float(scale[2])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    obj.rotation_euler = Euler([math.radians(a) for a in rotation_deg], "XYZ")
    bpy.context.collection.objects.link(obj)
    bmt.ensure_smooth_shading(obj)
    return obj


def _make_solid_mat(name, rgba, roughness=0.35, metallic=0.0, coat=0.0, sss=0.0, ao_dist=0.18, ao_fac=0.38):
    """AgX-calibrated PBR material with Ambient Occlusion crevice darkening & micro-roughness noise."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    # Ambient Occlusion crevice shading (huge visual upgrade in Cycles & EEVEE)
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples = 8
    ao.inputs["Distance"].default_value = float(ao_dist)
    ao.inputs["Color"].default_value = rgba

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = float(ao_fac)
    mix.inputs["A"].default_value = rgba
    nt.links.new(ao.outputs["AO"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])

    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 46.0
    noise.inputs["Detail"].default_value = 7.0
    noise.inputs["Roughness"].default_value = 0.55
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])

    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = 0.22
    mr.inputs["From Max"].default_value = 0.78
    mr.inputs["To Min"].default_value = max(0.03, roughness - 0.06)
    mr.inputs["To Max"].default_value = min(0.95, roughness + 0.06)
    nt.links.new(noise.outputs["Fac"], mr.inputs["Value"])
    nt.links.new(mr.outputs["Result"], bsdf.inputs["Roughness"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.012
    bump.inputs["Distance"].default_value = 0.003
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Metallic"].default_value = float(metallic)
    if coat > 0.0 and bsdf.inputs.get("Coat Weight"):
        bsdf.inputs["Coat Weight"].default_value = float(coat)
        bsdf.inputs["Coat Roughness"].default_value = 0.07
    if sss > 0.0 and bsdf.inputs.get("Subsurface Weight"):
        bsdf.inputs["Subsurface Weight"].default_value = float(sss)
        bsdf.inputs["Subsurface Scale"].default_value = 0.016
    return mat


def _make_tapered_quill(name, points, radii, bevel_res=12):
    n_ring = max(10, int(bevel_res))
    profiles = []
    pts = [Vector(p) for p in points]
    for idx, (pt, rad) in enumerate(zip(pts, radii)):
        if idx == 0:
            tangent = (pts[1] - pts[0]).normalized()
        elif idx == len(pts) - 1:
            tangent = (pts[-1] - pts[-2]).normalized()
        else:
            tangent = (pts[idx + 1] - pts[idx - 1]).normalized()
        up = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
        side = tangent.cross(up).normalized()
        up_ortho = side.cross(tangent).normalized()
        r = max(0.004, float(rad))
        ring = []
        for k in range(n_ring):
            ang = (k / float(n_ring)) * math.tau
            p = pt + side * (math.cos(ang) * r) + up_ortho * (math.sin(ang) * r)
            ring.append((p.x, p.y, p.z))
        profiles.append(ring)
    return bmt.build_loft_mesh(name, profiles, closed_loop=False, cap_ends=True, subsurf_levels=1)


def _make_cone_ear(name, radius=0.075, depth=0.17, scale=(0.85, 0.55, 1.0), location=(0, 0, 0), rotation_deg=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=22, radius1=float(radius), radius2=0.010, depth=float(depth))
    for v in bm.verts:
        v.co.x *= float(scale[0])
        v.co.y *= float(scale[1])
        v.co.z *= float(scale[2])
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.008, segments=2, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    obj.rotation_euler = Euler([math.radians(a) for a in rotation_deg], "XYZ")
    bpy.context.collection.objects.link(obj)
    bmt.ensure_smooth_shading(obj)
    return obj


def _make_oval_sole(name, rx=0.092, ry=0.195, height=0.032, location=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=32, radius1=1.0, radius2=0.96, depth=float(height))
    for v in bm.verts:
        v.co.x *= float(rx)
        v.co.y *= float(ry)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.007, segments=2, affect="EDGES", clamp_overlap=True)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    obj.location = Vector(location)
    bpy.context.collection.objects.link(obj)
    bmt.ensure_smooth_shading(obj)
    return obj


def build_sonic_model(scale=1.0, collection_name="Sonic_The_Hedgehog", add_armature=False):
    """Build studio-grade Sonic v4 with Voxel-Remeshed continuous head/quills/ears & torso/spines."""
    s = float(scale)
    parts = []

    mat_blue = _make_solid_mat("Sonic_RoyalBlue", (0.010, 0.088, 0.66, 1.0), roughness=0.34, metallic=0.04, coat=0.22, ao_dist=0.22, ao_fac=0.45)
    mat_tan = _make_solid_mat("Sonic_TanSkin", (0.86, 0.56, 0.34, 1.0), roughness=0.44, sss=0.14, ao_dist=0.14, ao_fac=0.35)
    mat_white = _make_solid_mat("Sonic_White", (0.94, 0.95, 0.97, 1.0), roughness=0.38, coat=0.08, ao_dist=0.14, ao_fac=0.30)
    mat_red = _make_solid_mat("Sonic_ShoeRed", (0.72, 0.016, 0.020, 1.0), roughness=0.20, metallic=0.08, coat=0.72, ao_dist=0.16, ao_fac=0.40)
    mat_sole = _make_solid_mat("Sonic_SoleGrey", (0.58, 0.61, 0.65, 1.0), roughness=0.74, ao_dist=0.12, ao_fac=0.38)
    mat_gold = _make_solid_mat("Sonic_GoldBuckle", (0.92, 0.68, 0.12, 1.0), roughness=0.18, metallic=1.0, coat=0.25)
    mat_green = _make_solid_mat("Sonic_EmeraldIris", (0.018, 0.64, 0.18, 1.0), roughness=0.05, coat=0.95)
    mat_black = _make_solid_mat("Sonic_GlossBlack", (0.012, 0.015, 0.022, 1.0), roughness=0.06, coat=0.85)

    def _add(obj, mat):
        pbr.assign_material(obj, mat)
        parts.append(obj)
        return obj

    # 1. SEAMLESS FUSED HEAD + 6 QUILLS + 2 EARS (Voxel Remesh + Smooth = zero primitive seams!)
    head_parts = [
        _make_uv_sphere("_S_HeadCore", radius=0.242 * s, scale=(1.04, 1.02, 0.98), location=(0, 0, 0.86 * s)),
        _make_tapered_quill("_S_QT_C", [(0, 0.01*s, 1.00*s), (0, 0.24*s, 0.99*s), (0, 0.46*s, 0.85*s), (0, 0.59*s, 0.65*s)], [0.130*s, 0.105*s, 0.062*s, 0.014*s]),
        _make_tapered_quill("_S_QT_L", [(-0.08*s, 0.02*s, 0.97*s), (-0.19*s, 0.23*s, 0.94*s), (-0.27*s, 0.43*s, 0.80*s), (-0.30*s, 0.56*s, 0.63*s)], [0.112*s, 0.090*s, 0.054*s, 0.012*s]),
        _make_tapered_quill("_S_QT_R", [(0.08*s, 0.02*s, 0.97*s), (0.19*s, 0.23*s, 0.94*s), (0.27*s, 0.43*s, 0.80*s), (0.30*s, 0.56*s, 0.63*s)], [0.112*s, 0.090*s, 0.054*s, 0.012*s]),
        _make_tapered_quill("_S_QL_C", [(0, 0.08*s, 0.82*s), (0, 0.32*s, 0.74*s), (0, 0.48*s, 0.61*s)], [0.098*s, 0.072*s, 0.014*s]),
        _make_tapered_quill("_S_QL_L", [(-0.10*s, 0.07*s, 0.80*s), (-0.23*s, 0.28*s, 0.71*s), (-0.29*s, 0.43*s, 0.59*s)], [0.092*s, 0.064*s, 0.012*s]),
        _make_tapered_quill("_S_QL_R", [(0.10*s, 0.07*s, 0.80*s), (0.23*s, 0.28*s, 0.71*s), (0.29*s, 0.43*s, 0.59*s)], [0.092*s, 0.064*s, 0.012*s]),
        _make_cone_ear("_S_Ear_L", radius=0.076*s, depth=0.19*s, scale=(0.88, 0.55, 1.0), location=(-0.145*s, -0.01*s, 1.07*s), rotation_deg=(4, -22, 8)),
        _make_cone_ear("_S_Ear_R", radius=0.076*s, depth=0.19*s, scale=(0.88, 0.55, 1.0), location=(0.145*s, -0.01*s, 1.07*s), rotation_deg=(4, 22, -8)),
    ]
    fused_head = bmt.fuse_and_remesh_organic(
        "Sonic_Head_Sculpted",
        head_parts,
        voxel_size=0.010 * s,
        smooth_iterations=9,
        smooth_factor=0.55,
    )
    _add(fused_head, mat_blue)

    # Inner ears
    for side, sx in (("L", -1.0), ("R", 1.0)):
        _add(_make_cone_ear(f"Sonic_InnerEar_{side}", radius=0.042*s, depth=0.12*s, scale=(0.76, 0.36, 1.0), location=(sx*0.145*s, -0.036*s, 1.068*s), rotation_deg=(4, sx*22, sx*-8)), mat_tan)

    # 2. SEAMLESS FUSED TORSO + BACK SPINE + TAIL
    torso_parts = [
        _make_uv_sphere("_S_TorsoCore", radius=0.154 * s, scale=(0.90, 0.86, 1.16), location=(0, 0.0, 0.525*s)),
        _make_tapered_quill("_S_BackSp", [(0, 0.08*s, 0.60*s), (0, 0.25*s, 0.56*s)], [0.062*s, 0.010*s]),
        _make_tapered_quill("_S_Tail", [(0, 0.08*s, 0.42*s), (0, 0.24*s, 0.45*s)], [0.054*s, 0.010*s]),
    ]
    fused_torso = bmt.fuse_and_remesh_organic(
        "Sonic_Torso_Sculpted",
        torso_parts,
        voxel_size=0.009 * s,
        smooth_iterations=7,
        smooth_factor=0.5,
    )
    _add(fused_torso, mat_blue)

    # 3. Fused connected eye mask conformed cleanly onto Sonic_Head_Sculpted via slight proud projection
    eye_mask = bmt.fuse_and_remesh_organic(
        "Sonic_EyeMask",
        [
            _make_uv_sphere("_EM_B", radius=0.104*s, scale=(1.18, 0.44, 0.80), location=(0, -0.205*s, 0.892*s)),
            _make_uv_sphere("_EM_L", radius=0.098*s, scale=(0.82, 0.44, 1.06), location=(-0.068*s, -0.205*s, 0.900*s)),
            _make_uv_sphere("_EM_R", radius=0.098*s, scale=(0.82, 0.44, 1.06), location=(0.068*s, -0.205*s, 0.900*s)),
        ],
        voxel_size=0.008 * s,
        smooth_iterations=8,
        smooth_factor=0.5,
    )
    _add(eye_mask, mat_white)

    for side, sx in (("L", -1.0), ("R", 1.0)):
        _add(_make_uv_sphere(f"Sonic_Iris_{side}", radius=0.047*s, scale=(0.68, 0.34, 1.16), location=(sx*0.056*s, -0.244*s, 0.892*s)), mat_green)
        _add(_make_uv_sphere(f"Sonic_Pupil_{side}", radius=0.029*s, scale=(0.62, 0.36, 1.14), location=(sx*0.052*s, -0.255*s, 0.890*s)), mat_black)
        _add(_make_uv_sphere(f"Sonic_Catchlight_{side}", radius=0.012*s, scale=(0.8, 0.4, 0.9), location=(sx*0.042*s, -0.266*s, 0.914*s)), mat_white)

    # 4. Muzzle, glossy black nose & smirk
    _add(_make_uv_sphere("Sonic_Muzzle", radius=0.132*s, scale=(1.28, 0.68, 0.66), location=(0, -0.172*s, 0.770*s)), mat_tan)
    _add(_make_uv_sphere("Sonic_Nose", radius=0.031*s, scale=(0.86, 1.38, 0.76), location=(0, -0.280*s, 0.806*s)), mat_black)
    _add(bmt.build_curve_tube(
        "Sonic_Smile",
        [(-0.072*s, -0.252*s, 0.748*s), (-0.012*s, -0.268*s, 0.736*s), (0.055*s, -0.254*s, 0.750*s)],
        bevel_depth=0.006*s, bevel_res=6, resolution=12
    ), mat_black)

    # 5. Peach belly
    _add(_make_uv_sphere("Sonic_Belly", radius=0.116*s, scale=(0.88, 0.54, 1.05), location=(0, -0.094*s, 0.515*s)), mat_tan)

    # 6. Arms + fused white gloves
    for side, sx in (("L", -1.0), ("R", 1.0)):
        _add(bmt.build_curve_tube(
            f"Sonic_Arm_{side}",
            [(sx*0.12*s, 0.0, 0.61*s), (sx*0.23*s, -0.02*s, 0.52*s), (sx*0.29*s, -0.06*s, 0.42*s)],
            bevel_depth=0.032*s, bevel_res=10, resolution=14
        ), mat_tan)
        glove = bmt.fuse_and_remesh_organic(
            f"Sonic_Glove_{side}",
            [
                _make_uv_sphere(f"_GC_{side}", radius=0.058*s, scale=(1.05, 1.05, 0.72), location=(sx*0.29*s, -0.06*s, 0.425*s), rotation_deg=(12, sx*24, 0)),
                _make_uv_sphere(f"_GH_{side}", radius=0.088*s, scale=(0.95, 1.08, 0.88), location=(sx*0.335*s, -0.085*s, 0.365*s), rotation_deg=(15, sx*18, 0)),
                _make_uv_sphere(f"_GT_{side}", radius=0.036*s, scale=(0.9, 1.45, 0.85), location=(sx*0.285*s, -0.14*s, 0.38*s), rotation_deg=(0, sx*-20, 0)),
            ],
            voxel_size=0.008 * s,
            smooth_iterations=6,
            smooth_factor=0.5,
        )
        _add(glove, mat_white)

    # 7. Legs + socks + sneakers
    for side, sx in (("L", -1.0), ("R", 1.0)):
        _add(bmt.build_curve_tube(
            f"Sonic_Leg_{side}",
            [(sx*0.078*s, 0.0, 0.41*s), (sx*0.088*s, -0.01*s, 0.25*s), (sx*0.092*s, 0.0, 0.12*s)],
            bevel_depth=0.038*s, bevel_res=10, resolution=12
        ), mat_blue)
        _add(_make_uv_sphere(f"Sonic_SockCuff_{side}", radius=0.066*s, scale=(1.08, 1.12, 0.70), location=(sx*0.092*s, 0.0, 0.138*s)), mat_white)
        _add(_make_uv_sphere(f"Sonic_Shoe_{side}", radius=0.102*s, scale=(0.92, 1.88, 0.74), location=(sx*0.094*s, -0.078*s, 0.078*s)), mat_red)
        _add(_make_uv_sphere(f"Sonic_ShoeStrap_{side}", radius=0.098*s, scale=(0.99, 0.34, 0.78), location=(sx*0.094*s, -0.080*s, 0.079*s)), mat_white)
        _add(bmt.build_beveled_box(f"Sonic_ShoeBuckle_{side}", size=(0.018*s, 0.044*s, 0.042*s), location=(sx*0.188*s, -0.080*s, 0.082*s), bevel_width=0.005*s, segments=2), mat_gold)
        _add(_make_oval_sole(f"Sonic_ShoeSole_{side}", rx=0.090*s, ry=0.188*s, height=0.032*s, location=(sx*0.094*s, -0.078*s, 0.016*s)), mat_sole)

    bmt.ground_objects_to_z(parts, 0.0)
    bmt.auto_smart_uv(parts)
    bmt.organize_into_collection(collection_name, parts)

    armature = None
    if add_armature:
        armature = bmt.create_humanoid_armature(name="Sonic_Rig", height=1.22 * s)
    return parts, armature
