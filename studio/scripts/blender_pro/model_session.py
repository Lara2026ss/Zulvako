"""Declarative, versioned Blender edits for agent-driven modeling."""
import bpy
import bmesh
import json
import math
from mathutils import Vector, Matrix, Euler


MODIFIERS = {
    "SUBSURF": {"levels", "render_levels", "subdivision_type"},
    "BEVEL": {"width", "segments", "limit_method", "angle_limit"},
    "SOLIDIFY": {"thickness", "offset", "use_even_offset"},
    "MIRROR": {"use_axis", "use_clip", "merge_threshold", "mirror_object"},
    "ARRAY": {"count", "relative_offset_displace", "use_relative_offset", "use_constant_offset", "constant_offset_displace"},
    "SMOOTH": {"factor", "iterations", "use_x", "use_y", "use_z"},
    "DECIMATE": {"ratio", "decimate_type"},
    "BOOLEAN": {"operation", "solver", "object"},
    "SHRINKWRAP": {"target", "wrap_method", "offset"},
    "WELD": {"merge_threshold"},
    "TRIANGULATE": {"quad_method", "ngon_method"},
}
PRIMITIVES = {"box", "uv_sphere", "ico_sphere", "cylinder", "cone", "torus", "plane", "mesh", "curve", "empty", "camera", "area_light", "point_light", "sun_light"}
GEOMETRY = {"extrude", "inset", "bevel", "subdivide", "smooth", "transform", "recalculate_normals", "merge_by_distance", "delete", "proportional", "taper", "append_geometry"}


def object_named(name):
    obj = bpy.data.objects.get(str(name or ""))
    if obj is None:
        raise ValueError("Objeto inexistente: " + str(name))
    return obj


def unique_name(name):
    name = str(name or "").strip()
    if not name or name in bpy.data.objects:
        raise ValueError("Nombre vacío o ya existente: " + name)
    return name


def vec(value, default=(0, 0, 0)):
    v = Vector(default if value is None else value)
    if len(v) != 3 or not all(math.isfinite(x) for x in v):
        raise ValueError("Se requiere un vector finito de tres componentes.")
    return v


def transform_object(obj, op):
    if "location" in op: obj.location = vec(op["location"])
    if "rotation_deg" in op: obj.rotation_euler = Euler([math.radians(x) for x in vec(op["rotation_deg"])])
    if "scale" in op:
        scale=vec(op["scale"], (1, 1, 1))
        if min(abs(x) for x in scale) < 1e-8: raise ValueError("Escala cero.")
        obj.scale=scale
    if "look_at" in op:
        direction=vec(op["look_at"])-obj.location
        if direction.length<1e-8: raise ValueError("look_at coincide con la posición.")
        obj.rotation_euler=direction.to_track_quat("-Z","Y").to_euler()


