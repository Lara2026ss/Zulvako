/**
 * WORLD (26 ops), TERRAIN (15 ops) & LIGHTING (8 ops) DOMAINS.
 */
export function registerWorldTerrainLightingDomains(kernel) {
  kernel.registerDomain({
    name: "World",
    description: "Construcción 3D avanzada: partes, lotes, arquitectura, scatter procedural, rutas, pivotes, alineación, raycast y GeometryService CSG.",
    operations: {
      create_part: {
        description: "Crea una Part, WedgePart, CornerWedgePart, TrussPart o Seat con posición, tamaño, rotación, color y material.",
        params: {
          name: "string", parent: "string (default workspace)",
          partType: "Part | WedgePart | CornerWedgePart | TrussPart | Seat",
          shape: "Block | Ball | Cylinder | Wedge | CornerWedge",
          position: "[x, y, z]", size: "[x, y, z]", rotation: "[rx, ry, rz] (degrees)",
          color: "[r, g, b] | '#hex'", material: "string", anchored: "boolean (default true)",
          canCollide: "boolean (default true)", transparency: "number",
        },
      },
      create_parts_batch: {
        description: "Crea decenas/cientos de partes en lote dentro de un Model/contenedor opcional en 1 solo Undo.",
        params: { parent: "string", groupName: "string", parts: "Array<PartSpec>" },
      },
      create_room: {
        description: "Genera una habitación/estructura paramétrica (piso, 4 paredes con puerta opcional, techo y luz opcional) como un Model.",
        params: {
          name: "string", parent: "string", origin: "[x,y,z]", width: "number (default 30)", depth: "number (default 30)",
          height: "number (default 14)", wallThickness: "number (default 1)", doorSide: "front | back | left | right | none",
          doorWidth: "number (default 6)", doorHeight: "number (default 9)", addCeiling: "boolean (default true)",
          addLight: "boolean (default true)", wallMaterial: "string", floorMaterial: "string",
          wallColor: "string|[r,g,b]", floorColor: "string|[r,g,b]",
        },
      },
      create_stairs: {
        description: "Genera una escalera paramétrica (escalones, ancho, altura, profundidad, barandales opcionales) como un Model en 1 Undo.",
        params: {
          name: "string", parent: "string", origin: "[x,y,z]", steps: "number (default 10)", width: "number (default 8)",
          stepHeight: "number (default 1)", stepDepth: "number (default 1.5)", addRailings: "boolean (default true)",
          material: "string", color: "string|[r,g,b]",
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
          sourcePaths: "string[]", center: "[x,y,z]", sizeX: "number", sizeZ: "number", count: "number (default 20)",
          minDistance: "number (default 4)", snapToGround: "boolean (default true)", randomRotationY: "boolean (default true)",
          scaleRange: "[min, max]", seed: "number", parent: "string",
        },
      },
      weld_model: {
        description: "Suelda todas las BaseParts dentro de un Model a su PrimaryPart (o primera parte) usando WeldConstraint.",
        params: { path: "string", anchorRoot: "boolean" },
      },
      anchor_all: { description: "Pone Anchored=true en todas las BaseParts bajo una ruta.", params: { path: "string" } },
      unanchor_all: { description: "Pone Anchored=false en todas las BaseParts bajo una ruta.", params: { path: "string" } },
      get_bounding_box: { description: "Obtiene el BoundingBox (centro, tamaño, min, max) de un Model o BasePart.", params: { path: "string" } },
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

  kernel.registerDomain({
    name: "Terrain",
    description: "Generación y esculpido completo de workspace.Terrain con yielding anti-freeze: bloques, esferas, cilindros, colinas, agua y materiales.",
    operations: {
      fill_block: { description: "Rellena un bloque de terreno con un Material.", params: { position: "[x,y,z]", size: "[x,y,z]", rotation: "[rx,ry,rz]", material: "string" } },
      fill_ball: { description: "Rellena una esfera de terreno (usa material='Air' para excavar cráteres/cuevas).", params: { center: "[x,y,z]", radius: "number", material: "string" } },
      fill_cylinder: { description: "Rellena un cilindro de terreno.", params: { position: "[x,y,z]", rotation: "[rx,ry,rz]", height: "number", radius: "number", material: "string" } },
      fill_wedge: { description: "Rellena una cuña/rampa de terreno.", params: { position: "[x,y,z]", size: "[x,y,z]", rotation: "[rx,ry,rz]", material: "string" } },
      fill_region: { description: "Rellena una Region3 (min -> max, auto-normalizada) con un Material.", params: { min: "[x,y,z]", max: "[x,y,z]", material: "string" } },
      clear: { description: "Limpia completamente todo el terreno del mapa (Terrain:Clear())." },
      replace_material: { description: "Reemplaza un material por otro dentro de una región.", params: { min: "[x,y,z]", max: "[x,y,z]", sourceMaterial: "string", targetMaterial: "string" } },
      generate_flat: { description: "Genera una planicie de terreno centrada en [x, y, z].", params: { center: "[x,y,z]", width: "number", depth: "number", thickness: "number", material: "string" } },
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
      set_material_color: { description: "Cambia el color de un Material de Terrain.", params: { material: "string", color: "[r,g,b] | '#hex'" } },
      count_cells: { description: "Devuelve el conteo total de celdas voxel activas en Terrain." },
      inspect_terrain: {
        description: "Diagnóstico completo de workspace.Terrain: celdas voxel, extensión, agua, colores y muestreo de elevación.",
        params: { samplePoints: "Array<[x,z]> (opcional)" },
      },
    },
  });

  kernel.registerDomain({
    name: "Lighting",
    description: "Iluminación global, presets atmosféricos con Atmosphere/Bloom gestionados, post-procesamiento y luces.",
    operations: {
      get_settings: { description: "Lee todas las propiedades principales de Lighting." },
      set_settings: { description: "Configura propiedades de Lighting.", params: { settings: "Record<string, any>" } },
      set_time: { description: "Cambia la hora del día (ClockTime 0-24 o TimeOfDay 'HH:MM:SS').", params: { clockTime: "number", timeOfDay: "string" } },
      apply_preset: { description: "Aplica un preset completo de iluminación y atmósfera.", params: { preset: "day | sunset | night | cyberpunk | horror | foggy | realistic | void" } },
      add_effect: { description: "Agrega o actualiza un efecto en Lighting.", params: { className: "string", name: "string", properties: "object" } },
      list_effects: { description: "Lista todos los efectos de post-procesamiento, Sky y Atmosphere en Lighting." },
      clear_effects: { description: "Elimina todos los hijos/efectos de Lighting." },
      add_light: {
        description: "Agrega un PointLight, SpotLight o SurfaceLight a una instancia.",
        params: { parent: "string", className: "PointLight | SpotLight | SurfaceLight", name: "string", color: "[r,g,b]|'#hex'", brightness: "number", range: "number", shadows: "boolean" },
      },
    },
  });
}
