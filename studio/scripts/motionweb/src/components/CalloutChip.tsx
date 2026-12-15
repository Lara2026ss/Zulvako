import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export const CalloutChip: React.FC<{
  text: string;
  eyebrow?: string;
  styleSpec: StyleSpec;
}> = ({ text = "Dato clave", eyebrow, styleSpec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;
  const prog = spring({ frame, fps, config: styleSpec.spring });

  return (
    <div
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 12,
        padding: "14px 26px",
        borderRadius: 999,
        backgroundColor: palette.accent,
        color: palette.accentContrast,
        boxShadow: "0 16px 38px rgba(0,0,0,0.35)",
        transform: `translateY(${interpolate(prog, [0, 1], [28, 0])}px) scale(${interpolate(prog, [0, 1], [0.9, 1])})`,
        opacity: prog,
      }}
    >
      {eyebrow && (
        <span
          style={{
            padding: "4px 10px",
            borderRadius: 999,
            backgroundColor: palette.accentContrast,
            color: palette.accent,
            fontFamily: typography.heading,
            fontSize: 13,
            fontWeight: 800,
            textTransform: "uppercase",
          }}
        >
          {eyebrow}
        </span>
      )}
      <span style={{ fontFamily: typography.heading, fontSize: 24, fontWeight: 800, letterSpacing: "-0.02em" }}>
        {text}
      </span>
    </div>
  );
};
