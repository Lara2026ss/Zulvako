/**
 * ZULVAKO TIKTOK PIPELINE DOMAIN v5.0 — $0 TTS & END-TO-END SHORT BUILDER (BARREL)
 * Delegates TTS, expressive dialogue, and short orchestration to ./tiktok/*.
 */
import { runExpressiveDialogue, runGenerateTts } from "./tiktok/expressive-dialogue.mjs";
import { runBuildTiktokShort } from "./tiktok/short-builder.mjs";

export function registerTikTokPipelineDomain(kernel) {
  kernel.registerDomain({
    name: "TikTokPipeline",
    description: "Generación de voz TTS gratuita ($0) y orquestación completa de videos cortos 1080x1920 para TikTok/Shorts.",
    operations: {
      generate_tts: {
        description: "Genera audio TTS gratuito ($0) usando edge-tts (si está instalado) o Windows SAPI System.Speech como fallback, más archivo .srt y JSON de tiempos.",
        params: {
          text: "string",
          outputPath: "string (.wav o .mp3)",
          voice: "string (opcional)",
          rate: "number|string (opcional)",
          provider: "auto | edge-tts | windows-sapi (default auto)",
          generateSrt: "boolean (default true)",
          srtOutputPath: "string (opcional)",
          timingsOutputPath: "string (opcional)",
        },
        timeoutMs: 120_000,
        local: runGenerateTts,
      },
      generate_expressive_dialogue: {
        description:
          "Sintetiza un diálogo expresivo multi-personaje por beats con modulación emocional de velocidad/tono/volumen (incluye 'shout', 'scared', 'serious', 'deadpan', 'excited', 'happy', 'thinking', 'relieved'; edge-tts con es-MX-DaliaNeural para gemini y es-MX-JorgeNeural para human, más fallback Windows SAPI), pausas reales, mezcla de SFX sintéticos $0, timestamps por palabra y subtítulos dinámicos .ass sin fondo.",
        params: {
          beats: "Array<{speaker, text, emotion?, voice?, rate?, pitch?, volume?, pauseAfter?, sfx?}>",
          outputAudioPath: "string (ruta WAV maestro de salida)",
          outputTimelinePath: "string (ruta JSON de timeline con palabras y emociones, opcional)",
          outputAssPath: "string (ruta .ass dinámico sin fondo con highlight, opcional)",
          fps: "number (default 30)",
          provider: "auto | edge-tts | windows-sapi (default auto)",
          voices: "object (mapa opcional speaker -> voz)",
          wordsPerChunk: "number (default 3)",
          highlightColor: "string (default '&H00FFE066&')",
          width: "number (default 1080)",
          height: "number (default 1920)",
          backgroundBox: "boolean (default false)",
        },
        timeoutMs: 300_000,
        local: runExpressiveDialogue,
      },
      build_tiktok_short: {
        description: "Orquesta un manifiesto completo de TikTok/Shorts (TTS + renders de Blender + clips/imágenes + mezcla de audio + subtítulos) en un MP4 final 1080x1920.",
        params: {
          manifest: "object ({ outputPath, clips?, blenderShots?, ttsText?, dialoguePath?, musicPath?, musicVolume?, sfxTracks?, overlays?, subtitles?, subtitlePosition?, transition? })",
          manifestPath: "string (ruta JSON alternativa)",
        },
        timeoutMs: 600_000,
        local: runBuildTiktokShort,
      },
    },
  });
}
