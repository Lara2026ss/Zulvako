/**
 * ZULVAKO — DTS GENERATOR BARREL
 * Modularized into ./dts/{formatters,search-and-validate}.mjs
 */
export { buildActionDtsLine } from "./dts/formatters.mjs";
export {
  searchCatalogDts,
  describeTargetsDts,
  validateActionArgs,
} from "./dts/search-and-validate.mjs";
