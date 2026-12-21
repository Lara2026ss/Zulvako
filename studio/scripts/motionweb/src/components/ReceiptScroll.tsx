import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export interface ReceiptItem {
  label: string;
  value: string;
  highlight?: boolean;
}

export const ReceiptScroll: React.FC<{
  title?: string;
  subtitle?: string;
  items?: ReceiptItem[];
  totalLabel?: string;
  totalValue?: string;
  styleSpec: StyleSpec;
}> = ({
  title = "ZULVAKO STUDIO AUDIT",
  subtitle = "COST & TOKEN BREAKDOWN",
  items = [
    { label: "tools/list (cloudflare)", value: "206 tok" },
    { label: "TTS SAPI offline", value: "$0.00" },
    { label: "Remotion + FFmpeg", value: "$0.00" },
  ],
  totalLabel = "TOTAL AHORRO",
  totalValue = "93.2%",
  styleSpec,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  const entryProg = spring({ frame, fps, config: styleSpec.spring });
  const slideY = interpolate(entryProg, [0, 1], [110, 0]);
  const totalDelay = 12 + items.length * 7;
  const totalProg = spring({
    frame: Math.max(0, frame - totalDelay),
    fps,
    config: { damping: 14, stiffness: 220, mass: 0.7 },
  });
  const totalScale = interpolate(totalProg, [0, 1], [0.85, 1]);

  return (
    <div
      style={{
        width: 480,
        backgroundColor: "#FAF7F2",
        color: "#18181B",
        borderRadius: "16px 16px 6px 6px",
        border: "2px solid #E2D9C8",
        borderBottom: "8px dashed #CBD5E1",
        boxShadow: "0 26px 64px rgba(0, 0, 0, 0.42)",
        padding: "28px 30px 26px",
        transform: `translateY(${slideY}px)`,
        opacity: entryProg,
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <div style={{ textAlign: "center", borderBottom: "2px dashed #CBD5E1", paddingBottom: 14 }}>
        <div style={{ fontFamily: typography.mono, fontSize: 20, fontWeight: 800, letterSpacing: 1.2 }}>
          {title}
        </div>
        {subtitle && (
          <div style={{ fontFamily: typography.mono, fontSize: 12, color: "#64748B", marginTop: 4, letterSpacing: 1 }}>
            {subtitle}
          </div>
        )}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {items.map((it, idx) => {
          const p = spring({
            frame: Math.max(0, frame - (6 + idx * 7)),
            fps,
            config: styleSpec.spring,
          });
          const ty = interpolate(p, [0, 1], [16, 0]);
          return (
            <div
              key={idx}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontFamily: typography.mono,
                fontSize: 17,
                fontWeight: it.highlight ? 800 : 600,
                color: it.highlight ? "#0F172A" : "#334155",
                backgroundColor: it.highlight ? `${palette.accent}33` : "transparent",
                padding: it.highlight ? "6px 10px" : "2px 0",
                borderRadius: 8,
                transform: `translateY(${ty}px)`,
                opacity: p,
              }}
            >
              <span>{it.label}</span>
              <span>{it.value}</span>
            </div>
          );
        })}
      </div>

      <div
        style={{
          marginTop: 6,
          paddingTop: 14,
          borderTop: "2px dashed #94A3B8",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          transform: `scale(${totalScale})`,
          opacity: totalProg,
        }}
      >
        <span style={{ fontFamily: typography.heading, fontSize: 18, fontWeight: 800, color: "#0F172A" }}>
          {totalLabel}
        </span>
        <span
          style={{
            padding: "6px 14px",
            borderRadius: 10,
            backgroundColor: palette.accent,
            color: palette.accentContrast,
            fontFamily: typography.mono,
            fontSize: 22,
            fontWeight: 900,
          }}
        >
          {totalValue}
        </span>
      </div>
    </div>
  );
};
