import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { validateSafePath } from "../../host/src/security/guards.mjs";
import { runBlenderJsonJob, blenderPreview } from "./blender-pro.mjs";

const scripts=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../../studio/scripts");
const header=`import sys, bpy
sys.path.insert(0, ${JSON.stringify(scripts)})
from blender_pro import model_session as session, reference_sculpt as ref, studio_rig as rig
`;
const temp=(ext)=>path.join(os.tmpdir(),`zulvako_${crypto.randomUUID()}${ext}`);
function existingBlend(p) {
  if (!p) throw new Error("Indica model_path.");
  const f=validateSafePath(String(p));
  if (!/\.blend$/i.test(f) || !fs.existsSync(f) || !fs.statSync(f).isFile())
    throw new Error("No se encontró un archivo .blend válido: "+f);
  return f;
}
function image(p) {
  if (!p) throw new Error("Indica reference_path.");
  const f=validateSafePath(String(p));
  if (!/\.(png|jpe?g|webp|tiff?|bmp|exr|hdr)$/i.test(f) || !fs.existsSync(f) || !fs.statSync(f).isFile())
    throw new Error("Referencia de imagen no encontrada: "+f);
  return f;
}
function output(p,ext) {
  const f=p?validateSafePath(String(p)):temp(ext);
  if (!f.toLowerCase().endsWith(ext) || fs.existsSync(f)) throw new Error("Usa una ruta nueva con extensión "+ext+": "+f);
  return f;
}
function fail(e) { return {ok:false,code:"INVALID_ARGUMENT",error:String(e.message||e)}; }
const job=(body,p,ctx)=>runBlenderJsonJob(header+body,p,{timeoutMs:300000,signal:ctx?.signal});

export function blenderModelOps() {
  return {ok:true,version:1,operations:{
    create:"kind: box | uv_sphere | ico_sphere | cylinder | cone | torus | plane | mesh | curve | empty | camera | area_light | point_light | sun_light; name, size/radius/points/vertices/faces, location, rotation_deg, scale, look_at",
    object_transform:"object, location, rotation_deg, scale, look_at (absolutos, espacio local)",
    extrude:"object, domain: FACE, select, distance o offset",
    inset:"object, domain: FACE, select, thickness, depth",
    bevel:"object, domain: EDGE, select, width, segments",
    subdivide:"object, domain: FACE | EDGE | VERT, select, cuts",
    smooth:"object, domain, select, factor, iterations",
    transform:"object, domain, select, offset, rotation_deg, scale, pivot",
    proportional:"object, center, radius, offset, falloff: smooth | linear (espacio local)",
    taper:"object, domain, select, axis: X | Y | Z, end_scale",
    append_geometry:"object, vertices, faces (índices relativos a los vértices nuevos)",
    set_vertices:"object, vertices: [{index, co:[x,y,z]}] en espacio local. Consulta modelInfo con geometry.",
    shade:"object, smooth: boolean",
    recalculate_normals:"object",
    merge_by_distance:"object, domain, select, distance",
    delete:"object, domain, select (elimina geometría seleccionada en la nueva versión)",
    add_modifier:"object, type: SUBSURF | BEVEL | SOLIDIFY | MIRROR | ARRAY | SMOOTH | DECIMATE | BOOLEAN | SHRINKWRAP | WELD | TRIANGULATE, name, settings",
    remove_modifier:"object, name",
    apply_modifier:"object, name",
    material:"name, color (RGB lineal), roughness, metallic, coat, transmission, grain, grain_scale, grain_strength, grain_distance",
    assign_material:"object, material, slot",
    duplicate:"object, name, linked, location, rotation_deg, scale",
    remove_object:"object",
    parent:"object, parent, keep_world",
    curve_points:"object, spline, points",
    keyframe:"object, frame, location/rotation_deg/scale, interpolation: BEZIER | LINEAR | CONSTANT",
    timeline:"start, end, frame",
    collection:"name, objects, move (default true)",
    active_camera:"object"
  },selection:"select admite indices, bounds [[min],[max]], normal y min_dot; coordenadas locales. En FACE también material_index. Sin select se elige todo.",
  workflow:"modelInfo → modelEdit con output_path nuevo → revisar preview → modelEdit sobre la nueva versión. Los índices de topología pueden cambiar tras cada operación.",
  examples:[{op:"create",kind:"box",name:"Pared",size:[4,.2,2.8],location:[0,0,1.4]},
    {op:"add_modifier",object:"Pared",type:"BEVEL",settings:{width:.04,segments:3}},
    {op:"material",name:"Yeso",color:[.7,.65,.55],roughness:.8,grain:true},
    {op:"assign_material",object:"Pared",material:"Yeso"}]};
}

