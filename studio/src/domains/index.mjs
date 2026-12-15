import { registerCoreDomains } from "./core-domains.mjs";
import { registerWorldDomains } from "./world-domains.mjs";
import { registerExpertDomains } from "./expert-domains.mjs";
import { registerBlenderDomains } from "./blender-domains.mjs";
import { registerGuideDomain } from "./guide-domain.mjs";
import { registerVideoEditorDomain } from "./video-editor-domain.mjs";
import { registerTikTokPipelineDomain } from "./tiktok-pipeline-domain.mjs";
import { registerAnimationFacialDomains } from "./animation-facial-domain.mjs";
import { registerVideoFxDomain } from "./video-fx-domain.mjs";
import { registerScreenSimDomain } from "./screen-sim-domain.mjs";
import { registerCharactersVfxDomains } from "./characters-sets-vfx-domain.mjs";
import { registerMeshInteractDomains } from "./mesh-interact-domain.mjs";
import { registerCommercial3dDomain } from "./commercial-3d-domain.mjs";
import { registerMusicStudioDomain } from "./music-studio-domain.mjs";
import { registerMotionWebDomain } from "./motion-web-domain.mjs";

export const ROBLOX_STUDIO_SUBDOMAINS = [
  "Studio",
  "Instances",
  "Properties",
  "Scripts",
  "Luau",
  "World",
  "Terrain",
  "Lighting",
  "UI",
  "Assets",
  "Physics",
  "Selection",
  "Playtest",
  "Effects",
  "Rig",
];

export function registerAllDomains(kernel) {
  registerCoreDomains(kernel);
  registerWorldDomains(kernel);
  registerExpertDomains(kernel);
  registerBlenderDomains(kernel);
  registerGuideDomain(kernel);
  registerVideoEditorDomain(kernel);
  registerTikTokPipelineDomain(kernel);
  registerAnimationFacialDomains(kernel);
  registerVideoFxDomain(kernel);
  registerScreenSimDomain(kernel);
  registerCharactersVfxDomains(kernel);
  registerMeshInteractDomains(kernel);
  registerCommercial3dDomain(kernel);
  registerMusicStudioDomain(kernel);
  registerMotionWebDomain(kernel);

  // Consolidate into the clean 4-Domain MCP Architecture
  kernel.registerMegaDomain({
    name: "RobloxStudio",
    description:
      "Control unificado de Roblox Studio (15 sub-dominios: Studio, Instances, Properties, Scripts, Luau, World, Terrain, Lighting, UI, Assets, Physics, Selection, Playtest, Effects, Rig).",
    subdomains: ROBLOX_STUDIO_SUBDOMAINS,
    includeStudioRoutingParams: true,
  });

  kernel.registerMegaDomain({
    name: "Blender",
    description:
      "Control unificado de Blender 3D y BlenderStudio: modelado, modificadores, UVs, armatures R15/R6, Shape Keys, materiales PBR, iluminación, cámaras con zoom/shake, emociones 3D, lip-sync por audio RMS, texturas de monitor estáticas/video, escena TikTok 9:16 y renders en lote.",
    subdomains: ["Blender", "BlenderStudio", "Animation", "Facial", "Characters", "Sets", "VFX", "Lookdev", "MeshEdit", "Interact", "Commercial3D"],
    includeStudioRoutingParams: false,
  });

  kernel.registerMegaDomain({
    name: "VideoEditor",
    description:
      "Editor de video programático $0 sin marca de agua basado en FFmpeg/FFprobe (concatenar, subtítulos TikTok estáticos y dinámicos con highlight por palabra sin fondo, mezcla de audio con auto-ducking, mezcla de SFX sintéticos $0, overlays, Ken Burns zoom/pan) y soporte opcional para Filmora.",
    subdomains: ["VideoEditor", "VideoFX", "MusicStudio"],
    includeStudioRoutingParams: false,
  });

  kernel.registerMegaDomain({
    name: "StudioPipeline",
    description:
      "Pipeline unificado Blender ↔ Roblox Studio + Guía/Doctor MCP + TTS gratuito ($0), diálogo expresivo por beats con emociones/SFX/ASS (generate_expressive_dialogue) y orquestación completa de TikTok/Shorts (build_tiktok_short).",
    subdomains: ["Pipeline", "Guide", "TikTokPipeline", "ScreenSim", "MotionWeb"],
    includeStudioRoutingParams: true,
  });
}
