import React from "react";
import { Composition } from "remotion";
import { KineticCommercial, KineticCommercialProps } from "./KineticCommercial";
import { EditorialExplainer } from "./EditorialExplainer";
import { EditorialExplainerProps } from "./components/types";

const DEFAULT_PROPS: KineticCommercialProps = {
  brandName: "Kinetic",
  accentColor: "#FF4D1C",
  scenes: [
    {
      type: "hook",
      durationInFrames: 120,
      theme: "dark",
      line1: ["Stop", "guessing"],
      line2: ["your", "progress."],
      italicWord: "progress.",
    },
    {
      type: "statement",
      durationInFrames: 120,
      theme: "brand",
      line1: ["Built", "for"],
      line2: ["real", "momentum."],
      italicWord: "momentum.",
    },
    {
      type: "outro",
      durationInFrames: 120,
      theme: "light",
      subtitle: "by ALVRYX",
    },
  ],
};

const DEFAULT_EDITORIAL_PROPS: EditorialExplainerProps = {
  width: 1920,
  height: 1080,
  fps: 60,
  durationInFrames: 360,
  styleSpec: {
    id: "editorial-explainer",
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
      serifItalic: "Georgia, serif",
      mono: "'Cascadia Code', Consolas, monospace",
    },
    spring: { damping: 18, stiffness: 180, mass: 0.75 },
  },
  scenes: [
    {
      id: "demo",
      duration_sec: 6,
      chapter_card: { number: "01", title: "Editorial Explainer", subtitle: "Motion Graphics v7.0" },
      elements: [],
    },
  ],
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="KineticCommercial"
        component={KineticCommercial as React.ComponentType<any>}
        fps={60}
        width={1920}
        height={1080}
        durationInFrames={360}
        defaultProps={DEFAULT_PROPS}
        calculateMetadata={({ props }: { props: Record<string, any> }) => {
          const scenes = Array.isArray(props.scenes) ? props.scenes : [];
          const total = scenes.reduce((acc: number, s: any) => acc + (Number(s?.durationInFrames) || 120), 0);
          return {
            durationInFrames: Math.max(60, total),
            fps: 60,
            width: 1920,
            height: 1080,
          };
        }}
      />
      <Composition
        id="EditorialExplainer"
        component={EditorialExplainer as React.ComponentType<any>}
        fps={60}
        width={1920}
        height={1080}
        durationInFrames={360}
        defaultProps={DEFAULT_EDITORIAL_PROPS}
        calculateMetadata={({ props }: { props: Record<string, any> }) => {
          const fps = Number(props.fps) || 60;
          const scenes = Array.isArray(props.scenes) ? props.scenes : [];
          const totalFrames = scenes.reduce(
            (acc: number, sc: any) => acc + Math.max(15, Math.round((Number(sc?.duration_sec) || 4) * fps)),
            0
          );
          return {
            durationInFrames: Math.max(30, Number(props.durationInFrames) || totalFrames),
            fps,
            width: Number(props.width) || 1920,
            height: Number(props.height) || 1080,
          };
        }}
      />
    </>
  );
};
