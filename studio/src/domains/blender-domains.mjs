/**
 * BLENDER 3D + ROBLOX PIPELINE DOMAINS v3.0
 * 3 Zalvryx mega-domains:
 *  - Blender (20 ops): launch/GUI/background, scene, modeling, modifiers, booleans, UVs, R15/R6 rigs, bpy
 *  - BlenderStudio (12 ops): PBR materials, lighting presets, cameras, keyframes, texture baking, Cycles/EEVEE image/video renders
 *  - Pipeline (8 ops): Blender <-> Roblox Studio end-to-end export/import, multi-format delivery, MeshPart+SurfaceAppearance setup, QA validation
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

function openInExplorer(targetPath) {
  try {
    const resolved = path.resolve(targetPath);
    if (process.platform === "win32") {
      spawn("explorer.exe", [resolved], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "darwin") {
      spawn("open", [resolved], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [resolved], { detached: true, stdio: "ignore" }).unref();
    }
    return { ok: true, opened: resolved };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

export function registerBlenderDomains(kernel) {
  // 17. BLENDER (Lifecycle, Modeling, Modifiers, UVs, Rigging, Python bpy)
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
        description: "Abre Blender 100% visible en pantalla en Windows 11 conectado en vivo al puente Zalvryx, lo trae al frente y activa vista de materiales.",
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
        description: "Instala el script de auto-inicio zalvryx_blender_startup.py en Blender (incluyendo Microsoft Store MSIX) para que cualquier ventana abierta manualmente se conecte sola al MCP.",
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
          name: "string",
          location: "[x,y,z]",
          rotation: "[rx,ry,rz] (degrees)",
          scale: "[sx,sy,sz]",
          size: "number (default 2)",
          color: "'#hex' | [r,g,b]",
          text: "string (si type=text)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("create_primitive", args, 30_000),
      },
      generate_procedural_model: {
        description: "Genera modelos 3D HD paramétricos en vivo en el viewport con materiales PBR e iluminación: hd_tree (tronco con corteza, raíces, ramas, copa y hojas; estaciones summer/autumn/cherry_blossom/snow_pine/deadwood), rock_formation, crystal_cluster, sword_weapon.",
        params: {
          preset: "hd_tree | rock_formation | crystal_cluster | sword_weapon",
          name: "string",
          season: "summer | autumn | cherry_blossom | snow_pine | deadwood (para hd_tree)",
          detailLevel: "hd | roblox_ready (default hd)",
          height: "number (default 8.5)",
          seed: "number (default 42)",
          location: "[x,y,z]",
          color: "'#hex' (para crystal_cluster)",
          withGround: "boolean (default true)",
          clearScene: "boolean (default false)",
          setupScene: "boolean (default true)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("generate_procedural_model", args, 120_000, { gui: true }),
      },
      edit_mesh: {
        description: "Edita en vivo la topología/geometría de un Mesh existente (subdivide, bevel_edges, extrude_top, recalc_normals, triangulate, merge_by_distance, shade_smooth, shade_flat, origin_to_bottom).",
        params: {
          object: "string",
          editOp: "subdivide | bevel_edges | extrude_top | recalc_normals | triangulate | merge_by_distance | shade_smooth | shade_flat | origin_to_bottom",
          cuts: "number",
          smoothness: "number",
          offset: "number",
          segments: "number",
          distance: "number",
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
        description: "Crea tubos/curvas 3D libres (Bézier o Poly) con grosor, ahusamiento (taper) y malla final: ideal para lianas, cuernos, cables, arcos, ramas, cabello stylized o tuberías.",
        params: {
          name: "string",
          points: "Array<[x,y,z]>",
          bevelDepth: "number (default 0.15)",
          bevelResolution: "number (default 6)",
          taperEnd: "number (0..1 opcional)",
          splineType: "BEZIER | POLY",
          closed: "boolean (default false)",
          convertToMesh: "boolean (default true)",
          color: "'#hex' | [r,g,b]",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("create_curve_tube", args, 30_000),
      },
      sculpt_brush_stroke: {
        description: "Esculpe libremente una malla en coordenadas 3D con pinceles (draw, inflate, flatten, smooth, grab, pinch, crease), radio y fuerza.",
        params: {
          object: "string",
          brush: "draw | inflate | flatten | smooth | grab | pinch | crease",
          center: "[x,y,z]",
          radius: "number (default 1.0)",
          strength: "number (default 0.25)",
          delta: "[dx,dy,dz] (para grab)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("sculpt_brush_stroke", args, 30_000),
      },
      paint_vertex_colors: {
        description: "Pinta Vertex Colors / Color Attributes (gradient_z, normal_up, noise, solid) y los conecta al shader PBR — ideal para modelos stylized/low-poly en Roblox sin texturas externas.",
        params: {
          object: "string",
          mode: "gradient_z | normal_up | noise | solid",
          colorBottom: "'#hex' | [r,g,b]",
          colorTop: "'#hex' | [r,g,b]",
          attributeName: "string (default Col)",
          bindMaterial: "boolean (default true)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("paint_vertex_colors", args, 30_000),
      },
      apply_geometry_nodes: {
        description: "Crea y aplica árboles de Geometry Nodes procedurales (subdivide_smooth, voxel_blocky o código Python builderCode personalizado) convirtiendo el resultado a malla real exportable.",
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
        description: "Agrega cualquier modificador de Blender (BEVEL, SUBSURF, SOLIDIFY, MIRROR, ARRAY, DECIMATE, REMESH, SMOOTH, WEIGHTED_NORMAL, WIREFRAME, etc.) con ajustes y aplicación opcional.",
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
        description: "Optimiza meshes para Roblox Studio: aplica transforms, recalcula normales hacia afuera, genera UVs si faltan y aplica Decimate automático si excede 10,000 triángulos.",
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
        local: async ({ blender, args }) => blender.ensureAndSend("execute_python", { code: args.code || "" }, 180_000),
      },
      execute_python_file: {
        description: "Lee un script .py del disco local y lo ejecuta dentro de Blender.",
        params: { filePath: "string" },
        local: async ({ blender, args }) => {
          if (!args.filePath || !fs.existsSync(args.filePath)) {
            return { ok: false, error: `Archivo Python no encontrado: ${args.filePath}` };
          }
          const code = fs.readFileSync(args.filePath, "utf8").replace(/^\uFEFF/, "");
          return blender.ensureAndSend("execute_python", { code }, 180_000);
        },
      },
    },
  });

  // 18. BLENDER STUDIO (PBR Materials, Lighting, Cameras, Animation, Baking & Rendering)
  kernel.registerDomain({
    name: "BlenderStudio",
    description:
      "Materiales PBR (Principled BSDF + mapas), iluminación de estudio, cámaras con auto-encuadre, keyframes, bake de texturas PBR y renders de imagen/turntable/video MP4 en Cycles o EEVEE.",
    operations: {
      create_pbr_material: {
        description: "Crea un material PBR Principled BSDF (color, metallic, roughness, emission, alpha y mapas opcionales) y lo asigna a objetos.",
        params: {
          name: "string",
          baseColor: "'#hex' | [r,g,b]",
          metallic: "number (0..1)",
          roughness: "number (0..1)",
          alpha: "number (0..1)",
          emissionColor: "'#hex' | [r,g,b]",
          emissionStrength: "number",
          albedoMap: "string (file path)",
          normalMap: "string (file path)",
          roughnessMap: "string (file path)",
          metallicMap: "string (file path)",
          object: "string",
          objects: "string[]",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("create_pbr_material", args, 30_000),
      },
      assign_material: {
        description: "Asigna un material existente a uno o varios objetos en Blender.",
        params: { material: "string", object: "string", objects: "string[]" },
        local: async ({ blender, args }) => blender.ensureAndSend("assign_material", args, 20_000),
      },
      setup_studio_lighting: {
        description: "Configura un rig de iluminación profesional: three_point, product, dramatic, cyberpunk, outdoor, softbox.",
        params: { preset: "three_point | product | dramatic | cyberpunk | outdoor | softbox", target: "[x,y,z]", clearExistingLights: "boolean" },
        local: async ({ blender, args }) => blender.ensureAndSend("setup_studio_lighting", args, 20_000),
      },
      set_world_environment: {
        description: "Configura el fondo/entorno del mundo en Blender (color sólido o HDRI .exr/.hdr).",
        params: { color: "'#hex' | [r,g,b]", strength: "number", hdriPath: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("set_world_environment", args, 20_000),
      },
      setup_camera: {
        description: "Crea o mueve una cámara apuntando a un objetivo 3D y la activa para render.",
        params: { name: "string", location: "[x,y,z]", lookAt: "[x,y,z]", focalLength: "number (mm)" },
        local: async ({ blender, args }) => blender.ensureAndSend("setup_camera", args, 20_000),
      },
      frame_object_camera: {
        description: "Encuadra automáticamente la cámara para mostrar un objeto o toda la escena completa.",
        params: { object: "string (opcional)", azimuthDeg: "number (default 35)", elevationDeg: "number (default 25)", distanceMultiplier: "number (default 2.6)", focalLength: "number" },
        local: async ({ blender, args }) => blender.ensureAndSend("frame_object_camera", args, 20_000),
      },
      set_keyframe: {
        description: "Inserta keyframes de ubicación, rotación (grados) o escala en un frame específico.",
        params: { object: "string", frame: "number", location: "[x,y,z]", rotation: "[rx,ry,rz]", scale: "[sx,sy,sz]" },
        local: async ({ blender, args }) => blender.ensureAndSend("set_keyframe", args, 20_000),
      },
      set_timeline: {
        description: "Configura FPS y rango de frames de la animación.",
        params: { fps: "number", frameStart: "number", frameEnd: "number" },
        local: async ({ blender, args }) => blender.ensureAndSend("set_timeline", args, 20_000),
      },
      bake_pbr_textures: {
        description: "Hornea texturas PBR (DIFFUSE, ROUGHNESS, NORMAL) a archivos PNG listos para SurfaceAppearance en Roblox.",
        params: { object: "string", outputDir: "string", resolution: "number (default 1024)", passes: "string[]", samples: "number (default 16)" },
        local: async ({ blender, args }) => blender.ensureAndSend("bake_pbr_textures", args, 600_000),
      },
      render_image: {
        description: "Renderiza una imagen PNG/EXR desde la cámara activa usando Cycles o EEVEE.",
        params: { outputPath: "string", engine: "CYCLES | BLENDER_EEVEE_NEXT | BLENDER_EEVEE", width: "number", height: "number", samples: "number", frame: "number", transparent: "boolean" },
        local: async ({ blender, args }) => blender.ensureAndSend("render_image", args, 600_000),
      },
      render_turntable_preview: {
        description: "Renderiza 4 vistas rápidas (0°, 45°, 90°, 180°) para inspección visual del modelo antes de entregarlo.",
        params: { outputDir: "string", object: "string", angles: "number[]", width: "number (default 640)", height: "number (default 480)", samples: "number (default 32)", engine: "string" },
        local: async ({ blender, args }) => blender.ensureAndSend("render_turntable_preview", args, 600_000),
      },
      render_video: {
        description: "Renderiza un video MP4 (H.264) de la animación activa.",
        params: { outputPath: "string", engine: "string", width: "number", height: "number", fps: "number", frameStart: "number", frameEnd: "number", samples: "number" },
        local: async ({ blender, args }) => blender.ensureAndSend("render_video", args, 1_800_000),
      },
      setup_tiktok_scene: {
        description: "Configura la escena de Blender para video vertical TikTok/Shorts (9:16 1080x1920, EEVEE, 30 fps, gestión de color AgX/Filmic).",
        params: {
          width: "number (default 1080)",
          height: "number (default 1920)",
          fps: "number (default 30)",
          engine: "BLENDER_EEVEE_NEXT | BLENDER_EEVEE | CYCLES",
          samples: "number (default 32)",
          viewTransform: "AgX | Filmic | Standard (default AgX)",
          look: "string (default AgX - Medium High Contrast)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("setup_tiktok_scene", args, 20_000),
      },
      manage_shape_keys: {
        description: "Crea, lista, ajusta o inserta keyframes en Shape Keys de un objeto (parpadeo, boca abrir/cerrar, expresiones faciales/pantalla).",
        params: {
          object: "string",
          mode: "list | create | set | keyframe | remove",
          name: "string (ej. Blink, MouthOpen)",
          value: "number (0..1)",
          frame: "number (para keyframe)",
          fromMix: "boolean (default false)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("manage_shape_keys", args, 20_000),
      },
      render_camera_shots: {
        description: "Renderiza en lote múltiples tomas desde cámaras nombradas (imágenes o clips MP4) en una sola llamada.",
        params: {
          shotList: "Array<{camera, outputPath, frame?, frameStart?, frameEnd?, width?, height?, samples?, engine?}>",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("render_camera_shots", args, 1_800_000),
      },
      set_performance_mode: {
        description: "Optimiza Blender para render rápido de frames/video en segundo plano SIN deformar geometría, encuadre, relación de aspecto ni modelos.",
        params: {
          level: "fast | balanced | quality (default fast)",
          samples: "number (opcional; default 4 para fast, 16 para balanced, 64 para quality)",
          persistentData: "boolean (default true)",
          pngCompression: "number (0..100, default 15)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("set_performance_mode", args, 20_000),
      },
      set_monitor_screen_texture: {
        description: "Aplica una imagen estática (.png/.jpg), video animado (.mp4/.mov con source='MOVIE') o secuencia de imágenes (isSequence=true) como material emisivo limpio sobre una malla de pantalla (default 'Mon_Screen') con proyección UV automática sin estiramiento.",
        params: {
          imagePath: "string (ruta de imagen PNG/JPG, video MP4/MOV o primer frame de secuencia)",
          object: "string (default Mon_Screen)",
          emissionStrength: "number (default 1.3)",
          materialName: "string (opcional)",
          isSequence: "boolean (default false; true para secuencias de imágenes numeradas)",
          frameDuration: "number (opcional, duración en frames para video/secuencia)",
          frameStart: "number (default 1, frame de inicio para video/secuencia)",
          frameOffset: "number (default 0, offset de frame para video/secuencia)",
          useAutoRefresh: "boolean (default true)",
          useCyclic: "boolean (default false)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("set_monitor_screen_texture", args, 30_000),
      },
      animate_camera_zoom: {
        description: "Anima un push-in / zoom suave de cámara (ubicación y/o distancia focal lens) entre frameStart y frameEnd con opción de temblor sutil de cámara (shakeIntensity/shakeFrequency) para sustos o impactos.",
        params: {
          camera: "string (opcional, usa cámara activa si se omite)",
          frameStart: "number",
          frameEnd: "number",
          startLens: "number (mm opcional)",
          endLens: "number (mm opcional)",
          startLocation: "[x,y,z] (opcional)",
          endLocation: "[x,y,z] (opcional)",
          interpolation: "BEZIER | LINEAR | CONSTANT (default BEZIER)",
          shakeIntensity: "number (default 0.0 — temblor sutil para reacciones scared/impact)",
          shakeFrequency: "number (default 24.0 Hz)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("animate_camera_zoom", args, 20_000),
      },
      animate_character_action: {
        description: "Inserta keyframes de gestos/poses simples en objetos pivote de personaje (nod, shake_head, type_hands, raise_arm, float_bob).",
        params: {
          target: "string (nombre del objeto pivote)",
          frameStart: "number",
          frameEnd: "number",
          action: "nod | shake_head | type_hands | raise_arm | float_bob",
          amplitude: "number (default 1.0)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("animate_character_action", args, 20_000),
      },
      apply_emotion_state: {
        description: "Aplica animación emocional parametrizable por rango de frames a 'human' (Human_Head_Pivot, Human_Arm_*_Pivot, Human_Forearm_*, Human_Eye_*, Human_EyeSpec_*, Human_Mouth) o 'gemini' (Gemini4_Star_Root, Gem_Eye_*, Gem_Mouth) con soporte de Shape Keys oculares (Blink, Squint, Wide, Happy) sincronizados con brillos, preservando la pose de reposo y compatible con Blender 5.x.",
        params: {
          character: "human | gemini",
          emotion: "idle | talking | silent_pause | scared | shout | excited | happy | thinking | deadpan | serious | relieved",
          frameStart: "number",
          frameEnd: "number",
          intensity: "number (default 1.0)",
          blink: "boolean (default true — parpadeo sutil en silent_pause)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("apply_emotion_state", args, 30_000),
      },
      apply_audio_lipsync: {
        description: "Genera lip-sync real impulsado por amplitud RMS por fotograma desde un archivo WAV (stdlib wave+struct), forzando 0.0 exacto durante silencios/respiraciones y animando suavemente el Shape Key de boca durante el habla.",
        params: {
          wavPath: "string (ruta a archivo .wav PCM)",
          mouthObject: "string (ej. Human_Mouth o Gem_Mouth)",
          shapeKey: "string (default Talk)",
          fps: "number (default 30)",
          frameStart: "number (default 1)",
          silenceThreshold: "number (default 0.02)",
          gain: "number (default 5.5)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("apply_audio_lipsync", args, 60_000),
      },
    },
  });

  // 19. PIPELINE (Direct Blender <-> Roblox Studio Interop & Asset Delivery)
  kernel.registerDomain({
    name: "Pipeline",
    description:
      "Puente directo Blender ↔ Roblox Studio: exportar assets optimizados (FBX/GLB/OBJ/BLEND + preview), validar presupuesto de 10k tris, exportar modelos de Roblox a Blender (.obj) e importar/configurar MeshPart + SurfaceAppearance en Studio.",
    operations: {
      export_roblox_asset: {
        description: "Exporta meshes y/o animaciones R15/R6 desde Blender a .fbx o .glb con escala Roblox (0.01) y validación de 10,000 triángulos.",
        params: { outputPath: "string", format: "fbx | glb | gltf | obj", objects: "string[]", includeAnimation: "boolean", globalScale: "number (default 0.01)", applyTransforms: "boolean (default true)" },
        local: async ({ blender, args }) => blender.ensureAndSend("export_roblox_asset", args, 180_000),
      },
      validate_roblox_asset: {
        description: "Audita objetos en Blender contra los requisitos de Roblox Studio (<=10,000 tris, UV map presente, escala aplicada).",
        params: { objects: "string[]", maxTriangles: "number (default 10000)" },
        local: async ({ blender, args }) => blender.ensureAndSend("validate_roblox_asset", args, 30_000),
      },
      export_all_formats: {
        description: "Paquete de entrega profesional desde Blender: guarda .blend + exporta .fbx (Roblox) + .glb + .obj + render preview .png en una sola carpeta lista para usar.",
        params: { outputDir: "string", assetName: "string", objects: "string[]", includeAnimation: "boolean", renderPreview: "boolean (default true)", optimizeForRoblox: "boolean (default true)" },
        local: async ({ blender, args }) => {
          const outDir = path.resolve(args.outputDir || path.join(process.cwd(), "blender_deliverables"));
          const name = String(args.assetName || "ZalvryxAsset").replace(/[<>:"/\\|?*]/g, "_");
          fs.mkdirSync(outDir, { recursive: true });

          const steps = {};
          if (args.optimizeForRoblox !== false) {
            steps.optimize = await blender.ensureAndSend("optimize_for_roblox", { objects: args.objects }, 120_000);
          }
          steps.validation = await blender.ensureAndSend("validate_roblox_asset", { objects: args.objects }, 30_000);
          steps.blend = await blender.ensureAndSend("save_blend", { outputPath: path.join(outDir, `${name}.blend`) }, 60_000);
          steps.fbx = await blender.ensureAndSend(
            "export_roblox_asset",
            { outputPath: path.join(outDir, `${name}.fbx`), format: "fbx", objects: args.objects, includeAnimation: Boolean(args.includeAnimation) },
            180_000
          );
          steps.glb = await blender.ensureAndSend(
            "export_roblox_asset",
            { outputPath: path.join(outDir, `${name}.glb`), format: "glb", objects: args.objects, includeAnimation: Boolean(args.includeAnimation) },
            180_000
          );
          steps.obj = await blender.ensureAndSend(
            "export_roblox_asset",
            { outputPath: path.join(outDir, `${name}.obj`), format: "obj", objects: args.objects },
            120_000
          );
          if (args.renderPreview !== false) {
            await blender.ensureAndSend("frame_object_camera", { object: args.objects?.[0] }, 20_000);
            steps.preview = await blender.ensureAndSend(
              "render_image",
              { outputPath: path.join(outDir, `${name}_preview.png`), width: 800, height: 600, samples: 48, engine: "BLENDER_EEVEE" },
              300_000
            );
          }
          return {
            ok: Boolean(steps.fbx?.ok && steps.glb?.ok),
            outputDir: outDir,
            files: {
              blend: steps.blend?.filepath || null,
              fbx: steps.fbx?.output_path || null,
              glb: steps.glb?.output_path || null,
              obj: steps.obj?.output_path || null,
              preview: steps.preview?.output_path || null,
            },
            validation: steps.validation,
            warnings: steps.fbx?.warnings || [],
          };
        },
      },
      export_blender_to_roblox_workflow: {
        description: "Flujo completo Blender → Roblox Studio: optimiza, valida <=10k tris, exporta .fbx/.glb + preview .png y opcionalmente registra un ModuleScript manifiesto en Roblox Studio listo para importar con 3D Importer.",
        params: { outputDir: "string", assetName: "string", objects: "string[]", includeAnimation: "boolean", openFolder: "boolean (default false)", createStudioManifest: "boolean (default true)" },
        local: async ({ kernel: k, bridge, args, sessionId, signal }) => {
          const pack = await k.execute("Pipeline", {
            operation: "export_all_formats",
            args: {
              outputDir: args.outputDir,
              assetName: args.assetName,
              objects: args.objects,
              includeAnimation: args.includeAnimation,
              renderPreview: true,
              optimizeForRoblox: true,
            },
          });
          if (!pack.ok) return pack;

          let studioManifest = null;
          if (args.createStudioManifest !== false) {
            const name = String(args.assetName || "ZalvryxAsset").replace(/[^a-zA-Z0-9_]/g, "_");
            const source = `-- Auto-generated by Zalvryx Blender <-> Roblox Pipeline\nreturn {\n\tAssetName = ${JSON.stringify(name)},\n\tFbxPath = ${JSON.stringify(pack.files.fbx || "")},\n\tGlbPath = ${JSON.stringify(pack.files.glb || "")},\n\tBlendPath = ${JSON.stringify(pack.files.blend || "")},\n\tPreviewPath = ${JSON.stringify(pack.files.preview || "")},\n\tReadyForRoblox = ${Boolean(pack.validation?.allReady)},\n}\n`;
            studioManifest = await bridge.dispatch(
              "Scripts",
              "upsert",
              { parent: "game.ReplicatedStorage", name: `${name}_AssetManifest`, className: "ModuleScript", source },
              { sessionId, signal }
            );
          }

          let folderOpened = null;
          if (args.openFolder) {
            folderOpened = openInExplorer(pack.outputDir);
          }

          return {
            ok: true,
            deliverables: pack.files,
            outputDir: pack.outputDir,
            validation: pack.validation,
            studioManifest,
            folderOpened,
            importSteps: [
              `En Roblox Studio abre: Home / Avatar -> Import 3D (o Asset Manager -> Bulk Import).`,
              `Selecciona el archivo listo: ${pack.files.fbx || pack.files.glb}`,
              `Una vez subido, usa Pipeline(operation='import_mesh_to_studio') o Assets(operation='create_surface_appearance') para aplicar PBR.`,
            ],
          };
        },
      },
      export_roblox_obj_to_blender: {
        description: "Exporta un Model o BasePart de Roblox Studio a geometría .obj en disco y lo importa automáticamente en Blender para esculpirlo, mejorarlo o renderizarlo.",
        params: { studioPath: "string", outputObjPath: "string", clearBlenderScene: "boolean (default false)" },
        local: async ({ bridge, blender, args, sessionId, signal }) => {
          if (!args.studioPath) return { ok: false, error: "Se requiere 'studioPath' (ej. 'workspace.MyModel')." };
          const objRes = await bridge.dispatch("Studio", "export_model_to_obj", { path: args.studioPath }, { sessionId, signal });
          if (!objRes.ok) return objRes;

          const outPath = path.resolve(args.outputObjPath || path.join(process.cwd(), "roblox_export.obj"));
          fs.mkdirSync(path.dirname(outPath), { recursive: true });
          fs.writeFileSync(outPath, objRes.data.objContent || "", "utf8");

          if (args.clearBlenderScene) {
            await blender.ensureAndSend("new_scene", { clearDefaults: true }, 30_000);
          }
          const impRes = await blender.ensureAndSend("import_model", { filePath: outPath }, 120_000);
          return {
            ok: Boolean(impRes.ok),
            studioPath: args.studioPath,
            objPath: outPath,
            exportedPartsCount: objRes.data.partsCount,
            blenderImport: impRes,
          };
        },
      },
      import_mesh_to_studio: {
        description: "Crea un MeshPart en Roblox Studio con su MeshId y configura automáticamente SurfaceAppearance PBR (ColorMap, NormalMap, MetalnessMap, RoughnessMap).",
        params: {
          meshId: "string",
          name: "string",
          parent: "string (default workspace)",
          position: "[x,y,z]",
          size: "[x,y,z]",
          colorMap: "string",
          normalMap: "string",
          metalnessMap: "string",
          roughnessMap: "string",
          alphaMode: "Overlay | Transparency",
        },
        local: async ({ bridge, args, sessionId, signal }) => {
          const meshRes = await bridge.dispatch(
            "Assets",
            "create_mesh_part",
            {
              meshId: args.meshId,
              name: args.name || "BlenderMesh",
              parent: args.parent || "workspace",
              position: args.position,
              size: args.size,
            },
            { sessionId, signal }
          );
          if (!meshRes.ok) return meshRes;
          let pbrRes = null;
          if (args.colorMap || args.normalMap || args.metalnessMap || args.roughnessMap) {
            pbrRes = await bridge.dispatch(
              "Assets",
              "create_surface_appearance",
              {
                parent: meshRes.data?.path,
                colorMap: args.colorMap,
                normalMap: args.normalMap,
                metalnessMap: args.metalnessMap,
                roughnessMap: args.roughnessMap,
                alphaMode: args.alphaMode,
              },
              { sessionId, signal }
            );
          }
          return { ok: true, mesh: meshRes.data, surfaceAppearance: pbrRes?.data || null };
        },
      },
      open_output_folder: {
        description: "Abre una carpeta de entrega de modelos/renders en el Explorador de Windows para entregar los archivos al usuario.",
        params: { folderPath: "string" },
        local: async ({ args }) => {
          if (!args.folderPath) return { ok: false, error: "Se requiere 'folderPath'." };
          return openInExplorer(args.folderPath);
        },
      },
      open_studio_asset_importer: {
        description: "Prepara una carpeta de assets (.fbx/.glb) y la abre en el Explorador junto con la guía exacta para importarlos en Roblox Studio (3D Importer / Asset Manager).",
        params: { folderPath: "string" },
        local: async ({ args }) => {
          const dir = path.resolve(args.folderPath || process.cwd());
          const files = fs.existsSync(dir)
            ? fs.readdirSync(dir).filter((f) => /\.(fbx|glb|gltf|obj|png)$/i.test(f))
            : [];
          const opened = fs.existsSync(dir) ? openInExplorer(dir) : { ok: false, error: "Folder does not exist" };
          return {
            ok: true,
            folderPath: dir,
            readyFiles: files,
            openedExplorer: opened.ok,
            instructions: [
              "En Roblox Studio ve a la pestaña Home -> Import 3D (o View -> Asset Manager -> Bulk Import).",
              "Arrastra o selecciona el archivo .fbx o .glb desde la carpeta abierta.",
              "Activa 'Import as Single Mesh' si es un prop estático, o déjalo jerárquico si tiene Armature R15/R6.",
            ],
          };
        },
      },
      prepare_roblox_import_bundle: {
        description: "Prepara un paquete completo de importación Blender -> Roblox Studio: optimiza (<=10k tris, UVs, normales), exporta .fbx/.glb + preview .png + manifest.json con dimensiones en studs y script AssembleModel.luau.",
        params: {
          outputDir: "string",
          assetName: "string",
          objects: "string[]",
          originToBottom: "boolean (default true)",
          includeAnimation: "boolean (default false)",
          collisionFidelity: "Default | Box | Hull | PreciseConvexDecomposition",
        },
        local: async ({ blender, args }) => {
          const outDir = path.resolve(args.outputDir || path.join(process.cwd(), "roblox_import_bundle"));
          const name = String(args.assetName || "ZalvryxModel").replace(/[<>:"/\\|?*]/g, "_");
          fs.mkdirSync(outDir, { recursive: true });

          const scene = await blender.ensureAndSend("get_scene_info", {}, 20_000);
          if (!scene.ok) return scene;
          const meshNames = (args.objects && args.objects.length > 0)
            ? args.objects
            : (scene.scene?.objects || []).filter((o) => o.type === "MESH").map((o) => o.name);

          if (meshNames.length === 0) {
            return { ok: false, error: "No hay objetos MESH en la escena de Blender para preparar." };
          }

          if (args.originToBottom !== false) {
            for (const mName of meshNames) {
              await blender.ensureAndSend("edit_mesh", { object: mName, editOp: "origin_to_bottom" }, 30_000);
            }
          }

          const opt = await blender.ensureAndSend("optimize_for_roblox", { objects: meshNames, maxTriangles: 10000 }, 120_000);
          const val = await blender.ensureAndSend("validate_roblox_asset", { objects: meshNames, maxTriangles: 10000 }, 30_000);

          const fbxPath = path.join(outDir, `${name}.fbx`);
          const glbPath = path.join(outDir, `${name}.glb`);
          const fbx = await blender.ensureAndSend(
            "export_roblox_asset",
            { outputPath: fbxPath, format: "fbx", objects: meshNames, includeAnimation: Boolean(args.includeAnimation) },
            180_000
          );
          const glb = await blender.ensureAndSend(
            "export_roblox_asset",
            { outputPath: glbPath, format: "glb", objects: meshNames, includeAnimation: Boolean(args.includeAnimation) },
            180_000
          );

          await blender.ensureAndSend("frame_object_camera", { object: meshNames[0] }, 20_000);
          const previewPath = path.join(outDir, `${name}_preview.png`);
          await blender.ensureAndSend(
            "render_image",
            { outputPath: previewPath, width: 800, height: 600, samples: 48, engine: "BLENDER_EEVEE" },
            300_000
          );

          const details = [];
          for (const mName of meshNames) {
            const info = await blender.ensureAndSend("inspect_object", { name: mName }, 20_000);
            if (info.ok && info.object) {
              const bb = info.object.boundingBox;
              details.push({
                name: mName,
                triangles: info.object.triangles,
                uvLayers: info.object.uvLayers,
                sizeMeters: bb.size,
                sizeStuds: bb.size.map((v) => Math.round((v / 0.28) * 100) / 100),
                centerStuds: [
                  Math.round((bb.center[0] / 0.28) * 100) / 100,
                  Math.round((bb.center[2] / 0.28) * 100) / 100,
                  Math.round((-bb.center[1] / 0.28) * 100) / 100,
                ],
              });
            }
          }

          const manifest = {
            assetName: name,
            studConversion: "1 stud = 0.28m (Z-up Blender -> Y-up Roblox)",
            collisionFidelity: args.collisionFidelity || "Hull",
            files: { fbx: fbxPath, glb: glbPath, preview: previewPath },
            objects: details,
            validation: val,
          };
          const manifestPath = path.join(outDir, `${name}_manifest.json`);
          fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

          const luauPath = path.join(outDir, `${name}_ConfigureInStudio.luau`);
          const luauScript = `-- Configurar colisiones, tags y anclaje tras importar ${name}.fbx en Roblox Studio\nlocal CollectionService = game:GetService("CollectionService")\nreturn function(importedModel: Model)\n\tfor _, desc in ipairs(importedModel:GetDescendants()) do\n\t\tif desc:IsA("BasePart") then\n\t\t\tdesc.Anchored = true\n\t\t\tdesc.CollisionFidelity = Enum.CollisionFidelity.${args.collisionFidelity || "Hull"}\n\t\tend\n\tend\n\tCollectionService:AddTag(importedModel, "BlenderAsset")\n\treturn importedModel\nend\n`;
          fs.writeFileSync(luauPath, luauScript, "utf8");

          return {
            ok: Boolean(fbx.ok && glb.ok),
            outputDir: outDir,
            manifestPath,
            luauHelperPath: luauPath,
            files: { fbx: fbxPath, glb: glbPath, preview: previewPath },
            optimize: opt,
            validation: val,
            objects: details,
          };
        },
      },
      import_blender_proxy_to_studio: {
        description: "Crea en Roblox Studio un Model proxy con el BoundingBox exacto (en studs) de los objetos de Blender para probar jugabilidad y escala inmediatamente mientras se suben los .fbx por Import 3D.",
        params: {
          modelName: "string",
          parent: "string (default workspace)",
          objects: "string[] (opcional, todos los MESH de Blender)",
          positionOffset: "[x,y,z] (studs)",
          color: "'#hex' | [r,g,b]",
        },
        local: async ({ bridge, blender, args, sessionId, signal }) => {
          const scene = await blender.ensureAndSend("get_scene_info", {}, 20_000);
          if (!scene.ok) return scene;
          const meshNames = (args.objects && args.objects.length > 0)
            ? args.objects
            : (scene.scene?.objects || []).filter((o) => o.type === "MESH").map((o) => o.name);
          if (meshNames.length === 0) return { ok: false, error: "No hay objetos MESH en Blender." };

          const off = Array.isArray(args.positionOffset) ? args.positionOffset.map(Number) : [0, 0, 0];
          const items = [];
          for (const mName of meshNames) {
            const info = await blender.ensureAndSend("inspect_object", { name: mName }, 20_000);
            if (!info.ok || !info.object) continue;
            const bb = info.object.boundingBox;
            const sx = Math.max(0.2, bb.size[0] / 0.28);
            const sy = Math.max(0.2, bb.size[2] / 0.28);
            const sz = Math.max(0.2, bb.size[1] / 0.28);
            const px = (bb.center[0] / 0.28) + (off[0] || 0);
            const py = (bb.center[2] / 0.28) + (off[1] || 0);
            const pz = (-bb.center[1] / 0.28) + (off[2] || 0);
            items.push({
              className: "Part",
              name: mName,
              properties: {
                Size: [sx, sy, sz],
                Position: [px, py, pz],
                Anchored: true,
                Color: args.color || "#94A3B8",
                Material: "SmoothPlastic",
              },
              attributes: {
                BlenderObject: mName,
                BlenderTriangles: info.object.triangles || 0,
              },
              tags: ["BlenderProxy"],
            });
          }

          const modelName = args.modelName || "BlenderProxyModel";
          return bridge.dispatch(
            "Instances",
            "create",
            {
              className: "Model",
              name: modelName,
              parent: args.parent || "workspace",
              tags: ["BlenderPendingImport"],
              children: items,
            },
            { sessionId, signal }
          );
        },
      },
      bind_uploaded_mesh_ids: {
        description: "Reemplaza proxies (o actualiza MeshParts) en un Model de Roblox Studio usando los AssetIds recién subidos de Import 3D / Asset Manager y aplica SurfaceAppearance PBR opcional en 1 Undo.",
        params: {
          modelPath: "string",
          meshMap: "Record<string, string> (ej. { Trunk: 'rbxassetid://123', Foliage: 'rbxassetid://456' })",
          pbrMaps: "Record<string, {colorMap?, normalMap?, metalnessMap?, roughnessMap?}>",
        },
        local: async ({ bridge, args, sessionId, signal }) => {
          if (!args.modelPath || !args.meshMap || typeof args.meshMap !== "object") {
            return { ok: false, error: "Se requieren 'modelPath' y 'meshMap'." };
          }
          const luau = `
local HttpService = game:GetService("HttpService")
local InsertService = game:GetService("InsertService")
local CollectionService = game:GetService("CollectionService")
local model = ${JSON.stringify(args.modelPath)}
local cur = game
for seg in model:gmatch("[^%.]+") do
  if seg ~= "game" then cur = (cur == game and seg:lower() == "workspace") and workspace or cur:FindFirstChild(seg) end
  if not cur then error("Model not found: " .. model) end
end
local meshMap = HttpService:JSONDecode(${JSON.stringify(JSON.stringify(args.meshMap))})
local pbrMaps = HttpService:JSONDecode(${JSON.stringify(JSON.stringify(args.pbrMaps || {}))})
local updated = {}
for partName, assetId in pairs(meshMap) do
  local target = cur:FindFirstChild(partName, true)
  if target and target:IsA("BasePart") then
    local mp = InsertService:CreateMeshPartAsync(assetId, Enum.CollisionFidelity.Hull, Enum.RenderFidelity.Automatic)
    mp.Name = target.Name
    mp.CFrame = target.CFrame
    mp.Size = target.Size
    mp.Anchored = target.Anchored
    mp.CanCollide = target.CanCollide
    mp.Parent = target.Parent
    local pbr = pbrMaps[partName]
    if type(pbr) == "table" then
      local sa = Instance.new("SurfaceAppearance")
      if pbr.colorMap then sa.ColorMap = pbr.colorMap end
      if pbr.normalMap then sa.NormalMap = pbr.normalMap end
      if pbr.metalnessMap then sa.MetalnessMap = pbr.metalnessMap end
      if pbr.roughnessMap then sa.RoughnessMap = pbr.roughnessMap end
      sa.Parent = mp
    end
    target:Destroy()
    table.insert(updated, mp:GetFullName())
  end
end
CollectionService:RemoveTag(cur, "BlenderPendingImport")
return { updatedCount = #updated, meshes = updated }
`;
          return bridge.dispatch("Luau", "execute", { code: luau, recordHistory: true, waypointName: "Bind Blender MeshIds" }, { sessionId, signal });
        },
      },
    },
  });
}
