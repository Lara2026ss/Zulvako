/**
 * UI (12 ops) & ASSETS (21 ops) DOMAINS.
 */
import crypto from "node:crypto";
import { withNativeStudio } from "../roblox-core/core-helpers.mjs";

function clampInt(val, fallback, min, max) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.trunc(n), min), max);
}

export function registerUiAndAssetsDomains(kernel) {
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
        description: "Crea un ScrollingFrame con UIGridLayout, UIPadding, UIAspectRatioConstraint y AutomaticCanvasSize.",
        params: { name: "string", parent: "string", size: "[xs,xo,ys,yo]", position: "[xs,xo,ys,yo]", cellSize: "[xs,xo,ys,yo]", cellPadding: "[xs,xo,ys,yo]", itemCount: "number" },
      },
      create_element: {
        description: "Crea un elemento UI (Frame, TextLabel, TextButton, ImageLabel, ImageButton, ScrollingFrame, TextBox, CanvasGroup).",
        params: { className: "string", parent: "string", name: "string", properties: "object", cornerRadius: "number", stroke: "object", padding: "number" },
      },
      create_tree: { description: "Crea una jerarquía UI completa declarativa desde JSON.", params: { parent: "string", tree: "object" } },
      add_modifier: {
        description: "Agrega UICorner, UIStroke, UIGradient, UIListLayout, UIGridLayout, UIPadding o UIAspectRatioConstraint.",
        params: { parent: "string", className: "string", name: "string", properties: "object" },
      },
      apply_theme: { description: "Aplica una paleta de colores a todos los elementos dentro de un Gui.", params: { path: "string", theme: "dark | light | neon | glass | midnight" } },
      create_hud_template: {
        description: "Genera una de 5 plantillas HUD completas: topbar, stats_panel, notification_toast, shop_modal, main_menu.",
        params: { template: "topbar | stats_panel | notification_toast | shop_modal | main_menu", name: "string", parent: "string" },
      },
      list_guis: { description: "Lista todos los ScreenGui, BillboardGui y SurfaceGui en servicios de usuario." },
      toggle_visibility: { description: "Muestra u oculta (Enabled/Visible) una interfaz o elemento UI.", params: { path: "string", visible: "boolean" } },
      inspect_layout: { description: "Inspecciona AbsolutePosition, AbsoluteSize, AnchorPoint, Visible y ZIndex de un árbol UI.", params: { path: "string" } },
    },
  });

  kernel.registerDomain({
    name: "Assets",
    description: "Inserción de assets/modelos de Roblox, MeshParts, Decals, Textures, Sounds, búsqueda en Toolbox y reemplazo masivo de Asset IDs.",
    operations: {
      insert_asset: {
        description: "Inserta un AssetId usando InsertService:LoadAsset() preservando rotación.",
        params: { assetId: "number | string", parent: "string", position: "[x,y,z]", name: "string" },
      },
      insert_model: {
        description: "Inserta un modelo por AssetId usando game:GetObjects('rbxassetid://...').",
        params: { assetId: "number | string", parent: "string", position: "[x,y,z]", name: "string" },
      },
      create_mesh_part: {
        description: "Crea una MeshPart con MeshId y TextureId.",
        params: { meshId: "string", textureId: "string", parent: "string", name: "string", position: "[x,y,z]", size: "[x,y,z]" },
      },
      create_surface_appearance: {
        description: "Crea o actualiza un SurfaceAppearance PBR en un MeshPart.",
        params: { parent: "string", name: "string", colorMap: "string", normalMap: "string", metalnessMap: "string", roughnessMap: "string", alphaMode: "Overlay | Transparency" },
      },
      apply_pbr_bundle: {
        description: "Aplica un set completo de texturas PBR (SurfaceAppearance) a un MeshPart o Model.",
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
      play_sound_preview: { description: "Reproduce un Sound en vista previa dentro de Studio.", params: { path: "string" } },
      stop_sound_preview: { description: "Detiene la reproducción de un Sound.", params: { path: "string" } },
      list_sounds: { description: "Lista todos los Sound del Place con su SoundId y volumen." },
      create_sound_group: {
        description: "Crea un SoundGroup en SoundService con efectos opcionales.",
        params: { name: "string", volume: "number (default 0.5)", effects: "string[]" },
      },
      list_asset_ids: { description: "Escanea el Place y lista todos los rbxassetid:// usados.", params: { root: "string" } },
      replace_asset_id: {
        description: "Reemplaza un AssetId antiguo (no vacío) por uno nuevo en todas las instancias editables.",
        params: { oldId: "string", newId: "string", root: "string" },
      },
      search_creator_store: {
        description: "Busca assets en Creator Store e inventario del usuario/grupo vía motor nativo de Roblox Studio.",
        params: { query: "string", assetType: "string", maxResults: "number", verifiedCreatorsOnly: "boolean", scope: "string" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("search_asset", { studio_id: studioId, ...args })
          ),
      },
      upload_image: {
        description: "Sube imágenes al servidor de assets de Roblox vía motor nativo de Studio y devuelve sus AssetIds.",
        params: { imagePaths: "string[]" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("upload_image", { studio_id: studioId, imagePaths: args.imagePaths || [] }, 60_000)
          ),
      },
      store_image: {
        description: "Registra una imagen local en Studio para usarla como referencia en generadores IA de Roblox.",
        params: { filePath: "string" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("store_image", { studio_id: studioId, filePath: args.filePath })
          ),
      },
      generate_ai_mesh: {
        description: "Genera una malla texturizada en Roblox Studio a partir de un prompt usando el generador IA nativo.",
        params: { textPrompt: "string", maxTriangles: "number", size: "[x,y,z]", async: "boolean" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("generate_mesh", { studio_id: studioId, ...args }, 180_000)
          ),
      },
      generate_ai_material: {
        description: "Genera un MaterialVariant PBR en Roblox Studio desde descripción de texto.",
        params: { baseMaterial: "string", materialDescription: "string", materialId: "string", materialPattern: "Organic | Regular" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool(
              "generate_material",
              {
                studio_id: studioId,
                baseMaterial: args.baseMaterial || "Rock",
                materialDescription: args.materialDescription || "Detailed realistic surface",
                materialId: args.materialId || `ZalvryxMat_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
                materialPattern: args.materialPattern || "Organic",
                async: args.async,
              },
              180_000
            )
          ),
      },
      generate_ai_texture: {
        description: "Re-texturiza un MeshPart o Model existente usando IA nativa de Roblox Studio.",
        params: { textPrompt: "string", instancePath: "string", hintImage: "string" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool(
              "generate_texture",
              { studio_id: studioId, textPrompt: args.textPrompt, instance_path: args.instancePath, hintImage: args.hintImage },
              180_000
            )
          ),
      },
      generate_ai_scene: {
        description: "Genera una escena de objetos/partes en Roblox Studio desde prompt de texto.",
        params: { textPrompt: "string", boundingBoxPosition: "[x,y,z]", boundingBoxSize: "[x,y,z]", useMeshGen: "boolean" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("generate_scene", { studio_id: studioId, ...args }, 180_000)
          ),
      },
      segment_mesh: {
        description: "Segmenta una malla en sub-partes con nombre usando IA nativa de Roblox Studio.",
        params: { instancePath: "string", parts: "string[]" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("segment_mesh", { studio_id: studioId, instance_path: args.instancePath, parts: args.parts }, 180_000)
          ),
      },
      wait_job_finished: {
        description: "Espera a que termine un job asíncrono de generación en Roblox Studio.",
        params: { jobId: "string", timeout: "number" },
        local: ({ nativeStudio, args, sessionId }) =>
          withNativeStudio(nativeStudio, sessionId, (studioId) =>
            nativeStudio.callNativeTool("wait_job_finished", { studio_id: studioId, jobId: args.jobId, timeout: args.timeout }, 180_000)
          ),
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
            const ids = (json.data || [])
              .map((item) => String(item?.id ?? "").trim())
              .filter((id) => /^\d+$/.test(id))
              .slice(0, limit);
            if (ids.length === 0) return { ok: true, count: 0, results: [] };

            const detailsRes = await fetch(
              `https://apis.roblox.com/toolbox-service/v1/items/details?assetIds=${ids.join(",")}`,
              { signal: fetchSignal }
            );
            if (!detailsRes.ok) return { ok: true, count: ids.length, results: ids.map((id) => ({ id: Number(id) })) };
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
}
