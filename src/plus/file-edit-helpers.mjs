/**
 * ZULVAKO — FILE EDIT HELPERS BARREL
 * Modularized into ./file-edit/{undo-and-meta,read-and-search,mutate-and-check}.mjs
 */
export { undoLastEdit, sha256Short } from "./file-edit/undo-and-meta.mjs";
export { readFileLines, fileTree, fileOutline, readFileSymbol, grepFiles } from "./file-edit/read-and-search.mjs";
export {
  checkFilesSyntax,
  patchFileText,
  multiPatchFiles,
  editFileLines,
  insertFileLines,
  deleteFileLines,
  diffFileLines,
  applyAndCheckFiles,
  findAndReplaceBatchFiles,
  removeTempDir,
} from "./file-edit/mutate-and-check.mjs";
