/**
 * ZULVAKO v9.7.3 — CODE MODE VM SDK FACADES
 * Constructs SDK, Proxy, Promise, Error, and JSON.parse 100% INSIDE the node:vm realm.
 */

export const VM_PREFIX_PART1 = `(function(__bridgeCall, __hostLog) {
    const _Promise = Promise;
    const _Error = Error;
    const _parse = JSON.parse;
    const _stringify = JSON.stringify;
    const _Proxy = Proxy;
    const _Set = Set;

    function invoke(kind, a, b, payload) {
      return new _Promise((resolve, reject) => {
        __bridgeCall(
          kind,
          String(a ?? ""),
          String(b ?? ""),
          payload === undefined ? "{}" : _stringify(payload),
          (jsonStr) => {
            try { resolve(_parse(jsonStr)); } catch (e) { reject(new _Error(String(e))); }
          },
          (errStr) => reject(new _Error(String(errStr)))
        );
      });
    }
    function invokeInternal(kind, a, b, payload) {
      return invoke("internal:" + kind, a, b, payload);
    }

    const zulvako = new _Proxy({}, {
      get(_t, dom) {
        const d = String(dom);
        return new _Proxy({}, {
          get(_t2, act) {
            const a = String(act);
            return (args = {}) => invoke("zulvako", d, a, args);
          }
        });
      }
    });

    const plugins = new _Proxy({}, {
      get(_t, plugName) {
        const p = String(plugName);
        return new _Proxy({}, {
          get(_t2, act) {
            const a = String(act);
            return (args = {}) => invoke("plugin", p, a, args);
          }
        });
      }
    });

    const _mouseArgs = (op, x, y, opts) => {
      const extra = (o) => (o && typeof o === "object" && !Array.isArray(o) ? o : {});
      if (x === undefined || x === null) return { op, ...extra(y), ...extra(opts) };
      if (typeof x === "object") return { op, ...extra(x), ...extra(y) };
      if (typeof x === "string") return { op, button: x, ...extra(y) };
      if (typeof x === "number" && typeof y === "number") return { op, x, y, ...extra(opts) };
      throw new _Error("desktop.mouse." + op + ": firma inválida. Usa (x, y, opts?) | (opts?) usando el cursor actual | ('left'|'right'|'middle', opts?).");
    };
    const desktop = {
      status: () => invoke("desktop", "status", "", {}),
      windows: (titleFilter = "") => invoke("desktop", "windows", "", { titleFilter }),
      launch: (exe, opts = {}) => invoke("desktop", "launch", "", { exe, ...opts }),
      focus: (selector, opts = {}) => invoke("desktop", "focus", "", typeof selector === "number" ? { hwnd: selector, ...opts } : typeof selector === "string" ? { window_title: selector, ...opts } : { ...(selector || {}), ...opts }),
      close: (selector, opts = {}) => invoke("desktop", "close", "", typeof selector === "number" ? { hwnd: selector, ...opts } : typeof selector === "string" ? { window_title: selector, ...opts } : { ...(selector || {}), ...opts }),
      captureScreen: (opts = {}) => invoke("desktop", "captureScreen", "", opts),
      viewImage: (p, opts = {}) => invoke("desktop", "viewImage", "", typeof p === "string" ? { path: p, ...(opts || {}) } : (p || {})),
      inspectImage: (p, opts = {}) => invoke("desktop", "viewImage", "", typeof p === "string" ? { path: p, ...(opts || {}) } : (p || {})),
      ocr: (opts = {}) => invoke("desktop", "ocr", "", typeof opts === "string" ? { window_title: opts } : (opts || {})),
      understand: (opts = {}) => invoke("desktop", "understand", "", typeof opts === "string" ? { window_title: opts } : (opts || {})),
      hud: (opts = {}) => invoke("desktop", "hud", "", typeof opts === "boolean" ? { enabled: opts } : typeof opts === "string" ? { mode: opts } : (opts || {})),
      scanRegions: (opts = {}) => invoke("desktop", "scanRegions", "", typeof opts === "string" ? { preset: opts } : (opts || {})),
      sceneMap: (opts = {}) => invoke("desktop", "sceneMap", "", typeof opts === "string" ? { window_title: opts } : (opts || {})),
      findColorBlobs: (opts = {}) => invoke("desktop", "findColorBlobs", "", typeof opts === "string" ? { preset: opts } : (opts || {})),
      captureDiff: (opts = {}) => invoke("desktop", "captureDiff", "", typeof opts === "string" ? { baseline_path: opts } : (opts || {})),
      perceive: (opts = {}) => invoke("desktop", "perceive", "", typeof opts === "string" ? { window_title: opts } : (opts || {})),
      delta: (opts = {}) => invoke("desktop", "delta", "", typeof opts === "string" ? { since_id: opts } : (opts || {})),
      findSemantic: (query, opts = {}) => invoke("desktop", "findSemantic", "", typeof query === "string" ? { query, ...(opts || {}) } : (query || {})),
      inspect: (opts = {}) => invoke("desktop", "inspect", "", typeof opts === "string" ? { facet: opts } : (opts || {})),
      findHotbar: async (opts = {}) => {
        const o = opts && typeof opts === "object" ? opts : {};
        const nativeRes = await invoke("desktop", "findHotbar", "", o).catch(() => null);
        const nd = nativeRes?.data || nativeRes;
        if (nd && nd.ok && Array.isArray(nd.slots) && nd.slots.length > 0) return nd;
        // Fallback to dark_slot blob band if native periodicity found nothing
        const r = await invoke("desktop", "findColorBlobs", "", { preset: "dark_slot", min_area: 500, max_results: 24, ...o });
        const blobs = (r?.blobs || r?.data?.blobs || []);
        if (blobs.length === 0) return { ok: Boolean(r?.ok !== false), method: "fallback_blobs", count: 0, slots: [] };
        const maxY = Math.max(...blobs.map((b) => Number(b.cy || 0)));
        const band = blobs
          .filter((b) => Math.abs(Number(b.cy || 0) - maxY) <= 45 && b.w >= 28 && b.w <= 130 && b.h >= 24 && b.h <= 130)
          .sort((a, b) => a.cx - b.cx)
          .map((b, i) => ({ slot: i + 1, x: b.x, y: b.y, w: b.w, h: b.h, cx: b.cx, cy: b.cy, screen_x: b.screen_x ?? b.cx, screen_y: b.screen_y ?? b.cy, active: false, has_icon: false, confidence: 0.45, color_hex: b.color_hex }));
        return { ok: true, method: "fallback_blobs", count: band.length, slots: band };
      },
      calibrateGrid: async (opts = {}) => {
        const o = opts && typeof opts === "object" ? opts : {};
        const x = Number(o.x);
        const y = Number(o.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: "desktop.calibrateGrid requiere { x, y } numéricos." };
        const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
        const ignoreRegions = Array.isArray(o.ignore_regions) ? [...o.ignore_regions] : [];
        if (o.tool_click && Number.isFinite(Number(o.tool_click.x)) && Number.isFinite(Number(o.tool_click.y))) {
          const tw = Number(o.tool_click.w || 64), th = Number(o.tool_click.h || 64);
          ignoreRegions.push({ x: Math.round(Number(o.tool_click.x) - tw / 2), y: Math.round(Number(o.tool_click.y) - th / 2), w: tw, h: th });
        }
        const regionOpt = o.work_region ? { region: o.work_region } : (o.region ? { region: o.region } : {});
        const base = await invokeInternal("desktop", "captureDiff", "", { save_baseline: true, ...winFilter, ...regionOpt });
        if (!base?.ok && !base?.data?.ok) return base;
        const baseId = base.baseline_id || base.data?.baseline_id;
        const basePath = base.baseline_path || base.data?.baseline_path || "";
        await invoke("desktop", "mouse", "", { op: "click", x, y, mode: o.mode || "game", physical: o.physical !== false, focus: true, ...winFilter });
        await sleep(Number(o.settle_ms || 220));
        const diff = await invokeInternal("desktop", "captureDiff", "", {
          baseline_id: baseId,
          baseline_path: basePath,
          auto_resize: true,
          threshold: o.threshold || 22,
          min_area: o.min_area || 64,
          ignore_regions: ignoreRegions,
          ...winFilter,
          ...regionOpt,
        });
        const d = diff?.data || diff || {};
        const maxRadius = Number(o.max_radius_px || 140);
        const boxes = Array.isArray(d.changed_boxes) ? d.changed_boxes : [];
        const scored = boxes
          .filter((b) => {
            const aspect = Number(b.w || 1) / Math.max(1, Number(b.h || 1));
            // Filter out ultra-thin UI strips / player list sidebars
            return !(aspect > 4.5 || aspect < 0.22);
          })
          .map((b) => {
            const dist = Math.hypot((b.cx ?? (b.x + b.w / 2)) - x, (b.cy ?? (b.y + b.h / 2)) - y);
            const inRadius = dist <= maxRadius;
            const score = (inRadius ? 10000 : 0) - dist * 10 + Math.min(2000, Number(b.area || 0) * 0.25);
            return { b, dist: Math.round(dist * 10) / 10, inRadius, score };
          })
          .sort((a, b) => b.score - a.score);
        const pick = scored[0] || null;
        const top = pick ? pick.b : null;
        const confidence = pick ? (pick.inRadius ? Math.max(0.55, Math.round((1 - pick.dist / (maxRadius * 1.5)) * 100) / 100) : 0.25) : 0.0;
        return {
          ok: Boolean(d.ok !== false),
          placed: Boolean(d.changed && top),
          bbox: top,
          step_px_x: top ? top.w : null,
          step_px_y: top ? top.h : null,
          distance_from_click_px: pick ? pick.dist : null,
          counter_delta: o.counter_delta ?? null,
          confidence,
          changed_ratio: d.changed_ratio ?? 0,
          baseline_id: baseId,
          baseline_path: basePath,
          current_path: d.current_path || "",
        };
      },
      live: {
        start: (opts = {}) => invoke("desktop", "live", "", { op: "start", ...(opts || {}) }),
        stop: () => invoke("desktop", "live", "", { op: "stop" }),
        status: () => invoke("desktop", "live", "", { op: "status" }),
        frame: (opts = {}) => invoke("desktop", "live", "", { op: "frame", ...(opts || {}) }),
        peek: (opts = {}) => invoke("desktop", "live", "", { op: "peek", return_image: true, include_scene_map: true, ...(opts || {}) }),
        waitForChange: (opts = {}) => invoke("desktop", "live", "", { op: "wait_for_change", ...(opts || {}) }),
        watch: (opts = {}) => invoke("desktop", "live", "", { op: "watch", ...(opts || {}) }),
      },
      see: (opts = {}) => invoke("desktop", "see", "", typeof opts === "string" ? { window_title: opts } : (opts || {})),
      pastePrompt: (opts = {}) => invoke("desktop", "pastePrompt", "", typeof opts === "string" ? { text: opts } : (opts || {})),
      typeInstant: (textOrOpts, opts = {}) => invoke("desktop", "typeInstant", "", typeof textOrOpts === "string" ? { text: textOrOpts, ...(opts || {}) } : (textOrOpts || {})),
      sendKeys: (keys, opts = {}) => invoke("desktop", "sendKeys", "", { keys, ...(opts || {}) }),
      hotkey: (keys, opts = {}) => invoke("desktop", "sendKeys", "", { keys, ...(opts || {}) }),
      clickText: (text, opts = {}) => invoke("desktop", "clickText", "", typeof text === "string" ? { text, ...(opts || {}) } : (text || {})),
      findTarget: (query, opts = {}) => invoke("desktop", "findTarget", "", typeof query === "string" ? { query, ...(opts || {}) } : (query || {})),
      mouse: {
        pos: (opts = {}) => invoke("desktop", "mouse", "", { op: "cursor_position", ...(opts || {}) }),
        position: (opts = {}) => invoke("desktop", "mouse", "", { op: "cursor_position", ...(opts || {}) }),
        move: (x, y, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_move", x, y, ...(opts || {}) }),
        moveRelative: (dx, dy, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_move_relative", dx, dy, ...(opts || {}) }),
        click: (x, y, opts = {}) => invoke("desktop", "mouse", "", _mouseArgs("click", x, y, opts)),
        doubleClick: (x, y, opts = {}) => invoke("desktop", "mouse", "", _mouseArgs("double_click", x, y, opts)),
        rightClick: (x, y, opts = {}) => invoke("desktop", "mouse", "", _mouseArgs("right_click", x, y, opts)),
        middleClick: (x, y, opts = {}) => invoke("desktop", "mouse", "", _mouseArgs("middle_click", x, y, opts)),
        down: (button = "left", x, y, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_down", button, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), ...(opts || {}) }),
        up: (button = "left", x, y, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_up", button, ...(x !== undefined ? { x } : {}), ...(y !== undefined ? { y } : {}), ...(opts || {}) }),
        drag: (fromX, fromY, toX, toY, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_drag", from_x: fromX, from_y: fromY, to_x: toX, to_y: toY, ...(opts || {}) }),
        hold: (opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_hold", ...(opts || {}) }),
        wheel: (delta = -360, opts = {}) => invoke("desktop", "mouse", "", { op: "mouse_wheel", delta, ...(opts || {}) }),
      },
      keys: {
        hold: (key, opts = {}) => invoke("desktop", "keys", "", typeof key === "string" ? { op: "key_hold", key, ...(opts || {}) } : { op: "key_hold", ...(key || {}) }),
        cancelHolds: (holdId) => invoke("desktop", "keys", "", { op: "hold_cancel", ...(holdId ? { hold_id: holdId } : {}) }),
        status: () => invoke("desktop", "keys", "", { op: "hold_status" }),
      },
      camera: {
        rotate: (dx, dy, opts = {}) => invoke("desktop", "mouse", "", { op: "camera_rotate", dx, dy, ...(opts || {}) }),
      },
      game: {
        click: (x, y, opts = {}) => {
          const base = _mouseArgs("click", x, y, opts);
          return invoke("desktop", "mouse", "", { mode: "game", physical: true, focus: true, raw_input: true, hold_ms: 115, settle_ms: 28, ...base });
        },
        place: async (opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const holdMs = Math.max(40, Math.min(1000, Number(o.hold_ms || 120)));
          const button = o.button || "right";
          const winFilter = { ...(o.window_title ? { window_title: o.window_title } : {}), ...(o.hwnd ? { hwnd: o.hwnd } : {}) };
          const coords = {};
          if (o.x !== undefined) coords.x = o.x;
          if (o.y !== undefined) coords.y = o.y;
          const capMode = o.capture_mode || "auto";
          let beforeHud = null;
          let beforeTarget = null;
          if (o.verify_target_change) {
            beforeHud = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: capMode, ...winFilter });
            beforeTarget = beforeHud?.parsed?.target_block ?? null;
          }
          await invoke("desktop", "mouse", "", { op: "mouse_down", button, mode: "game", physical: true, focus: true, ...coords, ...winFilter });
          try {
            await sleep(holdMs);
          } finally {
            await invokeInternal("desktop", "mouse", "", { op: "mouse_up", button, mode: "game", physical: true, ...winFilter });
          }
          if (o.verify_target_change) {
            await sleep(Math.max(40, Number(o.settle_ms || 90)));
            const afterHud = await invokeInternal("desktop", "scanRegions", "", {
              preset: "minecraft_f3",
              ocr: true,
              capture_mode: capMode,
              ...(o.capture_after || o.include_image ? { include_image: true } : {}),
              ...winFilter,
            });
            const afterTarget = afterHud?.parsed?.target_block ?? null;
            const bKey = beforeTarget ? _stringify(beforeTarget) : "";
            const aKey = afterTarget ? _stringify(afterTarget) : "";
            const changed = bKey !== aKey && (Boolean(beforeTarget) || Boolean(afterTarget));
            let reason_hint = null;
            if (!changed) {
              if (afterHud?.parsed?.paused) reason_hint = "paused";
              else if (afterHud?.parsed?.gui_open) reason_hint = "gui_open";
              else if (!beforeTarget && !afterTarget) reason_hint = "no_target_in_reach";
              else reason_hint = "same_block";
            }
            return {
              ok: true,
              hold_ms: holdMs,
              button,
              target_before: beforeTarget,
              target_after: afterTarget,
              target_changed: changed,
              ...(reason_hint ? { reason_hint } : {}),
              capture_mode_used: afterHud?.capture_mode_used || afterHud?.capture_mode || null,
            };
          }
          return { ok: true, hold_ms: holdMs, button };
        },
        holdKey: (key, durationMs = 1000, opts = {}) => invoke("desktop", "keys", "", { op: "key_hold", key, duration_ms: durationMs, mode: "game", ...(opts || {}) }),
        press: (key, holdMs = 100, opts = {}) => invoke("desktop", "keys", "", { op: "key_hold", key: String(key || ""), duration_ms: Math.max(20, Number(holdMs) || 100), mode: "game", ...(opts || {}) }),
        mine: async (ms = 800, opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const button = o.button || "left";
          const coords = {};
          if (o.x !== undefined) coords.x = o.x;
          if (o.y !== undefined) coords.y = o.y;
          const dur = Math.max(40, Number(ms) || 800);
          await invoke("desktop", "mouse", "", { op: "mouse_down", button, mode: "game", physical: true, focus: true, ...coords, ...o });
          try {
            await sleep(dur);
          } finally {
            await invokeInternal("desktop", "mouse", "", { op: "mouse_up", button, mode: "game", physical: true, ...o });
          }
          return { ok: true, mined_ms: dur, button };
        },
        clearAndType: async (text, opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          await invoke("desktop", "sendKeys", "", { keys: ["ctrl+a", "backspace"], physical: true, mode: "game", ...o });
          return invokeInternal("desktop", "typeInstant", "", { text: String(text ?? ""), ...o });
        },
        hudRead: (opts = {}) => invoke("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: "auto", ...(opts || {}) }),
        scanRegions: (opts = {}) => invoke("desktop", "scanRegions", "", typeof opts === "string" ? { preset: opts, capture_mode: "auto" } : { capture_mode: "auto", ...(opts || {}) }),
        turnTo: async (opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const hasYaw = o.yaw !== undefined && o.yaw !== null;
          const hasPitch = o.pitch !== undefined && o.pitch !== null;
          const tol = Math.max(0.5, Number(o.tolerance_deg || 1.5));
          const maxIters = Math.max(1, Math.min(8, Number(o.max_iters || 5)));
          const dxPer90 = Number(o.dx_per_90 || 540);
          const dyPer90 = Number(o.dy_per_90 || dxPer90);
          const winFilter = { ...(o.window_title ? { window_title: o.window_title } : {}), ...(o.hwnd ? { hwnd: o.hwnd } : {}) };
          const wrap180 = (a) => {
            let d = ((a + 180) % 360 + 360) % 360 - 180;
            return d;
          };
          let lastFacing = null;
          let iters = 0;
          for (let i = 0; i < maxIters; i++) {
            iters = i + 1;
            const hud = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: o.capture_mode || "auto", ...winFilter });
            lastFacing = hud?.parsed?.facing || null;
            if (!lastFacing || (lastFacing.yaw === null && lastFacing.pitch === null)) break;
            const errYaw = hasYaw && lastFacing.yaw !== null ? wrap180(Number(o.yaw) - lastFacing.yaw) : 0;
            const errPitch = hasPitch && lastFacing.pitch !== null ? (Number(o.pitch) - lastFacing.pitch) : 0;
            if (Math.abs(errYaw) <= tol && Math.abs(errPitch) <= tol) {
              return { ok: true, converged: true, iterations: iters, facing: lastFacing, err_yaw: errYaw, err_pitch: errPitch };
            }
            const dx = Math.round((errYaw / 90) * dxPer90);
            const dy = Math.round((errPitch / 90) * dyPer90);
            if (dx === 0 && dy === 0) break;
            await invokeInternal("desktop", "mouse", "", { op: "camera_rotate", dx, dy, right_hold: Boolean(o.right_hold), mode: "game", steps: 8, duration_ms: 120 });
            await sleep(Math.max(40, Number(o.settle_ms || 90)));
          }
          return { ok: true, converged: false, iterations: iters, facing: lastFacing };
        },
        turnDeg: async (deg = 90, opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const dxPer90 = Number(o.dx_per_90 || 540);
          const dx = Math.round((Number(deg) / 90) * dxPer90);
          const winFilter = { ...(o.window_title ? { window_title: o.window_title } : {}), ...(o.hwnd ? { hwnd: o.hwnd } : {}) };
          if (o.closed_loop !== false) {
            const before = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: o.capture_mode || "auto", ...winFilter });
            const startYaw = before?.parsed?.facing?.yaw;
            if (startYaw !== null && startYaw !== undefined) {
              const targetYaw = ((startYaw + Number(deg) + 180) % 360 + 360) % 360 - 180;
              await invoke("desktop", "mouse", "", { op: "camera_rotate", dx, dy: Number(o.dy || 0), right_hold: Boolean(o.right_hold), mode: "game", steps: Math.max(4, Math.min(40, Number(o.steps || 12))), duration_ms: Math.max(40, Math.min(1200, Number(o.duration_ms || 180))) });
              await sleep(Math.max(40, Number(o.settle_ms || 90)));
              const after = await invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, capture_mode: o.capture_mode || "auto", ...winFilter });
              const endYaw = after?.parsed?.facing?.yaw;
              if (endYaw !== null && endYaw !== undefined) {
                const err = ((targetYaw - endYaw + 180) % 360 + 360) % 360 - 180;
                if (Math.abs(err) > Number(o.tolerance_deg || 2.0)) {
                  const corrDx = Math.round((err / 90) * dxPer90);
                  await invokeInternal("desktop", "mouse", "", { op: "camera_rotate", dx: corrDx, dy: 0, right_hold: Boolean(o.right_hold), mode: "game", steps: 6, duration_ms: 90 });
                }
              }
              return { ok: true, deg: Number(deg), start_yaw: startYaw, target_yaw: targetYaw, end_yaw: endYaw ?? null, closed_loop: true };
            }
          }
          return invoke("desktop", "mouse", "", {
            op: "camera_rotate",
            dx,
            dy: Number(o.dy || 0),
            right_hold: Boolean(o.right_hold),
            mode: "game",
            steps: Math.max(4, Math.min(40, Number(o.steps || 12))),
            duration_ms: Math.max(40, Math.min(1200, Number(o.duration_ms || 180))),
          });
        },
        scanGrid: async (opts = {}) => {
          const o = opts && typeof opts === "object" ? opts : {};
          const x0 = Number(o.x0 || 0);
          const y0 = Number(o.y0 || 0);
          const cols = Math.max(1, Math.min(12, Number(o.cols || 9)));
          const rows = Math.max(1, Math.min(8, Number(o.rows || 1)));
          const cellW = Math.max(8, Number(o.cell_w || 36));
          const cellH = Math.max(8, Number(o.cell_h || 36));
          const settleMs = Math.max(30, Math.min(600, Number(o.settle_ms || 75)));
          const hideF3 = Boolean(o.hide_f3);
          const readTooltips = Boolean(o.read_tooltips);
          const winFilter = { ...(o.window_title ? { window_title: o.window_title } : {}), ...(o.hwnd ? { hwnd: o.hwnd } : {}) };
          if (hideF3) {
            await invokeInternal("desktop", "keys", "", { op: "key_hold", key: "F3", duration_ms: 120, mode: "game", ...winFilter });
            await sleep(90);
          }
          try {
            // 1 single in-memory capture counts as ONLY 1 user call!
            const gridRes = await invoke("desktop", "scanRegions", "", {
              ocr: false,
              capture_mode: o.capture_mode || "auto",
              grid: { x0, y0, cols, rows, cell_w: cellW, cell_h: cellH },
              ...winFilter,
            });
            const cells = Array.isArray(gridRes?.cells) ? gridRes.cells : [];
            if (!readTooltips) {
              return { ok: true, single_capture: true, rows, cols, hide_f3: hideF3, capture_mode_used: gridRes?.capture_mode_used || gridRes?.capture_mode || null, cells };
            }
`;
