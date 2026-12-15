/**
 * CHARACTERS + SETS + VFX + LOOKDEV domains (Blender toolkit v6).
 */
function makeOps(specs) {
  const operations = {};
  for (const [name, spec] of Object.entries(specs)) {
    operations[name] = {
      description: spec.d,
      params: spec.p || {},
      timeoutMs: spec.t || 60_000,
      local: async ({ blender, args }) => {
        const clean = { ...args };
        delete clean.operation; delete clean.action; delete clean.subtool;
        return blender.ensureAndSend(name, clean, spec.t || 60_000);
      },
    };
  }
  return operations;
}

export function registerCharactersVfxDomains(kernel) {
  kernel.registerDomain({
    name: "Characters",
    description: "Generación y personalización de personajes 3D low-poly compatibles con Animation y Facial, estrella 3D Gemini 4 y props.",
    operations: makeOps({
      build_human: {
        d: "Construye humano low-poly articulado completo (piernas, brazos, manos cuadradas, lentes, brillos de ojos y shape keys de cara) con prefijo configurable.",
        p: { character: "string (Human)", location: "[x,y,z]", scale: "number (1)", skinColor: "hex", outfitColor: "hex", pantsColor: "hex", hairColor: "hex", glassesColor: "hex", glasses: "boolean (true)" },
      },
      build_gemini_star: {
        d: "Construye estrella 3D gruesa de Gemini 4 con ojos/boca animables y variantes neon/hydrogen/carbon.",
        p: { name: "string (Gemini4_Star_Root)", location: "[x,y,z]", radius: "number (0.24)", thickness: "number (0.11)", variant: "neon|hydrogen|carbon", color: "hex" },
      },
      build_prop: {
        d: "Crea un prop low-poly: mug, plant, lamp, keyboard, chair, books.",
        p: { prop: "string", name: "string", location: "[x,y,z]", color: "hex" },
      },
      customize_character: {
        d: "Cambia colores de piel, outfit, pantalón, pelo o lentes de un personaje existente sin romper el rig.",
        p: { character: "string (Human)", skinColor: "hex", outfitColor: "hex", pantsColor: "hex", hairColor: "hex", glassesColor: "hex" },
      },
      character_report: { d: "QA del personaje: objetos, triángulos y shape keys.", p: { character: "string (Human)" } },
    }),
  });

  kernel.registerDomain({
    name: "Sets",
    description: "Escenarios 3D listos para grabar: escritorio con monitor UV, habitaciones temáticas, fondos, iluminación por mood y rig de cámaras 9:16.",
    operations: makeOps({
      build_pc_desk_set: { d: "Crea escritorio + monitor con Mon_Screen UV lista para proyectar ScreenSim + teclado.", p: { location: "[x,y,z]" } },
      build_room: { d: "Construye habitación con profundidad y tira neón: dev_room_night, bedroom, studio_cyclorama, office, neon_city.", p: { preset: "string" } },
      build_backdrop: { d: "Fondo de estudio limpio.", p: { color: "hex", location: "[x,y,z]" } },
      lighting_mood: { d: "Iluminación de 3 puntos por mood: cozy, tense, neon, comedic, tech.", p: { mood: "string (tech)" } },
      camera_rig: { d: "Crea Cam_Human, Cam_Gemini, Cam_Screen y Cam_Wide configuradas a 1080x1920 30fps.", p: { width: "number (1080)", height: "number (1920)", fps: "number (30)" } },
    }),
  });

  kernel.registerDomain({
    name: "VFX",
    description: "Efectos visuales 3D en Blender optimizados para EEVEE: ráfagas de impacto, líneas de velocidad, estela de brillos, onda de choque, pulso emisivo y texto cartoon.",
    operations: makeOps({
      impact_burst: { d: "Ráfaga animada de partículas/chispas.", p: { location: "[x,y,z]", frame: "number", durationFrames: "number (14)", count: "number (12)", radius: "number (0.5)", color: "hex", seed: "number" } },
      speed_lines: { d: "Líneas radiales de velocidad estilo anime/manga.", p: { location: "[x,y,z]", frame: "number", durationFrames: "number (18)", count: "number (16)", radius: "number (0.9)", color: "hex" } },
      sparkle_trail: { d: "Estela de brillos orbitales alrededor de un objeto (ej. Gemini4_Star_Root).", p: { target: "string", frameStart: "number", frameEnd: "number", count: "number (8)", color: "hex" } },
      shock_ring: { d: "Anillo de onda expansiva.", p: { location: "[x,y,z]", frame: "number", durationFrames: "number (12)", color: "hex" } },
      emission_pulse: { d: "Pulso emisivo animado en un material.", p: { material: "string", frameStart: "number", frameEnd: "number", minStrength: "number", maxStrength: "number", periodFrames: "number" } },
      cartoon_text_pop: { d: "Texto 3D onomatopeya con squash/pop.", p: { text: "string", location: "[x,y,z]", frame: "number", durationFrames: "number (18)", scale: "number (0.25)", color: "hex" } },
      vfx_clear: { d: "Elimina los objetos de la colección ZVFX.", p: {} },
    }),
  });

  kernel.registerDomain({
    name: "Lookdev",
    description: "Acabado visual y render en Blender: color management (AgX/Standard), toon outline, compositor FX (bloom/aberración), presets de render y cielo.",
    operations: makeOps({
      render_look: { d: "Preset de color management: disney_soft, clean_toon, neon_night, comedic_bright.", p: { preset: "string", exposure: "number", gamma: "number" } },
      toon_shading: { d: "Añade contorno Solidify limpio a objetos MESH.", p: { objects: "string[]", outlineThickness: "number (0.008)" } },
      compositor_fx: { d: "Efectos de compositor compatibles con Blender 5.x (bloom, aberración cromática).", p: { bloom: "number (0.25)", chromaticAberration: "number (0)" } },
      render_preset: { d: "Configura resolución/samples/fps: draft, preview, final, tiktok_1080x1920, youtube_1920x1080.", p: { preset: "string", engine: "BLENDER_EEVEE|CYCLES", samples: "number" } },
      world_sky: { d: "Color/fuerza del fondo del mundo.", p: { color: "hex", strength: "number (0.8)" } },
      preview_render: { d: "Renderiza un frame PNG rápido para inspección visual.", p: { outputPath: "string", frame: "number" }, t: 120_000 },
    }),
  });
}