def create(op):
    name=unique_name(op.get("name"))
    kind=op.get("kind")
    if kind not in PRIMITIVES: raise ValueError("Tipo de base desconocido: " + str(kind))
    if kind=="box":
        bpy.ops.mesh.primitive_cube_add(size=1)
        obj=bpy.context.object
        size=vec(op.get("size"), (1,1,1))
        if min(size)<=0: raise ValueError("size debe ser positivo.")
        for v in obj.data.vertices:
            for i in range(3): v.co[i]*=size[i]
    elif kind=="uv_sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(segments=max(8,min(256,int(op.get("segments",32)))),
            ring_count=max(4,min(128,int(op.get("rings",16)))), radius=float(op.get("radius",1)))
        obj=bpy.context.object
    elif kind=="ico_sphere":
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=max(1,min(6,int(op.get("subdivisions",2)))),
                                              radius=float(op.get("radius",1)))
        obj=bpy.context.object
    elif kind=="cylinder":
        bpy.ops.mesh.primitive_cylinder_add(vertices=max(3,min(256,int(op.get("segments",32)))),
            radius=float(op.get("radius",1)), depth=float(op.get("depth",2)))
        obj=bpy.context.object
    elif kind=="cone":
        bpy.ops.mesh.primitive_cone_add(vertices=max(3,min(256,int(op.get("segments",32)))),
            radius1=float(op.get("radius_bottom",1)), radius2=float(op.get("radius_top",0)),
            depth=float(op.get("depth",2)))
        obj=bpy.context.object
    elif kind=="torus":
        bpy.ops.mesh.primitive_torus_add(major_radius=float(op.get("major_radius",1)),
            minor_radius=float(op.get("minor_radius",.25)),
            major_segments=max(8,min(256,int(op.get("segments",48)))), minor_segments=16)
        obj=bpy.context.object
    elif kind=="plane":
        bpy.ops.mesh.primitive_plane_add(size=float(op.get("size",1)))
        obj=bpy.context.object
    elif kind=="mesh":
        verts=[vec(v) for v in op.get("vertices",[])]
        faces=op.get("faces",[])
        if not verts or not faces or any(len(f)<3 or any(not isinstance(i,int) or i<0 or i>=len(verts) for i in f) for f in faces):
            raise ValueError("vertices y faces deben contener índices válidos.")
        data=bpy.data.meshes.new(name); data.from_pydata(verts,[],faces); data.update()
        obj=bpy.data.objects.new(name,data); bpy.context.collection.objects.link(obj)
    elif kind in {"empty","camera","area_light","point_light","sun_light"}:
        data=None
        if kind=="camera":
            data=bpy.data.cameras.new(name); data.lens=float(op.get("lens_mm",50))
        elif kind.endswith("_light"):
            typ={"area_light":"AREA","point_light":"POINT","sun_light":"SUN"}[kind]
            data=bpy.data.lights.new(name,typ); data.energy=float(op.get("energy",100))
            if "color" in op: data.color=vec(op["color"])
            if typ=="AREA": data.shape="DISK"; data.size=float(op.get("size",1))
        obj=bpy.data.objects.new(name,data); bpy.context.collection.objects.link(obj)
    else:
        pts=op.get("points",[])
        if len(pts)<2: raise ValueError("curve requiere al menos dos puntos.")
        data=bpy.data.curves.new(name,"CURVE"); data.dimensions="3D"
        data.resolution_u=24; data.bevel_depth=float(op.get("bevel_depth",.03))
        data.bevel_resolution=4; data.use_fill_caps=True
        sp=data.splines.new("BEZIER"); sp.bezier_points.add(len(pts)-1)
        for p,co in zip(sp.bezier_points,pts):
            p.co=vec(co); p.handle_left_type="AUTO"; p.handle_right_type="AUTO"
        sp.use_cyclic_u=bool(op.get("closed",False))
        obj=bpy.data.objects.new(name,data); bpy.context.collection.objects.link(obj)
    obj.name=name
    obj.location=(0,0,0)
    transform_object(obj,op)
    return obj


def selection(bm, domain, spec):
    seq={"VERT":bm.verts,"EDGE":bm.edges,"FACE":bm.faces}[domain]
    seq.ensure_lookup_table()
    spec=spec or {}
    indices=spec.get("indices")
    if indices is not None:
        if any(not isinstance(i,int) or i<0 or i>=len(seq) for i in indices):
            raise ValueError("Índice de selección fuera de rango.")
        indices=set(indices)
    bounds=spec.get("bounds")
    if bounds is not None and (len(bounds)!=2 or any(len(v)!=3 for v in bounds)):
        raise ValueError("bounds requiere [[min_x,min_y,min_z],[max_x,max_y,max_z]].")
    result=[]
    normal=vec(spec["normal"]) if "normal" in spec else None
    if normal:
        if normal.length<1e-9 or domain=="EDGE": raise ValueError("normal requiere VERT o FACE y un vector no nulo.")
        normal.normalize()
    for e in seq:
        if indices is not None and e.index not in indices: continue
        co=e.co if domain=="VERT" else (e.verts[0].co+e.verts[1].co)*.5 if domain=="EDGE" else e.calc_center_median()
        if bounds and any(co[i]<bounds[0][i] or co[i]>bounds[1][i] for i in range(3)): continue
        if normal and e.normal.dot(normal)<float(spec.get("min_dot",.8)): continue
        if "material_index" in spec and domain=="FACE" and e.material_index!=int(spec["material_index"]): continue
        result.append(e)
    if not result: raise ValueError("La selección no contiene elementos.")
    return result


