/**
 * WORLD & ENGINE DOMAINS v2.0 (BARREL)
 * Preserves registerWorldDomains() while delegating to ./roblox-world/*.
 */
import { registerWorldTerrainLightingDomains } from "./roblox-world/world-terrain-lighting.mjs";
import { registerUiAndAssetsDomains } from "./roblox-world/ui-assets.mjs";
import { registerPhysicsSelectionPlaytestDomains } from "./roblox-world/physics-selection-playtest.mjs";

export function registerWorldDomains(kernel) {
  registerWorldTerrainLightingDomains(kernel);
  registerUiAndAssetsDomains(kernel);
  registerPhysicsSelectionPlaytestDomains(kernel);
}