export async function blenderModelInfo(p,ctx={}) {
  try {
    const args=typeof p==="string"?{model_path:p}:p||{};
    const file=existingBlend(args.model_path||args.path);
    return await job(`bpy.ops.wm.open_mainfile(filepath=PAYLOAD["path"])
try:
    result=session.inspect_scene()
    if PAYLOAD.get("geometry"): result["geometry"]=session.inspect_geometry(PAYLOAD["geometry"])
    _write_result({"ok":True, **result})
except Exception as e:
    _write_result({"ok":False,"code":"INSPECT_FAILED","error":str(e)})`,{path:file,geometry:args.geometry||null},ctx);
  } catch(e) { return fail(e); }
}

export async function blenderModelEdit(args={},ctx={}) {
  try {
    const source=args.model_path?existingBlend(args.model_path):null;
    const out=output(args.output_path,".blend");
    if (!Array.isArray(args.operations)||!args.operations.length||args.operations.length>200)
      throw new Error("operations requiere de 1 a 200 acciones.");
    const result=await job(`try:
    result=session.run_edit(PAYLOAD["operations"],PAYLOAD.get("source"),PAYLOAD["output"],PAYLOAD["version"])
    _write_result(result)
except Exception as e:
    _write_result({"ok":False,"code":"EDIT_FAILED","error":str(e),"saved":False})`,
      {source,output:out,operations:args.operations,version:String(args.version||crypto.randomUUID())},ctx);
    if (!result.ok) return result;
    if (args.preview!==false) {
      try {
        const candidate=args.preview_path?validateSafePath(String(args.preview_path)):out.replace(/\.blend$/i,"_preview.jpg");
        const previewPath=fs.existsSync(candidate)?temp(".jpg"):candidate;
        const preview=await blenderPreview({model_path:out,output_path:previewPath,width:640,height:640,object_names:args.preview_object_names},ctx);
        result.preview=preview.ok?{path:preview.preview_path,width:preview.width,height:preview.height}:null;
        if (preview._mcp_images) result._mcp_images=preview._mcp_images;
        if (!preview.ok) result.preview_error=preview;
      } catch(e) { result.preview_error=String(e.message||e); }
    }
    if (args.reference_path) {
      const comparison=await blenderReferenceCompare({...args,model_path:out},ctx);
      result.reference_comparison=comparison;
      if (comparison._mcp_images) {
        result._mcp_images=[...(result._mcp_images||[]),...comparison._mcp_images];
        delete comparison._mcp_images;
      }
      if (!comparison.ok||!comparison.passed) {
        result.ok=false; result.code="REFERENCE_MISMATCH"; result.saved=true;
      }
    }
    return result;
  } catch(e) { return fail(e); }
}