def edit_mesh(obj,op):
    if obj.type!="MESH": raise ValueError("La edición de topología requiere una malla.")
    if obj.data.shape_keys: raise ValueError("La malla tiene shape keys. Edita una copia sin ellas.")
    if obj.data.users>1: obj.data=obj.data.copy()
    bm=bmesh.new()
    try:
        bm.from_mesh(obj.data)
        bm.normal_update()
        for seq in (bm.verts,bm.edges,bm.faces): seq.ensure_lookup_table(); seq.index_update()
        kind=op["op"]; domain=op.get("domain","FACE").upper()
        if domain not in {"VERT","EDGE","FACE"}: raise ValueError("domain debe ser VERT, EDGE o FACE.")
        elems=[] if kind in {"proportional","append_geometry"} else selection(bm,domain,op.get("select"))
        verts=set()
        for e in elems:
            if domain=="VERT": verts.add(e)
            else: verts.update(e.verts)
        if kind=="extrude":
            if domain!="FACE": raise ValueError("extrude requiere FACE.")
            normal=sum((f.normal*f.calc_area() for f in elems),Vector((0,0,0)))
            if normal.length < 1e-9 and "offset" not in op:
                raise ValueError("La selección no tiene normal media. Indica offset o selecciona una región menor.")
            if normal.length: normal.normalize()
            offset=vec(op["offset"]) if "offset" in op else normal*float(op.get("distance",.1))
            res=bmesh.ops.extrude_face_region(bm,geom=elems)
            new=[v for v in res["geom"] if isinstance(v,bmesh.types.BMVert)]
            bmesh.ops.translate(bm,verts=new,vec=offset)
        elif kind=="inset":
            if domain!="FACE": raise ValueError("inset requiere FACE.")
            bmesh.ops.inset_region(bm,faces=elems,thickness=float(op.get("thickness",.05)),
                                   depth=float(op.get("depth",0)),use_even_offset=True)
        elif kind=="bevel":
            if domain!="EDGE": raise ValueError("bevel requiere EDGE.")
            bmesh.ops.bevel(bm,geom=elems,offset=float(op.get("width",.02)),
                segments=max(1,min(12,int(op.get("segments",3)))),affect="EDGES",clamp_overlap=True)
        elif kind=="subdivide":
            edges=set()
            for e in elems:
                if domain=="FACE": edges.update(e.edges)
                elif domain=="EDGE": edges.add(e)
                else: edges.update(e.link_edges)
            bmesh.ops.subdivide_edges(bm,edges=list(edges),cuts=max(1,min(8,int(op.get("cuts",1)))),use_grid_fill=True)
        elif kind=="smooth":
            for _ in range(max(1,min(30,int(op.get("iterations",1))))):
                bmesh.ops.smooth_vert(bm,verts=list(verts),factor=float(op.get("factor",.5)),
                                     use_axis_x=True,use_axis_y=True,use_axis_z=True)
        elif kind=="transform":
            center=vec(op["pivot"]) if "pivot" in op else sum((v.co for v in verts),Vector())/len(verts)
            scale=vec(op.get("scale"),(1,1,1))
            rot=Euler([math.radians(x) for x in vec(op.get("rotation_deg"))]).to_matrix().to_4x4()
            m=Matrix.Translation(vec(op.get("offset"))) @ Matrix.Translation(center) @ rot @ Matrix.Diagonal((*scale,1)) @ Matrix.Translation(-center)
            bmesh.ops.transform(bm,matrix=m,verts=list(verts))
        elif kind=="recalculate_normals":
            bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
        elif kind=="merge_by_distance":
            bmesh.ops.remove_doubles(bm,verts=list(verts),dist=float(op.get("distance",.0001)))
        elif kind=="proportional":
            center=vec(op.get("center")); delta=vec(op.get("offset"))
            radius=float(op.get("radius",1))
            if radius<=0: raise ValueError("radius debe ser positivo.")
            for v in bm.verts:
                t=max(0,1-(v.co-center).length/radius)
                if op.get("falloff","smooth")=="smooth": t=t*t*(3-2*t)
                v.co+=delta*t
        elif kind=="taper":
            axis={"X":0,"Y":1,"Z":2}.get(str(op.get("axis","Z")).upper())
            if axis is None: raise ValueError("axis debe ser X, Y o Z.")
            lo=min(v.co[axis] for v in verts); hi=max(v.co[axis] for v in verts)
            if hi-lo<1e-9: raise ValueError("La selección no tiene extensión en ese eje.")
            center=sum((v.co for v in verts),Vector())/len(verts)
            end=float(op.get("end_scale",.5))
            if end<=0: raise ValueError("end_scale debe ser positivo.")
            for v in verts:
                t=(v.co[axis]-lo)/(hi-lo); scale=1+(end-1)*t
                for i in range(3):
                    if i!=axis: v.co[i]=center[i]+(v.co[i]-center[i])*scale
        elif kind=="append_geometry":
            added=[bm.verts.new(vec(co)) for co in op.get("vertices",[])]
            if not added: raise ValueError("Faltan vertices.")
            for face in op.get("faces",[]):
                if len(face)<3 or any(not isinstance(i,int) or i<0 or i>=len(added) for i in face):
                    raise ValueError("Índices de cara no válidos.")
                bm.faces.new([added[i] for i in face])
        elif kind=="delete":
            bmesh.ops.delete(bm,geom=elems,context={"VERT":"VERTS","EDGE":"EDGES","FACE":"FACES"}[domain])
        bm.normal_update(); bm.to_mesh(obj.data); obj.data.update()
    finally:
        bm.free()


