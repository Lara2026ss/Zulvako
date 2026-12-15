import React from "react";
import {
  AbsoluteFill,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export interface SceneSpec {
  type: "hook" | "statement" | "video3d" | "outro";
  durationInFrames: number;
  theme?: "dark" | "light" | "brand";
  line1?: string[];
  line2?: string[];
  italicWord?: string;
  videoSrc?: string;
  metric?: string;
  subtitle?: string;
}

export interface KineticCommercialProps {
  brandName?: string;
  accentColor?: string;
  scenes: SceneSpec[];
}

const WordStaggerLine: React.FC<{
  words: string[];
  italicWord?: string;
  accentColor: string;
  baseColor: string;
  mutedColor: string;
  startFrame: number;
  fontSize?: number;
}> = ({ words, italicWord, accentColor, baseColor, mutedColor, startFrame, fontSize = 104 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  return (
    <div style={{ display: "flex", gap: Math.round(fontSize * 0.28), justifyContent: "center", alignItems: "baseline", overflow: "hidden", padding: "8px 0" }}>
      {words.map((word, idx) => {
        const delay = startFrame + idx * 4;
        const prog = spring({ frame: Math.max(0, frame - delay), fps, config: { damping: 18, stiffness: 180, mass: 0.7 } });
        const y = interpolate(prog, [0, 1], [48, 0]);
        const blur = interpolate(prog, [0, 1], [10, 0]);
        const opacity = interpolate(prog, [0, 0.4, 1], [0, 0.9, 1]);
        const isItalic = italicWord && word === italicWord;
        const color = isItalic ? accentColor : idx === 0 && words.length > 1 ? mutedColor : baseColor;

        return (
          <span
            key={`${word}-${idx}`}
            style={{
              display: "inline-block",
              transform: `translateY(${y}px)`,
              filter: `blur(${blur}px)`,
              opacity,
              fontSize,
              fontWeight: isItalic ? 400 : 700,
              fontStyle: isItalic ? "italic" : "normal",
              fontFamily: isItalic ? "Georgia, serif" : "'Segoe UI', Inter, system-ui, sans-serif",
              letterSpacing: "-0.03em",
              color,
            }}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
};

export const KineticCommercial: React.FC<KineticCommercialProps> = ({
  brandName = "Kinetic",
  accentColor = "#FF4D1C",
  scenes = [],
}) => {
  let offset = 0;

  return (
    <AbsoluteFill style={{ backgroundColor: "#0E1015" }}>
      {scenes.map((sc, i) => {
        const from = offset;
        const dur = sc.durationInFrames || 120;
        offset += dur;

        const bg =
          sc.theme === "light"
            ? "#FFFFFF"
            : sc.theme === "brand"
            ? accentColor
            : "#0E1015";
        const baseColor = sc.theme === "light" ? "#101116" : "#FFFFFF";
        const mutedColor =
          sc.theme === "light"
            ? "#767C8A"
            : sc.theme === "brand"
            ? "rgba(255,255,255,0.82)"
            : "#9298AA";

        return (
          <Sequence key={i} from={from} durationInFrames={dur}>
            <AbsoluteFill
              style={{
                backgroundColor: bg,
                justifyContent: "center",
                alignItems: "center",
                fontFamily: "'Segoe UI', Inter, system-ui, sans-serif",
              }}
            >
              {sc.type === "video3d" && sc.videoSrc ? (
                <AbsoluteFill>
                  <OffthreadVideo
                    src={sc.videoSrc.startsWith("http") ? sc.videoSrc : staticFile(sc.videoSrc)}
                    style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  />
                </AbsoluteFill>
              ) : sc.type === "outro" ? (
                <div style={{ textAlign: "center" }}>
                  <div style={{ fontSize: 108, fontWeight: 800, color: baseColor, letterSpacing: "-0.04em" }}>
                    <span style={{ color: accentColor }}>K</span> {brandName}
                  </div>
                  {sc.subtitle && (
                    <div style={{ marginTop: 18, fontSize: 26, color: mutedColor, fontWeight: 500 }}>
                      {sc.subtitle}
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  {sc.line1 && (
                    <WordStaggerLine
                      words={sc.line1}
                      italicWord={sc.italicWord}
                      accentColor={sc.theme === "brand" ? "#FFFFFF" : accentColor}
                      baseColor={baseColor}
                      mutedColor={mutedColor}
                      startFrame={2}
                    />
                  )}
                  {sc.line2 && (
                    <WordStaggerLine
                      words={sc.line2}
                      italicWord={sc.italicWord}
                      accentColor={sc.theme === "brand" ? "#FFFFFF" : accentColor}
                      baseColor={baseColor}
                      mutedColor={mutedColor}
                      startFrame={12}
                    />
                  )}
                </div>
              )}
            </AbsoluteFill>
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
