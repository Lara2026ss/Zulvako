# Third-Party Notices & Asset Provenance

## Pulse X Audio Assets (`services/pulse-x-service/Assets/sounds/`)
- **Inventory:** 52 files total (50 `.wav` SFX/loops, `generate_jelly_sfx.mjs`, `manifest.json`).
- **Total size:** ~1.00 MB.
- **Provenance / License Status:** Generated/edited locally via `generate_jelly_sfx.mjs` and curated sound effects for the Zalvryx Pulse X 3D HUD.
- **Action required before public `v10.0.0` release:** Audit provenance and redistribution license of any externally sourced `.wav` effect (keep procedurally synthesized assets or replace with CC0/MIT-licensed equivalents with attribution).


## v9.9.1 Synthesized Assets (First-Party, MIT)
- `services/pulse-x-service/Assets/icons3d/*.png` (15 icons, 103.5 KB): Procedurally modeled and rendered in Blender 5.3.1 via `services/pulse-x-service/Assets/3d-icons/build_3d_icons.py` reusing `studio/scripts/blender_pro/`.
- `services/pulse-x-service/Assets/sounds/sfx_{audio,blender_3d,roblox,search,security,settings,video}.wav` (7 WAVs): Procedurally synthesized with FFmpeg `aevalsrc` (22050 Hz, 16-bit mono, zero external samples).