def set_vertices(obj,op):
    if obj.type!="MESH" or obj.data.shape_keys:
        raise ValueError("set_vertices requiere una malla sin shape keys.")
    if obj.data.users>1: obj.data=obj.data.copy()
    edits=op.get("vertices",[])
    if not edits: raise ValueError("vertices requiere pares index y co.")
    for entry in edits:
        i=int(entry["index"])
        if i<0 or i>=len(obj.data.vertices): raise ValueError("Índice de vértice fuera de rango.")
        obj.data.vertices[i].co=vec(entry["co"])
    obj.data.update()


def inspect_geometry(spec):
    obj=object_named(spec.get("object"))
    if obj.type!="MESH": raise ValueError("geometry requiere un objeto MESH.")
    domain=str(spec.get("domain","VERT")).upper()
    seq={"VERT":obj.data.vertices,"EDGE":obj.data.edges,"FACE":obj.data.polygons}.get(domain)
    if seq is None: raise ValueError("domain debe ser VERT, EDGE o FACE.")
    start=max(0,int(spec.get("start",0))); limit=max(1,min(500,int(spec.get("limit",100))))
    items=[]
    for e in seq[start:start+limit]:
        item={"index":e.index}
        if domain=="VERT": item.update(co=list(e.co),normal=list(e.normal))
        elif domain=="EDGE": item["vertices"]=list(e.vertices)
        else: item.update(vertices=list(e.vertices),center=list(e.center),normal=list(e.normal),material_index=e.material_index)
        items.append(item)
    return {"object":obj.name,"domain":domain,"total":len(seq),"start":start,"items":items}


def modifier(obj,op):
    kind=str(op.get("type","")).upper()
    if kind not in MODIFIERS: raise ValueError("Modificador no admitido: "+kind)
    mod=obj.modifiers.new(str(op.get("name") or kind.title()),kind)
    settings=op.get("settings",{})
    if set(settings)-MODIFIERS[kind]: raise ValueError("Propiedades no admitidas: "+str(sorted(set(settings)-MODIFIERS[kind])))
    for key,value in settings.items():
        if key in {"object","target","mirror_object"}: value=object_named(value)
        setattr(mod,key,value)
    return mod


def material(op):
    name=str(op.get("name") or "").strip()
    if not name: raise ValueError("Falta nombre de material.")
    mat=bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes=True
    bs=mat.node_tree.nodes.get("Principled BSDF")
    if not bs: raise ValueError("El material existente no tiene un Principled BSDF con ese nombre.")
    for key,socket in (("color","Base Color"),("roughness","Roughness"),("metallic","Metallic"),
                       ("coat","Coat Weight"),("transmission","Transmission Weight")):
        if key not in op: continue
        value=op[key]
        if key=="color" and len(value)==3: value=[*value,1]
        if socket not in bs.inputs: raise ValueError("Socket no disponible: "+socket)
        inp=bs.inputs[socket]
        if inp.is_linked:
            if not op.get("replace_links",False): raise ValueError("El socket tiene una conexión: "+socket)
            for link in list(inp.links): mat.node_tree.links.remove(link)
        inp.default_value=value
        if key=="color": mat.diffuse_color=value
    if op.get("grain"):
        nodes=mat.node_tree.nodes; links=mat.node_tree.links
        for n in list(nodes):
            if n.label=="Zulvako grain": nodes.remove(n)
        noise=nodes.new("ShaderNodeTexNoise"); noise.label="Zulvako grain"
        noise.inputs["Scale"].default_value=float(op.get("grain_scale",120))
        bump=nodes.new("ShaderNodeBump"); bump.label="Zulvako grain"
        bump.inputs["Strength"].default_value=float(op.get("grain_strength",.12))
        bump.inputs["Distance"].default_value=float(op.get("grain_distance",.001))
        links.new(noise.outputs["Fac"],bump.inputs["Height"]); links.new(bump.outputs["Normal"],bs.inputs["Normal"])
    return mat


