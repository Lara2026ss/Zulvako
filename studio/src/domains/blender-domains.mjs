/**
 * BLENDER 3D + ROBLOX PIPELINE DOMAINS v3.0 (BARREL)
 * Preserves registerBlenderDomains() while delegating to ./blender/*.
 */
import { registerBlenderCoreDomain } from "./blender/blender-core-domain.mjs";
import { registerBlenderStudioDomain } from "./blender/blender-studio-domain.mjs";
import { registerPipelineDomain } from "./blender/pipeline-domain.mjs";
import { registerBlenderHdDomain } from "./blender/blender-hd-domain.mjs";
import { registerBlenderEngineDomain } from "./blender/blender-engine-domain.mjs";

import { registerBlenderNextDomain } from './blender/blender-next-domain.mjs';

function registerLegacy(kernel) {
  registerBlenderCoreDomain(kernel);
  registerBlenderStudioDomain(kernel);
  registerPipelineDomain(kernel);
  registerBlenderHdDomain(kernel);
  registerBlenderEngineDomain(kernel);
}

export function registerBlenderDomains(kernel) {
  if (process.env.ZULVAKO_BLENDER_NEXT === '1') return registerBlenderNextDomain(kernel, registerLegacy);
  return registerLegacy(kernel);
}