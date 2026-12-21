/**
 * ZULVAKO — CDP BRIDGE BARREL
 * Modularized into ./cdp/{transport,actions}.mjs
 */
export {
  redactSensitiveUrlParams,
  bumpDomGeneration,
  validateSnapshotRef,
} from "./cdp/transport.mjs";
export {
  cdpStatus,
  cdpLaunch,
  cdpCloseTab,
  cdpStop,
  cdpTargets,
  cdpOpen,
  cdpDom,
  cdpClick,
  cdpFill,
  cdpEval,
  cdpScreenshot,
  CDP_ACTIONS,
} from "./cdp/actions.mjs";