export async function blenderReferenceSculpt(args={},ctx={}) {
  try {
    const mode=args.mode||"rounded_volume";
    if (!["rounded_volume","visual_hull"].includes(mode)) throw new Error("mode inválido.");
    const positive=(n,def)=>{const v=Number(n??def); if(!Number.isFinite(v)||v<=0||v>1000) throw new Error("Dimensión inválida."); return v;};
    const width=positive(args.width_m,2),depth=positive(args.depth_m,.5);
    let refs={};
    if (mode==="visual_hull") {
      if (!args.views?.front||!args.views?.right) throw new Error("Se requieren views.front y views.right.");
      for (const [key,value] of Object.entries(args.views)) {
        const v=typeof value==="string"?{path:value}:value;
        refs[key]={...v,path:image(v.path)};
      }
    } else refs.front={path:image(args.reference_path),crop:args.crop||null};
    const height=mode==="visual_hull"?positive(args.height_m,2):null;
    const out=output(args.output_path,".blend");
    const result=await job(`try:
    _clear_scene()
    if PAYLOAD["mode"]=="visual_hull":
        obj,info=ref.visual_hull(PAYLOAD["views"],PAYLOAD["width"],PAYLOAD["depth"],PAYLOAD["height"],PAYLOAD["resolution"],PAYLOAD["threshold"])
    else:
        v=PAYLOAD["views"]["front"]
        obj,info=ref.rounded_volume(v["path"],PAYLOAD["width"],PAYLOAD["depth"],v.get("crop"),PAYLOAD["threshold"],PAYLOAD["resolution"])
    from mathutils import Vector
    bpy.context.view_layer.update()
    center=obj.matrix_world @ (Vector(obj.bound_box[0])+Vector(obj.bound_box[6]))*.5
    radius=max(obj.dimensions)*.7
    rig.setup_world(bpy.context.scene)
    rig.setup_three_point_lighting(target=center,radius=radius,preset="studio")
    rig.auto_frame_camera([obj],azimuth_deg=25,elevation_deg=15)
    rig.setup_render_engine(bpy.context.scene,engine="CYCLES",width=1280,height=720,samples=48,denoise=True)
    bpy.context.scene.view_settings.view_transform="AgX"
    bpy.context.preferences.filepaths.save_version=0
    import os
    os.makedirs(os.path.dirname(os.path.abspath(PAYLOAD["output"])),exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD["output"])
    _write_result({"ok":True,"output_path":PAYLOAD["output"],**info})
except Exception as e:
    _write_result({"ok":False,"code":"SCULPT_FAILED","error":str(e)})`,
      {mode,views:refs,width,depth,height,output:out,resolution:Math.max(32,Math.min(mode==="visual_hull"?160:512,Math.round(Number(args.resolution)||96))),threshold:Math.max(.01,Math.min(1,Number(args.threshold)||.16))},ctx);
    if (result.ok&&args.preview!==false) {
      try {
        const candidate=out.replace(/\.blend$/i,"_preview.jpg");
        const preview=await blenderPreview({model_path:out,output_path:fs.existsSync(candidate)?temp(".jpg"):candidate,width:640,height:640},ctx);
        if(preview.ok) { result.preview_path=preview.preview_path; result._mcp_images=preview._mcp_images; }
        else result.preview_error=preview;
      } catch(e) { result.preview_error=String(e.message||e); }
    }
    return result;
  } catch(e) { return fail(e); }
}

export async function blenderReferenceCompare(args={},ctx={}) {
  const render=temp(".png");
  try {
    const min=Number(args.min_iou??args.reference_min_iou??.75);
    const aspect=Number(args.max_aspect_error??.25);
    if (!Number.isFinite(min)||min<0||min>1||!Number.isFinite(aspect)||aspect<0)
      throw new Error("Umbrales de comparación inválidos.");
    const model=existingBlend(args.model_path), reference=image(args.reference_path);
    const comparison=output(args.comparison_path,".png");
    const result=await job(`try:
    bpy.ops.wm.open_mainfile(filepath=PAYLOAD["model"])
    report=ref.compare_reference(PAYLOAD["reference"],PAYLOAD.get("crop"),PAYLOAD["threshold"],PAYLOAD.get("names"),PAYLOAD["view"],PAYLOAD["render"],PAYLOAD["comparison"])
    _write_result({"ok":True,**report})
except Exception as e:
    _write_result({"ok":False,"code":"REFERENCE_COMPARE_FAILED","error":str(e)})`,
      {model,reference,crop:args.crop||args.reference_crop||null,names:args.object_names||null,
       view:args.view||args.reference_view||"front",threshold:Number(args.threshold??.16),
       render,comparison},ctx);
    if (!result.ok) return result;
    result.passed=result.silhouette_iou>=min&&result.aspect_relative_error<=aspect;
    result.thresholds={min_iou:min,max_aspect_error:aspect};
    const data=fs.readFileSync(comparison);
    if(data.length<=1000000) result._mcp_images=[{type:"image",mimeType:"image/png",data:data.toString("base64"),path:comparison}];
    return result;
  } catch(e) { return fail(e); }
  finally { try { fs.unlinkSync(render); } catch {} }
}
