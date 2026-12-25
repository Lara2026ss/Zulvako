"""Image measurements and editable, explicitly 2.5D reference reconstruction."""
import math
import bpy
import numpy as np


def sample_image(path, max_dim=192, threshold=0.16):
    image = bpy.data.images.load(path, check_existing=False)
    width, height = map(int, image.size)
    if min(width, height) < 2:
        raise ValueError('La imagen debe tener al menos 2 píxeles por lado.')
    pixels = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(height, width, 4)
    factor = min(1.0, max_dim / max(width, height))
    xs = np.linspace(0, width - 1, max(2, round(width * factor))).astype(int)
    ys = np.linspace(0, height - 1, max(2, round(height * factor))).astype(int)
    grid = pixels[ys[:, None], xs[None, :], :].copy()
    alpha = grid[:, :, 3]
    border = np.concatenate((grid[0, :, :3], grid[-1, :, :3], grid[:, 0, :3], grid[:, -1, :3]))
    background = np.median(border, axis=0)
    if float(alpha.min()) < 0.95:
        score = alpha - 0.25
        method = 'alpha'
    else:
        score = np.linalg.norm(grid[:, :, :3] - background, axis=2) - threshold
        method = 'border_color'
    return image, grid, score, (width, height), background, method


def describe_image(path, thumb_path=None, threshold=0.16):
    image, grid, score, size, background, method = sample_image(path, 192, threshold)
    mask = score > 0
    yy, xx = np.where(mask)
    h, w = mask.shape
    warnings = []
    fraction = float(mask.mean())
    if fraction < 0.01 or fraction > 0.95:
        warnings.append('No se separa bien el sujeto del fondo. Ajusta el umbral o aporta PNG con transparencia.')
    if len(xx):
        bounds = [float(xx.min() / (w-1)), float(yy.min() / (h-1)),
                  float(xx.max() / (w-1)), float(yy.max() / (h-1))]
        colors = grid[mask, :3]
        bins = np.minimum((colors * 5).astype(int), 4)
        keys = bins[:, 0] * 25 + bins[:, 1] * 5 + bins[:, 2]
        ids, counts = np.unique(keys, return_counts=True)
        palette = []
        for idx in np.argsort(counts)[::-1][:8]:
            rgb = colors[keys == ids[idx]].mean(axis=0)
            palette.append({'rgb_linear': [round(float(c), 4) for c in rgb],
                            'fraction': round(float(counts[idx] / len(colors)), 4)})
    else:
        bounds, palette = None, []
    rows = []
    for row in np.array_split(mask, min(12, h)):
        _, cols = np.where(row)
        rows.append([round(float(cols.min() / (w-1)), 3), round(float(cols.max() / (w-1)), 3)] if len(cols) else None)
    if thumb_path:
        image.scale(max(2, round(size[0] * min(1, 768 / max(size)))),
                    max(2, round(size[1] * min(1, 768 / max(size)))))
        image.filepath_raw = thumb_path
        image.file_format = 'PNG'
        image.save()
    return {'kind': 'image', 'size_px': list(size), 'aspect': round(size[0] / size[1], 4),
            'mask_method': method, 'foreground_fraction': round(fraction, 4),
            'bounds_uv_bottom_left': bounds, 'silhouette_rows_bottom_to_top': rows,
            'palette_linear': palette, 'background_linear': list(map(float, background)),
            'warnings': warnings, 'limitations': ['Una imagen no determina profundidad ni caras ocultas.']}


