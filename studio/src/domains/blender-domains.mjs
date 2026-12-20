/**
 * BLENDER 3D + ROBLOX PIPELINE DOMAINS v3.0 (BARREL)
 * Preserves registerBlenderDomains() while delegating to ./blender/*.
 */
import { registerBlenderCoreDomain } from "./blender/blender-core-domain.mjs";
import { registerBlenderStudioDomain } from "./blender/blender-studio-domain.mjs";
import { registerPipelineDomain } from "./blender/pipeline-domain.mjs";
import { registerBlenderHdDomain } from "./blender/blender-hd-domain.mjs";

export function registerBlenderDomains(kernel) {
  registerBlenderCoreDomain(kernel);
  registerBlenderStudioDomain(kernel);
  registerPipelineDomain(kernel);
  registerBlenderHdDomain(kernel);
}
