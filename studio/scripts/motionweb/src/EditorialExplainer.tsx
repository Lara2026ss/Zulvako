import React from "react";
import { AbsoluteFill, Img, OffthreadVideo, Sequence, staticFile, useVideoConfig } from "remotion";
import { CameraRig } from "./components/CameraRig";
import { WireframeApp } from "./components/WireframeApp";
import { OdometerCounter } from "./components/OdometerCounter";
import { WaffleChart, BarChart } from "./components/WaffleChart";
import { CalloutChip } from "./components/CalloutChip";
import { StampBadge } from "./components/StampBadge";
import { ChapterCard } from "./components/ChapterCard";
import { CutawayFrame } from "./components/CutawayFrame";
import { CodeDiffBlock } from "./components/CodeDiffBlock";
import { DiagramFlow } from "./components/DiagramFlow";
import { ReceiptScroll } from "./components/ReceiptScroll";
import { SubtitleBurner } from "./components/SubtitleBurner";
import { EditorialExplainerProps, TimelineElement } from "./components/types";

const ElementRenderer: React.FC<{
  el: TimelineElement;
  styleSpec: EditorialExplainerProps["styleSpec"];
}> = ({ el, styleSpec }) => {
  const p = el.props || {};
  let node: React.ReactNode = null;

  switch (el.kind) {
    case "chapter_card":
      node = <ChapterCard number={p.number} title={p.title || "Capítulo"} subtitle={p.subtitle} styleSpec={styleSpec} />;
      break;
    case "wireframe_app":
      node = (
        <WireframeApp
          variant={p.variant || "terminal"}
          title={p.title}
          lines={p.lines}
          highlightLine={p.highlightLine}
          styleSpec={styleSpec}
        />
      );
      break;
    case "odometer":
      node = <OdometerCounter value={p.value ?? 86} prefix={p.prefix} suffix={p.suffix} label={p.label} styleSpec={styleSpec} />;
      break;
    case "waffle_chart":
      node = <WaffleChart percent={p.percent ?? 78} title={p.title} subtitle={p.subtitle} styleSpec={styleSpec} />;
      break;
    case "bar_chart":
      node = <BarChart title={p.title} items={p.items} styleSpec={styleSpec} />;
      break;
    case "callout_chip":
      node = <CalloutChip text={p.text || "Clave"} eyebrow={p.eyebrow} styleSpec={styleSpec} />;
      break;
    case "stamp":
      node = <StampBadge text={p.text || "VERIFICADO"} subtext={p.subtext} rotateDeg={p.rotateDeg} shake={p.shake} styleSpec={styleSpec} />;
      break;
    case "cutaway_frame":
      node = <CutawayFrame mediaSrc={el.mediaSrc || p.mediaSrc} caption={p.caption} width={el.width} height={el.height} styleSpec={styleSpec} />;
      break;
    case "code_diff":
      node = <CodeDiffBlock filename={p.filename} language={p.language} lines={p.lines} startLine={p.startLine} styleSpec={styleSpec} />;
      break;
    case "diagram_flow":
      node = <DiagramFlow title={p.title} nodes={p.nodes} edges={p.edges} direction={p.direction} activeNodeId={p.activeNodeId} styleSpec={styleSpec} />;
      break;
    case "receipt_scroll":
      node = <ReceiptScroll title={p.title} subtitle={p.subtitle} items={p.items} totalLabel={p.totalLabel} totalValue={p.totalValue} styleSpec={styleSpec} />;
      break;
    case "subtitle_burner":
      node = <SubtitleBurner wordTimings={p.wordTimings} wordsPerChunk={p.wordsPerChunk} bottomOffset={p.bottomOffset} styleSpec={styleSpec} />;
      break;
    case "svg":
      node = el.mediaSrc ? (
        <Img src={el.mediaSrc.startsWith("http") ? el.mediaSrc : staticFile(el.mediaSrc)} style={{ width: el.width || "auto", height: el.height || "auto" }} />
      ) : null;
      break;
    case "screencast":
      node = el.mediaSrc ? (
        <OffthreadVideo
          src={el.mediaSrc.startsWith("http") ? el.mediaSrc : staticFile(el.mediaSrc)}
          style={{ width: el.width || "100%", height: el.height || "100%", objectFit: "cover", borderRadius: 18 }}
        />
      ) : null;
      break;
  }

  const wrapped = el.camera_keyframes && el.camera_keyframes.length > 0
    ? <CameraRig keyframes={el.camera_keyframes} styleSpec={styleSpec}>{node}</CameraRig>
    : node;

  const hasPos = el.x !== undefined || el.y !== undefined;
  return (
    <div
      style={
        hasPos
          ? { position: "absolute", left: el.x ?? 0, top: el.y ?? 0 }
          : { position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }
      }
    >
      {wrapped}
    </div>
  );
};

export const EditorialExplainer: React.FC<EditorialExplainerProps> = ({
  styleSpec,
  scenes = [],
  wordTimings = [],
  subtitlesEnabled = true,
}) => {
  const { fps } = useVideoConfig();
  const { palette } = styleSpec;
  let offset = 0;

  return (
    <AbsoluteFill
      style={{
        backgroundColor: palette.bg,
        backgroundImage: `radial-gradient(${palette.gridColor} 1.5px, transparent 1.5px)`,
        backgroundSize: "32px 32px",
        overflow: "hidden",
      }}
    >
      {/* Subtle radial ambient depth */}
      <AbsoluteFill
        style={{
          background: `radial-gradient(circle at 78% 22%, ${palette.accent}18 0%, transparent 55%)`,
          pointerEvents: "none",
        }}
      />

      {scenes.map((sc, sIdx) => {
        const from = offset;
        const durFrames = Math.max(15, Math.round((sc.duration_sec || 4) * fps));
        offset += durFrames;

        return (
          <Sequence key={sc.id || sIdx} from={from} durationInFrames={durFrames}>
            <CameraRig keyframes={sc.camera_keyframes} styleSpec={styleSpec}>
              <AbsoluteFill>
                {sc.chapter_card && (
                  <div style={{ position: "absolute", left: 72, top: 56 }}>
                    <ChapterCard
                      number={sc.chapter_card.number}
                      title={sc.chapter_card.title}
                      subtitle={sc.chapter_card.subtitle}
                      styleSpec={styleSpec}
                    />
                  </div>
                )}

                {(sc.elements || []).map((el, eIdx) => {
                  const elFrom = Math.max(0, Math.round((el.at_sec || 0) * fps));
                  const elDur = Math.max(10, Math.round((el.dur_sec || sc.duration_sec || 3) * fps));
                  return (
                    <Sequence key={eIdx} from={elFrom} durationInFrames={elDur}>
                      <ElementRenderer el={el} styleSpec={styleSpec} />
                    </Sequence>
                  );
                })}
              </AbsoluteFill>
            </CameraRig>
          </Sequence>
        );
      })}

      {subtitlesEnabled && Array.isArray(wordTimings) && wordTimings.length > 0 && (
        <SubtitleBurner
          wordTimings={wordTimings}
          wordsPerChunk={styleSpec.id === "kinetic-short" ? 3 : 5}
          bottomOffset={styleSpec.id === "kinetic-short" ? 210 : 68}
          styleSpec={styleSpec}
        />
      )}
    </AbsoluteFill>
  );
};
