/**
 * ZULVAKO — Minecraft UI State Classifier
 * Classifies: world | pause_menu | inventory | chest | crafting_gui |
 * immersive_crafting | furnace | anvil | recipe_viewer | chat | unknown
 * + secondary states (e.g. expanded_top_bar, emi_search_focused)
 */

export const UI_STATES = Object.freeze([
  "world",
  "pause_menu",
  "inventory",
  "chest",
  "crafting_gui",
  "immersive_crafting",
  "furnace",
  "anvil",
  "recipe_viewer",
  "chat",
  "unknown",
]);

const PATTERNS = {
  pause_menu: /\b(game\s*menu|back\s*to\s*game|save\s*and\s*quit|men[uú]\s+del\s+juego|volver\s+al\s+juego|guardar\s+y\s+salir|options\.\.\.|opciones\.\.\.)\b/i,
  chat: /\b(type\s*to\s*chat|chat\s*settings|escribir\s+en\s+el\s+chat)\b/i,
  immersive_crafting: /\b(immersive|crafting\s*table\s*in\s*world|pick\s*up|craft\s*result|mesa\s+interactiva)\b/i,
  crafting_gui: /\b(crafting|fabricaci[oó]n|mesa\s+de\s+trabajo)\b/i,
  chest: /\b(chest|large\s*chest|cofre|cofre\s+grande|barrel|barril|shulker)\b/i,
  furnace: /\b(furnace|blast\s*furnace|smoker|horno|alto\s*horno|ahumador)\b/i,
  anvil: /\b(repair\s*&\s*name|anvil|yunque|reparar\s+y\s+nombrar)\b/i,
  recipe_viewer: /\b(emi|jei|rei|recipes|usages|buscar\s+en\s+emi|search\s+emi|mechanical\s+pressing|shaped\s+crafting)\b/i,
  inventory: /\b(inventory|inventario|survival|supervivencia|backpack|mochila)\b/i,
};

export function classifyMinecraftUiState(obs = {}) {
  const ocrText = String(obs.ocr_text || obs.text || "").trim();
  const f3 = obs.parsed || obs.f3 || {};
  const cursorVisible = Boolean(obs.cursor_visible);
  const topBarDetected = Boolean(obs.top_bar_detected || obs.expanded_top_bar);
  const hasHotbar = Boolean(obs.hotbar_detected || (obs.hotbar && obs.hotbar.count >= 5));
  const hasCrosshair = Boolean(obs.crosshair_detected);
  const hasRecipeGrid = Boolean(obs.recipe_panel_detected);
  const evidence = [];
  const secondary_states = [];

  if (topBarDetected) secondary_states.push("expanded_top_bar");
  if (obs.emi_search_focused) secondary_states.push("emi_search_focused");
  if (f3.f3_open) secondary_states.push("f3_debug_overlay");

  // Priority order: pause -> chat -> recipe_viewer -> crafting -> furnace/anvil/chest -> inventory -> world
  if (f3.paused || PATTERNS.pause_menu.test(ocrText)) {
    evidence.push("pause_menu_text_or_f3");
    return { ui_state: "pause_menu", secondary_states, confidence: 0.94, evidence, safe_for_camera: false, safe_for_text: false, regions: obs.regions || {} };
  }

  if (obs.chat_open || PATTERNS.chat.test(ocrText)) {
    evidence.push("chat_input_detected");
    return { ui_state: "chat", secondary_states, confidence: 0.88, evidence, safe_for_camera: false, safe_for_text: true, regions: obs.regions || {} };
  }

  if (obs.immersive_crafting_detected || PATTERNS.immersive_crafting.test(ocrText) || (topBarDetected && !PATTERNS.inventory.test(ocrText))) {
    evidence.push(topBarDetected ? "top_bar_immersive_overlay" : "immersive_crafting_cue");
    return { ui_state: "immersive_crafting", secondary_states, confidence: topBarDetected ? 0.85 : 0.78, evidence, safe_for_camera: false, safe_for_text: false, regions: obs.regions || {} };
  }

  if (hasRecipeGrid || (PATTERNS.recipe_viewer.test(ocrText) && !PATTERNS.crafting_gui.test(ocrText) && !PATTERNS.inventory.test(ocrText))) {
    evidence.push("recipe_viewer_overlay");
    return { ui_state: "recipe_viewer", secondary_states, confidence: 0.86, evidence, safe_for_camera: false, safe_for_text: Boolean(obs.emi_search_focused), regions: obs.regions || {} };
  }

  if (PATTERNS.crafting_gui.test(ocrText) || String(f3.gui_open || "").toLowerCase().includes("craft")) {
    evidence.push("crafting_gui_label");
    if (PATTERNS.recipe_viewer.test(ocrText)) secondary_states.push("recipe_viewer_sidebar");
    return { ui_state: "crafting_gui", secondary_states, confidence: 0.9, evidence, safe_for_camera: false, safe_for_text: Boolean(obs.emi_search_focused), regions: obs.regions || {} };
  }

  if (PATTERNS.furnace.test(ocrText)) {
    evidence.push("furnace_label");
    return { ui_state: "furnace", secondary_states, confidence: 0.88, evidence, safe_for_camera: false, safe_for_text: false, regions: obs.regions || {} };
  }

  if (PATTERNS.anvil.test(ocrText)) {
    evidence.push("anvil_label");
    return { ui_state: "anvil", secondary_states, confidence: 0.88, evidence, safe_for_camera: false, safe_for_text: false, regions: obs.regions || {} };
  }

  if (PATTERNS.chest.test(ocrText)) {
    evidence.push("chest_label");
    return { ui_state: "chest", secondary_states, confidence: 0.87, evidence, safe_for_camera: false, safe_for_text: false, regions: obs.regions || {} };
  }

  if (PATTERNS.inventory.test(ocrText) || String(f3.gui_open || "").toLowerCase().includes("invent")) {
    evidence.push("inventory_label");
    if (PATTERNS.recipe_viewer.test(ocrText)) secondary_states.push("recipe_viewer_sidebar");
    return { ui_state: "inventory", secondary_states, confidence: 0.9, evidence, safe_for_camera: false, safe_for_text: Boolean(obs.emi_search_focused), regions: obs.regions || {} };
  }

  if (!cursorVisible && (hasHotbar || hasCrosshair || f3.xyz || f3.facing)) {
    evidence.push(f3.xyz ? "f3_world_telemetry" : "hotbar_or_crosshair_no_cursor");
    return { ui_state: "world", secondary_states, confidence: 0.88, evidence, safe_for_camera: true, safe_for_text: false, regions: obs.regions || {} };
  }

  return {
    ui_state: "unknown",
    secondary_states,
    confidence: 0.3,
    evidence: ["insufficient_visual_cues"],
    safe_for_camera: false,
    safe_for_text: false,
    regions: obs.regions || {},
  };
}
