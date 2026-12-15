import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export const ChapterCard: React.FC<{
  number?: string;
  title: string;
  subtitle?: string;
  styleSpec: StyleSpec;
}> = ({ number = "01", title, subtitle, styleSpec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  const prog = spring({ frame, fps, config: styleSpec.spring });
  const y = interpolate(prog, [0, 1], [36, 0]);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 24,
        padding: "22px 32px",
        borderRadius: 20,
        backgroundColor: palette.surface,
        color: palette.surfaceText,
        border: `2.5px solid ${palette.border}`,
        boxShadow: "0 20px 52px rgba(0, 0, 0, 0.36)",
        transform: `translateY(${y}px)`,
        opacity: prog,
        maxWidth: 780,
      }}
    >
      <div
        style={{
          minWidth: 70,
          height: 70,
          borderRadius: 16,
          backgroundColor: palette.accent,
          color: palette.accentContrast,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontFamily: typography.heading,
          fontSize: 30,
          fontWeight: 900,
        }}
      >
        {number}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ fontFamily: typography.heading, fontSize: 32, fontWeight: 800, letterSpacing: "-0.02em" }}>
          {title}
        </div>
        {subtitle && (
          <div style={{ fontFamily: typography.serifItalic, fontStyle: "italic", fontSize: 20, color: "#475569" }}>
            {subtitle}
          </div>
        )}
      </div>
    </div>
  );
};
