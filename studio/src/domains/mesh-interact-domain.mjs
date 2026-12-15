/**
 * MESHEDIT + INTERACT domains (Blender toolkit v6.1):
 * - MeshEdit: surgical in-place mesh editing (by region/sculpt zone/bevel/symmetrize/detach) & Game/Roblox asset prep + LODs.
 * - Interact: real Blender constraints, 3D follow-path camera/object animation, material keyframing, DOF/motion blur, surface snapping, live GUI viewport control & direct MP4 animation render.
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
        if (spec.req) {
          const missing = spec.req.filter((k) => clean[k] === undefined || clean[k] === null || clean[k] === "");
          if (missing.length) return { ok: false, error: `Faltan parámetros: ${missing.join(", ")}` };
        }
        return blender.ensureAndSend(name, clean, spec.t || 60_000);
      },
    };
  }
  return operations;
}

export function registerMeshInteractDomains(kernel) {
  kernel.registerDomain({
    name: "MeshEdit",
    description: "Edición quirúrgica in-place sobre modelos existentes (sin recrearlos desde cero) y preparación Game/Roblox-ready (QA, UVs, normales, decimate, LODs).",
    operations: makeOps({
      mesh_edit_region: {
        d: "Modifica una región específica de un MESH existente (region: all|sphere|box|axis|material) con editOp: translate, scale, rotate, extrude, inset, bevel, subdivide, smooth, taper, delete, assign_material.",
        p: { object: "string", region: "{type:'all|sphere|box|axis|material', center?, radius?, min?, max?, axis?, op?, value?, materialIndex?}", editOp: "string", delta: "[x,y,z]", scale: "[x,y,z]", rotationDeg: "[x,y,z]", offset: "number", segments: "number", thickness: "number", depth: "number", cuts: "number", factor: "number", amount: "number", material: "string", color: "hex" },
        req: ["object"],
      },
      mesh_sculpt_zone: {
        d: "Esculpido localizado con caída radial suave sobre un MESH existente: inflate, push, pull, pinch, flatten, smooth.",
        p: { object: "string", center: "[x,y,z]", radius: "number (0.4)", strength: "number (0.08)", mode: "inflate|push|pull|pinch|flatten|smooth", direction: "[x,y,z]" },
        req: ["object"],
      },
      mesh_bevel_edges: {
        d: "Bisela automáticamente aristas marcadas por encima de angleDeg para mejorar silueta y reflejos estilizados/AAA.",
        p: { object: "string", angleDeg: "number (30)", offset: "number (0.015)", segments: "number (2)" },
        req: ["object"],
      },
      mesh_symmetrize: {
        d: "Simetriza un MESH existente en tiempo real (NEGATIVE_X, POSITIVE_X, NEGATIVE_Y, POSITIVE_Y, NEGATIVE_Z, POSITIVE_Z).",
        p: { object: "string", direction: "string (NEGATIVE_X)", threshold: "number (0.001)" },
        req: ["object"],
      },
      mesh_detach_region: {
        d: "Separa una región espacial o de material de un MESH en un objeto independiente para editarla/animarla sin rehacer el modelo.",
        p: { object: "string", region: "{type, ...}", newName: "string", removeFromSource: "boolean (true)" },
        req: ["object"],
      },
      inspect_mesh_quality: {
        d: "Auditoría de calidad Game/Roblox: triángulos vs límite, aristas non-manifold, ngons, vértices sueltos, UVs, escala aplicada y tamaño en metros y studs.",
        p: { object: "string", maxTriangles: "number (10000)" },
        req: ["object"],
      },
      game_asset_prepare: {
        d: "Pulido Game/Roblox en 1 paso: aplica rot/scale, limpia dobles y vértices sueltos, triangula ngons, recalcula normales, smooth shading, decimate al presupuesto, Smart UV y origen a la base.",
        p: { object: "string", maxTriangles: "number (10000)", shadeSmooth: "boolean (true)", triangulateNgons: "boolean (true)", forceUv: "boolean (false)", uvMargin: "number (0.03)", originToBottom: "boolean (true)" },
        req: ["object"], t: 120_000,
      },
      generate_lod_chain: {
        d: "Genera cadena de LODs (LOD1, LOD2...) con Decimate para Roblox, Unity, Unreal o Godot.",
        p: { object: "string", ratios: "number[] (default [0.5, 0.2])", offsetX: "number (0)" },
        req: ["object"], t: 120_000,
      },
    }),
  });

  kernel.registerDomain({
    name: "Interact",
    description: "Herramientas interactivas y de video en Blender: constraints reales, animación por trayectoria 3D, keyframing de materiales, motion blur/DOF, snap a superficies, control en vivo del viewport y render directo a MP4.",
    operations: makeOps({
      add_constraint: {
        d: "Añade un constraint real de Blender (TRACK_TO, DAMPED_TRACK, COPY_LOCATION, COPY_ROTATION, COPY_TRANSFORMS, CHILD_OF, LIMIT_ROTATION).",
        p: { object: "string", type: "string (TRACK_TO)", target: "string", name: "string", trackAxis: "string", upAxis: "string", influence: "number (1)" },
        req: ["object"],
      },
      animate_follow_path: {
        d: "Crea una curva 3D suave desde waypoints y anima una cámara u objeto a lo largo de ella con lookAt opcional.",
        p: { object: "string", points: "[[x,y,z], ...]", frameStart: "number (1)", frameEnd: "number (90)", linear: "boolean (false)", followCurve: "boolean (false)", lookAt: "string (objeto objetivo)" },
        req: ["object", "points"],
      },
      animate_material_property: {
        d: "Anima propiedades de Principled BSDF (Base Color, Emission Color, Emission Strength, Roughness, Metallic) por keyframes.",
        p: { material: "string", property: "string (Emission Strength)", keyframes: "[{frame, value}]" },
        req: ["material", "keyframes"],
      },
      setup_motion_blur_dof: {
        d: "Configura Motion Blur cinematográfico y Depth of Field (enfoque por objeto o distancia + fstop) en la cámara.",
        p: { motionBlur: "boolean", shutter: "number (0.5)", camera: "string", useDof: "boolean (true)", focusObject: "string", focusDistance: "number", fstop: "number (2.8)" },
      },
      object_transform_snap: {
        d: "Colocación interactiva precisa: snap_to_surface (apoya flush sobre otro objeto), origin_to_bottom, origin_to_center o array_duplicate.",
        p: { object: "string", mode: "snap_to_surface|origin_to_bottom|origin_to_center|array_duplicate", surface: "string", offsetZ: "number (0)", count: "number (3)", step: "[dx,dy,dz]", linked: "boolean (false)" },
        req: ["object"],
      },
      viewport_interact: {
        d: "Control real del viewport GUI en vivo: seleccionar objeto, cambiar modo (OBJECT/EDIT/SCULPT), shading, xray, overlays, vista de cámara y encuadrar seleccionado.",
        p: { object: "string", mode: "OBJECT|EDIT|SCULPT", shading: "SOLID|MATERIAL|RENDERED|WIREFRAME", xray: "boolean", overlays: "boolean", cameraView: "boolean", frameSelected: "boolean" },
      },
      render_animation_mp4: {
        d: "Renderiza un rango de frames a PNG temporales y codifica directamente a MP4 H.264 con FFmpeg.",
        p: { outputPath: "string (.mp4)", frameStart: "number", frameEnd: "number", camera: "string", width: "number", height: "number", crf: "number (19)", keepFrames: "boolean (false)" },
        req: ["outputPath"], t: 300_000,
      },
    }),
  });
}
