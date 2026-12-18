/**
 * PIPELINE DOMAIN (10 ops): Direct Blender <-> Roblox Studio Interop & Asset Delivery.
 */
import fs from "node:fs";
import path from "node:path";
import {
  ensureDirSafe,
  normalizeObjectsList,
  openInExplorer,
  safeFiniteVec3,
  sanitizeCollisionFidelity,
  sanitizeFileBaseName,
} from "./blender-helpers.mjs";

export function registerPipelineDomain(kernel) {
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
        description: "Paquete de entrega profesional desde Blender: guarda .blend + exporta .fbx (Roblox) + .glb + .obj + render preview .png en una sola carpeta.",
        params: { outputDir: "string", assetName: "string", objects: "string[]", includeAnimation: "boolean", renderPreview: "boolean (default true)", optimizeForRoblox: "boolean (default true)" },
        local: async ({ blender, args }) => {
          const dirRes = ensureDirSafe(args.outputDir || path.join(process.cwd(), "blender_deliverables"));
          if (!dirRes.ok) return dirRes;
          const outDir = dirRes.path;
          const name = sanitizeFileBaseName(args.assetName, "ZalvryxAsset");
          const objects = normalizeObjectsList(args.objects);

          const steps = {};
          if (args.optimizeForRoblox !== false) {
            steps.optimize = await blender.ensureAndSend("optimize_for_roblox", { objects }, 120_000);
          }
          steps.validation = await blender.ensureAndSend("validate_roblox_asset", { objects }, 30_000);
          steps.blend = await blender.ensureAndSend("save_blend", { outputPath: path.join(outDir, `${name}.blend`) }, 60_000);
          steps.fbx = await blender.ensureAndSend(
            "export_roblox_asset",
            { outputPath: path.join(outDir, `${name}.fbx`), format: "fbx", objects, includeAnimation: Boolean(args.includeAnimation) },
            180_000
          );
          steps.glb = await blender.ensureAndSend(
            "export_roblox_asset",
            { outputPath: path.join(outDir, `${name}.glb`), format: "glb", objects, includeAnimation: Boolean(args.includeAnimation) },
            180_000
          );
          steps.obj = await blender.ensureAndSend(
            "export_roblox_asset",
            { outputPath: path.join(outDir, `${name}.obj`), format: "obj", objects },
            120_000
          );
          if (args.renderPreview !== false) {
            await blender.ensureAndSend("frame_object_camera", { object: objects?.[0] }, 20_000);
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
        description: "Flujo completo Blender → Roblox Studio: optimiza, valida <=10k tris, exporta .fbx/.glb + preview .png y registra ModuleScript manifiesto en Studio.",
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
            const name = String(args.assetName || "ZalvryxAsset").replace(/[^a-zA-Z0-9_]/g, "_") || "ZalvryxAsset";
            const source = `-- Auto-generated by Zalvryx Blender <-> Roblox Pipeline\nreturn {\n\tAssetName = ${JSON.stringify(name)},\n\tFbxPath = ${JSON.stringify(pack.files.fbx || "")},\n\tGlbPath = ${JSON.stringify(pack.files.glb || "")},\n\tBlendPath = ${JSON.stringify(pack.files.blend || "")},\n\tPreviewPath = ${JSON.stringify(pack.files.preview || "")},\n\tReadyForRoblox = ${Boolean(pack.validation?.allReady)},\n}\n`;
            studioManifest = await bridge.dispatch(
              "Scripts",
              "upsert",
              { parent: "game.ReplicatedStorage", name: `${name}_AssetManifest`, className: "ModuleScript", source },
              { sessionId, signal }
            );
          }

          const folderOpened = args.openFolder ? openInExplorer(pack.outputDir) : null;
          return {
            ok: true,
            deliverables: pack.files,
            outputDir: pack.outputDir,
            validation: pack.validation,
            studioManifest,
            folderOpened,
            importSteps: [
              "En Roblox Studio abre: Home / Avatar -> Import 3D (o Asset Manager -> Bulk Import).",
              `Selecciona el archivo listo: ${pack.files.fbx || pack.files.glb}`,
              "Una vez subido, usa Pipeline(operation='import_mesh_to_studio') o Assets(operation='create_surface_appearance') para aplicar PBR.",
            ],
          };
        },
      },
      export_roblox_obj_to_blender: {
        description: "Exporta un Model o BasePart de Roblox Studio a geometría .obj en disco y lo importa automáticamente en Blender.",
        params: { studioPath: "string", outputObjPath: "string", clearBlenderScene: "boolean (default false)" },
        local: async ({ bridge, blender, args, sessionId, signal }) => {
          if (!args.studioPath) return { ok: false, error: "Se requiere 'studioPath' (ej. 'workspace.MyModel')." };
          const objRes = await bridge.dispatch("Studio", "export_model_to_obj", { path: args.studioPath }, { sessionId, signal });
          if (!objRes.ok) return objRes;

          const outPath = path.resolve(args.outputObjPath || path.join(process.cwd(), "roblox_export.obj"));
          try {
            fs.mkdirSync(path.dirname(outPath), { recursive: true });
            fs.writeFileSync(outPath, objRes.data?.objContent || "", "utf8");
          } catch (err) {
            return { ok: false, error: `Error escribiendo OBJ '${outPath}': ${err.message}` };
          }

          if (args.clearBlenderScene) {
            await blender.ensureAndSend("new_scene", { clearDefaults: true }, 30_000);
          }
          const impRes = await blender.ensureAndSend("import_model", { filePath: outPath }, 120_000);
          return {
            ok: Boolean(impRes.ok),
            studioPath: args.studioPath,
            objPath: outPath,
            exportedPartsCount: objRes.data?.partsCount ?? 0,
            blenderImport: impRes,
          };
        },
      },
      import_mesh_to_studio: {
        description: "Crea un MeshPart en Roblox Studio con su MeshId y configura automáticamente SurfaceAppearance PBR.",
        params: {
          meshId: "string", name: "string", parent: "string (default workspace)", position: "[x,y,z]", size: "[x,y,z]",
          colorMap: "string", normalMap: "string", metalnessMap: "string", roughnessMap: "string", alphaMode: "Overlay | Transparency",
        },
        local: async ({ bridge, args, sessionId, signal }) => {
          const meshRes = await bridge.dispatch(
            "Assets",
            "create_mesh_part",
            { meshId: args.meshId, name: args.name || "BlenderMesh", parent: args.parent || "workspace", position: args.position, size: args.size },
            { sessionId, signal }
          );
          if (!meshRes.ok) return meshRes;
          let pbrRes = null;
          if (args.colorMap || args.normalMap || args.metalnessMap || args.roughnessMap) {
            pbrRes = await bridge.dispatch(
              "Assets",
              "create_surface_appearance",
              {
                parent: meshRes.data?.path, colorMap: args.colorMap, normalMap: args.normalMap,
                metalnessMap: args.metalnessMap, roughnessMap: args.roughnessMap, alphaMode: args.alphaMode,
              },
              { sessionId, signal }
            );
          }
          return { ok: true, mesh: meshRes.data, surfaceAppearance: pbrRes?.data || null };
        },
      },
      open_output_folder: {
        description: "Abre una carpeta de entrega de modelos/renders en el Explorador de Windows.",
        params: { folderPath: "string" },
        local: async ({ args }) => {
          if (!args.folderPath) return { ok: false, error: "Se requiere 'folderPath'." };
          return openInExplorer(args.folderPath);
        },
      },
      open_studio_asset_importer: {
        description: "Prepara una carpeta de assets (.fbx/.glb) y la abre en el Explorador junto con la guía para importarlos en Roblox Studio.",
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
        description: "Prepara un paquete completo de importación Blender -> Roblox Studio (<=10k tris, UVs, .fbx/.glb, preview .png, manifest.json y script .luau).",
        params: {
          outputDir: "string", assetName: "string", objects: "string[]",
          originToBottom: "boolean (default true)", includeAnimation: "boolean (default false)",
          collisionFidelity: "Default | Box | Hull | PreciseConvexDecomposition",
        },
        local: async ({ blender, args }) => {
          const dirRes = ensureDirSafe(args.outputDir || path.join(process.cwd(), "roblox_import_bundle"));
          if (!dirRes.ok) return dirRes;
          const outDir = dirRes.path;
          const name = sanitizeFileBaseName(args.assetName, "ZalvryxModel");
          const collisionFidelity = sanitizeCollisionFidelity(args.collisionFidelity);

          const scene = await blender.ensureAndSend("get_scene_info", {}, 20_000);
          if (!scene.ok) return scene;
          const explicitObjects = normalizeObjectsList(args.objects);
          const meshNames = explicitObjects && explicitObjects.length > 0
            ? explicitObjects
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
            const bb = info?.object?.boundingBox;
            if (info.ok && info.object && Array.isArray(bb?.size) && Array.isArray(bb?.center)) {
              details.push({
                name: mName,
                triangles: info.object.triangles,
                uvLayers: info.object.uvLayers,
                sizeMeters: bb.size,
                sizeStuds: bb.size.map((v) => Math.round((Number(v) / 0.28) * 100) / 100),
                centerStuds: [
                  Math.round((Number(bb.center[0]) / 0.28) * 100) / 100,
                  Math.round((Number(bb.center[2]) / 0.28) * 100) / 100,
                  Math.round((-Number(bb.center[1]) / 0.28) * 100) / 100,
                ],
              });
            }
          }

          const manifest = {
            assetName: name,
            studConversion: "1 stud = 0.28m (Z-up Blender -> Y-up Roblox)",
            collisionFidelity,
            files: { fbx: fbxPath, glb: glbPath, preview: previewPath },
            objects: details,
            validation: val,
          };
          const manifestPath = path.join(outDir, `${name}_manifest.json`);
          const luauPath = path.join(outDir, `${name}_ConfigureInStudio.luau`);
          const luauScript = `-- Configurar colisiones, tags y anclaje tras importar ${name}.fbx en Roblox Studio\nlocal CollectionService = game:GetService("CollectionService")\nreturn function(importedModel: Model)\n\tfor _, desc in ipairs(importedModel:GetDescendants()) do\n\t\tif desc:IsA("BasePart") then\n\t\t\tdesc.Anchored = true\n\t\t\tdesc.CollisionFidelity = Enum.CollisionFidelity.${collisionFidelity}\n\t\tend\n\tend\n\tCollectionService:AddTag(importedModel, "BlenderAsset")\n\treturn importedModel\nend\n`;
          try {
            fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
            fs.writeFileSync(luauPath, luauScript, "utf8");
          } catch (err) {
            return { ok: false, error: `Error escribiendo manifiesto/Luau en '${outDir}': ${err.message}` };
          }

          return {
            ok: Boolean(fbx.ok && glb.ok),
            outputDir: outDir, manifestPath, luauHelperPath: luauPath,
            files: { fbx: fbxPath, glb: glbPath, preview: previewPath },
            optimize: opt, validation: val, objects: details,
          };
        },
      },
      import_blender_proxy_to_studio: {
        description: "Crea en Roblox Studio un Model proxy con el BoundingBox exacto (en studs) de los objetos de Blender.",
        params: { modelName: "string", parent: "string (default workspace)", objects: "string[]", positionOffset: "[x,y,z] (studs)", color: "'#hex' | [r,g,b]" },
        local: async ({ bridge, blender, args, sessionId, signal }) => {
          const scene = await blender.ensureAndSend("get_scene_info", {}, 20_000);
          if (!scene.ok) return scene;
          const explicitObjects = normalizeObjectsList(args.objects);
          const meshNames = explicitObjects && explicitObjects.length > 0
            ? explicitObjects
            : (scene.scene?.objects || []).filter((o) => o.type === "MESH").map((o) => o.name);
          if (meshNames.length === 0) return { ok: false, error: "No hay objetos MESH en Blender." };

          const off = safeFiniteVec3(args.positionOffset, [0, 0, 0]);
          const items = [];
          for (const mName of meshNames) {
            const info = await blender.ensureAndSend("inspect_object", { name: mName }, 20_000);
            const bb = info?.object?.boundingBox;
            if (!info.ok || !info.object || !Array.isArray(bb?.size) || !Array.isArray(bb?.center)) continue;
            const sx = Math.max(0.2, (Number(bb.size[0]) || 0.2) / 0.28);
            const sy = Math.max(0.2, (Number(bb.size[2]) || 0.2) / 0.28);
            const sz = Math.max(0.2, (Number(bb.size[1]) || 0.2) / 0.28);
            const px = ((Number(bb.center[0]) || 0) / 0.28) + off[0];
            const py = ((Number(bb.center[2]) || 0) / 0.28) + off[1];
            const pz = (-(Number(bb.center[1]) || 0) / 0.28) + off[2];
            items.push({
              className: "Part",
              name: mName,
              properties: { Size: [sx, sy, sz], Position: [px, py, pz], Anchored: true, Color: args.color || "#94A3B8", Material: "SmoothPlastic" },
              attributes: { BlenderObject: mName, BlenderTriangles: info.object.triangles || 0 },
              tags: ["BlenderProxy"],
            });
          }

          return bridge.dispatch(
            "Instances",
            "create",
            { className: "Model", name: args.modelName || "BlenderProxyModel", parent: args.parent || "workspace", tags: ["BlenderPendingImport"], children: items },
            { sessionId, signal }
          );
        },
      },
      bind_uploaded_mesh_ids: {
        description: "Reemplaza proxies (o actualiza MeshParts) en un Model de Roblox Studio usando AssetIds y aplica SurfaceAppearance PBR opcional.",
        params: { modelPath: "string", meshMap: "Record<string, string>", pbrMaps: "Record<string, {colorMap?, normalMap?, metalnessMap?, roughnessMap?}>" },
        local: async ({ bridge, args, sessionId, signal }) => {
          if (typeof args.modelPath !== "string" || !args.modelPath.trim() || !args.meshMap || typeof args.meshMap !== "object" || Array.isArray(args.meshMap)) {
            return { ok: false, error: "Se requieren 'modelPath' (string) y 'meshMap' (objeto)." };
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
