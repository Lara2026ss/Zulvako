/**
 * ZULVAKO — PULSE X DOMAIN BARREL
 * Modularized into ./pulse-x/{service-client,actions-part1,actions-part2}.mjs
 */
export {
  PULSE_X_PORT,
  PULSE_X_URL,
  getPulseConfigPath,
  loadPulseConfig,
  savePulseConfig,
  applyPulseConfigLive,
  ensurePulseXService,
  notifyHudStateBestEffort,
  callPulseXService,
} from "./pulse-x/service-client.mjs";
import { PULSE_X_ACTIONS_PART1 } from "./pulse-x/actions-part1.mjs";
import { PULSE_X_ACTIONS_PART2, PULSE_X_LEGACY_ALIASES } from "./pulse-x/actions-part2.mjs";

export const PULSE_X_ACTIONS = {
  ...PULSE_X_ACTIONS_PART1,
  ...PULSE_X_ACTIONS_PART2,
};
export { PULSE_X_LEGACY_ALIASES };
