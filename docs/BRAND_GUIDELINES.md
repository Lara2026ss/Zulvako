# Saniko & Zulvako — Brand Guidelines

**Organization:** Saniko  
**Flagship MCP Server:** Zulvako  
**Design Direction:** Japanese Minimalist Technical (**Sakura / Sumi / Washi**)

---

## 1. Visual Philosophy

Saniko's visual identity pairs the precision of modern developer-tool engineering with Japanese graphic restraint: crisp architectural geometry, generous negative space, and a disciplined **Sakura** color system anchored on dark **Sumi** ink and light **Washi** paper.

### Strict Do's & Don'ts

- **DO:** Combine the geometric letter **`Z`** (Zulvako) with subtle, minimal sakura petals (`3–4` clean petals max).
- **DO:** Maintain high WCAG AAA text contrast (`15.8:1` in Dark Sumi, `14.2:1` in Light Washi).
- **DO:** Use crisp `1px` structural borders, monospace technical typography for metrics/code, and calm motion respecting `prefers-reduced-motion`.
- **DON'T:** Never use cosmic, space, galaxy, starfield, sci-fi HUD clutter, or generic cyberpunk neon gradients.
- **DON'T:** Never distort logo aspect ratios, add drop-shadow halos behind icons, or place low-contrast sakura pink text directly on white backgrounds without darkening to `#E06D88` / `#B92D53`.

---

## 2. Official Color Tokens (`assets/branding/sakura-theme.json`)

### Dark Sumi Theme (Default)

| Token | Hex | Usage |
|---|---|---|
| `bgPrimary` | `#16131A` | Primary Sumi canvas background |
| `bgSurface` | `#201B26` | Cards, panels, code blocks |
| `bgElevated` | `#2A2333` | Modals, elevated controls, hover surfaces |
| `border` | `#3B3147` | Subtle `1px` architectural dividers |
| `sakuraPrimary` | `#F7A8B8` | Primary brand accent & active highlights |
| `sakuraHover` | `#F48FB1` | Interactive hover accent |
| `petalSoft` | `#FFD1DC` | Soft petal tint & subtle badges |
| `accentTsubaki` | `#D8436A` | High-emphasis CTA & Tsubaki crimson accent |
| `textPrimary` | `#FDF6F8` | Primary copy (**15.8:1** contrast on `#16131A`) |
| `textSecondary` | `#CBBBC2` | Secondary captions & technical metadata |
| `success` / `warning` / `danger` | `#7EE0B8` / `#F7C873` / `#F06277` | Semantic status indicators |

### Light Washi Theme

| Token | Hex | Usage |
|---|---|---|
| `bgPrimary` | `#FFF7F9` | Primary Washi paper canvas |
| `bgSurface` | `#FFEBF0` | Soft tinted cards & surfaces |
| `bgElevated` | `#FFFFFF` | Crisp elevated cards & inputs |
| `border` | `#F3D1DA` | Subtle sakura hairline dividers |
| `sakuraPrimary` | `#E06D88` | Accessible brand accent on light backgrounds |
| `sakuraHover` | `#D8436A` | Interactive hover state |
| `petalSoft` | `#FFD1DC` | Soft decorative tint |
| `accentTsubaki` | `#B92D53` | High-contrast crimson CTA |
| `textPrimary` | `#231920` | Sumi ink primary text (**14.2:1** contrast on `#FFF7F9`) |
| `textSecondary` | `#614C56` | Secondary labels & descriptions |
| `success` / `warning` / `danger` | `#1F7A5A` / `#9A6700` / `#B92D53` | Semantic status indicators |

---

## 3. Official Generated Brand Assets

All three official PNG assets are stored in `assets/branding/generated/` (and mirrored as PNG + WebP + `favicon.png` in `saniko-web`):

| Asset | Dimensions | Purpose |
|---|---|---|
| `assets/branding/generated/zulvako-logo-z-dark.png` | `1024×1024` (1:1) | Primary dark-mode app icon, GitHub avatar, favicon source (Sumi `#16131A` + Sakura/Tsubaki geometric `Z` + 3 petals) |
| `assets/branding/generated/zulvako-logo-z-light.png` | `1024×1024` (1:1) | Light-mode / print emblem (Washi `#FFF7F9` + Sumi ink `Z` inside a modern *hanko*-inspired frame + 3 petals) |
| `assets/branding/generated/saniko-zulvako-banner.png` | `1344×756` (16:9) | GitHub README hero, OpenGraph social preview, and Saniko web hero backdrop (Sumi `#16131A` + subtle grid + left-aligned `Z` with negative space for typography) |

Complementary vector SVGs (`saniko-mark.svg`, `zulvako-logo-dark.svg`, `zulvako-logo-light.svg`, `zulvako-banner-dark.svg`, `zulvako-banner-light.svg`) remain available in `assets/branding/` for lightweight inline UI rendering.

### Minimum Sizing & Clearspace

- **Clearspace:** Maintain at least `20%` of the mark's width as unobstructed padding on all sides.
- **Minimum digital size:** `24×24 px` for favicons and `32×32 px` for navbar icons (the geometric `Z` silhouette remains legible down to `16×16 px`).