def build_relief(path, width_m=2.0, depth_m=0.2, resolution=192, threshold=0.16):
    image, grid, score, size, _, method = sample_image(path, resolution, threshold)
    if not 0.01 < float((score > 0).mean()) < 0.95:
        raise ValueError('No se pudo aislar la silueta. Usa transparencia o ajusta threshold.')
    h, w = score.shape
    height = width_m * size[1] / size[0]
    # Distance to background gives a rounded front instead of luminance-as-depth.
    dist = np.where(score > 0, float(w+h), 0.0)
    for y in range(h):
        for x in range(w):
            if dist[y, x]:
                dist[y, x] = min(dist[y, x], 1 + (dist[y-1, x] if y else 0),
                                 1 + (dist[y, x-1] if x else 0))
    for y in range(h-1, -1, -1):
        for x in range(w-1, -1, -1):
            if dist[y, x]:
                dist[y, x] = min(dist[y, x], 1 + (dist[y+1, x] if y+1 < h else 0),
                                 1 + (dist[y, x+1] if x+1 < w else 0))
    dist /= max(1.0, float(dist.max()))
    verts, uvs, faces, cache = [], [], [], {}

    def vertex(key, u, v, d):
        if key not in cache:
            cache[key] = len(verts)
            y = -depth_m * (0.08 + 0.92 * math.sqrt(max(0.0, d)))
            verts.append(((u - 0.5) * width_m, y, v * height))
            uvs.append((u, v))
        return cache[key]

    def point(i):
        y, x = divmod(i, w)
        return x / (w-1), y / (h-1), float(dist[y, x]), float(score[y, x])

    def corner(i):
        u, v, d, _ = point(i)
        return vertex(('p', i), u, v, d)

    def crossing(a, b):
        au, av, ad, sa = point(a)
        bu, bv, bd, sb = point(b)
        t = sa / (sa - sb)
        return vertex(('e', min(a, b), max(a, b)), au+(bu-au)*t, av+(bv-av)*t, ad+(bd-ad)*t)

    for y in range(h-1):
        for x in range(w-1):
            a = y*w+x
            for tri in ((a, a+1, a+w+1), (a, a+w+1, a+w)):
                poly = []
                for j in range(3):
                    i, k = tri[j], tri[(j+1) % 3]
                    inside, next_inside = point(i)[3] > 0, point(k)[3] > 0
                    if inside:
                        poly.append(corner(i))
                    if inside != next_inside:
                        poly.append(crossing(i, k))
                if len(poly) >= 3:
                    faces.append(tuple(poly))
    if not faces:
        raise ValueError('La silueta no contiene caras.')
    edges = {}
    for face in faces:
        for i, a in enumerate(face):
            b = face[(i+1) % len(face)]
            key = tuple(sorted((a, b)))
            if key in edges:
                edges[key] = None
            else:
                edges[key] = (a, b)
    n = len(verts)
    verts += [(x, depth_m * 0.08, z) for x, _, z in verts]
    uvs += list(uvs)
    faces += [tuple(i+n for i in reversed(f)) for f in list(faces)]
    faces += [(b, a, a+n, b+n) for e in edges.values() if e for a, b in [e]]
    # Ground the subject while preserving the image UV coordinates.
    bottom = min(v[2] for v in verts)
    verts = [(x, y, z-bottom) for x, y, z in verts]
    mesh = bpy.data.meshes.new('ReferenceRelief')
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    uv = mesh.uv_layers.new(name='UVMap')
    for loop in mesh.loops:
        uv.data[loop.index].uv = uvs[loop.vertex_index]
    mesh.polygons.foreach_set('use_smooth', [True] * len(mesh.polygons))
    obj = bpy.data.objects.new('Reference | editable relief', mesh)
    bpy.context.scene.collection.objects.link(obj)
    mat = bpy.data.materials.new('Reference color | PBR')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = 0.58
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = image
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 180
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.06
    bump.inputs['Distance'].default_value = width_m * 0.0004
    nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    mesh.materials.append(mat)
    image.pack()
    return obj, {'mode': 'relief', 'depth_method': 'silhouette_distance', 'mask_method': method,
                 'source_size': list(size), 'grid': [w, h], 'vertices': len(verts), 'faces': len(faces),
                 'limitations': ['Relieve 2.5D con reverso plano. Requiere modelado adicional para una figura 3D completa.']}
