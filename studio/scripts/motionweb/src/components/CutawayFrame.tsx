import React from "react";
import { Img, OffthreadVideo, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export const CutawayFrame: React.FC<{
  mediaSrc?: string;
  caption?: string;
  width?: number;
  height?: number;
  styleSpec: StyleSpec;
}> = ({ mediaSrc, caption, width = 560, height = 340, styleSpec }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  const prog = spring({ frame, fps, config: styleSpec.spring });
  const scale = interpolate(prog, [0, 1], [0.88, 1]);
  const src = mediaSrc ? (mediaSrc.startsWith("http") ? mediaSrc : staticFile(mediaSrc)) : null;
  const isVideo = Boolean(mediaSrc && /\.(mp4|mov|webm|mkv)$/i.test(mediaSrc));

  return (
    <div
      style={{
        width,
        borderRadius: 22,
        padding: 10,
        backgroundColor: palette.surface,
        border: `3px solid ${palette.accent}`,
        boxShadow: "0 28px 65px rgba(0,0,0,0.5)",
        transform: `scale(${scale})`,
        opacity: prog,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      <div style={{ width: "100%", height, borderRadius: 14, overflow: "hidden", backgroundColor: "#0F172A", display: "flex", alignItems: "center", justifyContent: "center" }}>
        {src ? (
          isVideo ? (
            <OffthreadVideo src={src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          ) : (
            <Img src={src} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
          )
        ) : (
          <div style={{ fontFamily: typography.heading, fontSize: 22, fontWeight: 700, color: palette.accent }}>
            {caption || "Cutaway Visual"}
          </div>
        )}
      </div>
      {caption && (
        <div style={{ padding: "4px 10px", fontFamily: typography.heading, fontSize: 16, fontWeight: 700, color: palette.surfaceText }}>
          {caption}
        </div>
      )}
    </div>
  );
};
