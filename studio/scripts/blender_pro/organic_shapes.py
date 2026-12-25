"""Parametric organic shapes for reference-driven, editable Blender builds."""
import math
import bpy
from mathutils import Vector


def _mesh_object(name, vertices, faces, location, subdiv):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    if subdiv:
        mod = obj.modifiers.new('Surface refinement', 'SUBSURF')
        mod.levels = min(2, max(1, int(subdiv)))
        mod.render_levels = mod.levels
    return obj


def superellipsoid(name, size, location=(0, 0, 0), exponent=1.0, taper=0.0, skew=0.0, segments=48, rings=24, subdiv=1):
    """Rounded, tapered volume. Size is the full XYZ extent; skew shifts the top in X."""
    sx, sy, sz = (float(v) * 0.5 for v in size)
    if min(sx, sy, sz) <= 0:
        raise ValueError('size debe contener tres medidas positivas.')
    exponent = max(0.25, min(2.0, float(exponent)))
    taper = max(-0.85, min(0.85, float(taper)))
    segments, rings = max(12, min(128, int(segments))), max(6, min(64, int(rings)))
    def signed_power(v):
        return math.copysign(abs(v) ** exponent, v)
    vertices = [(-skew, 0, -sz)]
    for j in range(1, rings):
        t = -math.pi / 2 + math.pi * j / rings
        z, radial = signed_power(math.sin(t)), signed_power(math.cos(t))
        factor = 1 + taper * z
        for i in range(segments):
            a = 2 * math.pi * i / segments
            vertices.append((sx * radial * signed_power(math.cos(a)) * factor + skew * z,
                             sy * radial * signed_power(math.sin(a)) * factor, sz * z))
    top = len(vertices)
    vertices.append((skew, 0, sz))
    faces = [(0, 1 + (i+1) % segments, 1+i) for i in range(segments)]
    for j in range(rings-2):
        a, b = 1 + j * segments, 1 + (j+1) * segments
        faces.extend((a+i, a+(i+1) % segments, b+(i+1) % segments, b+i) for i in range(segments))
    last = 1 + (rings-2) * segments
    faces.extend((last+i, last+(i+1) % segments, top) for i in range(segments))
    return _mesh_object(name, vertices, faces, location, subdiv)


def organic_sweep(name, points, radii, location=(0, 0, 0), steps=32, sides=24, subdiv=1):
    """Capped Catmull-Rom sweep with a transported elliptical cross-section."""
    if len(points) < 2 or len(points) != len(radii):
        raise ValueError('points y radii deben tener la misma longitud, al menos 2.')
    points = [Vector(p) for p in points]
    radii = [Vector(r) for r in radii]
    if any(len(r) != 2 or min(r) <= 0 for r in radii):
        raise ValueError('Cada radio debe ser un par positivo [rx, ry].')
    steps, sides = max(4, min(256, int(steps))), max(8, min(64, int(sides)))
    def sample(values, t):
        f = max(0.0, min(1.0, t)) * (len(values)-1)
        i = min(int(f), len(values)-2)
        u = f-i
        a, b, c, d = (values[max(0, min(len(values)-1, k))] for k in (i-1, i, i+1, i+2))
        return 0.5 * (2*b + (-a+c)*u + (2*a-5*b+4*c-d)*u*u + (-a+3*b-3*c+d)*u*u*u)
    vertices, faces = [], []
    previous, axis = None, None
    for j in range(steps+1):
        t = j / steps
        tangent = sample(points, min(1, t+0.001)) - sample(points, max(0, t-0.001))
        if tangent.length < 1e-9:
            raise ValueError('El recorrido contiene segmentos degenerados.')
        tangent.normalize()
        if previous is None:
            axis = tangent.cross(Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))).normalized()
        else:
            axis = previous.rotation_difference(tangent) @ axis
            axis = (axis - tangent * axis.dot(tangent)).normalized()
        other = tangent.cross(axis).normalized()
        center, r = sample(points, t), sample(radii, t)
        for i in range(sides):
            a = 2 * math.pi * i / sides
            vertices.append(center + axis * (max(1e-6, r.x) * math.cos(a)) + other * (max(1e-6, r.y) * math.sin(a)))
        previous = tangent
    for j in range(steps):
        for i in range(sides):
            a, b = j*sides+i, j*sides+(i+1) % sides
            faces.append((a, b, b+sides, a+sides))
    faces.append(tuple(reversed(range(sides))))
    faces.append(tuple(steps*sides+i for i in range(sides)))
    return _mesh_object(name, vertices, faces, location, subdiv)
