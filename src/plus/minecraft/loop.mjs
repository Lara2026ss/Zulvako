/**
 * ZULVAKO — Autonomous Observe -> Decide -> Act -> Verify Loop Helper
 */

export function createAutonomousLoop({ game, memory, inputGuard, recorder, sleep }) {
  return {
    async run(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const maxSteps = Math.max(1, Math.min(50, Number(o.max_steps || 10)));
      const maxMs = Math.max(1000, Math.min(115000, Number(o.timeout_ms || 45000)));
      const stepFn = typeof o.decide === "function" ? o.decide : null;
      if (!stepFn) {
        return { ok: false, error_code: "INVALID_ARGUMENT", error: "loop.run requiere una función decide(observation, stepIndex)." };
      }

      const startedAt = Date.now();
      const trace = [];
      let stuckCount = 0;

      for (let i = 0; i < maxSteps; i++) {
        if (Date.now() - startedAt > maxMs) {
          return { ok: false, stop_reason: "timeout", steps_executed: i, trace };
        }
        const obs = await game.observe({
          window_title: o.window_title,
          hwnd: o.hwnd,
          hud: o.hud !== false,
          frames: 1,
        });

        // Health drop / damage pause guard
        if (o.health_check && obs.health !== undefined && o.min_health !== undefined && obs.health <= o.min_health) {
          return { ok: false, stop_reason: "low_health_pause", health: obs.health, steps_executed: i, last_observation: obs, trace };
        }

        const decision = await stepFn(obs, i);
        if (!decision || decision.stop) {
          return { ok: true, stop_reason: decision?.reason || "goal_reached", steps_executed: i, last_observation: obs, trace };
        }

        const res = Array.isArray(decision.steps) && decision.steps.length > 0
          ? await game.actAndObserve(decision.steps, { window_title: o.window_title, hwnd: o.hwnd, settle_ms: decision.settle_ms || 120 })
          : { ok: true, action: { skipped: true }, observation: obs };

        const changed = Boolean(res?.observation?.changed);
        if (!changed) stuckCount += 1;
        else stuckCount = 0;

        trace.push({ step: i + 1, label: decision.label || "step", changed, ui_state: res?.observation?.ui_state || "unknown" });
        memory?.update({ last_action: decision.label || `step_${i + 1}`, last_verified_state: res?.observation?.ui_state || null });
        recorder?.record({ action: `loop.step:${decision.label || i + 1}`, window_title: o.window_title, ok: Boolean(res.ok) });

        if (stuckCount >= Number(o.max_stuck || 3)) {
          return { ok: false, stop_reason: "stuck_detected", stuck_count: stuckCount, steps_executed: i + 1, last_observation: res.observation, trace };
        }
        if (Number(o.interval_ms) > 0) await sleep(Number(o.interval_ms));
      }

      return { ok: true, stop_reason: "max_steps_reached", steps_executed: maxSteps, trace };
    },
  };
}
