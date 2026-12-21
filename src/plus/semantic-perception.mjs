/**
 * ZULVAKO — SEMANTIC PERCEPTION BARREL
 * Modularized into ./perception/{classifiers,snapshot-ops}.mjs
 */
export {
  SemanticStateStore,
  globalSemanticStore,
  classifyZone,
  classifyColorName,
  classifyGeometry,
  toGridCell,
  inferRole,
  extractNumbers,
  detectLists,
} from "./perception/classifiers.mjs";
export {
  buildSemanticSnapshot,
  computeSpatialRelations,
  projectSemanticSnapshot,
  computeSemanticDelta,
  findInSemanticSnapshot,
} from "./perception/snapshot-ops.mjs";
