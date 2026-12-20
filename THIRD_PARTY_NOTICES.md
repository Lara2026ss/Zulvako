# Third-Party Notices & Asset Provenance (v10.0.0)

## Pulse X Visual Renderer (`services/pulse-x-service/Overlay/`)
- **v10.0.0 Vector Engine (First-Party, MIT):** `Hud3DIconRenderer.cs` and `HudPillRenderer.cs` render the 4-point Gemini sparkle and all 15 task-family 3D-shaded vector icons procedurally in C# GDI+ (zero third-party image dependencies).
- **Backwards-Compatible Blender 5.3.1 3D Assets (First-Party, MIT):** `services/pulse-x-service/Assets/icons3d/*.png` (16 HD `256x256` RGBA heroes + 16 12-frame `1728x144` RGBA strips) generated procedurally via `services/pulse-x-service/Assets/3d-icons/build_3d_icons.py` using `studio/scripts/blender_pro/`.

## Pulse X Audio Assets (`services/pulse-x-service/Assets/sounds/`)
- **Inventory:** 57 `.wav` SFX/loops + `generate_jelly_sfx.mjs` + `manifest.json` (~1.12 MB).
- **First-Party Synthesized SFX (MIT):** `sfx_{audio,blender_3d,roblox,search,security,settings,video}.wav` and `generate_jelly_sfx.mjs` procedural effects synthesized via FFmpeg `aevalsrc` / Node DSP (22050 Hz, 16-bit mono, zero clipping).
- **Curated Local Effects:** Remaining local `.wav` assets are bundled for personal desktop HUD feedback; review external redistribution terms before republishing binary packs independently.
