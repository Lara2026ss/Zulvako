import React from "react";
import { Composition } from "remotion";
import { KineticCommercial, KineticCommercialProps } from "./KineticCommercial";

const DEFAULT_PROPS: KineticCommercialProps = {
  brandName: "Kinetic",
  accentColor: "#FF4D1C",
  scenes: [
    {
      type: "hook",
      durationInFrames: 120,
      theme: "dark",
      line1: ["Stop", "guessing"],
      line2: ["your", "progress."],
      italicWord: "progress.",
    },
    {
      type: "statement",
      durationInFrames: 120,
      theme: "brand",
      line1: ["Built", "for"],
      line2: ["real", "momentum."],
      italicWord: "momentum.",
    },
    {
      type: "outro",
      durationInFrames: 120,
      theme: "light",
      subtitle: "by ALVRYX",
    },
  ],
};

export const RemotionRoot: React.FC = () => {
  return (
    <Composition
      id="KineticCommercial"
      component={KineticCommercial}
      fps={60}
      width={1920}
      height={1080}
      durationInFrames={360}
      defaultProps={DEFAULT_PROPS}
      calculateMetadata={({ props }) => {
        const total = (props.scenes || []).reduce((acc, s) => acc + (s.durationInFrames || 120), 0);
        return {
          durationInFrames: Math.max(60, total),
          fps: 60,
          width: 1920,
          height: 1080,
        };
      }}
    />
  );
};
