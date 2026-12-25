/**
 * ZULVAKO v5.0.0 — SIMPLE & ADVANCED COMPOSITE ACTIONS
 * High-level, ergonomic "quick_*" actions layered on top of Host Engine & Studio Kernel.
 */

import path from "node:path";
import net from "node:net";
import { VIDEO_CRAFT_ACTIONS } from "./video-craft-engine.mjs";
import { directEditorialVideo } from "./video-director.mjs";
import { synthesizeVoiceover } from "./video-voice.mjs";
import { buildCameraFromPulseTrace } from "./pulse-to-camera.mjs";
import { VideoCache, clearVideoCache } from "./video-cache.mjs";
import { CDP_ACTIONS } from "./cdp-bridge.mjs";
import { videoDownload, videoInfo, videoInspect, videoSubtitles } from "./media-downloader.mjs";

function okEnvelope(domain, action, data) {
  return { ok: true, success: true, domain, action, operation: action, data, error: null };
}

function errEnvelope(domain, action, message, code = "EXECUTION_ERROR") {
  return { ok: false, success: false, domain, action, operation: action, data: null, error: { code, message } };
}

export const SIMPLE_ACTIONS = {
  Workspace: {
    quick_read: {
      description: "Lee automáticamente texto/código, Word (.docx), Excel (.xlsx), PDF (.pdf) o CSV según la extensión.",
      handler: async ({ hostEngine }, params) => {
        const filePath = params.path || params.file_path || params.file;
        if (!filePath) return errEnvelope("Workspace", "quick_read", "Falta el parámetro 'path'.", "INVALID_ARGUMENT");
        const ext = path.extname(String(filePath)).toLowerCase();
        if (ext === ".docx") return hostEngine.execute("Documents", { operation: "word_read", args: { path: filePath, ...params } });
        if (ext === ".xlsx" || ext === ".xls") return hostEngine.execute("Documents", { operation: "excel_read", args: { path: filePath, ...params } });
        if (ext === ".pdf") return hostEngine.execute("Documents", { operation: "pdf_read", args: { path: filePath, ...params } });
        if (ext === ".csv") return hostEngine.execute("Documents", { operation: "csv_read_write", args: { mode: "read", path: filePath, ...params } });
        return hostEngine.execute("Files", { operation: "read_text", args: { path: filePath, ...params } });
      },
    },
    quick_write: {
      description: "Escribe o crea archivos de texto/código, Word (.docx), Excel (.xlsx), PDF (.pdf) o CSV según la extensión.",
      handler: async ({ hostEngine }, params, ctx) => {
        const filePath = params.path || params.file_path || params.file;
        if (!filePath) return errEnvelope("Workspace", "quick_write", "Falta el parámetro 'path'.", "INVALID_ARGUMENT");
        const ext = path.extname(String(filePath)).toLowerCase();
        const meta = ctx?.hostMeta || {};
        if (ext === ".docx") return hostEngine.execute("Documents", { operation: "word_create", args: { path: filePath, ...params }, ...meta });
        if (ext === ".xlsx") return hostEngine.execute("Documents", { operation: "excel_write", args: { path: filePath, ...params }, ...meta });
        if (ext === ".pdf") return hostEngine.execute("Documents", { operation: "pdf_create", args: { path: filePath, ...params }, ...meta });
        if (ext === ".csv") return hostEngine.execute("Documents", { operation: "csv_read_write", args: { mode: "write", path: filePath, ...params }, ...meta });
        return hostEngine.execute("Files", { operation: "write_text", args: { path: filePath, ...params }, ...meta });
      },
    },
  },

  Terminal: {
    run: {
      description: "Ejecuta un comando en terminal (auto pwsh/5.1, o shell='cmd', sesión persistente, tail/grep, UTF-8).",
      handler: async ({ hostEngine }, params, ctx) => {
        const command = params.command || params.cmd || params.script;
        if (!command) return errEnvelope("Terminal", "run", "Falta el parámetro 'command'.", "INVALID_ARGUMENT");
        const shell = String(params.shell || "auto").toLowerCase();
        const op = shell === "cmd" ? "run_cmd" : "run_powershell";
        const { cmd: _c, script: _sc, ...rest } = params;
        const reason = params.reason || `Terminal.run: ${String(command).slice(0, 60)}`;
        return hostEngine.execute("Shell", { operation: op, args: { command, reason, shell, ...rest }, ...(ctx?.hostMeta || {}) });
      },
    },
    exec_file: {
      description: "Vía rápida directa vía execFile sin interpolar shell (git, node, npm, dotnet, python).",
      handler: async ({ hostEngine }, params, ctx) => {
        if (!params.bin) return errEnvelope("Terminal", "exec_file", "Falta el parámetro 'bin'.", "INVALID_ARGUMENT");
        const { argv, args: rawArgs, ...rest } = params;
        const binArgs = Array.isArray(argv) ? argv : Array.isArray(rawArgs) ? rawArgs : [];
        return hostEngine.execute("Shell", { operation: "exec_file", args: { ...rest, bin: params.bin, args: binArgs }, ...(ctx?.hostMeta || {}) });
      },
    },
    list_sessions: {
      description: "Lista las sesiones PowerShell persistentes activas.",
      handler: async ({ hostEngine }) => hostEngine.execute("Shell", { operation: "list_sessions", args: {} }),
    },
    close_session: {
      description: "Cierra una sesión PowerShell persistente o todas (all: true).",
      handler: async ({ hostEngine }, params) => hostEngine.execute("Shell", { operation: "close_session", args: params || {} }),
    },
    run_bg: {
      description: "Inicia un comando en segundo plano y devuelve su job_id para monitorear luego.",
      handler: async ({ hostEngine }, params, ctx) => {
        const command = params.command || params.cmd;
        if (!command) return errEnvelope("Terminal", "run_bg", "Falta el parámetro 'command'.", "INVALID_ARGUMENT");
        const reason = params.reason || `Terminal.run_bg: ${String(command).slice(0, 60)}`;
        return hostEngine.execute("Shell", { operation: "run_background", args: { command, reason, ...params }, ...(ctx?.hostMeta || {}) });
      },
    },
    job_status: {
      description: "Lista jobs en segundo plano o consulta la salida de un job_id específico.",
      handler: async ({ hostEngine }, params) => {
        if (params.job_id || params.id) {
          return hostEngine.execute("Shell", { operation: "get_job_output", args: { job_id: params.job_id || params.id, ...params } });
        }
        return hostEngine.execute("Shell", { operation: "list_jobs", args: params });
      },
    },
    job_stop: {
      description: "Detiene un job en segundo plano por job_id.",
      handler: async ({ hostEngine }, params) => {
        const jobId = params.job_id || params.id;
        if (!jobId) return errEnvelope("Terminal", "job_stop", "Falta 'job_id'.", "INVALID_ARGUMENT");
        return hostEngine.execute("Shell", { operation: "stop_job", args: { job_id: jobId } });
      },
    },
    run_pipeline: {
      description: "Ejecuta una secuencia de pasos de terminal (steps: [{command, cwd?, continue_on_error?}]) y devuelve resumen por paso.",
      handler: async ({ hostEngine }, params, ctx) => {
        const steps = Array.isArray(params.steps) ? params.steps : [];
        if (steps.length === 0) return errEnvelope("Terminal", "run_pipeline", "Falta array 'steps' con al menos 1 comando.", "INVALID_ARGUMENT");
        const results = [];
        let allOk = true;
        const meta = ctx?.hostMeta || {};
        for (let i = 0; i < steps.length; i++) {
          const step = typeof steps[i] === "string" ? { command: steps[i] } : steps[i];
          const op = String(step.shell || "powershell").toLowerCase() === "cmd" ? "run_cmd" : "run_powershell";
          const res = await hostEngine.execute("Shell", {
            operation: op,
            args: {
              command: step.command,
              reason: step.reason || params.reason || `Terminal.run_pipeline step ${i + 1}`,
              cwd: step.cwd || params.cwd,
              timeout_sec: step.timeout_sec || params.timeout_sec,
            },
            ...meta,
          });
          results.push({ step: i + 1, command: step.command, ok: res.ok, data: res.data, error: res.error });
          if (!res.ok) {
            allOk = false;
            if (!step.continue_on_error && !params.continue_on_error) break;
          }
        }
        return allOk
          ? okEnvelope("Terminal", "run_pipeline", { steps_completed: results.length, total_steps: steps.length, results })
          : { ok: false, success: false, domain: "Terminal", action: "run_pipeline", operation: "run_pipeline", data: { steps_completed: results.length, total_steps: steps.length, results }, error: { code: "PIPELINE_FAILED", message: "Uno o más pasos del pipeline fallaron." } };
      },
    },
    git_inspect: {
      description: "Inspecciona estado del repositorio Git y vista previa del diff en una sola acción.",
      handler: async ({ hostEngine }, params, ctx) => {
        const repoPath = params.repo_path || params.cwd || params.path || process.cwd();
        const meta = ctx?.hostMeta || {};
        const [statusRes, diffRes] = await Promise.all([
          hostEngine.execute("Dev", { operation: "inspect_git_repo", args: { repo_path: repoPath }, ...meta }),
          hostEngine.execute("Dev", { operation: "git_diff_preview", args: { repo_path: repoPath, staged: Boolean(params.staged) }, ...meta }),
        ]);
        return okEnvelope("Terminal", "git_inspect", {
          repo: statusRes.ok ? statusRes.data : statusRes.error,
          diff: diffRes.ok ? diffRes.data : diffRes.error,
        });
      },
    },
    project_check: {
      description: "Detecta toolchains del proyecto y ejecuta pruebas o linter automáticamente.",
      handler: async ({ hostEngine }, params, ctx) => {
        const projectPath = params.project_path || params.cwd || params.path || process.cwd();
        const meta = ctx?.hostMeta || {};
        const tc = await hostEngine.execute("Dev", { operation: "detect_toolchains", args: {}, ...meta });
        const testRes = await hostEngine.execute("Dev", {
          operation: "run_tests_or_linter",
          args: { project_path: projectPath, command: params.command },
          ...meta,
        });
        return okEnvelope("Terminal", "project_check", {
          toolchains: tc.ok ? tc.data : tc.error,
          check: testRes.ok ? testRes.data : testRes.error,
        });
      },
    },
  },

  Blender: {
    quick_scene: {
      description: "Prepara una escena 3D completa en Blender en un solo paso (iluminación, fondo/set, cámara y preview opcional).",
      handler: async ({ studioKernel }, params, ctx) => {
        const steps = [];
        if (params.clear_scene) {
          steps.push(await studioKernel.execute("Blender", { operation: "Blender.new_scene", args: { clearDefaults: true } }, ctx));
        }
        const mood = params.mood || "tech";
        steps.push(await studioKernel.execute("Blender", { operation: "Sets.lighting_mood", args: { mood } }, ctx));
        if (params.backdrop !== false) {
          steps.push(await studioKernel.execute("Blender", { operation: "Sets.build_backdrop", args: { style: params.backdrop_style || "studio_curve" } }, ctx));
        }
        if (params.subject) {
          const subjectRes = await SIMPLE_ACTIONS.Blender.quick_model.handler({ studioKernel }, { preset: params.subject, ...params.subject_args }, ctx);
          steps.push(subjectRes);
        }
        steps.push(await studioKernel.execute("Blender", { operation: "BlenderStudio.setup_camera", args: { location: params.camera_location, lookAt: params.camera_target } }, ctx));
        if (params.render_preview) {
          const renderRes = await studioKernel.execute("Blender", { operation: "Lookdev.preview_render", args: { output_path: params.output_path } }, ctx);
          steps.push(renderRes);
        }
        return okEnvelope("Blender", "quick_scene", { mood, steps_count: steps.length, steps });
      },
    },
    quick_model: {
      description: "Crea un modelo 3D rápido en Blender por preset (primitive, procedural, phone, laptop, plaque, logo_3d, human, gemini_star, prop, desk_set, room) + material PBR opcional.",
      handler: async ({ studioKernel }, params, ctx) => {
        const preset = String(params.preset || params.type || "primitive").toLowerCase();
        let res;
        if (preset === "phone" || preset === "flagship_phone") {
          res = await studioKernel.execute("Blender", { operation: "Commercial3D.build_flagship_phone", args: params }, ctx);
        } else if (preset === "laptop" || preset === "laptop_pro") {
          res = await studioKernel.execute("Blender", { operation: "Commercial3D.build_laptop_pro", args: params }, ctx);
        } else if (preset === "plaque" || preset === "frosted_glass_plaque") {
          res = await studioKernel.execute("Blender", { operation: "Commercial3D.build_frosted_glass_plaque", args: params }, ctx);
        } else if (preset === "logo_3d" || preset === "logo") {
          res = await studioKernel.execute("Blender", { operation: "Commercial3D.build_3d_logo_extrude", args: params }, ctx);
        } else if (preset === "human" || preset === "character") {
          res = await studioKernel.execute("Blender", { operation: "Characters.build_human", args: params }, ctx);
        } else if (preset === "gemini_star" || preset === "star") {
          res = await studioKernel.execute("Blender", { operation: "Characters.build_gemini_star", args: params }, ctx);
        } else if (preset === "prop") {
          res = await studioKernel.execute("Blender", { operation: "Characters.build_prop", args: params }, ctx);
        } else if (preset === "desk_set" || preset === "pc_desk") {
          res = await studioKernel.execute("Blender", { operation: "Sets.build_pc_desk_set", args: params }, ctx);
        } else if (preset === "room") {
          res = await studioKernel.execute("Blender", { operation: "Sets.build_room", args: params }, ctx);
        } else if (preset === "procedural") {
          res = await studioKernel.execute("Blender", { operation: "Blender.generate_procedural_model", args: params }, ctx);
        } else {
          res = await studioKernel.execute("Blender", { operation: "Blender.create_primitive", args: { type: params.primitive || "CUBE", ...params } }, ctx);
        }
        if (params.material && res?.ok !== false) {
          const matName = params.material_name || `Mat_${preset}`;
          await studioKernel.execute("Blender", { operation: "BlenderStudio.create_pbr_material", args: { name: matName, ...params.material } }, ctx);
          if (params.object_name || res?.data?.object_name || res?.data?.object) {
            await studioKernel.execute("Blender", { operation: "BlenderStudio.assign_material", args: { object: params.object_name || res?.data?.object_name || res?.data?.object, material: matName } }, ctx);
          }
        }
        return res;
      },
    },
    quick_animate: {
      description: "Anima un objeto, cámara o personaje en Blender con presets simples (turntable, zoom_in, shake, idle, pose, emotion, lipsync, camera_move).",
      handler: async ({ studioKernel }, params, ctx) => {
        const mode = String(params.mode || params.type || "idle").toLowerCase();
        if (mode === "turntable") return studioKernel.execute("Blender", { operation: "BlenderStudio.render_turntable_preview", args: params }, ctx);
        if (mode === "zoom_in" || mode === "zoom") return studioKernel.execute("Blender", { operation: "BlenderStudio.animate_camera_zoom", args: params }, ctx);
        if (mode === "camera_move" || mode === "orbit") return studioKernel.execute("Blender", { operation: "Animation.camera_move", args: params }, ctx);
        if (mode === "pose") return studioKernel.execute("Blender", { operation: "Animation.body_pose", args: params }, ctx);
        if (mode === "emotion") return studioKernel.execute("Blender", { operation: "BlenderStudio.apply_emotion_state", args: params }, ctx);
        if (mode === "lipsync") return studioKernel.execute("Blender", { operation: "BlenderStudio.apply_audio_lipsync", args: params }, ctx);
        return studioKernel.execute("Blender", { operation: "Animation.procedural_idle", args: params }, ctx);
      },
    },
    quick_render: {
      description: "Renderiza rápido en Blender (mode: preview, image, turntable, video) con soporte de salida directa.",
      handler: async ({ studioKernel }, params, ctx) => {
        const mode = String(params.mode || "preview").toLowerCase();
        if (mode === "video" || mode === "mp4") return studioKernel.execute("Blender", { operation: "Interact.render_animation_mp4", args: params }, ctx);
        if (mode === "turntable") return studioKernel.execute("Blender", { operation: "BlenderStudio.render_turntable_preview", args: params }, ctx);
        if (mode === "image" || mode === "final") return studioKernel.execute("Blender", { operation: "BlenderStudio.render_image", args: params }, ctx);
        return studioKernel.execute("Blender", { operation: "Lookdev.preview_render", args: params }, ctx);
      },
    },
  },

  Video: {
    ...VIDEO_CRAFT_ACTIONS,
    video_info: {
      description: "Obtiene metadatos de un video/URL con yt-dlp (título, canal, duración, formatos, subtítulos, miniatura).",
      handler: async (_engines, params = {}) => {
        try {
          const url = params.url || params.source;
          return okEnvelope("Video", "video_info", await videoInfo(url, params));
        } catch (e) {
          return errEnvelope("Video", "video_info", e?.message || String(e), e?.code || "EXECUTION_ERROR");
        }
      },
    },
    video_download: {
      description: "Descarga video o audio vía yt-dlp (sin shell, anti-inyección, validateSafePath, soporte background en JobManager).",
      handler: async ({ plusKernel }, params = {}, ctx = {}) => {
        try {
          const url = params.url || params.source;
          const res = await videoDownload(url, params, { ...ctx, jobManager: plusKernel?.jobManager });
          return okEnvelope("Video", "video_download", res);
        } catch (e) {
          return errEnvelope("Video", "video_download", e?.message || String(e), e?.code || "EXECUTION_ERROR");
        }
      },
    },
    video_subtitles: {
      description: "Extrae subtítulos/transcripción limpia (VTT/SRT) de una URL vía yt-dlp.",
      handler: async (_engines, params = {}) => {
        try {
          const url = params.url || params.source;
          return okEnvelope("Video", "video_subtitles", await videoSubtitles(url, params));
        } catch (e) {
          return errEnvelope("Video", "video_subtitles", e?.message || String(e), e?.code || "EXECUTION_ERROR");
        }
      },
    },
    video_inspect: {
      description: "Inspecciona un archivo de video local delegando en video_inspector.",
      handler: async ({ hostEngine }, params = {}) => {
        try {
          const filePath = params.file_path || params.path || params.video_path;
          return await videoInspect(filePath, { hostEngine }, params);
        } catch (e) {
          return errEnvelope("Video", "video_inspect", e?.message || String(e), e?.code || "EXECUTION_ERROR");
        }
      },
    },
    voice_synthesize: {
      description: "Sintetiza voz TTS con timestamps exactos por palabra (sapi offline Windows, edge-tts opcional o mock), generando .wav, .srt, words[] y markers.",
      handler: async (_engines, params = {}, ctx = {}) => {
        try {
          const res = await synthesizeVoiceover(params, ctx);
          return okEnvelope("Video", "voice_synthesize", res);
        } catch (e) {
          return errEnvelope("Video", "voice_synthesize", e?.message || String(e));
        }
      },
    },
    pulse_to_camera: {
      description: "Convierte una traza de pulse_run (pasos con bbox y latencies_ms) en camera_keyframes, foley_events y callout_suggestions para dev-screencast-pro.",
      handler: async (_engines, params = {}) => {
        const res = buildCameraFromPulseTrace(params.trace || params, params.opts || params);
        return okEnvelope("Video", "pulse_to_camera", res);
      },
    },
    cache_stats: {
      description: "Devuelve estadísticas de uso del caché SHA-256 de video (voice, foley, render).",
      handler: async (_engines, params = {}) => {
        const cache = new VideoCache(params.cache_dir ? { cacheDir: params.cache_dir } : {});
        return okEnvelope("Video", "cache_stats", cache.stats());
      },
    },
    cache_clear: {
      description: "Limpia el caché SHA-256 de video (todo o un namespace específico: voice, foley, render).",
      handler: async (_engines, params = {}) => {
        return okEnvelope("Video", "cache_clear", clearVideoCache({ cacheDir: params.cache_dir, namespace: params.namespace }));
      },
    },
    quick_short: {
      description: "Crea un Short/TikTok vertical 9:16 completo ($0, sin marca de agua). Con escenas/título/estilo compila vía Video Director ('kinetic-short', soporta preview: true); con parámetros legados delega en TikTokPipeline.",
      handler: async ({ studioKernel }, params, ctx) => {
        const isEditorial = Boolean(params.timeline || Array.isArray(params.scenes) || params.style || (params.title && !params.clips && !params.dialogue));
        if (isEditorial) {
          const timeline = params.timeline
            ? { style: "kinetic-short", ...params.timeline }
            : {
                style: params.style || "kinetic-short",
                preview: params.preview ?? false,
                title: params.title,
                output_path: params.output_path,
                markers: params.markers,
                audio: params.audio,
                scenes: Array.isArray(params.scenes) && params.scenes.length > 0
                  ? params.scenes
                  : [{ type: "chapter_card", duration_sec: Number(params.duration_sec || 4), chapter_number: "01", title: params.title || "Short", subtitle: params.subtitle }],
              };
          const res = await directEditorialVideo(timeline, { signal: ctx?.signal, onLog: ctx?.onLog });
          return okEnvelope("Video", "quick_short", res);
        }
        return studioKernel.execute("StudioPipeline", { operation: "TikTokPipeline.build_tiktok_short", args: params }, ctx);
      },
    },
    quick_edit: {
      description: "Edición rápida de video: con escenas/estilo/timeline compila vía Video Director ('editorial-explainer'); con mode='concat'|'reframe_vertical'|'subtitles'|'mix_audio'|'color_grade'|'speed_ramp'|'zoom_pan' usa FFmpeg directo.",
      handler: async ({ studioKernel }, params, ctx) => {
        const isEditorial = Boolean(params.timeline || Array.isArray(params.scenes) || (params.style && !params.mode));
        if (isEditorial) {
          const timeline = params.timeline
            ? { style: "editorial-explainer", ...params.timeline }
            : {
                style: params.style || "editorial-explainer",
                preview: params.preview ?? false,
                title: params.title,
                output_path: params.output_path,
                markers: params.markers,
                audio: params.audio,
                scenes: params.scenes || [],
              };
          const res = await directEditorialVideo(timeline, { signal: ctx?.signal, onLog: ctx?.onLog });
          return okEnvelope("Video", "quick_edit", res);
        }
        const mode = String(params.mode || "concat").toLowerCase();
        const map = {
          concat: "VideoEditor.concat_clips",
          reframe_vertical: "VideoFX.reframe_vertical",
          subtitles: "VideoEditor.burn_subtitles",
          dynamic_subtitles: "VideoEditor.burn_dynamic_subtitles",
          mix_audio: "VideoEditor.mix_audio",
          color_grade: "VideoFX.color_grade",
          speed_ramp: "VideoFX.speed_ramp",
          zoom_pan: "VideoEditor.zoom_pan",
          finishing: "VideoFX.finishing",
        };
        const targetOp = map[mode];
        if (!targetOp) return errEnvelope("Video", "quick_edit", `Modo desconocido '${mode}'. Usa: ${Object.keys(map).join(", ")}`, "INVALID_ARGUMENT");
        const mega = targetOp.startsWith("VideoFX") || targetOp.startsWith("VideoEditor") ? "VideoEditor" : "StudioPipeline";
        return studioKernel.execute(mega, { operation: targetOp, args: params }, ctx);
      },
    },
    quick_inspect: {
      description: "Inspecciona un video (metadatos, QA de frames negros/audio, y contact sheet opcional).",
      handler: async ({ hostEngine, studioKernel }, params, ctx) => {
        const videoPath = params.video_path || params.path || params.input;
        if (!videoPath) return errEnvelope("Video", "quick_inspect", "Falta 'video_path' o 'path'.", "INVALID_ARGUMENT");
        const [qaRes, inspRes] = await Promise.all([
          studioKernel.execute("VideoEditor", { operation: "VideoFX.qa_video", args: { video_path: videoPath, ...params } }, ctx),
          hostEngine.execute("Creative", { operation: "video_inspector", args: { video_path: videoPath, ...params } }),
        ]);
        return okEnvelope("Video", "quick_inspect", {
          qa: qaRes,
          inspector: inspRes.ok ? inspRes.data : inspRes.error,
        });
      },
    },
  },

  Web: {
    ...CDP_ACTIONS,
    test_connection: {
      description: "Prueba rápida de conectividad TCP o HTTP/HTTPS (url o host+port) devolviendo latencia en ms y estado.",
      handler: async (_engines, params) => {
        const started = Date.now();
        if (params.url) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), Math.min(Number(params.timeout_ms || 5000), 30_000));
          timer.unref?.();
          try {
            const res = await fetch(params.url, { method: params.method || "HEAD", signal: ctrl.signal });
            return okEnvelope("Web", "test_connection", {
              type: "http",
              url: params.url,
              reachable: true,
              status: res.status,
              ok: res.ok,
              latency_ms: Date.now() - started,
            });
          } catch (err) {
            return okEnvelope("Web", "test_connection", {
              type: "http",
              url: params.url,
              reachable: false,
              error: err?.message || String(err),
              latency_ms: Date.now() - started,
            });
          } finally {
            clearTimeout(timer);
          }
        }
        const host = params.host || "127.0.0.1";
        const port = Number(params.port);
        if (!Number.isFinite(port) || port < 1 || port > 65535) {
          return errEnvelope("Web", "test_connection", "Proporciona 'url' o 'host' + 'port' válidos.", "INVALID_ARGUMENT");
        }
        const timeoutMs = Math.min(Number(params.timeout_ms || 3000), 30_000);
        return new Promise((resolve) => {
          const sock = new net.Socket();
          let done = false;
          const finish = (reachable, error = null) => {
            if (done) return;
            done = true;
            sock.destroy();
            resolve(okEnvelope("Web", "test_connection", { type: "tcp", host, port, reachable, error, latency_ms: Date.now() - started }));
          };
          sock.setTimeout(timeoutMs);
          sock.once("connect", () => finish(true));
          sock.once("timeout", () => finish(false, "TIMEOUT"));
          sock.once("error", (e) => finish(false, e.code || e.message));
          sock.connect(port, host);
        });
      },
    },
  },
};