def apply_operation(op):
    kind=op.get("op")
    if kind=="create":
        return {"object":create(op).name}
    if kind=="material":
        return {"material":material(op).name}
    if kind=="timeline":
        scene=bpy.context.scene
        if "start" in op: scene.frame_start=int(op["start"])
        if "end" in op: scene.frame_end=int(op["end"])
        if scene.frame_end<scene.frame_start: raise ValueError("Rango de frames inválido.")
        if "frame" in op: scene.frame_set(int(op["frame"]))
        return {"frame":scene.frame_current}
    if kind=="collection":
        name=str(op.get("name") or "").strip()
        if not name: raise ValueError("Falta name de colección.")
        col=bpy.data.collections.get(name)
        if col is None:
            col=bpy.data.collections.new(name); bpy.context.scene.collection.children.link(col)
        for n in op.get("objects",[]):
            o=object_named(n)
            if o.name not in col.objects: col.objects.link(o)
            if op.get("move",True):
                for c in list(o.users_collection):
                    if c!=col: c.objects.unlink(o)
        return {"collection":col.name}
    if kind=="active_camera":
        cam=object_named(op.get("object"))
        if cam.type!="CAMERA": raise ValueError("El objeto no es una cámara.")
        bpy.context.scene.camera=cam
        return {"camera":cam.name}
    obj=object_named(op.get("object"))
    if kind in GEOMETRY:
        edit_mesh(obj,op)
    elif kind=="set_vertices":
        set_vertices(obj,op)
    elif kind=="shade":
        if obj.type!="MESH": raise ValueError("shade requiere una malla.")
        smooth=bool(op.get("smooth",True))
        for p in obj.data.polygons: p.use_smooth=smooth
    elif kind=="object_transform":
        transform_object(obj,op)
    elif kind=="curve_points":
        if obj.type!="CURVE": raise ValueError("Se requiere una curva.")
        sp=obj.data.splines[int(op.get("spline",0))]
        if sp.type!="BEZIER": raise ValueError("Se requiere una spline Bezier.")
        pts=op.get("points",[])
        if len(pts)!=len(sp.bezier_points): raise ValueError("El número de puntos debe coincidir.")
        for p,co in zip(sp.bezier_points,pts):
            p.co=vec(co); p.handle_left_type="AUTO"; p.handle_right_type="AUTO"
    elif kind=="add_modifier":
        return {"object":obj.name,"modifier":modifier(obj,op).name}
    elif kind=="remove_modifier":
        mod=obj.modifiers.get(str(op.get("name","")))
        if not mod: raise ValueError("Modificador inexistente.")
        obj.modifiers.remove(mod)
    elif kind=="apply_modifier":
        if obj.type!="MESH" or obj.data.shape_keys: raise ValueError("Se requiere una malla sin shape keys.")
        mod=obj.modifiers.get(str(op.get("name","")))
        if not mod: raise ValueError("Modificador inexistente.")
        bpy.ops.object.select_all(action="DESELECT"); obj.select_set(True)
        bpy.context.view_layer.objects.active=obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    elif kind=="assign_material":
        mat=bpy.data.materials.get(str(op.get("material","")))
        if mat is None or obj.type not in {"MESH","CURVE"}: raise ValueError("Material u objeto no válido.")
        slot=int(op.get("slot",0))
        if slot<0 or slot>len(obj.data.materials): raise ValueError("Slot fuera de rango.")
        if slot==len(obj.data.materials): obj.data.materials.append(mat)
        else: obj.data.materials[slot]=mat
    elif kind=="duplicate":
        name=unique_name(op.get("name"))
        copy=obj.copy()
        if obj.data and not op.get("linked",False): copy.data=obj.data.copy()
        bpy.context.collection.objects.link(copy); copy.name=name
        transform_object(copy,op)
        return {"object":copy.name}
    elif kind=="remove_object":
        name=obj.name
        bpy.data.objects.remove(obj,do_unlink=True)
        return {"removed":name}
    elif kind=="parent":
        parent=object_named(op.get("parent"))
        p=parent
        while p:
            if p==obj: raise ValueError("El parentesco formaría un ciclo.")
            p=p.parent
        bpy.context.view_layer.update()
        world=obj.matrix_world.copy()
        obj.parent=parent
        if op.get("keep_world",True): obj.matrix_world=world
    elif kind=="keyframe":
        frame=int(op.get("frame",1))
        if frame<1 or frame>1000000: raise ValueError("Frame fuera de rango.")
        transform_object(obj,op)
        for prop,key in (("location","location"),("rotation_euler","rotation_deg"),("scale","scale")):
            if key in op: obj.keyframe_insert(data_path=prop,frame=frame,group=obj.name)
        if "look_at" in op and "rotation_deg" not in op:
            obj.keyframe_insert(data_path="rotation_euler",frame=frame,group=obj.name)
        if not any(k in op for k in ("location","rotation_deg","scale","look_at")):
            raise ValueError("keyframe requiere location, rotation_deg, look_at o scale.")
        interpolation=op.get("interpolation","BEZIER")
        if interpolation not in {"BEZIER","LINEAR","CONSTANT"}: raise ValueError("Interpolación inválida.")
        action=obj.animation_data.action
        curves=[]
        slot=getattr(obj.animation_data,"action_slot",None)
        for layer in getattr(action,"layers",[]):
            for strip in layer.strips:
                for bag in getattr(strip,"channelbags",[]):
                    if slot is None or bag.slot_handle==slot.handle: curves.extend(bag.fcurves)
        if not curves and not getattr(action,"layers",None): curves=list(getattr(action,"fcurves",[]))
        for curve in curves:
            for point in curve.keyframe_points:
                if abs(point.co.x-frame)<.001:
                    point.interpolation=interpolation
                    if interpolation=="BEZIER":
                        point.handle_left_type="AUTO_CLAMPED"; point.handle_right_type="AUTO_CLAMPED"
    else:
        raise ValueError("Operación desconocida: "+str(kind))
    return {"object":obj.name}


