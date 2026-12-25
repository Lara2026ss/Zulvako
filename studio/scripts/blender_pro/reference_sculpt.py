"""Reference-derived volumes. Orthographic masks require aligned, cropped views."""
import math
import bpy
import numpy as np


def load_reference(path, crop=None, threshold=0.16, max_dim=192):
    image = bpy.data.images.load(path, check_existing=False)
    w, h = map(int, image.size)
    if min(w, h) < 2:
        raise ValueError("La imagen es demasiado pequeña.")
    pixels = np.empty(w * h * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    pixels = pixels.reshape(h, w, 4)
    if crop is None:
        crop = [0, 0, w, h]
    if len(crop) != 4:
        raise ValueError("crop debe ser [izquierda, arriba, derecha, abajo] en píxeles.")
    l, t, r, b = map(int, crop)
    if not (0 <= l < r <= w and 0 <= t < b <= h and r-l >= 2 and b-t >= 2):
        raise ValueError("El recorte queda fuera de la imagen.")
    region = pixels[h-b:h-t, l:r]
    rh, rw = region.shape[:2]
    factor = min(1.0, max_dim / max(rh, rw))
    xs = np.linspace(0, rw-1, max(2, round(rw*factor))).astype(int)
    ys = np.linspace(0, rh-1, max(2, round(rh*factor))).astype(int)
    grid = region[ys[:, None], xs[None, :]].copy()
    alpha = grid[:, :, 3]
    border = np.concatenate((grid[0, :, :3], grid[-1, :, :3], grid[:, 0, :3], grid[:, -1, :3]))
    if alpha.min() < .95:
        score = alpha - .25
        method = "alpha"
    else:
        score = np.linalg.norm(grid[:, :, :3] - np.median(border, axis=0), axis=2) - threshold
        method = "border_color"
    fraction = float((score > 0).mean())
    if not .005 < fraction < .995:
        raise ValueError("No se pudo aislar el sujeto. Recorta la imagen o proporciona transparencia.")
    uv = ((l+.5)/w, (h-b+.5)/h, (r-.5)/w, (h-t-.5)/h)
    return image, grid, score, uv, (rw, rh), method


def _material(name, image=None, color=(.35, .35, .35, 1)):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    n, links = mat.node_tree.nodes, mat.node_tree.links
    bs = n.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = color
    bs.inputs["Roughness"].default_value = .58
    if image:
        tex = n.new("ShaderNodeTexImage")
        tex.image = image
        links.new(tex.outputs["Color"], bs.inputs["Base Color"])
    return mat


def _distance(score):
    # Eight-neighbour chamfer distance to the background, in grid cells.
    d = np.where(score > 0, float(sum(score.shape)), 0.0)
    h, w = d.shape
    for y in range(h):
        for x in range(w):
            if d[y, x]:
                d[y, x] = min(d[y, x], 1+(d[y-1, x] if y else 0),
                              1+(d[y, x-1] if x else 0),
                              1.414+(d[y-1, x-1] if x and y else 0))
    for y in range(h-1, -1, -1):
        for x in range(w-1, -1, -1):
            if d[y, x]:
                d[y, x] = min(d[y, x], 1+(d[y+1, x] if y+1<h else 0),
                              1+(d[y, x+1] if x+1<w else 0),
                              1.414+(d[y+1, x+1] if x+1<w and y+1<h else 0))
    return d / max(1.0, float(d.max()))


def _new_mesh(name, verts, faces, uvs, materials, face_mats=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    uv = mesh.uv_layers.new(name="Reference projection")
    for loop in mesh.loops:
        uv.data[loop.index].uv = uvs[loop.vertex_index]
    for mat in materials:
        mesh.materials.append(mat)
    for p in mesh.polygons:
        p.use_smooth = True
        if face_mats is not None:
            p.material_index = face_mats[p.index]
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def rounded_volume(path, width_m=2, depth_m=.5, crop=None, threshold=.16, resolution=192):
    image, grid, score, uv, size, method = load_reference(path, crop, threshold, resolution)
    height = width_m * size[1] / size[0]
    # Pad so even a subject touching the crop boundary has a closed surface.
    foreground = grid[score > 0, :3]
    score = np.pad(score, 1, constant_values=-max(threshold, .01))
    dist = _distance(score)
    h, w = score.shape
    verts, uvs, faces, mats, cache = [], [], [], [], {}
    def point(i):
        y, x = divmod(i, w)
        return (x-1)/max(1, w-3), (y-1)/max(1, h-3), float(score[y, x]), float(dist[y, x])
    def add(key, u, v, d, side):
        if key not in cache:
            cache[key] = len(verts)
            y = side * depth_m * .5 * math.sqrt(max(0, d))
            verts.append(((u-.5)*width_m, y, v*height))
            u0, v0, u1, v1 = uv
            uvs.append((u0+min(1,max(0,u))*(u1-u0), v0+min(1,max(0,v))*(v1-v0)))
        return cache[key]
    def corner(i, side):
        u,v,_,d = point(i)
        return add(("p", i, side), u,v,d,side)
    def cross(a,b):
        au,av,sa,_ = point(a); bu,bv,sb,_ = point(b)
        t = sa/(sa-sb)
        return add(("e", min(a,b), max(a,b)), au+(bu-au)*t, av+(bv-av)*t, 0, 0)
    for y in range(h-1):
        for x in range(w-1):
            a = y*w+x
            for tri in ((a,a+1,a+w+1), (a,a+w+1,a+w)):
                front, back = [], []
                for j in range(3):
                    i,k = tri[j],tri[(j+1)%3]
                    inside, other = point(i)[2]>0, point(k)[2]>0
                    if inside:
                        front.append(corner(i,-1)); back.append(corner(i,1))
                    if inside != other:
                        c=cross(i,k); front.append(c); back.append(c)
                if len(front)>=3:
                    faces.extend((tuple(front), tuple(reversed(back))))
                    mats.extend((0,1))
    if not faces:
        raise ValueError("La silueta no contiene superficie.")
    # Align the lowest point to the ground without changing the projection.
    bottom=min(v[2] for v in verts)
    verts=[(x,y,z-bottom) for x,y,z in verts]
    color=tuple(map(float, np.median(foreground,axis=0)))+(1,) if len(foreground) else (.35,.35,.35,1)
    obj=_new_mesh("Reference | rounded volume", verts, faces, uvs,
                  [_material("Reference | front projection", image), _material("Reference | inferred back", color=color)], mats)
    smooth=obj.modifiers.new("Gentle contour smoothing", "SMOOTH")
    smooth.factor=.35; smooth.iterations=2
    image.pack()
    return obj, {"mode":"rounded_volume", "mask_method":method, "vertices":len(verts),
                 "dimensions_m":[width_m,depth_m,height],
                 "limitations":["La profundidad es inferida. El reverso usa un material estimado.",
                                "La textura frontal depende de la imagen y puede contener iluminación horneada."]}


def visual_hull(views, width_m, depth_m, height_m, resolution=96, threshold=.16):
    """Intersect orthographic silhouettes in a common, centered XYZ frame."""
    allowed = {"front", "back", "right", "left"}
    if not isinstance(views, dict) or not {"front", "right"} <= set(views) or set(views)-allowed:
        raise ValueError("Se requieren vistas front y right. Se admiten back y left.")
    refs = {}
    for direction, spec in views.items():
        spec = {"path":spec} if isinstance(spec, str) else spec
        refs[direction] = load_reference(spec["path"], spec.get("crop"),
                                         float(spec.get("threshold", threshold)), 512)
    scale = max(width_m, depth_m, height_m) / max(24, min(160, int(resolution)))
    nx,ny,nz = [max(3, int(math.ceil(v/scale))) for v in (width_m, depth_m, height_m)]
    x=(np.arange(nx)+.5)/nx
    y=(np.arange(ny)+.5)/ny
    z=(np.arange(nz)+.5)/nz
    def mask(direction):
        score=refs[direction][2]
        h,w=score.shape
        u={"front":x, "back":1-x, "right":y, "left":1-y}[direction]
        return score[np.minimum((z*h).astype(int),h-1)[:,None],
                     np.minimum((u*w).astype(int),w-1)[None,:]] > 0
    occ=np.ones((nx,ny,nz),dtype=bool)
    occ &= mask("front").T[:,None,:]
    occ &= mask("right").T[None,:,:]
    if "back" in refs: occ &= mask("back").T[:,None,:]
    if "left" in refs: occ &= mask("left").T[None,:,:]
    if not occ.any():
        raise ValueError("Las siluetas no se intersectan. Revisa orientación y alineación vertical.")
    pad=np.pad(occ,1)
    field=occ.astype(np.float32)
    for _ in range(4):
        f=np.pad(field,1)
        field=(f[1:-1,1:-1,1:-1]*2+f[:-2,1:-1,1:-1]+f[2:,1:-1,1:-1]
               +f[1:-1,:-2,1:-1]+f[1:-1,2:,1:-1]+f[1:-1,1:-1,:-2]+f[1:-1,1:-1,2:])/8
    gradients=np.gradient(field)
    def projection(i,j,k):
        normal=[-float(g[i,j,k]) for g in gradients]
        axis=int(np.argmax(np.abs(normal)))
        return (("right" if normal[0]>0 else "left") if axis==0 else
                ("back" if normal[1]>0 else "front") if axis==1 else
                ("top" if normal[2]>0 else "bottom"))
    verts,faces,face_dirs,cache=[],[],[],{}
    sides=[
      ((1,0,0), "right", ((1,0,0),(1,1,0),(1,1,1),(1,0,1))),
      ((-1,0,0), "left", ((0,1,0),(0,0,0),(0,0,1),(0,1,1))),
      ((0,-1,0), "front", ((0,0,0),(1,0,0),(1,0,1),(0,0,1))),
      ((0,1,0), "back", ((1,1,0),(0,1,0),(0,1,1),(1,1,1))),
      ((0,0,-1), "bottom", ((0,1,0),(1,1,0),(1,0,0),(0,0,0))),
      ((0,0,1), "top", ((0,0,1),(1,0,1),(1,1,1),(0,1,1)))]
    def vertex(key):
        if key not in cache:
            cache[key]=len(verts)
            i,j,k=key
            verts.append(((i/nx-.5)*width_m,(j/ny-.5)*depth_m,k/nz*height_m))
        return cache[key]
    for (dx,dy,dz),direction,corners in sides:
        neighbor=pad[1+dx:1+dx+nx,1+dy:1+dy+ny,1+dz:1+dz+nz]
        for i,j,k in zip(*np.where(occ & ~neighbor)):
            faces.append(tuple(vertex((int(i+a),int(j+b),int(k+c))) for a,b,c in corners))
            face_dirs.append(projection(int(i),int(j),int(k)))
    mesh=bpy.data.meshes.new("Orthographic visual hull")
    mesh.from_pydata(verts,[],faces); mesh.update()
    obj=bpy.data.objects.new("Reference | visual hull",mesh)
    bpy.context.collection.objects.link(obj)
    dirs=list(refs)
    for direction in dirs:
        mesh.materials.append(_material("Projection | "+direction, refs[direction][0]))
        refs[direction][0].pack()
    mesh.materials.append(_material("Unobserved surfaces"))
    uv=mesh.uv_layers.new(name="Orthographic projections")
    for p,direction in zip(mesh.polygons,face_dirs):
        p.use_smooth=True
        p.material_index=dirs.index(direction) if direction in dirs else len(dirs)
        for li in p.loop_indices:
            co=mesh.vertices[mesh.loops[li].vertex_index].co
            if direction=="front": u,v=co.x/width_m+.5,co.z/height_m
            elif direction=="back": u,v=.5-co.x/width_m,co.z/height_m
            elif direction=="right": u,v=co.y/depth_m+.5,co.z/height_m
            else: u,v=.5-co.y/depth_m,co.z/height_m
            if direction in refs:
                u0,v0,u1,v1=refs[direction][3]
                u,v=u0+u*(u1-u0),v0+v*(v1-v0)
            uv.data[li].uv=(u,v)
    sm=obj.modifiers.new("Relax voxel edges", "SMOOTH")
    sm.factor=.8; sm.iterations=4
    sub=obj.modifiers.new("Surface continuity", "SUBSURF")
    sub.levels=1
    return obj, {"mode":"visual_hull","grid":[nx,ny,nz],"vertices":len(verts),
                 "views":dirs,"limitations":["Las vistas deben ser ortográficas, centradas y compartir escala vertical.",
                                             "Las cavidades invisibles en las siluetas no se recuperan."]}


def compare_reference(path, crop, threshold, names, direction, render_path, comparison_path):
    """Compare normalized silhouettes from an explicitly chosen orthographic view."""
    from mathutils import Vector
    _,grid,score,_,_,method=load_reference(path,crop,threshold,512)
    if direction not in {"front","back","right","left"}:
        raise ValueError("La vista debe ser front, back, right o left.")
    scene=bpy.context.scene
    objects=[o for o in scene.objects if o.type in {"MESH","CURVE"} and
             (o.name in names if names else not o.name.startswith(("ZStudio_","Studio floor")) and
              not any(c.name in {"Reference","Clay_Blockout","Studio_Lighting"} for c in o.users_collection))]
    if not objects or (names and set(names)-{o.name for o in objects}):
        raise ValueError("No se encontraron todos los objetos del sujeto.")
    deps=bpy.context.evaluated_depsgraph_get()
    corners=[o.evaluated_get(deps).matrix_world @ Vector(c) for o in objects
             for c in o.evaluated_get(deps).bound_box]
    lo=Vector([min(c[i] for c in corners) for i in range(3)])
    hi=Vector([max(c[i] for c in corners) for i in range(3)])
    center=(lo+hi)*.5
    span=max(hi-lo)
    if span <= 0:
        raise ValueError("El sujeto no tiene dimensiones.")
    for o in scene.objects:
        if o not in objects:
            o.hide_render=True
    cam=bpy.data.objects.new("Reference comparison camera",bpy.data.cameras.new("Comparison"))
    scene.collection.objects.link(cam)
    vector={"front":(0,-1,0),"back":(0,1,0),"right":(1,0,0),"left":(-1,0,0)}[direction]
    cam.location=center+Vector(vector)*span*2
    cam.rotation_euler=(-Vector(vector)).to_track_quat("-Z","Y").to_euler()
    cam.data.type="ORTHO"; cam.data.ortho_scale=span*1.12
    scene.camera=cam
    scene.render.engine="BLENDER_WORKBENCH"
    scene.display.shading.light="STUDIO"
    scene.display.shading.color_type="MATERIAL"
    scene.render.film_transparent=True
    scene.render.resolution_x=512; scene.render.resolution_y=512; scene.render.resolution_percentage=100
    scene.render.image_settings.file_format="PNG"
    scene.render.filepath=render_path
    bpy.ops.render.render(write_still=True)
    rendered=bpy.data.images.load(render_path,check_existing=False)
    rgba=np.empty(512*512*4,dtype=np.float32)
    rendered.pixels.foreach_get(rgba)
    rgba=rgba.reshape(512,512,4)
    def normalize(rgb, mask, n=192):
        yy,xx=np.where(mask)
        if not len(xx):
            raise ValueError("La silueta renderizada está vacía.")
        x0,x1,y0,y1=int(xx.min()),int(xx.max()),int(yy.min()),int(yy.max())
        xs=np.linspace(x0,x1,n).astype(int); ys=np.linspace(y0,y1,n).astype(int)
        return rgb[ys[:,None],xs[None,:],:3], mask[ys[:,None],xs[None,:]], (x1-x0+1)/(y1-y0+1)
    a,ma,ar=normalize(grid,score>0)
    b,mb,br=normalize(rgba,rgba[:,:,3]>.5)
    intersection=int((ma & mb).sum()); union=int((ma | mb).sum())
    iou=intersection/max(1,union)
    # Text fallback for clients that do not display MCP image blocks.
    small_a=ma[np.linspace(0,191,24).astype(int)[:,None],np.linspace(0,191,32).astype(int)[None,:]]
    small_b=mb[np.linspace(0,191,24).astype(int)[:,None],np.linspace(0,191,32).astype(int)[None,:]]
    ascii_diff=["".join("#" if aa and bb else "-" if aa else "+" if bb else " "
                        for aa,bb in zip(ra,rb)) for ra,rb in zip(small_a[::-1],small_b[::-1])]
    overlay=np.zeros((192,192,3),dtype=np.float32)
    overlay[ma & ~mb]=(.95,.12,.08)
    overlay[mb & ~ma]=(.04,.75,.95)
    overlay[ma & mb]=(.85,.85,.85)
    panel=np.concatenate((a,b,overlay),axis=1)
    pixels=np.ones((192,576,4),dtype=np.float32); pixels[:,:,:3]=panel
    out=bpy.data.images.new("Reference comparison",width=576,height=192,alpha=True)
    out.pixels.foreach_set(pixels.ravel())
    out.filepath_raw=comparison_path; out.file_format="PNG"; out.save()
    return {"silhouette_iou":round(iou,4),"ascii_diff_top_to_bottom":ascii_diff,
            "ascii_legend":"# coincide, - falta en modelo, + sobra en modelo",
            "reference_aspect":round(ar,4),
            "model_aspect":round(br,4),"aspect_relative_error":round(abs(br/ar-1),4),
            "view":direction,"mask_method":method,"comparison_path":comparison_path,
            "limitations":["Se normalizan los límites de ambas siluetas antes de comparar.",
                           "La comparación no mide identidad, textura, profundidad ni pose oculta.",
                           "Paneles de izquierda a derecha: referencia, modelo, diferencias. Rojo falta; cian sobra."]}
