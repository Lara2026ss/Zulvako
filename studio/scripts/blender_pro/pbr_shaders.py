"""
Zalvryx Plus v9.9.3 — Studio Procedural PBR Material Library (Blender 4.x / 5.x safe).
Always looks up Principled BSDF sockets by name (never hardcoded integer index).
Includes physical micro-imperfections: roughness breakup, Geometry.Pointiness + AmbientOcclusion
edge wear/curvature gleam, clearcoat, metal anisotropy, ceramic/jelly subsurface scattering,
glass IOR refraction, and controlled emission.
"""

import bpy


def _set_input(node, name, value):
    sock = node.inputs.get(name)
    if sock is not None:
        sock.default_value = value
        return True
    return False


def _link(nt, from_node, from_sock_name, to_node, to_sock_name):
    fs = from_node.outputs.get(from_sock_name)
    ts = to_node.inputs.get(to_sock_name)
    if fs is not None and ts is not None:
        nt.links.new(fs, ts)
        return True
    return False


PRESETS = {
    "brushed_metal": {
        "color_a": (0.68, 0.71, 0.75, 1.0),
        "color_b": (0.50, 0.54, 0.58, 1.0),
        "metallic": 0.96,
        "rough_min": 0.18,
        "rough_max": 0.34,
        "scale": 35.0,
        "stretch": (1.0, 14.0, 1.0),
        "bump": 0.04,
        "coat": 0.0,
        "anisotropic": 0.72,
        "edge_wear": 0.24,
    },
    "anodized_aluminum": {
        "color_a": (0.14, 0.16, 0.20, 1.0),
        "color_b": (0.09, 0.11, 0.14, 1.0),
        "metallic": 0.90,
        "rough_min": 0.20,
        "rough_max": 0.36,
        "scale": 80.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.025,
        "coat": 0.16,
        "anisotropic": 0.35,
        "edge_wear": 0.22,
    },
    "brass_gold": {
        "color_a": (0.88, 0.69, 0.34, 1.0),
        "color_b": (0.66, 0.48, 0.18, 1.0),
        "metallic": 1.0,
        "rough_min": 0.12,
        "rough_max": 0.28,
        "scale": 45.0,
        "stretch": (1.0, 8.0, 1.0),
        "bump": 0.028,
        "coat": 0.08,
        "anisotropic": 0.58,
        "edge_wear": 0.20,
    },
    "matte_ceramic": {
        "color_a": (0.88, 0.87, 0.84, 1.0),
        "color_b": (0.76, 0.74, 0.70, 1.0),
        "metallic": 0.0,
        "rough_min": 0.34,
        "rough_max": 0.54,
        "scale": 28.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.032,
        "coat": 0.20,
        "sss": 0.18,
    },
    "glossy_ceramic": {
        "color_a": (0.93, 0.94, 0.96, 1.0),
        "color_b": (0.82, 0.84, 0.88, 1.0),
        "metallic": 0.0,
        "rough_min": 0.05,
        "rough_max": 0.16,
        "scale": 22.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.012,
        "coat": 0.90,
        "sss": 0.22,
    },
    "terracotta_clay": {
        "color_a": (0.68, 0.31, 0.17, 1.0),
        "color_b": (0.48, 0.20, 0.10, 1.0),
        "metallic": 0.0,
        "rough_min": 0.52,
        "rough_max": 0.74,
        "scale": 42.0,
        "stretch": (1.0, 1.2, 1.0),
        "bump": 0.065,
        "coat": 0.06,
        "sss": 0.14,
        "edge_wear": 0.18,
    },
    "automotive_clearcoat": {
        "color_a": (0.09, 0.28, 0.72, 1.0),
        "color_b": (0.04, 0.14, 0.44, 1.0),
        "metallic": 0.62,
        "rough_min": 0.10,
        "rough_max": 0.20,
        "scale": 95.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.008,
        "coat": 1.0,
        "coat_rough": 0.03,
    },
    "satin_plastic": {
        "color_a": (0.18, 0.22, 0.30, 1.0),
        "color_b": (0.12, 0.15, 0.22, 1.0),
        "metallic": 0.0,
        "rough_min": 0.26,
        "rough_max": 0.42,
        "scale": 65.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.02,
        "coat": 0.25,
    },
    "rubber_grip": {
        "color_a": (0.07, 0.07, 0.08, 1.0),
        "color_b": (0.04, 0.04, 0.05, 1.0),
        "metallic": 0.0,
        "rough_min": 0.65,
        "rough_max": 0.88,
        "scale": 120.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.08,
        "coat": 0.0,
    },
    "warm_wood": {
        "color_a": (0.42, 0.24, 0.12, 1.0),
        "color_b": (0.24, 0.12, 0.05, 1.0),
        "metallic": 0.0,
        "rough_min": 0.38,
        "rough_max": 0.62,
        "scale": 12.0,
        "stretch": (1.0, 6.0, 1.0),
        "bump": 0.07,
        "coat": 0.15,
    },
    "fabric_weave": {
        "color_a": (0.20, 0.24, 0.34, 1.0),
        "color_b": (0.12, 0.15, 0.22, 1.0),
        "metallic": 0.0,
        "rough_min": 0.72,
        "rough_max": 0.94,
        "scale": 90.0,
        "stretch": (2.5, 2.5, 1.0),
        "bump": 0.11,
        "coat": 0.0,
    },
    "slate_stone": {
        "color_a": (0.22, 0.23, 0.26, 1.0),
        "color_b": (0.11, 0.12, 0.14, 1.0),
        "metallic": 0.0,
        "rough_min": 0.55,
        "rough_max": 0.82,
        "scale": 18.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.14,
        "coat": 0.0,
    },
    "frosted_glass": {
        "color_a": (0.78, 0.90, 1.0, 1.0),
        "color_b": (0.62, 0.80, 0.96, 1.0),
        "metallic": 0.0,
        "rough_min": 0.14,
        "rough_max": 0.26,
        "scale": 90.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.012,
        "coat": 0.85,
        "coat_rough": 0.04,
        "transmission": 0.86,
        "ior": 1.50,
    },
    "clear_glass": {
        "color_a": (0.88, 0.95, 1.0, 1.0),
        "color_b": (0.78, 0.89, 0.99, 1.0),
        "metallic": 0.0,
        "rough_min": 0.02,
        "rough_max": 0.07,
        "scale": 60.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.004,
        "coat": 1.0,
        "coat_rough": 0.02,
        "transmission": 0.94,
        "ior": 1.52,
    },
    "google_iridescent": {
        "color_a": (0.26, 0.52, 0.98, 1.0),
        "color_b": (0.61, 0.45, 0.82, 1.0),
        "metallic": 0.20,
        "rough_min": 0.05,
        "rough_max": 0.15,
        "scale": 4.5,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.008,
        "coat": 1.0,
        "coat_rough": 0.03,
        "sss": 0.30,
        "emission": (0.24, 0.52, 0.98, 1.0),
        "emission_strength": 0.24,
        "edge_wear": 0.28,
    },
    "google_jelly_gem": {
        "color_a": (0.26, 0.52, 0.96, 1.0),
        "color_b": (0.85, 0.40, 0.44, 1.0),
        "four_color_gemini": True,
        "metallic": 0.12,
        "rough_min": 0.04,
        "rough_max": 0.12,
        "scale": 2.4,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.005,
        "coat": 1.0,
        "coat_rough": 0.02,
        "sss": 0.42,
        "transmission": 0.34,
        "ior": 1.54,
        "emission": (0.25, 0.56, 0.96, 1.0),
        "emission_strength": 0.32,
        "edge_wear": 0.35,
    },
    "emissive_warm": {
        "color_a": (1.0, 0.86, 0.62, 1.0),
        "color_b": (1.0, 0.74, 0.42, 1.0),
        "metallic": 0.0,
        "rough_min": 0.12,
        "rough_max": 0.26,
        "scale": 10.0,
        "stretch": (1.0, 1.0, 1.0),
        "bump": 0.01,
        "coat": 0.2,
        "emission": (1.0, 0.82, 0.52, 1.0),
        "emission_strength": 4.2,
    },
}