def inspect_scene():
    bpy.context.view_layer.update()
    result=[]
    for obj in sorted(bpy.context.scene.objects,key=lambda o:o.name):
        item={"name":obj.name,"type":obj.type,"parent":obj.parent.name if obj.parent else None,
              "location":list(obj.location),"rotation_deg":[math.degrees(x) for x in obj.rotation_euler],
              "scale":list(obj.scale),"dimensions":list(obj.dimensions),
              "modifiers":[{"name":m.name,"type":m.type} for m in obj.modifiers],
              "materials":[m.name if m else None for m in obj.data.materials] if obj.type in {"MESH","CURVE"} else []}
        if obj.type=="MESH":
            item.update(vertices=len(obj.data.vertices),edges=len(obj.data.edges),faces=len(obj.data.polygons),
                        uv_layers=[u.name for u in obj.data.uv_layers],shape_keys=bool(obj.data.shape_keys))
        if obj.animation_data and obj.animation_data.action:
            item["action"]=obj.animation_data.action.name
        result.append(item)
    return {"objects":result,"frame":bpy.context.scene.frame_current,
            "history":bpy.data.texts.get("Zulvako_Edit_History").as_string() if bpy.data.texts.get("Zulvako_Edit_History") else None}


def run_edit(operations,source,output,version):
    import os
    if not isinstance(operations,list) or not operations or len(operations)>200:
        raise ValueError("operations requiere de 1 a 200 acciones.")
    if source:
        bpy.ops.wm.open_mainfile(filepath=source)
    else:
        for obj in list(bpy.data.objects): bpy.data.objects.remove(obj,do_unlink=True)
    changes=[]
    for index,op in enumerate(operations):
        try:
            if not isinstance(op,dict): raise ValueError("Cada acción debe ser un objeto.")
            changes.append({"index":index,"op":op.get("op"),**apply_operation(op)})
        except Exception as exc:
            return {"ok":False,"code":"EDIT_OPERATION_FAILED","index":index,
                    "operation":op,"error":str(exc),"saved":False}
    if os.path.exists(output): return {"ok":False,"code":"OUTPUT_EXISTS","saved":False}
    text=bpy.data.texts.get("Zulvako_Edit_History") or bpy.data.texts.new("Zulvako_Edit_History")
    text.write(json.dumps({"source":source,"version":version,"operations":operations},ensure_ascii=False)+"\n")
    bpy.context.scene["zulvako_version"]=str(version)
    bpy.context.preferences.filepaths.save_version=0
    os.makedirs(os.path.dirname(os.path.abspath(output)),exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=output)
    return {"ok":True,"saved":True,"output_path":output,"version":version,"changes":changes,
            "object_count":len(bpy.context.scene.objects)}
