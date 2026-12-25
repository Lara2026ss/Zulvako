/**
 * Blender (nuevo): 14 acciones con nombres cortos. Activar con ZULVAKO_BLENDER_NEXT=1.
 * Reutiliza manejadores ya probados; las acciones antiguas no se publican en este modo.
 */
const MAP = {
  status: ['Blender', 'status', 'Estado y version de Blender.'],
  open: ['Blender', 'open_live_gui', 'Abre Blender visible y conectado en vivo.'],
  scene: ['Blender', 'get_scene_info', 'Resumen de la escena: objetos, materiales, camaras y luces.'],
  object: ['Blender', 'inspect_object', 'Detalle de un objeto por nombre.'],
  python: ['Blender', 'execute_python', 'Ejecuta bpy en la sesion. Asigna RESULT para devolver datos.'],
  look: ['Blender', 'capture_viewport_screenshot', 'Captura del viewport. Usala despues de cada cambio.'],
  edit: ['BlenderHD', 'model_edit', 'Crea una version nueva del .blend con operaciones ordenadas.'],
  edit_help: ['BlenderHD', 'model_ops', 'Operaciones disponibles para edit, con ejemplos.'],
  import: ['Blender', 'import_model', 'Importa una malla base FBX, GLB, OBJ o STL.'],
  save: ['Blender', 'save_blend', 'Guarda el .blend.'],
  backup: ['Blender', 'backup_blend', 'Respaldo del .blend.'],
  check: ['BlenderHD', 'audit_quality', 'Revision tecnica. No sustituye la revision visual.'],
  render: ['BlenderHD', 'render_final', 'Render final.'],
};

function apiCode(query) {
  return [
    'import bpy',
    `q = ${JSON.stringify(query)}`,
    "p = q.split('.')",
    "rna = getattr(getattr(bpy.ops, p[2]), p[3]).get_rna_type() if q.startswith('bpy.ops.') and len(p) == 4 else getattr(bpy.types, p[-1]).bl_rna",
    "RESULT = {'query': q, 'blender': bpy.app.version_string, 'description': rna.description, 'params': [{'name': x.identifier, 'type': x.type, 'description': x.description} for x in rna.properties if x.identifier != 'rna_type'][:80]}",
  ].join('\n');
}

export function registerBlenderNextDomain(kernel, registerLegacy) {
  const legacy = {};
  registerLegacy({ registerDomain: (d) => { legacy[d.name] = d; } });
  const operations = {};
  for (const [name, [domain, op, description]] of Object.entries(MAP)) {
    const source = legacy[domain]?.operations?.[op];
    if (!source) throw new Error(`Blender next: falta ${domain}.${op}`);
    operations[name] = { ...source, description };
  }
  operations.api = {
    description: 'Parametros reales de un operador o tipo de tu Blender (p. ej. bpy.ops.mesh.bevel, BevelModifier). Consultalo antes de escribir Python.',
    params: { query: 'string' },
    local: async ({ blender, args }) => {
      const query = String(args?.query || '');
      if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(query)) return { ok: false, code: 'INVALID_ARGUMENT', error: 'query debe ser un identificador, p. ej. bpy.ops.mesh.bevel' };
      return blender.ensureAndSend('execute_python', { code: apiCode(query) }, 30_000);
    },
  };
  kernel.registerDomain({ name: 'Blender', description: 'Blender: mirar, consultar la API, editar, comprobar y renderizar.', operations });
}