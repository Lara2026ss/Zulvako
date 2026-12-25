/**
 * ZULVAKO — PULSE X DOMAIN BARREL
 * Modularized into ./pulse-x/{service-client,actions-part1,actions-part2}.mjs
 */
export {
  SHUNX_EXE,
  SHUNX_PORT,
  SHUNX_URL,
  PULSE_X_EXE,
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

export const shunx_run = PULSE_X_ACTIONS_PART1.pulse_run;
export const shunx_see = PULSE_X_ACTIONS_PART1.pulse_see;
export const shunx_act = PULSE_X_ACTIONS_PART2.pulse_act;
export const shunx_service = PULSE_X_ACTIONS_PART2.pulse_service;

export const PULSE_X_ACTIONS = {
  ...PULSE_X_ACTIONS_PART1,
  ...PULSE_X_ACTIONS_PART2,
  shunx_run,
  shunx_see,
  shunx_act,
  shunx_service,
};
export { PULSE_X_LEGACY_ALIASES };
