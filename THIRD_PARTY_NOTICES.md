# Third-Party Notices & Asset Provenance

## Pulse X Audio Assets (`services/pulse-x-service/Assets/sounds/`)
- **Inventory:** 57 `.wav` SFX/loops + `generate_jelly_sfx.mjs` + `manifest.json`.
- **Total size:** ~1.12 MB.
- **Provenance / License Status:** Procedurally synthesized via `generate_jelly_sfx.mjs` / FFmpeg `aevalsrc` (zero clipping, 22050 Hz 16-bit mono) and curated sound effects for the Zalvryx Pulse X 3D HUD.
- **Action required before public `v10.0.0` release:** Audit provenance and redistribution license of any externally sourced `.wav` effect (keep procedurally synthesized assets or replace with CC0/MIT-licensed equivalents with attribution).

## v9.9.1 – v9.9.3 First-Party Synthesized Assets (MIT)
- `services/pulse-x-service/Assets/icons3d/*.png` (16 HD `256x256` RGBA hero icons, ~649 KB) and `*_strip.png` (16 12-frame `1728x144` RGBA animated 3D turntable strips, ~2.53 MB; total ~3.17 MB): Procedurally sculpted and rendered in Blender 5.3.1 via `services/pulse-x-service/Assets/3d-icons/build_3d_icons.py` using `studio/scripts/blender_pro/`.
- `services/pulse-x-service/Assets/sounds/sfx_{audio,blender_3d,roblox,search,security,settings,video}.wav` (7 WAVs): Procedurally synthesized with FFmpeg `aevalsrc` (22050 Hz, 16-bit mono, zero external samples).
