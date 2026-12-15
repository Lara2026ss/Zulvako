import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export const WaffleChart: React.FC<{
  percent?: number;
  title?: string;
  subtitle?: string;
  styleSpec: StyleSpec;
}> = ({ percent = 78, title = "Adopción Real", subtitle = "78 de cada 100 casos", styleSpec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;
  const filledCount = Math.max(0, Math.min(100, Math.round(percent)));

  return (
    <div
      style={{
        backgroundColor: palette.surface,
        color: palette.surfaceText,
        borderRadius: 22,
        padding: 26,
        border: `2.5px solid ${palette.border}`,
        boxShadow: "0 22px 52px rgba(0,0,0,0.34)",
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <div style={{ fontFamily: typography.heading, fontSize: 22, fontWeight: 800 }}>{title}</div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(10, 22px)", gap: 6 }}>
        {Array.from({ length: 100 }, (_, i) => {
          const isActive = i < filledCount;
          const prog = spring({
            frame: Math.max(0, frame - Math.floor(i * 0.35)),
            fps,
            config: styleSpec.spring,
          });
          return (
            <div
              key={i}
              style={{
                width: 22,
                height: 22,
                borderRadius: 5,
                backgroundColor: isActive ? palette.accent : "#CBD5E1",
                transform: `scale(${0.6 + 0.4 * prog})`,
                opacity: 0.3 + 0.7 * prog,
              }}
            />
          );
        })}
      </div>
      {subtitle && (
        <div style={{ fontFamily: typography.heading, fontSize: 16, fontWeight: 600, color: "#475569" }}>
          {subtitle}
        </div>
      )}
    </div>
  );
};

export const BarChart: React.FC<{
  title?: string;
  items?: Array<{ label: string; value: number }>;
  styleSpec: StyleSpec;
}> = ({
  title = "Comparativa de Latencia",
  items = [
    { label: "Pulse X v7", value: 92 },
    { label: "Legacy", value: 38 },
  ],
  styleSpec,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  return (
    <div
      style={{
        width: 460,
        backgroundColor: palette.surface,
        color: palette.surfaceText,
        borderRadius: 22,
        padding: 26,
        border: `2.5px solid ${palette.border}`,
        boxShadow: "0 22px 52px rgba(0,0,0,0.34)",
        display: "flex",
        flexDirection: "column",
        gap: 16,
      }}
    >
      <div style={{ fontFamily: typography.heading, fontSize: 22, fontWeight: 800 }}>{title}</div>
      {items.map((it, idx) => {
        const prog = spring({ frame: Math.max(0, frame - idx * 6), fps, config: styleSpec.spring });
        const pct = Math.max(4, Math.min(100, it.value)) * prog;
        return (
          <div key={idx} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontFamily: typography.heading, fontSize: 16, fontWeight: 700 }}>
              <span>{it.label}</span>
              <span>{Math.round(it.value)}%</span>
            </div>
            <div style={{ height: 16, borderRadius: 8, backgroundColor: "#E2E8F0", overflow: "hidden" }}>
              <div style={{ width: `${pct}%`, height: "100%", borderRadius: 8, backgroundColor: idx === 0 ? palette.accent : "#64748B" }} />
            </div>
          </div>
        );
      })}
    </div>
  );
};
