import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { blenderFromImage, blenderInspect, blenderExport, blenderPreview } from "../src/plus/blender-pro.mjs";

// Minimal pure-Node RGBA PNG writer (no external deps)
function writeSyntheticStarPng(filePath, size = 48) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const half = size * 0.5;
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x - half) / half;
      const dy = Math.abs(y - half) / half;
      // 4-point Gemini-like diamond/star silhouette
      const inside = Math.pow(dx, 0.72) + Math.pow(dy, 0.72) <= 0.88;
      const off = row + 1 + x * 4;
      if (inside) {
        const t = Math.min(1, dx * 0.6 + dy * 0.6);
        raw[off] = Math.round(66 + 75 * t);     // R (blue -> violet)
        raw[off + 1] = Math.round(133 - 40 * t); // G
        raw[off + 2] = 244;                      // B
        raw[off + 3] = 255;                      // A
      } else {
        raw[off] = 0; raw[off + 1] = 0; raw[off + 2] = 0; raw[off + 3] = 0;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  fs.writeFileSync(filePath, png);
}

test("v9.6.1 Blender 5.x E2E: relief + silhouette + inspect + glb export + 2x2 EEVEE preview (_mcp_images)", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zlv-blpro-"));
  const pngPath = path.join(tmpDir, "star.png");
  const reliefBlend = path.join(tmpDir, "relief.blend");
  const silBlend = path.join(tmpDir, "silhouette.blend");
  const glbPath = path.join(tmpDir, "silhouette.glb");
  const prevPath = path.join(tmpDir, "preview_2x2.jpg");
  try {
    writeSyntheticStarPng(pngPath, 48);

    // 1. depth_external honest error when unconfigured
    const extErr = await blenderFromImage({ image_path: pngPath, mode: "depth_external" });
    assert.equal(extErr.ok, false);
    assert.equal(extErr.code, "DEPTH_EXTERNAL_UNCONFIGURED");

    // 2. relief mode
    const relief = await blenderFromImage({ image_path: pngPath, mode: "relief", output_path: reliefBlend, max_res: 32, depth: 0.24 });
    assert.equal(relief.ok, true, JSON.stringify(relief));
    assert.ok(fs.existsSync(reliefBlend));
    assert.ok(relief.vertices > 0 && relief.faces > 0);

    // 3. silhouette mode
    const sil = await blenderFromImage({ image_path: pngPath, mode: "silhouette", output_path: silBlend, max_res: 28, depth: 0.26 });
    assert.equal(sil.ok, true, JSON.stringify(sil));
    assert.ok(fs.existsSync(silBlend));

    // 4. inspect
    const insp = await blenderInspect({ model_path: silBlend });
    assert.equal(insp.ok, true, JSON.stringify(insp));
    assert.ok(insp.tris > 0);
    assert.equal(insp.has_uvs, true);
    assert.equal(insp.dimensions_m.length, 3);
    assert.equal(insp.dimensions_roblox.length, 3);

    // 5. export GLB
    const exp = await blenderExport({ model_path: silBlend, format: "glb", output_path: glbPath, roblox_scale: false });
    assert.equal(exp.ok, true, JSON.stringify(exp));
    assert.ok(fs.existsSync(glbPath) && exp.bytes > 0);

    // 6. preview 2x2 JPEG <= 280 KB via _mcp_images
    const prev = await blenderPreview({ model_path: silBlend, output_path: prevPath, width: 240, height: 240 });
    assert.equal(prev.ok, true, JSON.stringify(prev));
    assert.ok(prev.size_bytes > 0 && prev.size_bytes <= 280 * 1024, `Preview too large: ${prev.size_bytes}`);
    assert.ok(Array.isArray(prev._mcp_images) && prev._mcp_images.length === 1);
    assert.equal(prev._mcp_images[0].mimeType, "image/jpeg");
    assert.equal(prev.views.length, 4);

    if (process.env.ZULVAKO_BLENDER_SAVE_PREVIEW) {
      fs.copyFileSync(prevPath, process.env.ZULVAKO_BLENDER_SAVE_PREVIEW);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
