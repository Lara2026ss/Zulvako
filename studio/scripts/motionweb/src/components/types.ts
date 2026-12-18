export interface StylePalette {
  bg: string;
  bgSecondary: string;
  surface: string;
  surfaceDark: string;
  surfaceText: string;
  text: string;
  muted: string;
  accent: string;
  accentContrast: string;
  border: string;
  gridColor: string;
}

export interface StyleSpec {
  id: string;
  palette: StylePalette;
  typography: {
    heading: string;
    serifItalic: string;
    mono: string;
  };
  spring: {
    damping: number;
    stiffness: number;
    mass: number;
  };
  texture?: string;
}

export interface CameraKeyframe {
  at_sec: number;
  zoom?: number;
  x?: number; // target focus normalized [0..1] or px offset
  y?: number;
}

export interface WordTiming {
  word: string;
  start_sec: number;
  end_sec: number;
}

export interface TimelineElement {
  kind:
    | "wireframe_app"
    | "odometer"
    | "waffle_chart"
    | "bar_chart"
    | "callout_chip"
    | "stamp"
    | "cutaway_frame"
    | "chapter_card"
    | "code_diff"
    | "diagram_flow"
    | "receipt_scroll"
    | "subtitle_burner"
    | "svg"
    | "screencast";
  at_sec: number;
  dur_sec: number;
  anim?: "pop_spring" | "slide_up" | "slide_left" | "float" | "impact_shake" | "fade";
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  camera_keyframes?: CameraKeyframe[];
  mediaSrc?: string;
  props?: Record<string, any>;
}

export interface EditorialScene {
  id: string;
  duration_sec: number;
  transition?: "cut" | "j_cut" | "l_cut" | "wipe" | "fade";
  chapter_card?: { number: string; title: string; subtitle?: string };
  camera_keyframes?: CameraKeyframe[];
  elements: TimelineElement[];
}

export interface EditorialExplainerProps {
  styleSpec: StyleSpec;
  width: number;
  height: number;
  fps: number;
  durationInFrames: number;
  scenes: EditorialScene[];
  wordTimings?: WordTiming[];
  subtitlesEnabled?: boolean;
}
