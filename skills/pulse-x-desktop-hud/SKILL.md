---
name: pulse-x-desktop-hud
description: "Windows desktop automation with Pulse X (desktop.*, pulse(), OCR, SoM @N, typeInstant, pastePrompt) and maintenance of the 3D Gemini Agent HUD (Overlay/ + Assets/icons3d/). Use when: inspecting screens, clicking/typing in Windows apps or games, pasting prompts into apps, or updating Pulse X HUD/audio. Do NOT use when: automating Chrome/Edge DOM (use browser-cdp-automation) or editing source files (use zalvryx-agent-ops)."
---

# Pulse X Desktop & 3D HUD

## Trigger & Scope

Use this skill for background/foreground Windows automation via Pulse X and for maintaining the Win32 layered 3D HUD (`SkydiveHudWindow.cs`, `Hud3DIconRenderer.cs`, `HudPillRenderer.cs`, `HudLayoutEngine.cs`, `HudAssets.cs`, `HudAudioMixer.cs`).

## Fast Workflow

1. Desktop perception:
   - `await desktop.windows()` to list active windows.
   - `await desktop.captureScreen({ format: "jpeg", max_width: 960 })` (delivers `_mcp_images`).
   - `await desktop.ocr({ preset: "default" | "pixel_hud" | "minecraft_f3" })` for structured `lines` and `boxes` with `space: "screen"` coordinates.
   - `await desktop.mouse.pos()` returns `space: "screen"`, `space_rect`, and normalized `nx/ny`.
2. Actions:
   - Burst automation: `await pulse([{ verb: "attach", window_title: "..." }, { verb: "click_text", text: "..." }, { verb: "read" }])`.
   - Long prompt pasting: `await desktop.pastePrompt({ window: "Antigravity", text: "...", submit: false, restore_clipboard: true })`. Never rely on character-by-character typing for Unicode prompts.
   - Game input: `desktop.game.{click,place,mine,press,holdKey,hudRead,scanGrid,scan360,turnDeg,turnTo}`.
3. 3D HUD architecture (`services/pulse-x-service/`):
   - 15 Blender 5.3.1 3D RGBA icons in `Assets/icons3d/` (`103.5 KB` total, regenerated via `Assets/3d-icons/build_3d_icons.py`).
   - Real-time beveled 4-point 3D Gemini star with Yaw/Pitch rotation and inverse Y-axis 3D morphs.
   - 57 embedded WAV sounds in `Assets/sounds/` (polyphonic 8-voice `HudAudioMixer.cs` with soft-knee limiting).

## Guardrails & Verification

- Keep `WS_EX_LAYERED`, `WS_EX_TOPMOST`, `WS_EX_NOACTIVATE`, `WDA_EXCLUDEFROMCAPTURE`, `Esc` kill-switch, and `0%` CPU when hidden.
- Do not add WPF or WebView2 (RAM cap).
- Keep `SkydiveHudWindow.cs` under 700 lines; place rendering/layout/audio logic in dedicated `Overlay/` classes.
- Never force-click through lost focus in `pastePrompt`; report `FOCUS_FAILED` or `unverified` honestly.
