/**
 * BLENDER STUDIO DOMAIN (21 ops): PBR materials, lighting, cameras, keyframes, baking, renders, emotions, lip-sync.
 */
export function registerBlenderStudioDomain(kernel) {
  kernel.registerDomain({
    name: "BlenderStudio",
    description:
      "Materiales PBR (Principled BSDF + mapas), iluminación de estudio, cámaras con auto-encuadre, keyframes, bake de texturas PBR y renders de imagen/turntable/video MP4 en Cycles o EEVEE.",
    operations: {
      create_pbr_material: {
        description: "Crea un material PBR Principled BSDF (color, metallic, roughness, emission, alpha y mapas opcionales) y lo asigna a objetos.",
        params: {
          name: "string", baseColor: "'#hex' | [r,g,b]", metallic: "number (0..1)", roughness: "number (0..1)",
          alpha: "number (0..1)", emissionColor: "'#hex' | [r,g,b]", emissionStrength: "number",
          albedoMap: "string (file path)", normalMap: "string (file path)", roughnessMap: "string (file path)",
          metallicMap: "string (file path)", object: "string", objects: "string[]",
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
          width: "number (default 1080)", height: "number (default 1920)", fps: "number (default 30)",
          engine: "BLENDER_EEVEE_NEXT | BLENDER_EEVEE | CYCLES", samples: "number (default 32)",
          viewTransform: "AgX | Filmic | Standard (default AgX)", look: "string (default AgX - Medium High Contrast)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("setup_tiktok_scene", args, 20_000),
      },
      manage_shape_keys: {
        description: "Crea, lista, ajusta o inserta keyframes en Shape Keys de un objeto (parpadeo, boca abrir/cerrar, expresiones faciales/pantalla).",
        params: { object: "string", mode: "list | create | set | keyframe | remove", name: "string (ej. Blink, MouthOpen)", value: "number (0..1)", frame: "number (para keyframe)", fromMix: "boolean (default false)" },
        local: async ({ blender, args }) => blender.ensureAndSend("manage_shape_keys", args, 20_000),
      },
      render_camera_shots: {
        description: "Renderiza en lote múltiples tomas desde cámaras nombradas (imágenes o clips MP4) en una sola llamada.",
        params: { shotList: "Array<{camera, outputPath, frame?, frameStart?, frameEnd?, width?, height?, samples?, engine?}>" },
        local: async ({ blender, args }) => blender.ensureAndSend("render_camera_shots", args, 1_800_000),
      },
      set_performance_mode: {
        description: "Optimiza Blender para render rápido de frames/video en segundo plano SIN deformar geometría, encuadre, relación de aspecto ni modelos.",
        params: { level: "fast | balanced | quality (default fast)", samples: "number", persistentData: "boolean (default true)", pngCompression: "number (0..100, default 15)" },
        local: async ({ blender, args }) => blender.ensureAndSend("set_performance_mode", args, 20_000),
      },
      set_monitor_screen_texture: {
        description: "Aplica una imagen estática, video animado o secuencia de imágenes como material emisivo limpio sobre una malla de pantalla (default 'Mon_Screen').",
        params: {
          imagePath: "string", object: "string (default Mon_Screen)", emissionStrength: "number (default 1.3)",
          materialName: "string (opcional)", isSequence: "boolean (default false)", frameDuration: "number (opcional)",
          frameStart: "number (default 1)", frameOffset: "number (default 0)", useAutoRefresh: "boolean (default true)", useCyclic: "boolean (default false)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("set_monitor_screen_texture", args, 30_000),
      },
      animate_camera_zoom: {
        description: "Anima un push-in / zoom suave de cámara entre frameStart y frameEnd con opción de temblor sutil.",
        params: {
          camera: "string (opcional)", frameStart: "number", frameEnd: "number", startLens: "number", endLens: "number",
          startLocation: "[x,y,z]", endLocation: "[x,y,z]", interpolation: "BEZIER | LINEAR | CONSTANT (default BEZIER)",
          shakeIntensity: "number (default 0.0)", shakeFrequency: "number (default 24.0 Hz)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("animate_camera_zoom", args, 20_000),
      },
      animate_character_action: {
        description: "Inserta keyframes de gestos/poses simples en objetos pivote de personaje (nod, shake_head, type_hands, raise_arm, float_bob).",
        params: { target: "string", frameStart: "number", frameEnd: "number", action: "nod | shake_head | type_hands | raise_arm | float_bob", amplitude: "number (default 1.0)" },
        local: async ({ blender, args }) => blender.ensureAndSend("animate_character_action", args, 20_000),
      },
      apply_emotion_state: {
        description: "Aplica animación emocional parametrizable por rango de frames a 'human' o 'gemini' con soporte de Shape Keys oculares.",
        params: {
          character: "human | gemini",
          emotion: "idle | talking | silent_pause | scared | shout | excited | happy | thinking | deadpan | serious | relieved",
          frameStart: "number", frameEnd: "number", intensity: "number (default 1.0)", blink: "boolean (default true)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("apply_emotion_state", args, 30_000),
      },
      apply_audio_lipsync: {
        description: "Genera lip-sync real impulsado por amplitud RMS por fotograma desde un archivo WAV.",
        params: {
          wavPath: "string", mouthObject: "string", shapeKey: "string (default Talk)", fps: "number (default 30)",
          frameStart: "number (default 1)", silenceThreshold: "number (default 0.02)", gain: "number (default 5.5)",
        },
        local: async ({ blender, args }) => blender.ensureAndSend("apply_audio_lipsync", args, 60_000),
      },
    },
  });
}
