/**
 * ZALVRYX PLUS — PULSE X TO CAMERA RIG COMPILER (`pulse_to_camera`)
 * Converts a `pulse_run` execution trace (steps with elapsed_ms, op/verb, label, bbox & window_rect)
 * into `TimelineProjectV7`-ready `camera_keyframes`, `foley_events`, and `callout_suggestions`.
 */

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function extractBbox(step) {
  const b = step?.bbox || step?.result?.bbox || null;
  if (b && Number.isFinite(Number(b.width)) && Number.isFinite(Number(b.height)) && Number(b.width) > 0 && Number(b.height) > 0) {
    return {
      x: Number(b.x) || 0,
      y: Number(b.y) || 0,
      width: Number(b.width),
      height: Number(b.height),
    };
  }
  const rx = step?.result?.x ?? step?.x;
  const ry = step?.result?.y ?? step?.y;
  if (Number.isFinite(Number(rx)) && Number.isFinite(Number(ry))) {
    return { x: Number(rx) - 20, y: Number(ry) - 12, width: 40, height: 24 };
  }
  return null;
}

export function buildCameraFromPulseTrace(rawTrace = {}, opts = {}) {
  const trace = rawTrace?.data && Array.isArray(rawTrace.data.results) ? rawTrace.data : (rawTrace || {});
  const steps = Array.isArray(trace.results) ? trace.results : Array.isArray(trace.steps) ? trace.steps : [];

  const refRect = opts.window_rect || trace.window_rect || trace.capture_at_end?.bounds || {
    x: 0,
    y: 0,
    width: Number(opts.width || 1920),
    height: Number(opts.height || 1080),
  };
  const refX = Number(refRect.x) || 0;
  const refY = Number(refRect.y) || 0;
  const refW = Math.max(1, Number(refRect.width) || 1920);
  const refH = Math.max(1, Number(refRect.height) || 1080);

  const defaultZoom = clamp(Number(opts.zoom || 1.95), 1.2, 2.8);
  const minStepSec = clamp(Number(opts.min_step_sec ?? 0.65), 0.15, 4.0);
  const frameW = Number(opts.frame_width || 1920);
  const frameH = Number(opts.frame_height || 1080);

  const cameraKeyframes = [
    { at_sec: 0, x: 0, y: 0, norm_x: 0.5, norm_y: 0.5, zoom: 1.0, hold_sec: 0.25, easing: "spring" },
  ];
  const foleyEvents = [];
  const calloutSuggestions = [];

  let cursorSec = 0.25;
  let lastZoom = 1.0;

  for (let i = 0; i < steps.length; i++) {
    const st = steps[i] || {};
    const op = String(st.op || st.verb || st.action || "").toLowerCase();
    const rawDurSec = Number(st.elapsed_ms || 0) / 1000;
    const stepDur = Math.max(minStepSec, rawDurSec);
    const atSec = Number(cursorSec.toFixed(3));
    const bbox = extractBbox(st);
    const label = String(st.label || st.target || op || `Paso ${i + 1}`).trim();

    const isClick = op === "click" || op === "double_click" || op === "right_click" || op === "click_text";
    const isType = op === "fill" || op === "type" || op === "keyboard_type";

    if ((isClick || isType) && bbox) {
      const cx = bbox.x + bbox.width / 2;
      const cy = bbox.y + bbox.height / 2;
      const nx = clamp((cx - refX) / refW, 0.05, 0.95);
      const ny = clamp((cy - refY) / refH, 0.05, 0.95);
      const panX = Math.round((0.5 - nx) * frameW * 0.42);
      const panY = Math.round((0.5 - ny) * frameH * 0.42);
      const targetZoom = isType ? Math.min(2.2, defaultZoom + 0.15) : defaultZoom;

      if (Math.abs(targetZoom - lastZoom) >= 0.35) {
        foleyEvents.push({ preset: "whoosh", startSec: Number(Math.max(0, atSec - 0.12).toFixed(3)), volume: 0.38 });
      }
      cameraKeyframes.push({
        at_sec: atSec,
        x: panX,
        y: panY,
        norm_x: Number(nx.toFixed(3)),
        norm_y: Number(ny.toFixed(3)),
        zoom: Number(targetZoom.toFixed(2)),
        hold_sec: Number(Math.max(0.35, stepDur * 0.7).toFixed(3)),
        easing: "spring",
      });
      lastZoom = targetZoom;

      foleyEvents.push({
        preset: isType ? "typing" : "click",
        startSec: atSec,
        volume: isType ? 0.48 : 0.55,
      });

      calloutSuggestions.push({
        at_sec: atSec,
        dur_sec: Number(Math.max(0.8, stepDur).toFixed(3)),
        text: label,
        op,
      });
    } else if (op === "wait_until" || op === "wait" || op === "sleep") {
      if (lastZoom > 1.05 && stepDur >= 1.2) {
        foleyEvents.push({ preset: "whoosh", startSec: atSec, volume: 0.35 });
        cameraKeyframes.push({
          at_sec: atSec,
          x: 0,
          y: 0,
          norm_x: 0.5,
          norm_y: 0.5,
          zoom: 1.0,
          hold_sec: 0.3,
          easing: "spring",
        });
        lastZoom = 1.0;
      }
    } else if (op === "assert" || op === "read") {
      calloutSuggestions.push({
        at_sec: atSec,
        dur_sec: Number(Math.max(0.9, stepDur).toFixed(3)),
        text: label,
        op,
      });
    }

    cursorSec += stepDur;
  }

  const totalDurSec = Number(Math.max(1.2, cursorSec + 0.4).toFixed(3));
  if (lastZoom > 1.01) {
    const outAt = Number(Math.max(0.5, totalDurSec - 0.4).toFixed(3));
    foleyEvents.push({ preset: "whoosh", startSec: outAt, volume: 0.36 });
    cameraKeyframes.push({
      at_sec: outAt,
      x: 0,
      y: 0,
      norm_x: 0.5,
      norm_y: 0.5,
      zoom: 1.0,
      hold_sec: 0.4,
      easing: "spring",
    });
  }

  return {
    ok: true,
    style: "dev-screencast-pro",
    duration_sec: totalDurSec,
    window_rect: { x: refX, y: refY, width: refW, height: refH },
    camera_keyframes: cameraKeyframes,
    foley_events: foleyEvents,
    callout_suggestions: calloutSuggestions,
  };
}
