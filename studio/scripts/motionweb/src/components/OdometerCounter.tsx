import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export const OdometerCounter: React.FC<{
  value: number;
  prefix?: string;
  suffix?: string;
  label?: string;
  styleSpec: StyleSpec;
}> = ({ value = 86, prefix = "", suffix = "%", label = "Reducción", styleSpec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  const prog = spring({ frame, fps, config: { damping: 22, stiffness: 110, mass: 1.0 } });
  const current = Math.round(interpolate(prog, [0, 1], [0, value]));
  const digits = `${prefix}${current}${suffix}`.split("");

  return (
    <div
      style={{
        backgroundColor: palette.surface,
        color: palette.surfaceText,
        borderRadius: 22,
        padding: "24px 34px",
        border: `2.5px solid ${palette.border}`,
        boxShadow: "0 20px 50px rgba(0,0,0,0.32)",
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        transform: `scale(${interpolate(prog, [0, 1], [0.88, 1])})`,
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 2 }}>
        {digits.map((d, i) => (
          <span
            key={i}
            style={{
              fontFamily: typography.heading,
              fontSize: 72,
              fontWeight: 900,
              lineHeight: 1,
              letterSpacing: "-0.03em",
              color: i >= digits.length - suffix.length ? palette.accent : palette.surfaceText,
              textShadow: i >= digits.length - suffix.length ? "0 2px 0 rgba(0,0,0,0.22)" : "none",
            }}
          >
            {d}
          </span>
        ))}
      </div>
      {label && (
        <div
          style={{
            fontFamily: typography.heading,
            fontSize: 18,
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: "0.08em",
            color: "#475569",
          }}
        >
          {label}
        </div>
      )}
    </div>
  );
};
