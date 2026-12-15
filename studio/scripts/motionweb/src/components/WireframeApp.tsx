import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export const WireframeApp: React.FC<{
  variant?: "terminal" | "window" | "mobile";
  title?: string;
  lines?: string[];
  highlightLine?: number;
  styleSpec: StyleSpec;
}> = ({
  variant = "terminal",
  title = "zalvryx-cli — Pulse X",
  lines = ["$ npx zalvryx pulse-run", "✓ Attached to target (14ms)", "✓ Snapshot diff ready (42ms)"],
  highlightLine = 1,
  styleSpec,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  const shellProg = spring({ frame, fps, config: styleSpec.spring });
  const scale = interpolate(shellProg, [0, 1], [0.92, 1]);
  const opacity = interpolate(shellProg, [0, 0.4, 1], [0, 0.9, 1]);

  const width = variant === "mobile" ? 360 : 760;
  const height = variant === "mobile" ? 580 : 420;
  const isDark = variant === "terminal";
  const cardBg = isDark ? "#0D1117" : palette.surface;
  const textCol = isDark ? "#E6EDF3" : palette.surfaceText;

  return (
    <div
      style={{
        width,
        height,
        borderRadius: variant === "mobile" ? 36 : 20,
        backgroundColor: cardBg,
        border: `2.5px solid ${isDark ? "#30363D" : palette.border}`,
        boxShadow: "0 28px 70px rgba(0, 0, 0, 0.45)",
        overflow: "hidden",
        transform: `scale(${scale})`,
        opacity,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Top chrome bar */}
      <div
        style={{
          height: 46,
          padding: "0 18px",
          backgroundColor: isDark ? "#161B22" : "#E2E8F0",
          display: "flex",
          alignItems: "center",
          gap: 10,
          borderBottom: `1.5px solid ${isDark ? "#30363D" : "#CBD5E1"}`,
        }}
      >
        <span style={{ width: 12, height: 12, borderRadius: "50%", backgroundColor: "#EF4444" }} />
        <span style={{ width: 12, height: 12, borderRadius: "50%", backgroundColor: "#F59E0B" }} />
        <span style={{ width: 12, height: 12, borderRadius: "50%", backgroundColor: "#10B981" }} />
        <span
          style={{
            marginLeft: 12,
            fontSize: 15,
            fontWeight: 700,
            color: isDark ? "#94A3B8" : "#334155",
            fontFamily: typography.mono,
          }}
        >
          {title}
        </span>
      </div>

      {/* Layered UI rows */}
      <div style={{ padding: 26, display: "flex", flexDirection: "column", gap: 14, flex: 1 }}>
        {lines.map((ln, idx) => {
          const rowProg = spring({
            frame: Math.max(0, frame - (6 + idx * 7)),
            fps,
            config: styleSpec.spring,
          });
          const tx = interpolate(rowProg, [0, 1], [24, 0]);
          const isHl = idx === highlightLine;
          return (
            <div
              key={idx}
              style={{
                padding: "12px 16px",
                borderRadius: 12,
                backgroundColor: isHl ? `${palette.accent}22` : isDark ? "#161B22" : "#F1F5F9",
                border: `1.5px solid ${isHl ? palette.accent : "transparent"}`,
                color: isHl ? palette.accent : textCol,
                fontFamily: variant === "terminal" ? typography.mono : typography.heading,
                fontSize: 20,
                fontWeight: isHl ? 700 : 500,
                transform: `translateX(${tx}px)`,
                opacity: rowProg,
              }}
            >
              {ln}
            </div>
          );
        })}
      </div>
    </div>
  );
};
