"""World-space evaluated mesh contact measurements for Blender assembly checks."""
from mathutils.bvhtree import BVHTree


def evaluated_surface(obj, depsgraph):
    return evaluated_surface_group([obj], depsgraph)


def evaluated_surface_group(objects, depsgraph):
    vertices, faces = [], []
    for obj in objects:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        try:
            offset = len(vertices)
            vertices.extend(evaluated.matrix_world @ v.co for v in mesh.vertices)
            faces.extend(tuple(i + offset for i in p.vertices) for p in mesh.polygons)
        finally:
            evaluated.to_mesh_clear()
    if not vertices or not faces:
        raise ValueError('Grupo de mallas vacío.')
    return BVHTree.FromPolygons(vertices, faces), vertices


def surface_gap_mm(surface_a, surface_b, sample_limit=20000):
    """Intersection is exact; otherwise nearest vertex-to-surface distance is an upper bound."""
    tree_a, verts_a = surface_a
    tree_b, verts_b = surface_b
    if tree_a.overlap(tree_b):
        return 0.0, 'surface_intersection'
    best = float('inf')
    for vertices, tree in ((verts_a, tree_b), (verts_b, tree_a)):
        step = max(1, (len(vertices) + sample_limit - 1) // sample_limit)
        for v in vertices[::step]:
            nearest = tree.find_nearest(v)
            if nearest[0] is not None:
                best = min(best, nearest[3])
    if best == float('inf'):
        raise ValueError('No se pudo medir la distancia entre superficies.')
    return best * 1000.0, 'sampled_vertex_to_surface_upper_bound'
