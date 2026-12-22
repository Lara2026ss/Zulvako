# Third-Party Notices & Asset Provenance (v1.1.0)

## Official Brand Assets (`assets/branding/`)
- **Generated Sakura Brand Kit (First-Party, Saniko):** `assets/branding/generated/zulvako-logo-z-dark.png` (`1024×1024`), `zulvako-logo-z-light.png` (`1024×1024`), and `saniko-zulvako-banner.png` (`1344×756`) created for the Saniko / Zulvako Japanese minimalist Sakura identity.
- **Vector Marks & Theme Tokens (First-Party, MIT):** `sakura-theme.json`, `saniko-mark.svg`, `zulvako-logo-dark.svg`, `zulvako-logo-light.svg`, `zulvako-banner-dark.svg`, and `zulvako-banner-light.svg`.

## Pulse X Visual Renderer (`services/pulse-x-service/Overlay/`)
- **First-Party Vector Engine (MIT):** `Hud3DIconRenderer.cs` and `HudPillRenderer.cs` render the 4-point sparkle and all 15 task-family 3D-shaded vector icons procedurally in C# GDI+ (zero third-party image dependencies).
- **Procedural 3D Icon Assets (First-Party, MIT):** `services/pulse-x-service/Assets/icons3d/*.png` (16 HD `256×256` RGBA heroes + 16 12-frame `1728×144` RGBA strips) generated procedurally via `services/pulse-x-service/Assets/3d-icons/build_3d_icons.py` using `studio/scripts/blender_pro/`.

## Pulse X Audio Assets (`services/pulse-x-service/Assets/sounds/`)
- **Inventory:** 57 `.wav` SFX/loops + `generate_jelly_sfx.mjs` + `manifest.json` (~1.12 MB).
- **First-Party Synthesized SFX (MIT):** `sfx_{audio,blender_3d,roblox,search,security,settings,video}.wav` and `generate_jelly_sfx.mjs` procedural effects synthesized via FFmpeg `aevalsrc` / Node DSP (22050 Hz, 16-bit mono, zero clipping).
- **Curated Local Effects:** Remaining local `.wav` assets are bundled for personal desktop HUD feedback; review external redistribution terms before republishing binary packs independently.
