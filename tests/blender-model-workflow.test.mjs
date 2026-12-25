import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { blenderModelEdit, blenderModelInfo, blenderReferenceCompare, blenderReferenceSculpt } from "../src/plus/blender-model-workflow.mjs";

function png(file) {
  function chunk(type,data) {
    const t=Buffer.from(type), d=Buffer.concat([t,data]); let crc=0xffffffff;
    for(const b of d) {crc^=b; for(let j=0;j<8;j++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    const len=Buffer.alloc(4), end=Buffer.alloc(4); len.writeUInt32BE(data.length); end.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([len,d,end]);
  }
  const n=64, raw=Buffer.alloc(n*(1+n*4)), hdr=Buffer.alloc(13);
  hdr.writeUInt32BE(n); hdr.writeUInt32BE(n,4); hdr[8]=8; hdr[9]=6;
  for(let y=16;y<48;y++) for(let x=16;x<48;x++) raw.set([30,90,220,255],y*(1+n*4)+1+x*4);
  fs.writeFileSync(file,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",hdr),chunk("IDAT",zlib.deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]));
}
test("incremental versions preserve source and support mesh edits, materials and animation",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"zulvako-model-test-"));
  try {
    const a=path.join(dir,"v1.blend"), b=path.join(dir,"v2.blend"), bad=path.join(dir,"bad.blend");
    let r=await blenderModelEdit({output_path:a,preview:true,operations:[
      {op:"create",kind:"box",name:"Wall",size:[2,2,2]},
      {op:"material",name:"Plaster",color:[.6,.5,.4],roughness:.8,grain:true},
      {op:"assign_material",object:"Wall",material:"Plaster"},
      {op:"create",kind:"camera",name:"Camera",location:[4,-5,3],look_at:[0,0,0]},
      {op:"active_camera",object:"Camera"}]});
    assert.equal(r.ok,true,JSON.stringify(r));
    assert.ok(r._mcp_images?.length,JSON.stringify(r.preview_error));
    r=await blenderModelEdit({model_path:a,output_path:b,preview:false,operations:[
      {op:"inset",object:"Wall",select:{normal:[0,0,1]},thickness:.3},
      {op:"extrude",object:"Wall",select:{bounds:[[-.1,-.1,.99],[.1,.1,1.01]]},offset:[0,0,.5]},
      {op:"add_modifier",object:"Wall",type:"BEVEL",settings:{width:.02,segments:3}},
      {op:"keyframe",object:"Wall",frame:1,location:[0,0,0],interpolation:"LINEAR"},
      {op:"keyframe",object:"Wall",frame:20,location:[1,0,0]},
      {op:"keyframe",object:"Camera",frame:20,location:[-4,-5,3],look_at:[0,0,0]},
      {op:"timeline",end:30,frame:1}]});
    assert.equal(r.ok,true,JSON.stringify(r));
    const info=await blenderModelInfo(b);
    assert.equal(info.ok,true,JSON.stringify(info));
    assert.ok(info.objects.find(o=>o.name==="Wall").vertices>8);
    assert.ok(info.objects.find(o=>o.name==="Wall").action);
    const geom=await blenderModelInfo({model_path:b,geometry:{object:"Wall",domain:"VERT",limit:3}});
    assert.equal(geom.ok,true,JSON.stringify(geom));
    assert.equal(geom.geometry.items.length,3);
    assert.equal((await blenderModelInfo(a)).objects.find(o=>o.name==="Wall").vertices,8);
    r=await blenderModelEdit({model_path:a,output_path:bad,preview:false,operations:[{op:"subdivide",object:"missing"}]});
    assert.equal(r.ok,false); assert.equal(fs.existsSync(bad),false);
    assert.equal((await blenderModelEdit({model_path:a,output_path:a,operations:[{op:"timeline"}]})).ok,false);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test("reference volumes, hull and orthographic comparison",async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"zulvako-sculpt-test-"));
  try {
    const ref=path.join(dir,"ref.png"); png(ref);
    const rounded=await blenderReferenceSculpt({reference_path:ref,output_path:path.join(dir,"round.blend"),preview:false,resolution:48});
    assert.equal(rounded.ok,true,JSON.stringify(rounded));
    const hull=await blenderReferenceSculpt({mode:"visual_hull",views:{front:ref,right:ref},width_m:1,depth_m:1,height_m:1,
      output_path:path.join(dir,"hull.blend"),preview:false,resolution:32});
    assert.equal(hull.ok,true,JSON.stringify(hull));
    const comparison=await blenderReferenceCompare({model_path:hull.output_path,reference_path:ref,
      comparison_path:path.join(dir,"compare.png")});
    assert.equal(comparison.ok,true,JSON.stringify(comparison).slice(0,2000));
    assert.ok(comparison.silhouette_iou>.8,JSON.stringify({...comparison,_mcp_images:undefined}));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
