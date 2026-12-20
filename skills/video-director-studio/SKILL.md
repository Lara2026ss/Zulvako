---
name: video-director-studio
description: "Editorial video production with Remotion 4 / Video Director (video.direct, TimelineProjectV7, Auto-Foley -14 LUFS) and media downloading/inspection via yt-dlp (video.info, video.subtitles, video.download). Use when: creating MP4 explainers, shorts, motion graphics, voiceovers, or downloading/analyzing web videos. Do NOT use when: modeling 3D assets (use blender-hd-mastery) or automating browser tabs (use browser-cdp-automation)."
---

# Video Director Studio

## Trigger & Scope

Use this skill for programmatic editorial videos via `video.*` (Remotion 4 + FFmpeg) and safe web video/subtitle downloads via `yt-dlp`.

## Fast Workflow

1. **Web media (`yt-dlp`, shell-free):**
   - `await video.info(url)` to inspect metadata and formats.
   - `await video.subtitles(url, { lang: "es" })` to pull transcripts.
   - `await video.download(url, { format: "720p", background: true })` (returns `job_id` for `jobs.status`). Use `cookies_from_browser` only when explicitly requested.
2. **Editorial video (`video.direct`):**
   - First pass: set `preview: true` (720p24 + contact sheet) and visually inspect output before full render.
   - Final pass: set `preview: false` for 1080p60 with `auto_foley: true` and `target_lufs: -14`.
   - Supported styles: `editorial-explainer`, `kinetic-short`, `dev-screencast-pro`, `documentary-clean`, `product-showcase`.
   - Optional voiceover: `await video.voice({ text, provider: "auto" | "sapi" | "edge-tts", marker_words })`.
3. **Inspection & vector overlays:** use `video.inspect(filePath)` or `pulseToCamera(trace)` for UI screencast zoom choreography.

## Guardrails & Verification

- Never pass raw shell flags to `yt-dlp`; rely on `media-downloader.mjs` URL and whitelist validation.
- Clean up stale temporary render directories safely via `files.removeTempDir` or `Guide.doctor({ fix: true })`.
- Always confirm final output exists and has non-zero size before delivering.
