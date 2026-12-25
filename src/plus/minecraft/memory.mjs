/**
 * ZULVAKO — Persistent Minecraft Session Memory & Recipe Dependency Tracker
 * Explicitly separates observed facts from estimates.
 */

const DEFAULT_STATE = () => ({
  goal: null,
  subgoals: [],
  home_xyz: null,
  current_xyz: null,
  inventory: { observed: {}, estimated: {}, held_item: null, updated_at: null },
  known_stations: {},
  factory_layout: {},
  camera_calibration: { dx_per_90: 540, dy_per_90: 540, calibrated: false },
  last_action: null,
  last_verified_state: null,
  last_error: null,
  recovery_count: 0,
  health_last: null,
  updated_at: Date.now(),
});

export class MinecraftSessionMemory {
  constructor() {
    this.sessions = new Map();
  }

  _ensure(sessionId = "default") {
    const k = String(sessionId || "default");
    if (!this.sessions.has(k)) this.sessions.set(k, DEFAULT_STATE());
    return this.sessions.get(k);
  }

  get(sessionId = "default") {
    return { ok: true, session_id: sessionId, state: structuredClone(this._ensure(sessionId)) };
  }

  update(patch = {}, sessionId = "default") {
    const st = this._ensure(sessionId);
    if (patch.goal !== undefined) st.goal = patch.goal;
    if (Array.isArray(patch.subgoals)) st.subgoals = patch.subgoals;
    if (patch.home_xyz !== undefined) st.home_xyz = patch.home_xyz;
    if (patch.current_xyz !== undefined) st.current_xyz = patch.current_xyz;
    if (patch.known_stations && typeof patch.known_stations === "object") {
      Object.assign(st.known_stations, patch.known_stations);
    }
    if (patch.factory_layout && typeof patch.factory_layout === "object") {
      Object.assign(st.factory_layout, patch.factory_layout);
    }
    if (patch.camera_calibration && typeof patch.camera_calibration === "object") {
      Object.assign(st.camera_calibration, patch.camera_calibration);
    }
    if (patch.inventory && typeof patch.inventory === "object") {
      if (patch.inventory.observed) Object.assign(st.inventory.observed, patch.inventory.observed);
      if (patch.inventory.estimated) Object.assign(st.inventory.estimated, patch.inventory.estimated);
      if (patch.inventory.held_item !== undefined) st.inventory.held_item = patch.inventory.held_item;
      st.inventory.updated_at = Date.now();
    }
    if (patch.last_action !== undefined) st.last_action = patch.last_action;
    if (patch.last_verified_state !== undefined) st.last_verified_state = patch.last_verified_state;
    if (patch.last_error !== undefined) st.last_error = patch.last_error;
    if (typeof patch.recovery_count === "number") st.recovery_count = patch.recovery_count;
    if (patch.increment_recovery) st.recovery_count += 1;
    if (patch.health_last !== undefined) st.health_last = patch.health_last;
    st.updated_at = Date.now();
    return { ok: true, session_id: sessionId, state: structuredClone(st) };
  }

  reset(sessionId = "default") {
    const k = String(sessionId || "default");
    this.sessions.set(k, DEFAULT_STATE());
    return { ok: true, session_id: k, reset: true };
  }

  /**
   * Computes missing ingredients from a real observed recipe (never hardcodes modpack recipes).
   */
  planRecipeRequirements(recipe, sessionId = "default") {
    if (!recipe || !Array.isArray(recipe.ingredients)) {
      return {
        ok: false,
        error_code: "RECIPE_REQUIRED",
        error: "Debes pasar una receta observada desde EMI/JEI o mesa de trabajo con { item, ingredients }.",
      };
    }
    const st = this._ensure(sessionId);
    const observed = st.inventory.observed || {};
    const missing = [];
    const available = [];
    for (const ing of recipe.ingredients) {
      const id = String(ing.item || ing.name || "").trim();
      const need = Math.max(1, Number(ing.count || 1));
      const have = Number(observed[id]?.count ?? observed[id] ?? 0);
      if (have >= need) available.push({ item: id, need, have, source: observed[id] ? "observed" : "none" });
      else missing.push({ item: id, need, have, missing: need - have });
    }
    return {
      ok: true,
      target_item: recipe.item,
      ready: missing.length === 0,
      available,
      missing,
      next: missing.length > 0 ? ["gather_or_craft_missing", "emi.openRecipe"] : ["crafting.craft"],
    };
  }
}

export const globalGameMemory = new MinecraftSessionMemory();
