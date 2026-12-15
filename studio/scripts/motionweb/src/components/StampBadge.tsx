import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export const StampBadge: React.FC<{
  text: string;
  subtext?: string;
  rotateDeg?: number;
  shake?: boolean;
  styleSpec: StyleSpec;
}> = ({ text = "VERIFICADO", subtext, rotateDeg = -6, shake = true, styleSpec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  const prog = spring({ frame, fps, config: { damping: 12, stiffness: 260, mass: 0.65 } });
  const scale = interpolate(prog, [0, 1], [2.4, 1]);
  const shakeDecay = shake && frame > 4 && frame < 18 ? Math.exp(-(frame - 4) * 0.35) : 0;
  const sx = shakeDecay * Math.sin(frame * 2.8) * 9;
  const sy = shakeDecay * Math.cos(frame * 2.4) * 6;

  return (
    <div
      style={{
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "16px 32px",
        borderRadius: 16,
        border: `5px solid ${palette.accent}`,
        backgroundColor: "rgba(11, 19, 43, 0.90)",
        color: palette.accent,
        transform: `translate(${sx}px, ${sy}px) rotate(${rotateDeg}deg) scale(${scale})`,
        opacity: interpolate(prog, [0, 0.25, 1], [0, 1, 1]),
        boxShadow: `0 18px 42px rgba(0,0,0,0.45)`,
      }}
    >
      <span style={{ fontFamily: typography.heading, fontSize: 38, fontWeight: 900, letterSpacing: "0.08em" }}>
        {text}
      </span>
      {subtext && (
        <span style={{ fontFamily: typography.mono, fontSize: 15, fontWeight: 700, color: palette.text, marginTop: 4 }}>
          {subtext}
        </span>
      )}
    </div>
  );
};
