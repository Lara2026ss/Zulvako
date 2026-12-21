/**
 * BLENDER CORE DOMAIN (36 ops): lifecycle, GUI, scene, primitives, mesh editing, sculpting, modifiers, UVs, rigs, bpy.
 */
import fs from "node:fs";
import path from "node:path";
import { blenderHeadlessRun } from "../../../../src/plus/blender-hd.mjs";

export function registerBlenderCoreDomain(kernel) {
  kernel.registerDomain({
    name: "Blender",
    description:
      "Control completo de Blender 3D (abrir en segundo plano o con GUI, crear/modificar modelos, modificadores, booleanos, UVs, optimización Roblox, armatures R15/R6, importar modelos y ejecutar Python bpy).",
    operations: {
      status: {
        description: "Verifica instalación de Blender, versión, ruta del ejecutable y si el daemon remoto TCP está activo.",
        local: async ({ blender }) => blender.getStatus(),
      },
      launch: {
        description: "Abre Blender en modo ventana GUI en vivo (gui=true) o segundo plano (gui=false). Si ya había un daemon oculto y pides gui=true, cambia automáticamente a ventana visible en Windows 11.",
        params: { blendFile: "string (opcional .blend)", gui: "boolean (true = ventana visible en vivo)", bringToFront: "boolean (default true)" },
        local: async ({ blender, args }) =>
          blender.launch({
            blendFile: args.blendFile || args.blend_file || null,
            gui: Boolean(args.gui),
            bringToFront: args.bringToFront !== false,
          }),
      },
      open_live_gui: {
        description: "Abre Blender 100% visible en pantalla en Windows 11 conectado en vivo al puente Zulvako, lo trae al frente y activa vista de materiales.",
        params: { blendFile: "string (opcional .blend)", maximize: "boolean (default false)" },
        local: async ({ blender, args }) => {
          const res = await blender.launch({
            blendFile: args.blendFile || null,
            gui: true,
            bringToFront: true,
          });
          if (res.ok && args.maximize) {
            blender.windowControl("maximize");
          }
          return res;
        },
      },
      window_control: {
        description: "Control nativo de ventanas de Blender en Windows 11 (traer al frente, maximizar, minimizar, restaurar o listar ventanas abiertas).",
        params: { mode: "focus | maximize | minimize | restore | list" },
        local: async ({ blender, args }) => blender.windowControl(args.mode || args.windowAction || "focus"),
      },
      set_viewport_shading: {
        description: "Cambia el modo visual del 3D Viewport en vivo (MATERIAL, RENDERED, SOLID, WIREFRAME) y encuadra los objetos en pantalla.",
        params: { mode: "MATERIAL | RENDERED | SOLID | WIREFRAME", frameAll: "boolean (default true)" },
        local: async ({ blender, args }) => blender.ensureAndSend("set_viewport_shading", args, 15_000, { gui: true }),
      },
      capture_viewport_screenshot: {
        description: "Captura instantáneamente lo que se ve en el 3D Viewport en vivo de Blender a un archivo PNG.",
        params: { outputPath: "string", shading: "MATERIAL | RENDERED | SOLID | WIREFRAME", frameAll: "boolean" },
        local: async ({ blender, args }) => blender.ensureAndSend("capture_viewport_screenshot", args, 30_000, { gui: true }),
      },
      stop: {
        description: "Detiene limpiamente el daemon remoto de Blender.",
        local: async ({ blender }) => blender.stop(),
      },
      set_blender_path: {
        description: "Guarda de forma persistente la ruta a blender.exe / blender-launcher.exe sin necesidad de reiniciar el servidor MCP.",
        params: { path: "string (ruta al ejecutable de Blender)" },
        local: async ({ blender, args }) => blender.setBlenderPath(args.path || args.executable),
      },
      install_startup_bridge: {
        description: "Instala el script de auto-inicio zulvako_blender_startup.py en Blender (incluyendo Microsoft Store MSIX) para que cualquier ventana abierta manualmente se conecte sola al MCP.",
        local: async ({ blender }) => blender.installStartupBridge(),
      },
      new_scene: {
        description: "Reinicia a una escena nueva limpia en Blender (opcionalmente elimina cubo/cámara/luz por defecto).",
        params: { clearDefaults: "boolean (default true)", empty: "boolean (default false)" },
        local: async ({ blender, args }) => blender.ensureAndSend("new_scene", args, 30_000),
      },
      open_blend: {
        description: "Abre un archivo .blend existente en la sesión activa de Blender.",
        params: { filePath: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("open_blend", args, 60_000),
      },
      save_blend: {
        description: "Guarda la escena actual de Blender en un archivo .blend.",
        params: { outputPath: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("save_blend", args, 60_000),
      },
      get_scene_info: {
        description: "Inspecciona la escena de Blender: objetos, triángulos, modificadores, materiales, cámaras, luces, armatures y render.",
        local: async ({ blender }) => blender.ensureAndSend("get_scene_info", {}, 20_000),
      },
      inspect_object: {
        description: "Inspecciona a fondo un objeto de Blender: vértices, triángulos, bounding box, modificadores, UVs, materiales y vertex groups.",
        params: { name: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("inspect_object", args, 20_000),
      },
      create_primitive: {
        description: "Crea una primitiva 3D (cube, sphere, icosphere, cylinder, cone, torus, plane, monkey, empty, text) con ubicación, rotación, escala y color.",
        params: {
          type: "cube | sphere | icosphere | cylinder | cone | torus | plane | monkey | empty | text",
          name: "string", location: "[x,y,z]", rotation: "[rx,ry,rz] (degrees)", scale: "[sx,sy,sz]",
          size: "number (default 2)", color: "'#hex' | [r,g,b]", text: "string (si type=text)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("create_primitive", args, 30_000),
      },
      generate_procedural_model: {
        description: "Genera modelos 3D HD paramétricos en vivo en el viewport con materiales PBR e iluminación: hd_tree, rock_formation, crystal_cluster, sword_weapon.",
        params: {
          preset: "hd_tree | rock_formation | crystal_cluster | sword_weapon",
          name: "string", season: "summer | autumn | cherry_blossom | snow_pine | deadwood (para hd_tree)",
          detailLevel: "hd | roblox_ready (default hd)", height: "number (default 8.5)", seed: "number (default 42)",
          location: "[x,y,z]", color: "'#hex' (para crystal_cluster)", withGround: "boolean (default true)",
          clearScene: "boolean (default false)", setupScene: "boolean (default true)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("generate_procedural_model", args, 120_000, { gui: true }),
      },
      edit_mesh: {
        description: "Edita en vivo la topología/geometría de un Mesh existente (subdivide, bevel_edges, extrude_top, recalc_normals, triangulate, merge_by_distance, shade_smooth, shade_flat, origin_to_bottom).",
        params: {
          object: "string",
          editOp: "subdivide | bevel_edges | extrude_top | recalc_normals | triangulate | merge_by_distance | shade_smooth | shade_flat | origin_to_bottom",
          cuts: "number", smoothness: "number", offset: "number", segments: "number", distance: "number",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("edit_mesh", args, 60_000),
      },
      sculpt_deform: {
        description: "Deformación orgánica en vivo sobre cualquier Mesh (noise para rocas/terreno/corteza, taper para afilar, twist para torsión).",
        params: { object: "string", mode: "noise | taper | twist", strength: "number (default 0.15)", frequency: "number (default 2.5)" },
        local: async ({ blender, args }) => blender.ensureAndSend("sculpt_deform", args, 60_000),
      },
      join_objects: {
        description: "Une múltiples objetos MESH en una sola malla limpia en vivo.",
        params: { objects: "string[]", newName: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("join_objects", args, 30_000),
      },
      parent_objects: {
        description: "Emparenta una lista de objetos hijos a un objeto padre preservando su transformación mundial.",
        params: { parent: "string", children: "string[]" },
        local: async ({ blender, args }) => blender.ensureAndSend("parent_objects", args, 20_000),
      },
      create_curve_tube: {
        description: "Crea tubos/curvas 3D libres (Bézier o Poly) con grosor, ahusamiento (taper) y malla final.",
        params: {
          name: "string", points: "Array<[x,y,z]>", bevelDepth: "number (default 0.15)", bevelResolution: "number (default 6)",
          taperEnd: "number (0..1 opcional)", splineType: "BEZIER | POLY", closed: "boolean (default false)",
          convertToMesh: "boolean (default true)", color: "'#hex' | [r,g,b]",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("create_curve_tube", args, 30_000),
      },
      sculpt_brush_stroke: {
        description: "Esculpe libremente una malla en coordenadas 3D con pinceles (draw, inflate, flatten, smooth, grab, pinch, crease), radio y fuerza.",
        params: {
          object: "string", brush: "draw | inflate | flatten | smooth | grab | pinch | crease",
          center: "[x,y,z]", radius: "number (default 1.0)", strength: "number (default 0.25)", delta: "[dx,dy,dz] (para grab)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("sculpt_brush_stroke", args, 30_000),
      },
      paint_vertex_colors: {
        description: "Pinta Vertex Colors / Color Attributes (gradient_z, normal_up, noise, solid) y los conecta al shader PBR.",
        params: {
          object: "string", mode: "gradient_z | normal_up | noise | solid",
          colorBottom: "'#hex' | [r,g,b]", colorTop: "'#hex' | [r,g,b]",
          attributeName: "string (default Col)", bindMaterial: "boolean (default true)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("paint_vertex_colors", args, 30_000),
      },
      apply_geometry_nodes: {
        description: "Crea y aplica árboles de Geometry Nodes procedurales (subdivide_smooth, voxel_blocky o código Python builderCode personalizado).",
        params: { object: "string", preset: "subdivide_smooth | voxel_blocky", level: "number", voxelAmount: "number", builderCode: "string", apply: "boolean (default true)" },
        local: async ({ blender, args }) => blender.ensureAndSend("apply_geometry_nodes", args, 60_000),
      },
      batch_operations: {
        description: "Ejecuta múltiples suboperaciones de Blender en lote en 1 solo viaje TCP con refresco único del viewport en vivo.",
        params: { steps: "Array<{action, params}>", stopOnError: "boolean (default true)" },
        local: async ({ blender, args }) => blender.ensureAndSend("batch_operations", args, 180_000),
      },
      transform_object: {
        description: "Mueve, rota (grados), escala un objeto en Blender y opcionalmente aplica transforms.",
        params: { name: "string", location: "[x,y,z]", rotation: "[rx,ry,rz]", scale: "[sx,sy,sz]", applyTransforms: "boolean" },
        local: async ({ blender, args }) => blender.ensureAndSend("transform_object", args, 20_000),
      },
      duplicate_object: {
        description: "Duplica un objeto 1 o N veces con offset configurable.",
        params: { name: "string", count: "number (default 1)", offset: "[dx,dy,dz]", newName: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("duplicate_object", args, 30_000),
      },
      delete_objects: {
        description: "Elimina uno o varios objetos de la escena por nombre.",
        params: { name: "string", names: "string[]" },
        local: async ({ blender, args }) => blender.ensureAndSend("delete_objects", args, 20_000),
      },
      add_modifier: {
        description: "Agrega cualquier modificador de Blender (BEVEL, SUBSURF, SOLIDIFY, MIRROR, ARRAY, DECIMATE, REMESH, SMOOTH, WEIGHTED_NORMAL, WIREFRAME, etc.).",
        params: { object: "string", modifierType: "string", modifierName: "string", settings: "object", apply: "boolean" },
        local: async ({ blender, args }) => blender.ensureAndSend("add_modifier", args, 60_000),
      },
      boolean_op: {
        description: "Ejecuta una operación booleana (DIFFERENCE, UNION, INTERSECT) entre target y cutter.",
        params: { target: "string", cutter: "string", mode: "DIFFERENCE | UNION | INTERSECT", apply: "boolean (default true)", deleteCutter: "boolean (default true)" },
        local: async ({ blender, args }) => blender.ensureAndSend("boolean_op", args, 60_000),
      },
      auto_uv_unwrap: {
        description: "Despliega UVs automáticamente (smart, cube, lightmap) para texturizado PBR y Roblox.",
        params: { objects: "string[]", object: "string", method: "smart | cube | lightmap", angleLimit: "number", margin: "number" },
        local: async ({ blender, args }) => blender.ensureAndSend("auto_uv_unwrap", args, 60_000),
      },
      optimize_for_roblox: {
        description: "Optimiza meshes para Roblox Studio: aplica transforms, recalcula normales hacia afuera, genera UVs y aplica Decimate si excede maxTriangles.",
        params: { objects: "string[]", maxTriangles: "number (default 10000)", recalcNormals: "boolean (default true)" },
        local: async ({ blender, args }) => blender.ensureAndSend("optimize_for_roblox", args, 120_000),
      },
      create_armature: {
        description: "Crea un esqueleto/Armature preset R15 o R6 listo para rigging y animaciones exportables a Roblox.",
        params: { name: "string", rigType: "R15 | R6 (default R15)" },
        local: async ({ blender, args }) => blender.ensureAndSend("create_armature", args, 30_000),
      },
      import_model: {
        description: "Importa un archivo 3D (.fbx, .glb, .gltf, .obj, .stl) a la escena activa de Blender.",
        params: { filePath: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("import_model", args, 120_000),
      },
      execute_python: {
        description: "Ejecuta código Python (bpy/bmesh/Geometry Nodes) ilimitado dentro de Blender. Asigna RESULT = ... para devolver datos JSON.",
        params: { code: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("execute_python", { code: String(args.code || "") }, 180_000),
      },
      execute_python_file: {
        description: "Lee un script .py del disco local y lo ejecuta dentro de Blender (en vivo vía daemon TCP, o headless CLI si headless=true).",
        params: { filePath: "string", headless: "boolean (opcional, default false)", blendFile: "string (opcional .blend para modo headless)" },
        local: async ({ blender, args }) => {
          const rawPath = args.filePath || args.filepath || args.path;
          if (!rawPath || typeof rawPath !== "string") {
            return { ok: false, error: "Se requiere 'filePath' (.py)." };
          }
          if (args.headless) {
            return blenderHeadlessRun(rawPath, { blend_path: args.blendFile || args.blend_path, backup: args.backup !== false });
          }
          try {
            const resolved = path.resolve(rawPath);
            if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
              return { ok: false, error: `Archivo Python no encontrado: ${rawPath}` };
            }
            const code = fs.readFileSync(resolved, "utf8").replace(/^\uFEFF/, "");
            return blender.ensureAndSend("execute_python", { code, filePath: resolved }, 180_000);
          } catch (err) {
            return { ok: false, error: `Error leyendo archivo Python: ${err.message}` };
          }
        },
      },
      run_headless_script: {
        description: "Ejecuta un script Python .py en Blender headless (--background --factory-startup) sin abrir ventana ni consumir tokens de viewport, con respaldo automático del .blend.",
        params: { filePath: "string", blendFile: "string (opcional .blend)", backup: "boolean (default true)", timeout_ms: "number (default 150000)" },
        local: async ({ args }) => {
          const rawPath = args.filePath || args.filepath || args.path || args.script_path;
          if (!rawPath) return { ok: false, error: "Se requiere 'filePath' (.py)." };
          return blenderHeadlessRun(rawPath, {
            blend_path: args.blendFile || args.blend_path,
            backup: args.backup !== false,
            timeout_ms: args.timeout_ms,
          });
        },
      },
      backup_blend: {
        description: "Crea una copia de seguridad con timestamp de un archivo .blend en .zulvako_blend_backups antes de ediciones destructivas.",
        params: { filePath: "string" },
        local: async ({ blender, args }) => blender.backupBlend(args.filePath || args.filepath || args.path || args.blendFile),
      },
    },
  });
}
