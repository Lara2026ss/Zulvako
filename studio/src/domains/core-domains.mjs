/**
 * CORE DOMAINS v2.0: Studio, Instances, Properties, Scripts, Luau (BARREL)
 * Preserves registerCoreDomains() while delegating to ./roblox-core/*.
 */
import { registerStudioDomain } from "./roblox-core/studio-domain.mjs";
import { registerInstancesAndPropertiesDomains } from "./roblox-core/instances-properties-domain.mjs";
import { registerScriptsAndLuauDomains } from "./roblox-core/scripts-luau-domain.mjs";

export function registerCoreDomains(kernel) {
  registerStudioDomain(kernel);
  registerInstancesAndPropertiesDomains(kernel);
  registerScriptsAndLuauDomains(kernel);
}
