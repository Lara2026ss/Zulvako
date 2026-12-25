import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateSafePath } from '../../host/src/security/guards.mjs';
import { runBlenderJsonJob } from './blender-pro.mjs';

const scripts = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../studio/scripts');
const header = `import sys\nsys.path.insert(0, ${JSON.stringify(scripts)})\nfrom blender_pro import reference_guidance as ref, studio_rig as srig\n`;
const imageExt = /\.(png|jpe?g|webp|tiff?|bmp|exr|hdr)$/i;
export const isImageReference = p => imageExt.test(String(p || ''));

function inputFile(p) {
  if (!p) return { error: { ok: false, code: 'REFERENCE_REQUIRED', error: 'Indica reference_path.' } };
  const file = validateSafePath(String(p));
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { error: { ok: false, code: 'FILE_NOT_FOUND', error: `Referencia no encontrada: ${file}` } };
  return { file };
}
function finite(value, fallback, min, max) {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export async function blenderReferencePlan(referencePath, opts = {}, ctx = {}) {
  const input = inputFile(referencePath);
  if (input.error) return input.error;
  if (!isImageReference(input.file)) return { ok: false, code: 'IMAGE_REQUIRED', error: 'referencePlan analiza imágenes. Usa inspect para mallas 3D.' };
  const thumb = path.join(os.tmpdir(), `zulvako_ref_${crypto.randomUUID()}.png`);
  try {
    const result = await runBlenderJsonJob(`${header}
analysis = ref.describe_image(PAYLOAD['path'], PAYLOAD['thumb'], PAYLOAD['threshold'])
_write_result({'ok': True, 'analysis': analysis})`,
      { path: input.file, thumb, threshold: finite(opts.threshold, 0.16, 0.01, 1) }, { timeoutMs: 90000, signal: ctx.signal });
    if (!result.ok) return result;
    const image = fs.existsSync(thumb) ? fs.readFileSync(thumb) : null;
    return { ...result, brief: String(opts.brief || ''),
      next_steps: [
        'Inspecciona la referencia y compara silueta, proporciones y partes visibles.',
        'Define parts con id, kind, location, size o perfiles, material y attach_to. Indica dimensiones y pose.',
        'Las caras ocultas y la profundidad requieren referencias adicionales o decisiones explícitas.',
        'Construye con hdBuild usando parts y revisa vistas front, side, rear y 3/4 antes del render final.'
      ],
      ...(image && image.length <= 1000000 ? { _mcp_images: [{ data: image.toString('base64'), mimeType: 'image/png' }] } : {}) };
  } finally { try { fs.unlinkSync(thumb); } catch {} }
}

export async function blenderImageRelief(referencePath, opts = {}, ctx = {}) {
  const input = inputFile(referencePath);
  if (input.error) return input.error;
  if (!isImageReference(input.file)) return { ok: false, code: 'IMAGE_REQUIRED', error: 'Se requiere una imagen.' };
  const out = opts.output_path ? validateSafePath(String(opts.output_path)) : path.join(os.tmpdir(), `zulvako_relief_${crypto.randomUUID()}.blend`);
  if (path.resolve(out) === path.resolve(input.file) || !/\.blend$/i.test(out)) return { ok: false, code: 'INVALID_OUTPUT', error: 'output_path debe ser un .blend distinto de la referencia.' };
  if (fs.existsSync(out)) return { ok: false, code: 'OUTPUT_EXISTS', error: 'Elige un output_path nuevo para conservar el archivo existente.' };
  return runBlenderJsonJob(`${header}
_clear_scene()
import os
obj, info = ref.build_relief(PAYLOAD['path'], PAYLOAD['width'], PAYLOAD['depth'], PAYLOAD['resolution'], PAYLOAD['threshold'])
from mathutils import Vector
center = obj.matrix_world @ Vector((0, 0, max(v.co.z for v in obj.data.vertices) * 0.5))
radius = max(obj.dimensions) * 0.7
srig.setup_world(bpy.context.scene)
srig.setup_three_point_lighting(target=center, radius=radius, preset='studio')
srig.auto_frame_camera([obj], azimuth_deg=0, elevation_deg=0, focal_mm=50)
scene = bpy.context.scene
srig.setup_render_engine(scene, engine='CYCLES', width=1280, height=1280, samples=48, denoise=True)
scene.view_settings.view_transform = 'AgX'
os.makedirs(os.path.dirname(PAYLOAD['out']), exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=PAYLOAD['out'])
_write_result({'ok': True, 'stage': 'image_relief', 'output_path': PAYLOAD['out'], **info})`,
  { path: input.file, out, width: finite(opts.width_m, 2, 0.01, 1000), depth: finite(opts.depth_m ?? opts.depth, 0.2, 0.001, 100), resolution: Math.round(finite(opts.resolution, 192, 32, 512)), threshold: finite(opts.threshold, 0.16, 0.01, 1) },
  { timeoutMs: 180000, signal: ctx.signal });
}