def _hex_to_rgba(color):
    if isinstance(color, str):
        h = color.lstrip("#")
        if len(h) == 6:
            r = int(h[0:2], 16) / 255.0
            g = int(h[2:4], 16) / 255.0
            b = int(h[4:6], 16) / 255.0
            return (r, g, b, 1.0)
    if isinstance(color, (list, tuple)):
        if len(color) == 3:
            return (float(color[0]), float(color[1]), float(color[2]), 1.0)
        if len(color) >= 4:
            return (float(color[0]), float(color[1]), float(color[2]), float(color[3]))
    return None


def create_pbr_material(name, preset="anodized_aluminum", base_color=None, roughness=None, metallic=None, emission_strength=None):
    """Create a rich procedural PBR material compatible with Blender 5.x."""
    spec = PRESETS.get(str(preset).lower(), PRESETS["anodized_aluminum"])
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (250, 0)
    _link(nt, bsdf, "BSDF", out, "Surface")

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-850, 0)
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.location = (-650, 0)
    _set_input(mapping, "Scale", spec["stretch"])
    _link(nt, tex_coord, "Object", mapping, "Vector")

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.location = (-430, 120)
    _set_input(noise, "Scale", float(spec["scale"]))
    _set_input(noise, "Detail", 8.0)
    _set_input(noise, "Roughness", 0.58)
    _link(nt, mapping, "Vector", noise, "Vector")

    col_a = _hex_to_rgba(base_color) or spec["color_a"]
    if base_color is not None:
        col_b = (col_a[0] * 0.78, col_a[1] * 0.78, col_a[2] * 0.78, 1.0)
    else:
        col_b = spec["color_b"]

    ramp_col = nt.nodes.new("ShaderNodeValToRGB")
    ramp_col.location = (-180, 220)
    if spec.get("four_color_gemini") and base_color is None:
        # Official Google Gemini 4-color iridescent spectrum: Cyan -> Blue -> Violet -> Coral-Pink
        ramp_col.color_ramp.elements[0].position = 0.10
        ramp_col.color_ramp.elements[0].color = (0.14, 0.76, 0.88, 1.0)  # #24C1E0
        ramp_col.color_ramp.elements[1].position = 0.90
        ramp_col.color_ramp.elements[1].color = (0.85, 0.40, 0.44, 1.0)  # #D96570
        e_blue = ramp_col.color_ramp.elements.new(0.38)
        e_blue.color = (0.26, 0.52, 0.96, 1.0)  # #4285F4
        e_violet = ramp_col.color_ramp.elements.new(0.66)
        e_violet.color = (0.61, 0.45, 0.80, 1.0)  # #9B72CB
        grad = nt.nodes.new("ShaderNodeTexGradient")
        grad.gradient_type = "DIAGONAL"
        grad.location = (-430, 280)
        _link(nt, tex_coord, "Generated", grad, "Vector")
        _link(nt, grad, "Fac", ramp_col, "Fac")
    else:
        ramp_col.color_ramp.elements[0].position = 0.25
        ramp_col.color_ramp.elements[0].color = col_b
        ramp_col.color_ramp.elements[1].position = 0.78
        ramp_col.color_ramp.elements[1].color = col_a
        _link(nt, noise, "Fac", ramp_col, "Fac")

    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.location = (-180, 420)
    ao.samples = 4
    _set_input(ao, "Distance", 0.25)
    _link(nt, ramp_col, "Color", ao, "Color")

    mix_ao = nt.nodes.new("ShaderNodeMix")
    mix_ao.data_type = "RGBA"
    mix_ao.blend_type = "MULTIPLY"
    mix_ao.location = (20, 260)
    _set_input(mix_ao, "Factor", 0.26)
    _link(nt, ramp_col, "Color", mix_ao, "A")
    _link(nt, ao, "AO", mix_ao, "B")

    # Geometry.Pointiness edge wear / bevel highlight
    wear_amt = float(spec.get("edge_wear", 0.14))
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    geom.location = (-420, 470)
    wear_ramp = nt.nodes.new("ShaderNodeValToRGB")
    wear_ramp.location = (-180, 560)
    wear_ramp.color_ramp.elements[0].position = 0.49
    wear_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    wear_ramp.color_ramp.elements[1].position = 0.58
    wear_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    _link(nt, geom, "Pointiness", wear_ramp, "Fac")

    mix_wear = nt.nodes.new("ShaderNodeMix")
    mix_wear.data_type = "RGBA"
    mix_wear.blend_type = "SCREEN"
    mix_wear.location = (130, 280)
    _set_input(mix_wear, "Factor", wear_amt)
    _link(nt, mix_ao, "Result", mix_wear, "A")
    _link(nt, wear_ramp, "Color", mix_wear, "B")
    _link(nt, mix_wear, "Result", bsdf, "Base Color")

    # Micro-roughness variation via MapRange
    r_min = spec["rough_min"] if roughness is None else max(0.02, float(roughness) - 0.08)
    r_max = spec["rough_max"] if roughness is None else min(0.98, float(roughness) + 0.08)
    mr = nt.nodes.new("ShaderNodeMapRange")
    mr.location = (-160, -40)
    _set_input(mr, "From Min", 0.2)
    _set_input(mr, "From Max", 0.8)
    _set_input(mr, "To Min", r_min)
    _set_input(mr, "To Max", r_max)
    _link(nt, noise, "Fac", mr, "Value")
    _link(nt, mr, "Result", bsdf, "Roughness")

    # Procedural Bump micro-relief
    bump = nt.nodes.new("ShaderNodeBump")
    bump.location = (-20, -240)
    _set_input(bump, "Strength", float(spec["bump"]))
    _set_input(bump, "Distance", 0.008)
    _link(nt, noise, "Fac", bump, "Height")
    _link(nt, bump, "Normal", bsdf, "Normal")

    _set_input(bsdf, "Metallic", float(spec["metallic"] if metallic is None else metallic))
    if spec.get("anisotropic", 0.0) > 0.0:
        _set_input(bsdf, "Anisotropic", float(spec["anisotropic"]))
    if spec.get("sss", 0.0) > 0.0:
        _set_input(bsdf, "Subsurface Weight", float(spec["sss"]))
        _set_input(bsdf, "Subsurface Scale", 0.035)
    if spec.get("coat", 0.0) > 0.0:
        _set_input(bsdf, "Coat Weight", float(spec["coat"]))
        _set_input(bsdf, "Coat Roughness", float(spec.get("coat_rough", 0.06)))
    if spec.get("transmission", 0.0) > 0.0:
        _set_input(bsdf, "Transmission Weight", float(spec["transmission"]))
        _set_input(bsdf, "IOR", float(spec.get("ior", 1.50)))
    if spec.get("emission") is not None or emission_strength is not None:
        em_col = spec.get("emission") or col_a
        _set_input(bsdf, "Emission Color", em_col)
        _set_input(
            bsdf,
            "Emission Strength",
            float(spec.get("emission_strength", 1.0) if emission_strength is None else emission_strength),
        )

    return mat


def assign_material(obj, mat):
    if not obj or obj.type != "MESH" or mat is None:
        return obj
    if len(obj.data.materials) == 0:
        obj.data.materials.append(mat)
    else:
        obj.data.materials[0] = mat
    return obj
