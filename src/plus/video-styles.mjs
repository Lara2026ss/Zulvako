/**
 * ZULVAKO v7.0 — MULTI-STYLE EDITORIAL VIDEO PRESETS
 * 5 genuinely distinct visual, motion, pacing, and audio craft profiles.
 */

export const VIDEO_STYLES = {
  "sakura": {
    id: "sakura",
    label: "Saniko Sakura (Japanese Minimalist Pink)",
    resolution: { width: 1920, height: 1080, fps: 60 },
    palette: {
      bg: "#16131A",
      bgSecondary: "#201B26",
      surface: "#FFF7F9",
      surfaceDark: "#201B26",
      surfaceText: "#231920",
      text: "#FDF6F8",
      muted: "#CBBBC2",
      accent: "#F7A8B8",
      accentContrast: "#16131A",
      border: "#3B3147",
      gridColor: "rgba(247, 168, 184, 0.08)",
    },
    typography: {
      heading: "'Segoe UI', 'Yu Gothic UI', Inter, system-ui, sans-serif",
      serifItalic: "Georgia, 'Times New Roman', serif",
      mono: "'Cascadia Code', Consolas, monospace",
    },
    spring: { damping: 20, stiffness: 155, mass: 0.85 },
    pacing: { idealCutSec: 3.4, transition: "fade", overlapSec: 0.5 },
    texture: "sakura_petals",
    audio: { musicMood: "lofi_editorial", targetLufs: -14, musicVolume: 0.18, autoFoley: true },
  },
  "editorial-explainer": {
    id: "editorial-explainer",
    label: "Editorial Explainer (Lama Dev Standard)",
    resolution: { width: 1920, height: 1080, fps: 60 },
    palette: {
      bg: "#0B132B",
      bgSecondary: "#111C33",
      surface: "#F8FAFC",
      surfaceDark: "#152238",
      surfaceText: "#0F172A",
      text: "#F8FAFC",
      muted: "#94A3B8",
      accent: "#FACC15",
      accentContrast: "#0B132B",
      border: "#1E293B",
      gridColor: "rgba(148, 163, 184, 0.08)",
    },
    typography: {
      heading: "'Segoe UI', Inter, system-ui, sans-serif",
      serifItalic: "Georgia, 'Times New Roman', serif",
      mono: "'Cascadia Code', Consolas, monospace",
    },
    spring: { damping: 18, stiffness: 180, mass: 0.75 },
    pacing: { idealCutSec: 3.2, transition: "j_cut", overlapSec: 0.45 },
    texture: "dot_grid",
    audio: { musicMood: "corporate_tech", targetLufs: -14, musicVolume: 0.20, autoFoley: true },
  },

  "kinetic-short": {
    id: "kinetic-short",
    label: "Kinetic Short (9:16 High-Retention)",
    resolution: { width: 1080, height: 1920, fps: 60 },
    palette: {
      bg: "#09090B",
      bgSecondary: "#18181B",
      surface: "#18181B",
      surfaceDark: "#09090B",
      surfaceText: "#FFFFFF",
      text: "#FFFFFF",
      muted: "#A1A1AA",
      accent: "#22D3EE",
      accentContrast: "#09090B",
      border: "#27272A",
      gridColor: "rgba(34, 211, 238, 0.07)",
    },
    typography: {
      heading: "'Segoe UI', Impact, system-ui, sans-serif",
      serifItalic: "Georgia, serif",
      mono: "Consolas, monospace",
    },
    spring: { damping: 14, stiffness: 240, mass: 0.6 },
    pacing: { idealCutSec: 2.2, transition: "cut", overlapSec: 0.25 },
    texture: "scan_lines",
    audio: { musicMood: "upbeat_saas", targetLufs: -14, musicVolume: 0.24, autoFoley: true },
  },

  "dev-screencast-pro": {
    id: "dev-screencast-pro",
    label: "Dev Screencast Pro (Terminal + Cursor Zoom)",
    resolution: { width: 1920, height: 1080, fps: 60 },
    palette: {
      bg: "#0D1117",
      bgSecondary: "#161B22",
      surface: "#161B22",
      surfaceDark: "#0D1117",
      surfaceText: "#E6EDF3",
      text: "#E6EDF3",
      muted: "#8B949E",
      accent: "#38BDF8",
      accentContrast: "#0D1117",
      border: "#30363D",
      gridColor: "rgba(56, 189, 248, 0.06)",
    },
    typography: {
      heading: "'Segoe UI', Inter, sans-serif",
      serifItalic: "Georgia, serif",
      mono: "'Cascadia Code', Consolas, monospace",
    },
    spring: { damping: 20, stiffness: 160, mass: 0.85 },
    pacing: { idealCutSec: 4.0, transition: "l_cut", overlapSec: 0.50 },
    texture: "code_grid",
    audio: { musicMood: "lofi_editorial", targetLufs: -14, musicVolume: 0.16, autoFoley: true },
  },

  "documentary-clean": {
    id: "documentary-clean",
    label: "Documentary Clean (Warm Editorial Paper)",
    resolution: { width: 1920, height: 1080, fps: 60 },
    palette: {
      bg: "#FAF7F2",
      bgSecondary: "#F1EAE0",
      surface: "#FFFFFF",
      surfaceDark: "#18181B",
      surfaceText: "#18181B",
      text: "#18181B",
      muted: "#57534E",
      accent: "#C2410C",
      accentContrast: "#FAF7F2",
      border: "#E2D9C8",
      gridColor: "rgba(24, 24, 27, 0.05)",
    },
    typography: {
      heading: "Georgia, 'Times New Roman', serif",
      serifItalic: "Georgia, serif",
      mono: "Consolas, monospace",
    },
    spring: { damping: 24, stiffness: 120, mass: 1.0 },
    pacing: { idealCutSec: 5.0, transition: "fade", overlapSec: 0.65 },
    texture: "paper_grain",
    audio: { musicMood: "cinematic_epic", targetLufs: -14, musicVolume: 0.18, autoFoley: false },
  },

  "product-showcase": {
    id: "product-showcase",
    label: "Product Showcase (High-Contrast + 3D Glass)",
    resolution: { width: 1920, height: 1080, fps: 60 },
    palette: {
      bg: "#07090F",
      bgSecondary: "#111827",
      surface: "rgba(255, 255, 255, 0.08)",
      surfaceDark: "#0F172A",
      surfaceText: "#FFFFFF",
      text: "#FFFFFF",
      muted: "#9CA3AF",
      accent: "#FF4D1C",
      accentContrast: "#FFFFFF",
      border: "rgba(255, 255, 255, 0.18)",
      gridColor: "rgba(255, 255, 255, 0.04)",
    },
    typography: {
      heading: "'Segoe UI', Inter, system-ui, sans-serif",
      serifItalic: "Georgia, serif",
      mono: "Consolas, monospace",
    },
    spring: { damping: 19, stiffness: 175, mass: 0.7 },
    pacing: { idealCutSec: 3.0, transition: "wipe", overlapSec: 0.40 },
    texture: "radial_spotlight",
    audio: { musicMood: "apple_minimal", targetLufs: -14, musicVolume: 0.22, autoFoley: true },
  },
};

export function resolveVideoStyle(styleId = "editorial-explainer") {
  const key = String(styleId || "editorial-explainer").toLowerCase();
  return VIDEO_STYLES[key] || VIDEO_STYLES["editorial-explainer"];
}

export const VIDEO_STYLE_IDS = Object.freeze(Object.keys(VIDEO_STYLES));
