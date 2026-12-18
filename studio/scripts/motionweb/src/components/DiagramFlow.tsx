import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export interface DiagramNode {
  id: string;
  label: string;
  sublabel?: string;
  accent?: string;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
}

export const DiagramFlow: React.FC<{
  title?: string;
  nodes?: DiagramNode[];
  edges?: DiagramEdge[];
  direction?: "horizontal" | "vertical";
  activeNodeId?: string;
  styleSpec: StyleSpec;
}> = ({
  title,
  nodes = [
    { id: "a", label: "MCP Client", sublabel: "search + execute" },
    { id: "b", label: "Code Mode VM", sublabel: "deliverInVm" },
    { id: "c", label: "Pulse X / CDP", sublabel: "Native Windows" },
  ],
  edges = [
    { from: "a", to: "b", label: "JSON" },
    { from: "b", to: "c", label: "RPC" },
  ],
  direction = "horizontal",
  activeNodeId,
  styleSpec,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  const isVert = direction === "vertical";
  const nodeW = isVert ? 340 : 230;
  const nodeH = isVert ? 86 : 104;
  const gap = isVert ? 56 : 74;

  const positions = new Map<string, { x: number; y: number }>();
  const totalW = isVert ? nodeW + 80 : nodes.length * nodeW + Math.max(0, nodes.length - 1) * gap + 60;
  const totalH = isVert ? nodes.length * nodeH + Math.max(0, nodes.length - 1) * gap + 80 : nodeH + 120;

  nodes.forEach((n, idx) => {
    const x = isVert ? 40 : 30 + idx * (nodeW + gap);
    const y = isVert ? 40 + idx * (nodeH + gap) : 60;
    positions.set(n.id, { x, y });
  });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 16,
      }}
    >
      {title && (
        <div
          style={{
            fontFamily: typography.heading,
            fontSize: 28,
            fontWeight: 800,
            color: palette.text,
            letterSpacing: -0.4,
          }}
        >
          {title}
        </div>
      )}

      <div style={{ position: "relative", width: totalW, height: totalH }}>
        {/* Animated SVG connector edges */}
        <svg
          width={totalW}
          height={totalH}
          style={{ position: "absolute", inset: 0, overflow: "visible", pointerEvents: "none" }}
        >
          <defs>
            <marker
              id="zlvArrow"
              markerWidth="10"
              markerHeight="10"
              refX="8"
              refY="5"
              orient="auto"
            >
              <path d="M0,1 L9,5 L0,9 Z" fill={palette.accent} />
            </marker>
          </defs>
          {edges.map((ed, idx) => {
            const pFrom = positions.get(ed.from);
            const pTo = positions.get(ed.to);
            if (!pFrom || !pTo) return null;

            const x1 = isVert ? pFrom.x + nodeW / 2 : pFrom.x + nodeW;
            const y1 = isVert ? pFrom.y + nodeH : pFrom.y + nodeH / 2;
            const x2 = isVert ? pTo.x + nodeW / 2 : pTo.x - 6;
            const y2 = isVert ? pTo.y - 6 : pTo.y + nodeH / 2;
            const len = Math.max(10, Math.hypot(x2 - x1, y2 - y1));

            const edgeProg = spring({
              frame: Math.max(0, frame - (10 + idx * 9)),
              fps,
              config: styleSpec.spring,
            });
            const dashOffset = interpolate(edgeProg, [0, 1], [len, 0]);
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2;

            return (
              <g key={`${ed.from}-${ed.to}-${idx}`} opacity={edgeProg}>
                <line
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke={palette.accent}
                  strokeWidth={3}
                  strokeDasharray={len}
                  strokeDashoffset={dashOffset}
                  markerEnd="url(#zlvArrow)"
                />
                {ed.label && (
                  <text
                    x={mx}
                    y={isVert ? my : my - 12}
                    textAnchor="middle"
                    fill={palette.muted}
                    fontFamily={typography.mono}
                    fontSize={13}
                    fontWeight={700}
                  >
                    {ed.label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {/* Sequenced node cards */}
        {nodes.map((n, idx) => {
          const pos = positions.get(n.id);
          if (!pos) return null;
          const prog = spring({
            frame: Math.max(0, frame - idx * 7),
            fps,
            config: styleSpec.spring,
          });
          const scale = interpolate(prog, [0, 1], [0.85, 1]);
          const isActive = activeNodeId === n.id;
          const accent = n.accent || palette.accent;

          return (
            <div
              key={n.id}
              style={{
                position: "absolute",
                left: pos.x,
                top: pos.y,
                width: nodeW,
                height: nodeH,
                borderRadius: 18,
                backgroundColor: isActive ? palette.surfaceDark : palette.surface,
                color: isActive ? palette.text : palette.surfaceText,
                border: `2.5px solid ${isActive ? accent : palette.border}`,
                boxShadow: isActive
                  ? `0 0 0 4px ${accent}33, 0 22px 48px rgba(0,0,0,0.42)`
                  : "0 18px 40px rgba(0,0,0,0.3)",
                padding: "14px 18px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "center",
                gap: 4,
                transform: `scale(${scale})`,
                opacity: prog,
                boxSizing: "border-box",
              }}
            >
              <div style={{ fontFamily: typography.heading, fontSize: 19, fontWeight: 800 }}>
                {n.label}
              </div>
              {n.sublabel && (
                <div
                  style={{
                    fontFamily: typography.mono,
                    fontSize: 13,
                    fontWeight: 600,
                    color: isActive ? accent : palette.muted,
                  }}
                >
                  {n.sublabel}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
