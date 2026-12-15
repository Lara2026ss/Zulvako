import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { CameraKeyframe, StyleSpec } from "./types";

export const CameraRig: React.FC<{
  keyframes?: CameraKeyframe[];
  styleSpec: StyleSpec;
  children: React.ReactNode;
}> = ({ keyframes = [], styleSpec, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (!keyframes || keyframes.length === 0) {
    return <>{children}</>;
  }

  const sorted = [...keyframes].sort((a, b) => a.at_sec - b.at_sec);
  let zoom = sorted[0].zoom ?? 1;
  let panX = sorted[0].x ?? 0;
  let panY = sorted[0].y ?? 0;

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    const startFrame = Math.round(cur.at_sec * fps);
    if (frame >= startFrame) {
      const prog = spring({
        frame: frame - startFrame,
        fps,
        config: {
          damping: styleSpec.spring.damping + 2,
          stiffness: Math.round(styleSpec.spring.stiffness * 0.75),
          mass: styleSpec.spring.mass,
        },
      });
      zoom = interpolate(prog, [0, 1], [prev.zoom ?? 1, cur.zoom ?? 1]);
      panX = interpolate(prog, [0, 1], [prev.x ?? 0, cur.x ?? 0]);
      panY = interpolate(prog, [0, 1], [prev.y ?? 0, cur.y ?? 0]);
    }
  }

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        transform: `scale(${zoom}) translate(${panX}px, ${panY}px)`,
        transformOrigin: "center center",
      }}
    >
      {children}
    </div>
  );
};
