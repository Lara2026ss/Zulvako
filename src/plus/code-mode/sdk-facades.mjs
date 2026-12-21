/**
 * ZULVAKO — VM SDK FACADES BARREL
 * Modularized into ./facades-part1.mjs + ./facades-part2.mjs
 */
import { VM_PREFIX_PART1 } from "./facades-part1.mjs";
import { VM_PREFIX_PART2, VM_SUFFIX } from "./facades-part2.mjs";

export const VM_PREFIX = `${VM_PREFIX_PART1}${VM_PREFIX_PART2}`;
export { VM_SUFFIX };
