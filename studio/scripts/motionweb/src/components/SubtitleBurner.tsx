import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec, WordTiming } from "./types";

export const SubtitleBurner: React.FC<{
  wordTimings?: WordTiming[];
  wordsPerChunk?: number;
  bottomOffset?: number;
  styleSpec: StyleSpec;
}> = ({ wordTimings = [], wordsPerChunk = 4, bottomOffset = 76, styleSpec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  if (!Array.isArray(wordTimings) || wordTimings.length === 0) return null;

  const curSec = frame / fps;
  const chunkSize = Math.max(2, Math.min(6, wordsPerChunk));
  const chunks: WordTiming[][] = [];
  for (let i = 0; i < wordTimings.length; i += chunkSize) {
    chunks.push(wordTimings.slice(i, i + chunkSize));
  }

  const activeChunk = chunks.find((c) => {
    const start = c[0].start_sec;
    const end = c[c.length - 1].end_sec + 0.12;
    return curSec >= start && curSec <= end;
  });

  if (!activeChunk) return null;

  return (
    <div
      style={{
        position: "absolute",
        left: 48,
        right: 48,
        bottom: bottomOffset,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "center",
          alignItems: "center",
          gap: 10,
          padding: "12px 22px",
          borderRadius: 18,
          backgroundColor: "rgba(9, 14, 26, 0.78)",
          border: `1.5px solid ${palette.border}`,
          boxShadow: "0 14px 36px rgba(0, 0, 0, 0.45)",
        }}
      >
        {activeChunk.map((w, idx) => {
          const isActive = curSec >= w.start_sec && curSec <= w.end_sec + 0.04;
          const wordStartFrame = Math.round(w.start_sec * fps);
          const pop = isActive
            ? spring({
                frame: Math.max(0, frame - wordStartFrame),
                fps,
                config: { damping: 14, stiffness: 260, mass: 0.55 },
              })
            : 0;
          const scale = isActive ? 1 + 0.08 * pop : 1;

          return (
            <span
              key={`${w.word}-${idx}`}
              style={{
                padding: isActive ? "4px 12px" : "4px 4px",
                borderRadius: 10,
                backgroundColor: isActive ? palette.accent : "transparent",
                color: isActive ? palette.accentContrast : "#F8FAFC",
                fontFamily: typography.heading,
                fontSize: 34,
                fontWeight: 800,
                lineHeight: 1.2,
                transform: `scale(${scale})`,
                display: "inline-block",
              }}
            >
              {w.word}
            </span>
          );
        })}
      </div>
    </div>
  );
};
