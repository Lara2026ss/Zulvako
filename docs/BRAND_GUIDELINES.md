# Sakiro & ShunX — Brand Guidelines

**Organization:** Saniko  
**Platform / MCP Server:** Sakiro (v2.0.0)  
**Desktop HUD Companion:** ShunX (`SakiroShunX.exe`, 75 FPS compact HUD)  
**Design Direction:** Minimalist Corporate Technical — **Obsidian / Pure White / Sky Accent**

---

## 1. Visual Philosophy

Sakiro's visual identity reflects calm, engineered precision: a clean, symmetric geometric mark, generous negative space, crisp structural borders, and a disciplined high-contrast palette anchored on deep **Obsidian** (`#0B0D12`), **Pure White** (`#F8FAFC`), and a restrained **Sky Blue** technical accent (`#38BDF8`).

### Zero-Metro Corporate Identity

- **DO:** Use the interwoven geometric loop emblem in pure white on `#0B0D12` (dark) or obsidian `#0B0D12` on `#F8FAFC` (light).
- **DO:** Favor sharp, balanced spacing, `1px` structural borders, subtle surface elevation, and monospace typography for telemetry, ports, tokens, and versions.
- **DO:** Keep motion crisp and purposeful inside the ShunX 75 FPS compact HUD, respecting `prefers-reduced-motion` on web surfaces.
- **DON'T:** Never use Windows Metro/tile block layouts, neon cyberpunk glows, heavy drop shadows, space/galaxy backgrounds, or decorative clutter.
- **DON'T:** Never distort the emblem's 1:1 aspect ratio, invert the stroke geometry arbitrarily, or add busy gradients behind status icons.

---

## 2. Official Color Palette

### Dark Obsidian Theme (Default)

| Token | Hex | Usage |
|---|---|---|
| `bgPrimary` | `#0B0D12` | Primary obsidian canvas background |
| `bgSurface` | `#12161F` | Cards, panels, control surfaces |
| `bgElevated` | `#1A202C` | Inputs, secondary buttons, hover states |
| `border` | `#242C3D` | Crisp `1px` structural dividers |
| `accent` | `#38BDF8` | Primary Sakiro accent, active focus, primary actions |
| `accentHover` | `#0EA5E9` | Interactive hover state |
| `textPrimary` | `#F8FAFC` | Primary copy & headings |
| `textSecondary` | `#94A3B8` | Metadata, labels, captions |
| `success` | `#10B981` | Active / connected / healthy states |
| `warning` | `#F59E0B` | Pending / degraded states |
| `danger` | `#EF4444` | Paused / revoked / kill-switch states |

### Light Paper Theme

| Token | Hex | Usage |
|---|---|---|
| `bgPrimary` | `#F8FAFC` | Primary pure white canvas |
| `bgSurface` | `#FFFFFF` | Cards and elevated containers |
| `border` | `#E2E8F0` | Subtle hairline dividers |
| `textPrimary` | `#0B0D12` | Obsidian primary text |
| `textSecondary` | `#475569` | Secondary captions & labels |
| `accent` | `#0284C7` | Accessible sky blue accent on light surfaces |

---

## 3. Official Brand Assets

All raster and icon assets are stored under `assets/branding/`, with the Windows application icon mirrored for the ShunX desktop service:

| Asset | Dimensions / Format | Purpose |
|---|---|---|
| `assets/branding/sakiro-logo-dark.png` | `512×512` PNG | Primary dark-mode emblem (`#F8FAFC` mark on `#0B0D12`) |
| `assets/branding/sakiro-logo-light.png` | `512×512` PNG | Light-mode & print emblem (`#0B0D12` mark on `#F8FAFC`) |
| `assets/branding/sakiro-icon-128.png` | `128×128` PNG | App badges, dashboard headers, and documentation cards |
| `assets/branding/sakiro-icon-32.png` | `32×32` PNG | Favicons and compact UI marks |
| `assets/branding/sakiro.ico` | Multi-size ICO (`16`, `32`, `48`, `64`, `128`, `256`) | Master Windows executable & shortcut icon |
| `services/shunx-service/Assets/sakiro.ico` | Multi-size ICO (`16`, `32`, `48`, `64`, `128`, `256`) | Embedded `<ApplicationIcon>` and tray icon for `SakiroShunX.exe` |

### Minimum Sizing & Clearspace

- **Clearspace:** Keep at least `20%` of the emblem width clear on all four sides.
- **Minimum digital size:** `16×16 px` for tray/taskbar icons, `32×32 px` for navbar/dashboard headers.

---

## 4. Product Naming & UI Copy

- **Sakiro:** Main MCP platform and remote control plane (`Sakiro Remote v2.0.0`).
- **Saniko:** Organization / publisher name.
- **ShunX:** Lightweight native HUD companion (`SakiroShunX.exe`, target `75 FPS` compact overlay).
- **Tray Status Strings:**
  - Active: `Sakiro Remote: ACTIVO`
  - Paused: `Sakiro Remote: PAUSADO`
  - HUD Menu: `ShunX HUD`
