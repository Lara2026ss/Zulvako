---
name: pulse-x-desktop-hud
description: "Windows semantic perception (desktop.understand UIA+OCR fusion, @1..@N refs, OCR boxes), fast desktop/game automation (desktop.*, pulse(), typeInstant, pastePrompt), and 3D Gemini Agent HUD control (5-way user toggle, 16 Blender 3D animated strips, 57 WAV sounds). Use when: inspecting or controlling Windows apps/games, toggling Pulse X HUD/sound, or maintaining services/pulse-x-service/. Do NOT use when: automating Chrome/Edge DOM (use browser-cdp-automation) or editing source files (use zulvako-agent-ops)."
---

# Pulse X Desktop & 3D HUD (v9.9.3)

## Trigger & Scope

Use this skill for all Windows desktop perception, background/foreground UI automation, game input, and maintenance of the Win32 layered 3D HUD (`services/pulse-x-service/`).

## Semantic Perception (Zero-Pixel Remote Ready)

When working from Gemini App (where remote tool image blocks may not render) or when you need exact clickable coordinates fast, call `desktop.understand()` first:

```js
// Single call: fuses live Windows UIA + in-memory Windows OCR + spatial zones + @1..@N refs
const view = await desktop.understand({ max_elements: 60 });
// Returns: window, cursor, fusion stats, zones (titlebar/menu/toolbar/sidebar/content/dialog/statusbar/taskbar),
// clickable elements with @ref, role, states, x/y/nx/ny, and compact readable_outline.
await desktop.click({ target: "@3" }); // clicks registered @ref directly
```

Additional perception tools:
- `await desktop.windows()` to list active windows with handles, rects, and process names.
- `await desktop.captureScreen({ format: "jpeg", max_width: 960 })` to return `_mcp_images` JPEG + `space_rect`.
- `await desktop.ocr({ preset: "default" | "pixel_hud" | "minecraft_f3" })` for structured `lines` and `boxes` (`space: "screen"`).
- `await desktop.mouse.pos()` for exact cursor coordinates (`space: "screen"`, `space_rect`, `nx/ny`).

## Fast Action & Burst Pipelines

- **Burst pipeline:** `await pulse([{ verb: "attach", window_title: "..." }, { verb: "click_text", text: "..." }, { verb: "read" }])` (supports `@N` refs and accent-insensitive fuzzy matching).
- **Unicode prompt pasting:** `await desktop.pastePrompt({ window: "Antigravity", text: "...", submit: false, restore_clipboard: true })`. Never type long Unicode prompts character-by-character.
- **Game input & live capture (LWJGL/DirectX/RawInput):**
  - `desktop.game.observe({ window_title: "Minecraft", frames: 1, hud: true })` (auto-starts `desktop.live`, returns `_mcp_images` + `scene_map` + F3 HUD state).
  - `desktop.game.actAndObserve(steps, { window_title: "Minecraft" })` (executes `desktop.game.sequence(steps)` + waits + returns `observe()` in 1 MCP call).
  - `desktop.watch({ frames: 4, interval_ms: 180, live: true, only_changed: true })` (fast in-memory multi-frame burst).
  - `desktop.game.{click,place,mine,press,holdKey,hudRead,scanGrid,scan360,turnDeg,turnTo}`.

## 5-Way User Toggle for Pulse X HUD & Audio

Users have full persistent control stored in `%LOCALAPPDATA%\ZulvakoHost\pulse-config.json` (overridable via `ZULVAKO_PULSE_CONFIG_PATH`):
1. **CLI:** `zulvako pulse on|off|toggle`, `pulse hud on|off`, `pulse sound on|off`, `pulse status --json`.
2. **System Tray:** `Pulse X HUD ON/OFF`, `Sonido HUD ON/OFF`, `Auto-Start ON/OFF`.
3. **Local Dashboard (`/ui`):** `POST /admin/pulse/toggle` (protected by `403` tunnel guard + CSRF token).
4. **Global Hotkey:** `Ctrl+Alt+Shift+P` (registered via Win32 `RegisterHotKey` in `SkydiveHudWindow.Config.cs`).
5. **MCP (`execute`):** `await desktop.hud({ action: "status" | "on" | "off" | "toggle" | "sound_on" | "sound_off" })`.

## 3D HUD Architecture (`services/pulse-x-service/`)

- **16 Blender 5.3.1 3D RGBA icons** (`256x256` heroes) + **16 12-frame animated 3D turntable strips** (`1728x144` RGBA) in `Assets/icons3d/`, built via `Assets/3d-icons/build_3d_icons.py`.
- **60 FPS spring physics:** damped harmonic oscillator (`SkydiveHudWindow.cs` + `Hud3DIconRenderer.cs`) with fractional strip cross-blending and smooth Y-axis morphs.
- **57 embedded WAV sounds** in `Assets/sounds/` mixed by 8-voice `HudAudioMixer.cs` with 40ms mute fade-out.
- **Multi-source awareness:** distinguishes `gemini_app` (blue/purple Gemini star, thoughts drawer) vs `antigravity` (Antigravity 3D icon, steps drawer).

## Guardrails & Verification

- Keep `WS_EX_LAYERED`, `WS_EX_TOPMOST`, `WS_EX_NOACTIVATE`, `WDA_EXCLUDEFROMCAPTURE`, `Esc` kill-switch, and `0%` CPU when hidden/disabled.
- Never add WPF or WebView2 to `ZulvakoPulseX.csproj`.
- Keep `SkydiveHudWindow.cs` under 700 lines; place config/rendering/layout/audio logic in dedicated `Overlay/` classes.
- Never force-click through lost focus in `pastePrompt`; report `FOCUS_FAILED` or `unverified` honestly.
