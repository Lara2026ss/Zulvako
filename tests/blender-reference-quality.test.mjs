import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { blenderPlan, blenderHdBuild, blenderReconstruct, blenderMeasureAssembly, blenderReferencePlan } from '../src/plus/blender-hd.mjs';
import { runBlenderJsonJob } from '../src/plus/blender-pro.mjs';

function fixture(file) {
  const crc32 = buf => {
    let crc = 0xffffffff;
    for (const byte of buf) {
      crc ^= byte;
      for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  function chunk(name, data) {
    const type = Buffer.from(name), len = Buffer.alloc(4), crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([len, type, data, crc]);
  }
  const n = 64, raw = Buffer.alloc(n * (1 + n * 4));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (((x - 32) / 23) ** 2 + ((y - 32) / 27) ** 2 < 1) {
      const i = y * (1 + n * 4) + 1 + x * 4;
      raw.set([40, 110, 220, 255], i);
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6;
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

test('unknown and identity-specific prompts do not silently build a lamp or generic character', async () => {
  assert.equal(blenderPlan('un pulpo bioluminiscente').code, 'SPEC_REQUIRED');
  const sonic = await blenderHdBuild('personaje Sonic', { preview: false });
  assert.equal(sonic.code, 'SPEC_REQUIRED');
  assert.equal((await blenderHdBuild('un pulpo bioluminiscente')).code, 'SPEC_REQUIRED');
});

test('reference analysis and editable closed relief use the provided image', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zulvako-ref-test-'));
  try {
    const png = path.join(dir, 'reference.png'), blend = path.join(dir, 'relief.blend');
    fixture(png);
    const plan = await blenderReferencePlan(png, { brief: 'figura azul' });
    assert.equal(plan.ok, true, JSON.stringify(plan));
    assert.equal(plan.analysis.mask_method, 'alpha');
    assert.ok(plan.analysis.palette_linear.length && plan._mcp_images?.length);
    const gated = await blenderHdBuild({ reference_path: png, brief: 'figura azul' });
    assert.equal(gated.code, 'REFERENCE_REQUIRES_SPEC');
    const result = await blenderReconstruct(png, { mode: "relief", output_path: blend, resolution: 48 });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.mode, 'relief');
    const check = await runBlenderJsonJob(`
import bmesh
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['path'])
obj = bpy.data.objects['Reference | editable relief']
bm = bmesh.new(); bm.from_mesh(obj.data)
bad = sum(not e.is_manifold for e in bm.edges); bm.free()
_write_result({'ok': True, 'open_edges': bad, 'camera': bpy.context.scene.camera is not None,
               'packed': any(i.packed_file for i in bpy.data.images if i.name != 'Render Result')})`, { path: blend });
    assert.equal(check.ok, true, JSON.stringify(check));
    assert.equal(check.open_edges, 0); assert.equal(check.camera, true); assert.equal(check.packed, true);
    assert.equal((await blenderReconstruct(png, { mode: "relief", output_path: blend })).code, 'OUTPUT_EXISTS');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('overlapping bounding boxes do not hide a real surface gap', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zulvako-gap-test-'));
  try {
    const blend = path.join(dir, 'gap.blend');
    const build = await runBlenderJsonJob(`
import math
_clear_scene()
for name, offset in [('A', 0), ('B', 0.3)]:
    bpy.ops.mesh.primitive_cube_add(size=1, location=(-offset / math.sqrt(2), offset / math.sqrt(2), 0.1))
    o = bpy.context.object; o.name = name; o.scale = (2, 0.1, 0.1); o.rotation_euler.z = math.pi / 4
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['path'])
_write_result({'ok': True})`, { path: blend });
    assert.equal(build.ok, true, JSON.stringify(build));
    const result = await blenderMeasureAssembly(blend, { parts: [{ id: 'A' }, { id: 'B', attach_to: 'A' }] });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.assembly_passed, false);
    assert.equal(result.parent_child_gaps[0].aabb_lower_bound_mm, 0);
    assert.ok(result.parent_child_gaps[0].gap_mm > 190);
    const dimensions = await blenderMeasureAssembly(blend, { target_dimensions_cm: [1, 1, 1], expected_min_z: 0.05 });
    assert.ok(!dimensions.quality_issues.some(i => i.code === 'unexpected_vertical_placement'));
    assert.equal(dimensions.dimensions_ok, false);
    assert.equal(dimensions.assembly_passed, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('custom organic build retains reference, part IDs and modifiers', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zulvako-organic-test-'));
  try {
    const png = path.join(dir, 'reference.png'), blend = path.join(dir, 'organic.blend');
    fixture(png);
    const result = await blenderHdBuild({ name: 'OrganicTest', brief: 'forma de prueba', reference_path: png, parts: [
      { id: 'body', kind: 'superellipsoid', size: [0.4, 0.3, 0.4], location: [0, 0, 0.2], material: 'matte_ceramic' },
      { id: 'crest', kind: 'organic_sweep', points: [[0, 0, 0.34], [0, 0.04, 0.46], [0, 0.12, 0.52]], radii: [[0.07, 0.06], [0.05, 0.04], [0.002, 0.002]], material: 'matte_ceramic', attach_to: 'body' }
    ] }, { output_path: blend, preview: false, min_parts: 2 });
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 5000));
    assert.equal(result.assembly.checked, 1);
    const check = await runBlenderJsonJob(`
bpy.ops.wm.open_mainfile(filepath=PAYLOAD['path'])
obj = bpy.data.objects['body']
_write_result({'ok': True, 'part_id': obj.get('zulvako_part_id'), 'modifiers': len(obj.modifiers),
               'reference': 'Reference' in bpy.data.collections})`, { path: blend });
    assert.equal(check.part_id, 'body'); assert.ok(check.modifiers > 0); assert.equal(check.reference, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
