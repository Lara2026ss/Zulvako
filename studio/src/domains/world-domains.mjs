/**
 * WORLD & ENGINE DOMAINS v2.0:
 * World, Terrain, Lighting, UI, Assets, Physics, Selection, Playtest
 */

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

export function registerWorldDomains(kernel) {
  // 6. WORLD (3D Building, Transforms, Procedural, CSG)
  kernel.registerDomain({
    name: "World",
    description: "Construcción 3D avanzada: partes, lotes, arquitectura, scatter procedural, rutas, pivotes, alineación, raycast y GeometryService CSG.",
    operations: {
      create_part: {
        description: "Crea una Part, WedgePart, CornerWedgePart, TrussPart o Seat con posición, tamaño, rotación, color y material.",
        params: {
          name: "string",
          parent: "string (default workspace)",
          partType: "Part | WedgePart | CornerWedgePart | TrussPart | Seat",
          shape: "Block | Ball | Cylinder | Wedge | CornerWedge",
          position: "[x, y, z]",
          size: "[x, y, z]",
          rotation: "[rx, ry, rz] (degrees)",
          color: "[r, g, b] | '#hex'",
          material: "string",
          anchored: "boolean (default true)",
          canCollide: "boolean (default true)",
          transparency: "number",
        },
      },
      create_parts_batch: {
        description: "Crea decenas/cientos de partes en lote dentro de un Model/contenedor opcional en 1 solo Undo.",
        params: { parent: "string", groupName: "string", parts: "Array<PartSpec>" },
      },
      create_room: {
        description: "Genera una habitación/estructura paramétrica (piso, 4 paredes con puerta opcional, techo y luz opcional) como un Model.",
        params: {
          name: "string",
          parent: "string",
          origin: "[x,y,z]",
          width: "number (default 30)",
          depth: "number (default 30)",
          height: "number (default 14)",
          wallThickness: "number (default 1)",
          doorSide: "front | back | left | right | none",
          doorWidth: "number (default 6)",
          doorHeight: "number (default 9)",
          addCeiling: "boolean (default true)",
          addLight: "boolean (default true)",
          wallMaterial: "string",
          floorMaterial: "string",
          wallColor: "string|[r,g,b]",
          floorColor: "string|[r,g,b]",
        },
      },
      create_stairs: {
        description: "Genera una escalera paramétrica (escalones, ancho, altura, profundidad, barandales opcionales) como un Model en 1 Undo.",
        params: {
          name: "string",
          parent: "string",
          origin: "[x,y,z]",
          steps: "number (default 10)",
          width: "number (default 8)",
          stepHeight: "number (default 1)",
          stepDepth: "number (default 1.5)",
          addRailings: "boolean (default true)",
          material: "string",
          color: "string|[r,g,b]",
        },
      },
      move: {
        description: "Mueve una BasePart o Model por offset relativo [dx, dy, dz] o a una posición absoluta [x, y, z].",
        params: { path: "string", offset: "[x,y,z]", position: "[x,y,z]" },
      },
      rotate: {
        description: "Rota una BasePart o Model en grados [rx, ry, rz] (relativo o absoluto).",
        params: { path: "string", degrees: "[rx, ry, rz]", relative: "boolean (default true)" },
      },
      scale_model: {
        description: "Escala un Model (ScaleTo absoluto o factor relativo con relative=true) o una BasePart.",
        params: { path: "string", scale: "number", relative: "boolean (default false)" },
      },
      set_cframe: {
        description: "Establece el CFrame exacto de una BasePart o Model (por cframe, position+lookAt o position+angles).",
        params: { path: "string", cframe: "object|array", position: "[x,y,z]", lookAt: "[x,y,z]", angles: "[rx,ry,rz]" },
      },
      set_pivot: {
        description: "Mueve un Model o BasePart usando PivotTo().",
        params: { path: "string", position: "[x,y,z]", angles: "[rx,ry,rz]", lookAt: "[x,y,z]" },
      },
      center_pivot: {
        description: "Centra el WorldPivot de un Model en el centro (o base) de su BoundingBox.",
        params: { path: "string", bottomCenter: "boolean (default false)" },
      },
      measure_distance: {
        description: "Mide distancia exacta centro-a-centro y superficie-a-superficie (BoundingBox) entre dos instancias 3D.",
        params: { pathA: "string", pathB: "string" },
      },
      align_to_ground: {
        description: "Hace raycast hacia abajo y apoya exactamente la base de la Part o Model sobre el suelo/terreno.",
        params: { path: "string", maxDistance: "number (default 1000)", yOffset: "number (default 0)" },
      },
      snap_to_grid: {
        description: "Ajusta la posición de una o varias instancias a una cuadrícula de tamaño 'gridSize' (> 0).",
        params: { paths: "string[]", gridSize: "number (default 1)" },
      },
      distribute_line: {
        description: "Clona un objeto N veces en línea recta desde 'start' hasta 'finish' (o con 'step').",
        params: { sourcePath: "string", count: "number", start: "[x,y,z]", finish: "[x,y,z]", step: "[x,y,z]", parent: "string" },
      },
      distribute_grid: {
        description: "Clona un objeto en una cuadrícula rows x cols x layers con espaciado configurable.",
        params: { sourcePath: "string", rows: "number", cols: "number", layers: "number", spacing: "[sx,sy,sz]", origin: "[x,y,z]", parent: "string" },
      },
      distribute_circle: {
        description: "Clona un objeto N veces en círculo alrededor de un centro, opcionalmente mirando al centro.",
        params: { sourcePath: "string", count: "number", center: "[x,y,z]", radius: "number", faceCenter: "boolean", parent: "string" },
      },
      clone_along_path: {
        description: "Clona un objeto a lo largo de una polilínea de puntos 3D con espaciado constante y orientación tangente opcional.",
        params: { sourcePath: "string", points: "Array<[x,y,z]>", spacing: "number (default 10)", alignToTangent: "boolean (default true)", parent: "string" },
      },
      scatter_assets: {
        description: "Esparce clones aleatorios de una o varias plantillas en un área con raycast al suelo, rotación Y aleatoria y variación de escala.",
        params: {
          sourcePaths: "string[]",
          center: "[x,y,z]",
          sizeX: "number",
          sizeZ: "number",
          count: "number (default 20)",
          minDistance: "number (default 4)",
          snapToGround: "boolean (default true)",
          randomRotationY: "boolean (default true)",
          scaleRange: "[min, max]",
          seed: "number",
          parent: "string",
        },
      },
      weld_model: {
        description: "Suelda todas las BaseParts dentro de un Model a su PrimaryPart (o primera parte) usando WeldConstraint.",
        params: { path: "string", anchorRoot: "boolean" },
      },
      anchor_all: {
        description: "Pone Anchored=true en todas las BaseParts bajo una ruta.",
        params: { path: "string" },
      },
      unanchor_all: {
        description: "Pone Anchored=false en todas las BaseParts bajo una ruta.",
        params: { path: "string" },
      },
      get_bounding_box: {
        description: "Obtiene el BoundingBox (centro, tamaño, min, max) de un Model o BasePart.",
        params: { path: "string" },
      },
      raycast: {
        description: "Lanza un raycast en Workspace y devuelve la instancia golpeada, posición, normal y material.",
        params: { origin: "[x,y,z]", direction: "[dx,dy,dz]", excludePaths: "string[]" },
      },
      union_parts: {
        description: "Realiza CSG UnionAsync (GeometryService) entre una parte principal y otras partes.",
        params: { mainPath: "string", otherPaths: "string[]", name: "string" },
      },
      negate_parts: {
        description: "Realiza CSG SubtractAsync (GeometryService) restando partes a una parte principal.",
        params: { mainPath: "string", subtractPaths: "string[]", name: "string" },
      },
      separate_parts: {
        description: "Separa una UnionOperation/PartOperation en sus partes originales (GeometryService).",
        params: { path: "string" },
      },
    },
  });

  // 7. TERRAIN
  kernel.registerDomain({
    name: "Terrain",
    description: "Generación y esculpido completo de workspace.Terrain con yielding anti-freeze: bloques, esferas, cilindros, colinas, agua y materiales.",
    operations: {
      fill_block: {
        description: "Rellena un bloque de terreno con un Material.",
        params: { position: "[x,y,z]", size: "[x,y,z]", rotation: "[rx,ry,rz]", material: "string" },
      },
      fill_ball: {
        description: "Rellena una esfera de terreno (usa material='Air' para excavar cráteres/cuevas).",
        params: { center: "[x,y,z]", radius: "number", material: "string" },
      },
      fill_cylinder: {
        description: "Rellena un cilindro de terreno.",
        params: { position: "[x,y,z]", rotation: "[rx,ry,rz]", height: "number", radius: "number", material: "string" },
      },
      fill_wedge: {
        description: "Rellena una cuña/rampa de terreno.",
        params: { position: "[x,y,z]", size: "[x,y,z]", rotation: "[rx,ry,rz]", material: "string" },
      },
      fill_region: {
        description: "Rellena una Region3 (min -> max, auto-normalizada) con un Material.",
        params: { min: "[x,y,z]", max: "[x,y,z]", material: "string" },
      },
      clear: {
        description: "Limpia completamente todo el terreno del mapa (Terrain:Clear()).",
      },
      replace_material: {
        description: "Reemplaza un material por otro dentro de una región.",
        params: { min: "[x,y,z]", max: "[x,y,z]", sourceMaterial: "string", targetMaterial: "string" },
      },
      generate_flat: {
        description: "Genera una planicie de terreno centrada en [x, y, z].",
        params: { center: "[x,y,z]", width: "number", depth: "number", thickness: "number", material: "string" },
      },
      generate_hills: {
        description: "Genera colinas/montañas procedurales usando math.noise() con time-slicing para no congelar Studio.",
        params: { origin: "[x,y,z]", sizeX: "number", sizeZ: "number", amplitude: "number", frequency: "number", seed: "number", topMaterial: "string", baseMaterial: "string" },
        timeoutMs: 60_000,
      },
      get_water_properties: { description: "Lee color, transparencia, reflectancia y olas del agua de Terrain." },
      set_water_properties: {
        description: "Configura WaterColor, WaterTransparency, WaterReflectance, WaterWaveSize y WaterWaveSpeed.",
        params: { color: "[r,g,b]|'#hex'", transparency: "number", reflectance: "number", waveSize: "number", waveSpeed: "number" },
      },
      get_material_colors: { description: "Lee los colores personalizados de los materiales de Terrain." },
      set_material_color: {
        description: "Cambia el color de un Material de Terrain.",
        params: { material: "string", color: "[r,g,b] | '#hex'" },
      },
      count_cells: { description: "Devuelve el conteo total de celdas voxel activas en Terrain." },
      inspect_terrain: {
        description: "Diagnóstico completo de workspace.Terrain: celdas voxel activas, extensión máxima, agua, colores de materiales, Baseplate y muestreo de elevación del suelo.",
        params: { samplePoints: "Array<[x,z]> (opcional)" },
      },
    },
  });

  // 8. LIGHTING
  kernel.registerDomain({
    name: "Lighting",
    description: "Iluminación global, presets atmosféricos con Atmosphere/Bloom gestionados, post-procesamiento y luces.",
    operations: {
      get_settings: { description: "Lee todas las propiedades principales de Lighting." },
      set_settings: {
        description: "Configura propiedades de Lighting (ClockTime, Brightness, Ambient, OutdoorAmbient, FogEnd, ExposureCompensation, Technology, GlobalShadows, etc.).",
        params: { settings: "Record<string, any>" },
      },
      set_time: {
        description: "Cambia la hora del día (ClockTime 0-24 o TimeOfDay 'HH:MM:SS').",
        params: { clockTime: "number", timeOfDay: "string" },
      },
      apply_preset: {
        description: "Aplica un preset completo de iluminación y atmósfera (gestiona Atmosphere + Bloom): day, sunset, night, cyberpunk, horror, foggy, realistic, void.",
        params: { preset: "day | sunset | night | cyberpunk | horror | foggy | realistic | void" },
      },
      add_effect: {
        description: "Agrega o actualiza un efecto en Lighting (BloomEffect, BlurEffect, ColorCorrectionEffect, DepthOfFieldEffect, SunRaysEffect, Atmosphere, Sky, Clouds).",
        params: { className: "string", name: "string", properties: "object" },
      },
      list_effects: { description: "Lista todos los efectos de post-procesamiento, Sky y Atmosphere en Lighting." },
      clear_effects: { description: "Elimina todos los hijos/efectos de Lighting." },
      add_light: {
        description: "Agrega un PointLight, SpotLight o SurfaceLight a una instancia.",
        params: { parent: "string", className: "PointLight | SpotLight | SurfaceLight", name: "string", color: "[r,g,b]|'#hex'", brightness: "number", range: "number", shadows: "boolean" },
      },
    },
  });

  // 9. UI
  kernel.registerDomain({
    name: "UI",
    description: "Constructor de interfaces Roblox UI (ScreenGui, BillboardGui, SurfaceGui, grids responsivos, árboles declarativos, temas y 5 plantillas HUD).",
    operations: {
      create_screen_gui: {
        description: "Crea un ScreenGui en StarterGui (o padre especificado).",
        params: { name: "string", parent: "string", resetOnSpawn: "boolean", ignoreGuiInset: "boolean", displayOrder: "number" },
      },
      create_billboard_gui: {
        description: "Crea un BillboardGui 3D (nametag/barra de vida) sobre una parte o adornee.",
        params: { name: "string", parent: "string", size: "[xs,xo,ys,yo]", studsOffset: "[x,y,z]", maxDistance: "number", alwaysOnTop: "boolean", text: "string" },
      },
      create_surface_gui: {
        description: "Crea un SurfaceGui sobre la cara de una BasePart.",
        params: { name: "string", parent: "string", face: "Front|Back|Top|Bottom|Left|Right", pixelsPerStud: "number", text: "string" },
      },
      create_responsive_grid: {
        description: "Crea un ScrollingFrame con UIGridLayout, UIPadding, UIAspectRatioConstraint y AutomaticCanvasSize listo para inventarios/tiendas.",
        params: { name: "string", parent: "string", size: "[xs,xo,ys,yo]", position: "[xs,xo,ys,yo]", cellSize: "[xs,xo,ys,yo]", cellPadding: "[xs,xo,ys,yo]", itemCount: "number" },
      },
      create_element: {
        description: "Crea un elemento UI (Frame, TextLabel, TextButton, ImageLabel, ImageButton, ScrollingFrame, TextBox, CanvasGroup) con modificadores opcionales.",
        params: { className: "string", parent: "string", name: "string", properties: "object", cornerRadius: "number", stroke: "object", padding: "number" },
      },
      create_tree: {
        description: "Crea una jerarquía UI completa declarativa desde JSON.",
        params: { parent: "string", tree: "object" },
      },
      add_modifier: {
        description: "Agrega UICorner, UIStroke, UIGradient, UIListLayout, UIGridLayout, UIPadding o UIAspectRatioConstraint.",
        params: { parent: "string", className: "string", name: "string", properties: "object" },
      },
      apply_theme: {
        description: "Aplica una paleta de colores (dark, light, neon, glass, midnight) a todos los elementos dentro de un Gui.",
        params: { path: "string", theme: "dark | light | neon | glass | midnight" },
      },
      create_hud_template: {
        description: "Genera una de 5 plantillas HUD completas: topbar, stats_panel, notification_toast, shop_modal, main_menu.",
        params: { template: "topbar | stats_panel | notification_toast | shop_modal | main_menu", name: "string", parent: "string" },
      },
      list_guis: { description: "Lista todos los ScreenGui, BillboardGui y SurfaceGui en servicios de usuario." },
      toggle_visibility: {
        description: "Muestra u oculta (Enabled/Visible) una interfaz o elemento UI.",
        params: { path: "string", visible: "boolean" },
      },
      inspect_layout: {
        description: "Inspecciona AbsolutePosition, AbsoluteSize, AnchorPoint, Visible y ZIndex de un árbol UI.",
        params: { path: "string" },
      },
    },
  });

  // 10. ASSETS
  kernel.registerDomain({
    name: "Assets",
    description: "Inserción de assets/modelos de Roblox, MeshParts, Decals, Textures, Sounds, búsqueda en Toolbox y reemplazo masivo de Asset IDs.",
    operations: {
      insert_asset: {
        description: "Inserta un AssetId usando InsertService:LoadAsset() (con fallback a game:GetObjects) preservando rotación.",
        params: { assetId: "number | string", parent: "string", position: "[x,y,z]", name: "string" },
      },
      insert_model: {
        description: "Inserta un modelo por AssetId usando game:GetObjects('rbxassetid://...').",
        params: { assetId: "number | string", parent: "string", position: "[x,y,z]", name: "string" },
      },
      create_mesh_part: {
        description: "Crea una MeshPart (InsertService:CreateMeshPartAsync o Part+SpecialMesh) con MeshId y TextureId.",
        params: { meshId: "string", textureId: "string", parent: "string", name: "string", position: "[x,y,z]", size: "[x,y,z]" },
      },
      create_surface_appearance: {
        description: "Crea o actualiza un SurfaceAppearance PBR (ColorMap, NormalMap, MetalnessMap, RoughnessMap, AlphaMode) en un MeshPart.",
        params: { parent: "string", name: "string", colorMap: "string", normalMap: "string", metalnessMap: "string", roughnessMap: "string", alphaMode: "Overlay | Transparency" },
      },
      apply_pbr_bundle: {
        description: "Aplica un set completo de texturas PBR (SurfaceAppearance) a un MeshPart o a todos los MeshParts dentro de un Model.",
        params: { path: "string", colorMap: "string", normalMap: "string", metalnessMap: "string", roughnessMap: "string", alphaMode: "Overlay | Transparency" },
      },
      create_decal: {
        description: "Agrega un Decal a una BasePart en la cara indicada.",
        params: { parent: "string", texture: "string", face: "Front | Back | Top | Bottom | Left | Right", transparency: "number", name: "string" },
      },
      create_texture: {
        description: "Agrega una Texture repetible (StudsPerTileU/V) a una BasePart.",
        params: { parent: "string", texture: "string", face: "string", studsPerTileU: "number", studsPerTileV: "number", name: "string" },
      },
      create_sound: {
        description: "Crea un Sound con SoundId, Volume, Looped y PlaybackSpeed.",
        params: { parent: "string", name: "string", soundId: "string", volume: "number", looped: "boolean", playbackSpeed: "number" },
      },
      play_sound_preview: {
        description: "Reproduce un Sound en vista previa dentro de Studio.",
        params: { path: "string" },
      },
      stop_sound_preview: {
        description: "Detiene la reproducción de un Sound.",
        params: { path: "string" },
      },
      list_sounds: { description: "Lista todos los Sound del Place con su SoundId y volumen." },
      create_sound_group: {
        description: "Crea un SoundGroup en SoundService con efectos opcionales (EqualizerSoundEffect, ReverbSoundEffect, CompressorSoundEffect).",
        params: { name: "string", volume: "number (default 0.5)", effects: "string[]" },
      },
      list_asset_ids: {
        description: "Escanea el Place y lista todos los rbxassetid:// usados.",
        params: { root: "string" },
      },
      replace_asset_id: {
        description: "Reemplaza un AssetId antiguo (no vacío) por uno nuevo en todas las instancias editables.",
        params: { oldId: "string", newId: "string", root: "string" },
      },
      search_creator_store: {
        description: "Busca assets en Creator Store e inventario del usuario/grupo vía motor nativo de Roblox Studio.",
        params: { query: "string", assetType: "string", maxResults: "number", verifiedCreatorsOnly: "boolean", scope: "string" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("search_asset", { studio_id: studioId, ...args });
        },
      },
      upload_image: {
        description: "Sube imágenes al servidor de assets de Roblox vía motor nativo de Studio y devuelve sus AssetIds.",
        params: { imagePaths: "string[]" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("upload_image", { studio_id: studioId, imagePaths: args.imagePaths || [] }, 60_000);
        },
      },
      store_image: {
        description: "Registra una imagen local en Studio para usarla como referencia en generadores IA de Roblox.",
        params: { filePath: "string" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("store_image", { studio_id: studioId, filePath: args.filePath });
        },
      },
      generate_ai_mesh: {
        description: "Genera una malla texturizada en Roblox Studio a partir de un prompt usando el generador IA nativo.",
        params: { textPrompt: "string", maxTriangles: "number", size: "[x,y,z]", async: "boolean" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("generate_mesh", { studio_id: studioId, ...args }, 180_000);
        },
      },
      generate_ai_material: {
        description: "Genera un MaterialVariant PBR en Roblox Studio desde descripción de texto.",
        params: { baseMaterial: "string", materialDescription: "string", materialId: "string", materialPattern: "Organic | Regular" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool(
            "generate_material",
            {
              studio_id: studioId,
              baseMaterial: args.baseMaterial || "Rock",
              materialDescription: args.materialDescription || "Detailed realistic surface",
              materialId: args.materialId || `ZalvryxMat_${Date.now()}`,
              materialPattern: args.materialPattern || "Organic",
              async: args.async,
            },
            180_000
          );
        },
      },
      generate_ai_texture: {
        description: "Re-texturiza un MeshPart o Model existente usando IA nativa de Roblox Studio.",
        params: { textPrompt: "string", instancePath: "string", hintImage: "string" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool(
            "generate_texture",
            { studio_id: studioId, textPrompt: args.textPrompt, instance_path: args.instancePath, hintImage: args.hintImage },
            180_000
          );
        },
      },
      generate_ai_scene: {
        description: "Genera una escena de objetos/partes en Roblox Studio desde prompt de texto.",
        params: { textPrompt: "string", boundingBoxPosition: "[x,y,z]", boundingBoxSize: "[x,y,z]", useMeshGen: "boolean" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("generate_scene", { studio_id: studioId, ...args }, 180_000);
        },
      },
      segment_mesh: {
        description: "Segmenta una malla en sub-partes con nombre usando IA nativa de Roblox Studio.",
        params: { instancePath: "string", parts: "string[]" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("segment_mesh", { studio_id: studioId, instance_path: args.instancePath, parts: args.parts }, 180_000);
        },
      },
      wait_job_finished: {
        description: "Espera a que termine un job asíncrono de generación en Roblox Studio.",
        params: { jobId: "string", timeout: "number" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("wait_job_finished", { studio_id: studioId, jobId: args.jobId, timeout: args.timeout }, 180_000);
        },
      },
      search_toolbox_web: {
        description: "Busca modelos/audio/decals/meshes/plugins gratuitos en la API pública del Toolbox de Roblox.",
        params: { keyword: "string", category: "Models | Audio | Decals | Meshes | Plugins", limit: "number (default 10, max 30)" },
        local: async ({ args, signal }) => {
          try {
            const keyword = encodeURIComponent(String(args.keyword || ""));
            const catMap = { models: 10, audio: 3, decals: 13, meshes: 40, plugins: 38 };
            const assetTypeId = catMap[String(args.category || "models").toLowerCase()] || 10;
            const limit = clampInt(args.limit, 10, 1, 30);
            const timeout = AbortSignal.timeout(15_000);
            const fetchSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;

            const url = `https://apis.roblox.com/toolbox-service/v1/marketplace/${assetTypeId}?keyword=${keyword}&limit=${limit}`;
            const res = await fetch(url, { headers: { Accept: "application/json" }, signal: fetchSignal });
            if (!res.ok) return { ok: false, status: res.status, error: `Toolbox API HTTP ${res.status}` };
            const json = await res.json();
            const ids = (json.data || []).map((item) => item.id).filter(Boolean).slice(0, limit);
            if (ids.length === 0) return { ok: true, count: 0, results: [] };

            const detailsRes = await fetch(
              `https://apis.roblox.com/toolbox-service/v1/items/details?assetIds=${ids.join(",")}`,
              { signal: fetchSignal }
            );
            if (!detailsRes.ok) return { ok: true, count: ids.length, results: ids.map((id) => ({ id })) };
            const details = await detailsRes.json();
            const results = (details.data || []).map((d) => ({
              id: d.asset?.id,
              name: d.asset?.name,
              description: d.asset?.description?.slice(0, 160),
              creator: d.creator?.name,
              verified: d.creator?.isVerifiedCreator,
              typeId: d.asset?.typeId,
            }));
            return { ok: true, count: results.length, results };
          } catch (err) {
            return { ok: false, errorCode: "TOOLBOX_API_ERROR", error: err.message };
          }
        },
      },
    },
  });

  // 11. PHYSICS
  kernel.registerDomain({
    name: "Physics",
    description: "Constraints (Part0/Part1, 2-attachment y 1-attachment como LinearVelocity/VectorForce), welds, CollisionGroups, PhysicalProperties y SpawnLocations.",
    operations: {
      create_constraint: {
        description: "Crea cualquier Constraint/Joint (WeldConstraint, Weld, Motor6D, HingeConstraint, RopeConstraint, SpringConstraint, LinearVelocity, VectorForce, AngularVelocity, AlignPosition, etc.).",
        params: { className: "string", part0: "string", part1: "string (opcional en 1-attachment)", name: "string", properties: "object" },
      },
      weld_parts: {
        description: "Crea un WeldConstraint directo entre part0 y part1.",
        params: { part0: "string", part1: "string", name: "string" },
      },
      create_attachment: {
        description: "Crea un Attachment en una BasePart con posición y orientación locales.",
        params: { parent: "string", name: "string", position: "[x,y,z]", orientation: "[rx,ry,rz]" },
      },
      list_collision_groups: { description: "Lista todos los CollisionGroups registrados en PhysicsService." },
      register_collision_group: {
        description: "Registra un nuevo CollisionGroup en PhysicsService.",
        params: { name: "string" },
      },
      set_collision_group: {
        description: "Asigna un CollisionGroup a una BasePart o a todas las partes dentro de un Model.",
        params: { path: "string", groupName: "string" },
      },
      set_groups_collidable: {
        description: "Define si dos CollisionGroups colisionan entre sí.",
        params: { groupA: "string", groupB: "string", collidable: "boolean" },
      },
      set_physical_properties: {
        description: "Configura CustomPhysicalProperties (density, friction, elasticity, frictionWeight, elasticityWeight).",
        params: { path: "string", density: "number", friction: "number", elasticity: "number", frictionWeight: "number", elasticityWeight: "number" },
      },
      create_spawn_location: {
        description: "Crea una SpawnLocation configurada con posición, tamaño, TeamColor y Neutral.",
        params: { parent: "string", name: "string", position: "[x,y,z]", size: "[x,y,z]", neutral: "boolean", teamColor: "string", duration: "number" },
      },
      set_network_owner_script: {
        description: "Genera un Script en una BasePart o Model para fijar NetworkOwnership en todas sus partes.",
        params: { path: "string", owner: "server | auto" },
      },
    },
  });

  // 12. SELECTION & CAMERA & HISTORY
  kernel.registerDomain({
    name: "Selection",
    description: "Selección del editor, cámara del viewport, marcadores de cámara y control de Undo/Redo (ChangeHistoryService).",
    operations: {
      get: { description: "Obtiene las instancias actualmente seleccionadas en Studio." },
      set: { description: "Establece la selección actual de Studio a una lista de rutas.", params: { paths: "string[]" } },
      add: { description: "Agrega instancias a la selección actual.", params: { paths: "string[]" } },
      clear: { description: "Limpia la selección actual." },
      select_by_class: {
        description: "Selecciona todas las instancias de una clase bajo un root.",
        params: { className: "string", root: "string" },
      },
      select_by_tag: {
        description: "Selecciona todas las instancias con un CollectionService tag.",
        params: { tag: "string" },
      },
      focus_camera: {
        description: "Enfoca la cámara del editor en una instancia o en la selección actual.",
        params: { path: "string", distance: "number" },
      },
      get_camera: { description: "Lee CFrame, posición, LookVector y FieldOfView de Workspace.CurrentCamera." },
      set_camera: {
        description: "Coloca Workspace.CurrentCamera en una posición mirando hacia lookAt.",
        params: { position: "[x,y,z]", lookAt: "[x,y,z]", fov: "number" },
      },
      bookmark_camera: { description: "Guarda la posición actual de la cámara con un nombre.", params: { name: "string" } },
      goto_camera_bookmark: { description: "Restaura la cámara a un marcador guardado.", params: { name: "string" } },
      undo: { description: "Ejecuta Undo en ChangeHistoryService." },
      redo: { description: "Ejecuta Redo en ChangeHistoryService." },
      set_waypoint: { description: "Crea un punto de restauración en ChangeHistoryService.", params: { name: "string" } },
      begin_recording: {
        description: "Inicia una grabación de ChangeHistoryService (TryBeginRecording).",
        params: { name: "string", displayName: "string" },
      },
      finish_recording: {
        description: "Finaliza la grabación actual de ChangeHistoryService (Commit o Cancel).",
        params: { commit: "boolean (default true)" },
      },
    },
  });

  // 13. PLAYTEST & GAME SYSTEMS & AUDITS
  kernel.registerDomain({
    name: "Playtest",
    description: "Sistemas de juego (Remotes, Teams, Leaderstats, DataStore, StarterPlayer), inspección runtime y auditorías de sintaxis/rendimiento/jerarquía/seguridad.",
    operations: {
      list_remotes: { description: "Lista todos los RemoteEvent, RemoteFunction, BindableEvent, BindableFunction y UnreliableRemoteEvent." },
      create_remote: {
        description: "Crea un RemoteEvent/RemoteFunction/BindableEvent (puede crear carpeta 'Remotes' automáticamente con createFolder=true).",
        params: { name: "string", className: "RemoteEvent | RemoteFunction | BindableEvent | BindableFunction | UnreliableRemoteEvent", parent: "string", createFolder: "boolean" },
      },
      create_team: {
        description: "Crea un Team en game.Teams.",
        params: { name: "string", teamColor: "string", autoAssignable: "boolean" },
      },
      list_teams: { description: "Lista todos los Teams del juego." },
      get_players: { description: "Lista los jugadores actuales en game.Players." },
      create_leaderstats_template: {
        description: "Genera un Script completo de leaderstats en ServerScriptService (soporta IntValue, NumberValue, StringValue y BoolValue).",
        params: { stats: "Array<{name, type?, default?}>", scriptName: "string" },
      },
      create_datastore_template: {
        description: "Genera un ModuleScript de DataStoreService robusto con reintentos pcall, caché en memoria y game:BindToClose.",
        params: { storeName: "string", moduleName: "string", parent: "string", defaultData: "object" },
      },
      inspect_starter_player: { description: "Inspecciona propiedades de StarterPlayer." },
      set_starter_player: {
        description: "Modifica propiedades de StarterPlayer.",
        params: { properties: "Record<string, any>" },
      },
      inspect_game_settings: { description: "Inspecciona Workspace.Gravity, FallenPartsDestroyHeight, StreamingEnabled y SignalBehavior." },
      audit_scripts_errors: {
        description: "Compila/verifica sintaxis de TODOS los scripts del Place y reporta errores exactos.",
        params: { root: "string" },
      },
      audit_performance: {
        description: "Audita rendimiento del Place: BaseParts, partes sin anclar, MeshParts, luces con sombras, scripts y advertencias.",
      },
      audit_hierarchy: {
        description: "Audita organización del proyecto: nombres duplicados, scripts en Workspace, modelos vacíos y partes fuera de límites.",
      },
      audit_security: {
        description: "Auditoría estática de seguridad en scripts: OnServerEvent sin validación de tipos, loadstring, require(id) dinámico, secretos en ReplicatedStorage.",
        params: { root: "string" },
      },
      audit_deprecated_apis: {
        description: "Escanea todos los scripts buscando APIs deprecadas de Roblox (wait, spawn, delay, tick, BodyVelocity/BodyGyro/BodyPosition, FindPartOnRay, :Remove, Humanoid:LoadAnimation, Instance.new con 2do arg) y sugiere su reemplazo moderno.",
        params: { root: "string" },
      },
      create_service_architecture: {
        description: "Crea la estructura estándar modular del juego (ReplicatedStorage/Shared+Remotes, ServerScriptService/Services, StarterPlayerScripts/Controllers, ServerStorage/Assets) en 1 solo Undo.",
        params: { includeExampleBootstrap: "boolean (default false)" },
      },
      create_remote_router: {
        description: "Genera un ModuleScript router anti-exploit para RemoteEvents con validación estricta de tipos (typeof) y rate-limiting por jugador.",
        params: { moduleName: "string (default RemoteRouter)", parent: "string (default game.ServerScriptService)", maxCallsPerSec: "number (default 15)" },
      },
      character_navigation_path: {
        description: "Calcula una ruta real con PathfindingService entre dos posiciones 3D en Workspace, devuelve waypoints/distancia y opcionalmente los visualiza.",
        params: { start: "[x,y,z]", finish: "[x,y,z]", agentRadius: "number (default 2)", agentHeight: "number (default 5)", canJump: "boolean (default true)", visualize: "boolean (default false)" },
      },
      run_test_suite: {
        description: "Ejecuta una suite de pruebas Luau (código inline o ModuleScript que retorna tabla de tests) y reporta passed/failed + tiempos en ms.",
        params: { path: "string (ModuleScript opcional)", code: "string (Luau opcional)" },
      },
      start_stop_play: {
        description: "Inicia (isStart=true) o detiene (isStart=false) un Playtest real en vivo dentro de Roblox Studio.",
        params: { isStart: "boolean (true = Play, false = Stop)" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("start_stop_play", { studio_id: studioId, is_start: Boolean(args.isStart) }, 45_000);
        },
      },
      keyboard_input: {
        description: "Simula entradas de teclado en el juego durante un Playtest (keyDown, keyUp, keyPress, textInput, wait).",
        params: { actions: "Array<object>", datamodelType: "Client | Server (default Client)" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("user_keyboard_input", {
            studio_id: studioId,
            datamodel_type: args.datamodelType || "Client",
            actions: args.actions || [],
          });
        },
      },
      mouse_input: {
        description: "Simula acciones de mouse en el juego durante un Playtest (moveTo, mouseButtonClick, scrollUp, scrollDown, wait).",
        params: { actions: "Array<object>", datamodelType: "Client | Server (default Client)" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("user_mouse_input", {
            studio_id: studioId,
            datamodel_type: args.datamodelType || "Client",
            actions: args.actions || [],
          });
        },
      },
      character_navigation: {
        description: "Navega automáticamente el personaje del jugador durante un Playtest hacia [x, y, z] o hacia una instancia.",
        params: { x: "number", y: "number", z: "number", instancePath: "string", speedMultiplier: "number", datamodelType: "Client | Server" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool(
            "character_navigation",
            {
              studio_id: studioId,
              datamodel_type: args.datamodelType || "Client",
              x: args.x,
              y: args.y,
              z: args.z,
              instance_path: args.instancePath,
              speed_multiplier: args.speedMultiplier,
            },
            60_000
          );
        },
      },
    },
  });
}
