---
name: video-director-studio
description: "Editorial video production with Remotion 4 / Video Director (video.direct, TimelineProjectV7, Auto-Foley -14 LUFS) and safe media inspection/downloading via yt-dlp (video.info, video.subtitles, video.download). Use when: creating MP4 explainers, shorts, motion graphics, voiceovers, or downloading/analyzing web videos. Do NOT use when: modeling 3D assets (use blender-hd-mastery) or automating browser tabs (use browser-cdp-automation)."
---

# Video Director Studio

## Stage 1: Trigger, Scope & Safety Contract

Use this skill for programmatic editorial videos via Sakiro `video.*` (Remotion 4 + FFmpeg) and shell-free web video/subtitle downloads via `yt-dlp`.

- Never pass raw shell flags to `yt-dlp`; rely on `media-downloader.mjs` URL and whitelist validation.

## Stage 2: Fast Media & Editorial Workflow

1. **Web media (`yt-dlp`):**
   - `await video.info(url)` to inspect metadata and formats.
   - `await video.subtitles(url, { lang: "es" })` to pull transcripts.
   - `await video.download(url, { format: "720p", background: true })` (returns `job_id` for `jobs.status`). Use `cookies_from_browser` only when explicitly requested.
2. **Editorial video (`video.direct`):**
   - Pass 1 (preview): `preview: true` (720p24 + contact sheet) and visually inspect output before full render.
   - Pass 2 (final): `preview: false` for 1080p60 with `auto_foley: true` and `target_lufs: -14`.
   - Supported styles: `editorial-explainer`, `kinetic-short`, `dev-screencast-pro`, `documentary-clean`, `product-showcase`.
   - Optional voiceover: `await video.voice({ text, provider: "auto" | "sapi" | "edge-tts", marker_words })`.
3. **Inspection & camera choreography:** use `video.inspect(filePath)` or `pulseToCamera(trace)` for UI screencast zooms.

## Stage 3: Guardrails & Verification

- Clean up stale temporary render directories safely via `files.removeTempDir` or `Guide.doctor({ fix: true })`.
- Confirm every rendered MP4 exists and has non-zero size before delivering.

## Autoactualización de Skill

Al completar tareas relevantes en este dominio, actualiza este skill en estilo **ADD-first** (agrega hechos verificados, estilos/flags nuevos y la fecha `YYYY-MM-DD`; evita borrar reglas activas sin reemplazo confirmado).
