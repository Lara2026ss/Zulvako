import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { StyleSpec } from "./types";

export interface CodeDiffLine {
  type?: "add" | "remove" | "context";
  text: string;
  lineNumber?: number;
}

export const CodeDiffBlock: React.FC<{
  filename?: string;
  language?: string;
  lines?: Array<string | CodeDiffLine>;
  startLine?: number;
  styleSpec: StyleSpec;
}> = ({
  filename = "src/engine.mjs",
  language = "JS",
  lines = [
    { type: "context", text: "export function verify(cmd) {" },
    { type: "remove", text: "  if (isTemp(cmd)) return false;" },
    { type: "add", text: "  if (isStrictTempOnly(cmd)) return false;" },
    { type: "add", text: "  return assessCompoundSegments(cmd);" },
    { type: "context", text: "}" },
  ],
  startLine = 1,
  styleSpec,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { palette, typography } = styleSpec;

  const shellProg = spring({ frame, fps, config: styleSpec.spring });
  const scale = interpolate(shellProg, [0, 1], [0.94, 1]);
  const opacity = interpolate(shellProg, [0, 0.4, 1], [0, 0.9, 1]);

  const normalized: CodeDiffLine[] = lines.map((item, idx) => {
    if (typeof item === "string") {
      if (item.startsWith("+")) return { type: "add", text: item.slice(1), lineNumber: startLine + idx };
      if (item.startsWith("-")) return { type: "remove", text: item.slice(1), lineNumber: startLine + idx };
      return { type: "context", text: item.replace(/^ /, ""), lineNumber: startLine + idx };
    }
    return {
      type: item.type || "context",
      text: item.text || "",
      lineNumber: item.lineNumber ?? startLine + idx,
    };
  });

  return (
    <div
      style={{
        width: 860,
        borderRadius: 20,
        backgroundColor: "#0D1117",
        border: `2.5px solid ${palette.border}`,
        boxShadow: "0 28px 70px rgba(0, 0, 0, 0.48)",
        overflow: "hidden",
        transform: `scale(${scale})`,
        opacity,
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Header bar */}
      <div
        style={{
          height: 48,
          padding: "0 20px",
          backgroundColor: "#161B22",
          borderBottom: "1.5px solid #30363D",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ width: 11, height: 11, borderRadius: "50%", backgroundColor: "#EF4444" }} />
          <span style={{ width: 11, height: 11, borderRadius: "50%", backgroundColor: "#F59E0B" }} />
          <span style={{ width: 11, height: 11, borderRadius: "50%", backgroundColor: "#10B981" }} />
          <span
            style={{
              marginLeft: 10,
              fontFamily: typography.mono,
              fontSize: 16,
              fontWeight: 700,
              color: "#E6EDF3",
            }}
          >
            {filename}
          </span>
        </div>
        {language && (
          <span
            style={{
              padding: "4px 10px",
              borderRadius: 8,
              backgroundColor: `${palette.accent}22`,
              border: `1px solid ${palette.accent}66`,
              color: palette.accent,
              fontFamily: typography.mono,
              fontSize: 12,
              fontWeight: 800,
              letterSpacing: 1,
            }}
          >
            {language.toUpperCase()}
          </span>
        )}
      </div>

      {/* Diff lines */}
      <div style={{ padding: "18px 0", display: "flex", flexDirection: "column", gap: 4 }}>
        {normalized.map((ln, idx) => {
          const rowProg = spring({
            frame: Math.max(0, frame - (5 + idx * 5)),
            fps,
            config: styleSpec.spring,
          });
          const tx = interpolate(rowProg, [0, 1], [18, 0]);
          const isAdd = ln.type === "add";
          const isRem = ln.type === "remove";
          const rowBg = isAdd
            ? "rgba(16, 185, 129, 0.16)"
            : isRem
            ? "rgba(244, 63, 94, 0.16)"
            : "transparent";
          const gutterColor = isAdd ? "#34D399" : isRem ? "#FB7185" : "#64748B";
          const textColor = isAdd ? "#A7F3D0" : isRem ? "#FECDD3" : "#CBD5E1";
          const sign = isAdd ? "+" : isRem ? "-" : " ";

          return (
            <div
              key={idx}
              style={{
                display: "flex",
                alignItems: "center",
                padding: "7px 22px",
                backgroundColor: rowBg,
                borderLeft: isAdd ? "4px solid #10B981" : isRem ? "4px solid #F43F5E" : "4px solid transparent",
                transform: `translateX(${tx}px)`,
                opacity: rowProg,
                fontFamily: typography.mono,
                fontSize: 19,
                lineHeight: 1.4,
              }}
            >
              <span style={{ width: 42, color: "#64748B", fontSize: 15, userSelect: "none" }}>
                {ln.lineNumber}
              </span>
              <span style={{ width: 24, fontWeight: 800, color: gutterColor }}>{sign}</span>
              <span style={{ color: textColor, whiteSpace: "pre" }}>{ln.text}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
