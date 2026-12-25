/**
 * ZULVAKO — Create Mod Machinery & Processing Helpers
 * Never fabricates internal game data not observable via UI/HUD/vision.
 */

export const CREATE_COMPONENTS = Object.freeze([
  "create:water_wheel",
  "create:large_water_wheel",
  "create:shaft",
  "create:cogwheel",
  "create:large_cogwheel",
  "create:mechanical_press",
  "create:depot",
  "create:mechanical_belt",
  "create:andesite_casing",
  "create:wrench",
]);

export function evaluateCreatePressSetup(obs = {}) {
  const f3 = obs.parsed || obs.f3 || {};
  const ocr = String(obs.ocr_text || "");
  const target = String(f3.target_block || "").toLowerCase();

  const mentionsPress = /mechanical_press|prensa\s+mec[aá]nica|create:mechanical_press/i.test(target + "\n" + ocr);
  const mentionsDepot = /depot|dep[oó]sito|create:depot/i.test(target + "\n" + ocr);
  const mentionsOverstressed = /overstressed|sobrecargado|not\s+enough\s+su|sin\s+energ[ií]a/i.test(ocr);
  const suMatch = ocr.match(/(\d+(?:[.,]\d+)?)\s*(?:SU|su|rpm|RPM)/);

  const pressY = obs.press_xyz?.y ?? null;
  const depotY = obs.depot_xyz?.y ?? null;
  let alignment = "unknown";
  if (pressY !== null && depotY !== null) {
    const dy = pressY - depotY;
    alignment = dy === 2 || dy === 1 ? "aligned_press_above_depot" : `misaligned_dy_${dy}`;
  }

  return {
    ok: true,
    components_known: CREATE_COMPONENTS,
    target_block: f3.target_block || null,
    press_detected: mentionsPress,
    depot_detected: mentionsDepot,
    alignment,
    power_state: mentionsOverstressed ? "overstressed_or_unpowered" : suMatch ? "powered_observed" : "unknown",
    observed_su_or_rpm: suMatch ? suMatch[0] : null,
    note: "Si los datos visuales no muestran SU o bloques, devuelve 'unknown' sin asumir estado interno.",
  };
}

export function createModCreateHelpers({ invoke, invokeInternal, sleep, recorder }) {
  return {
    components: CREATE_COMPONENTS,

    async inspectSetup(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const [hud, ocr] = await Promise.all([
        invokeInternal("desktop", "scanRegions", "", { preset: "minecraft_f3", ocr: true, ...winFilter }).catch(() => null),
        invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null),
      ]);
      return evaluateCreatePressSetup({
        parsed: hud?.parsed || null,
        ocr_text: ocr?.text || "",
        press_xyz: o.press_xyz || null,
        depot_xyz: o.depot_xyz || null,
      });
    },

    verifyPressOverDepot({ press_xyz, depot_xyz } = {}) {
      if (!press_xyz || !depot_xyz) {
        return { ok: true, aligned: "unknown", reason: "Faltan coordenadas observadas de press_xyz y depot_xyz." };
      }
      const sameXZ = Math.round(press_xyz.x) === Math.round(depot_xyz.x) && Math.round(press_xyz.z) === Math.round(depot_xyz.z);
      const dy = Math.round(press_xyz.y) - Math.round(depot_xyz.y);
      const aligned = sameXZ && (dy === 2 || dy === 1);
      return { ok: true, aligned, same_xz: sameXZ, dy, recommended_dy: 2 };
    },

    async checkRotation(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const watch = await invoke("desktop", "watch", "", {
        frames: Math.max(2, Number(o.frames || 3)),
        interval_ms: Number(o.interval_ms || 180),
        live: true,
        only_changed: false,
        ...winFilter,
      }).catch(() => null);
      const ocr = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null);
      const evalRes = evaluateCreatePressSetup({ ocr_text: ocr?.text || "" });
      return {
        ok: true,
        power_state: evalRes.power_state,
        observed_su_or_rpm: evalRes.observed_su_or_rpm,
        frames_captured: watch?.count ?? 0,
      };
    },

    async checkProcessing(opts = {}) {
      const o = opts && typeof opts === "object" ? opts : {};
      const winFilter = o.hwnd ? { hwnd: o.hwnd } : (o.window_title ? { window_title: o.window_title } : {});
      const waitMs = Math.max(400, Math.min(8000, Number(o.wait_ms || 2200)));
      const before = await invokeInternal("desktop", "captureDiff", "", { save_baseline: true, ...winFilter }).catch(() => null);
      await sleep(waitMs);
      const diff = before?.baseline_id
        ? await invokeInternal("desktop", "captureDiff", "", { baseline_id: before.baseline_id, baseline_path: before.baseline_path, auto_resize: true, ...winFilter }).catch(() => null)
        : null;
      const ocr = await invokeInternal("desktop", "ocr", "", { compact: true, include_text: true, ...winFilter }).catch(() => null);
      const sheetVisible = /iron\s+sheet|l[aá]mina\s+de\s+hierro|create:iron_sheet/i.test(String(ocr?.text || ""));
      recorder?.record({ action: "create.checkProcessing", params: { waitMs }, window_title: o.window_title, ok: Boolean(diff?.changed || sheetVisible) });
      return {
        ok: true,
        visual_changed: Boolean(diff?.changed),
        iron_sheet_observed: sheetVisible,
        verification_status: sheetVisible ? "confirmed_output" : diff?.changed ? "visual_activity_observed" : "unknown",
      };
    },
  };
}
