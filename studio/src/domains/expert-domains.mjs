/**
 * EXPERT DOMAINS v2.0: Effects (VFX & Interactables) & Rig (NPCs & Animations)
 */

export function registerExpertDomains(kernel) {
  // 14. EFFECTS (VFX & Gameplay Interactables)
  kernel.registerDomain({
    name: "Effects",
    description: "Efectos visuales (ParticleEmitter, Beam, Trail, Highlight, Fire/Smoke/Sparkles) e interactuables (ProximityPrompt, ClickDetector).",
    operations: {
      create_particle_emitter: {
        description: "Crea un ParticleEmitter configurado con ColorSequence, NumberSequence, Rate, Lifetime, Speed y SpreadAngle.",
        params: {
          parent: "string",
          name: "string",
          texture: "string",
          color: "string|[r,g,b]|Array<{time,color}>",
          size: "number|Array<{time,value}>",
          rate: "number",
          lifetime: "[min,max]|number",
          speed: "[min,max]|number",
          spreadAngle: "[x,y]",
          lightEmission: "number",
          properties: "object",
        },
      },
      create_beam: {
        description: "Crea un Beam entre part0 y part1 (crea automáticamente Attachment0 y Attachment1).",
        params: { parent: "string", part0: "string", part1: "string", name: "string", color: "string|[r,g,b]", width0: "number", width1: "number", faceCamera: "boolean", properties: "object" },
      },
      create_trail: {
        description: "Crea un Trail en una BasePart con 2 attachments desplazados automáticamente.",
        params: { parent: "string", name: "string", color: "string|[r,g,b]", lifetime: "number", offset: "number (default 1)", properties: "object" },
      },
      create_highlight: {
        description: "Crea un Highlight (relleno y contorno brillante) en un Model o BasePart.",
        params: { parent: "string", name: "string", fillColor: "string|[r,g,b]", outlineColor: "string|[r,g,b]", fillTransparency: "number", outlineTransparency: "number", depthMode: "AlwaysOnTop | Occluded" },
      },
      create_proximity_prompt: {
        description: "Crea un ProximityPrompt interactivo (tecla E, texto de acción, duración y distancia).",
        params: { parent: "string", name: "string", actionText: "string", objectText: "string", holdDuration: "number", maxActivationDistance: "number", keyCode: "string (default E)" },
      },
      create_click_detector: {
        description: "Crea un ClickDetector en una BasePart o Model.",
        params: { parent: "string", name: "string", maxActivationDistance: "number" },
      },
      create_fire_smoke_sparkles: {
        description: "Crea un efecto Fire, Smoke o Sparkles en una instancia.",
        params: { parent: "string", className: "Fire | Smoke | Sparkles", name: "string", color: "string|[r,g,b]", size: "number", properties: "object" },
      },
    },
  });

  // 15. RIG (Characters, NPCs & Animations)
  kernel.registerDomain({
    name: "Rig",
    description: "Creación e inspección de NPCs/Rigs (R15/R6), aplicación de HumanoidDescription/avatares por UserId, escalado y Animations.",
    operations: {
      spawn_rig: {
        description: "Genera un NPC/Rig R15 o R6 (opcionalmente copiando el avatar de un userId de Roblox) en la posición dada.",
        params: { name: "string", rigType: "R15 | R6 (default R15)", userId: "number", position: "[x,y,z]", parent: "string (default workspace)" },
      },
      apply_humanoid_description: {
        description: "Aplica un userId o propiedades de HumanoidDescription (Shirt, Pants, HeadColor, TorsoColor, escalas) a un Rig existente.",
        params: { path: "string", userId: "number", properties: "object" },
      },
      inspect_rig: {
        description: "Inspecciona un Rig/NPC: Humanoid (Health, WalkSpeed, JumpPower, RigType), partes, Motor6Ds, Attachments y Accessories.",
        params: { path: "string" },
      },
      create_animation: {
        description: "Crea una instancia Animation con AnimationId normalizado.",
        params: { parent: "string", name: "string", animationId: "string|number" },
      },
      scale_rig: {
        description: "Escala un Rig completo usando Model:ScaleTo() y opcionalmente ajusta WalkSpeed proporcionalmente.",
        params: { path: "string", scale: "number", adjustWalkSpeed: "boolean" },
      },
      auto_setup_avatar: {
        description: "Convierte automáticamente un Model estático en un avatar R15 riggeado listo para animar en Roblox Studio.",
        params: { instancePath: "string", reduceTriangles: "boolean" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool(
            "auto_setup_avatar",
            { studio_id: studioId, instance_path: args.instancePath, reduce_triangles: args.reduceTriangles },
            180_000
          );
        },
      },
      generate_ai_avatar: {
        description: "Genera un avatar R15 completo y animable desde un prompt de texto en Roblox Studio.",
        params: { textPrompt: "string", avatarName: "string" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool("generate_avatar", { studio_id: studioId, textPrompt: args.textPrompt, avatarName: args.avatarName }, 180_000);
        },
      },
      generate_ai_animation: {
        description: "Genera una animación R15 desde un prompt de texto o convierte una animación R6 a R15.",
        params: { textPrompt: "string", duration: "number", instancePath: "string", inputAssetId: "string" },
        local: async ({ nativeStudio, args, sessionId }) => {
          const studioId = await nativeStudio.resolveStudioId(sessionId);
          if (!studioId) return { ok: false, error: "No connected Roblox Studio found." };
          return nativeStudio.callNativeTool(
            "generate_animation",
            { studio_id: studioId, textPrompt: args.textPrompt, duration: args.duration, instance_path: args.instancePath, inputAssetId: args.inputAssetId },
            180_000
          );
        },
      },
    },
  });
}
