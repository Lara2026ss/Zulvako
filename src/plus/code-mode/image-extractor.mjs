/**
 * ZALVRYX PLUS v9.7.3 — CODE MODE _MCP_IMAGES EXTRACTOR
 * Strips _mcp_images before crossing into the node:vm realm while deduplicating host-side.
 */

import path from "node:path";

export function createImageCollector({ maxImages = 4, maxDepth = 8 } = {}) {
  const collectedImages = [];
  const seenImageKeys = new Set();
  const MAX_IMAGES_PER_EXEC = maxImages;
  const MAX_IMAGE_SCAN_DEPTH = maxDepth;

  function normalizeImageKey(img) {
    if (typeof img?.path === "string" && img.path.trim()) {
      const resolved = path.resolve(img.path.trim());
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    }
    if (typeof img?.data === "string" && img.data.length > 0) {
      return `b64:${img.data.length}:${img.data.slice(0, 64)}`;
    }
    return "";
  }

  function extractAndStripMcpImages(value, { collect = true, depth = 0, seen = new WeakSet() } = {}) {
    if (!value || typeof value !== "object") return value;
    if (depth > MAX_IMAGE_SCAN_DEPTH) return value;
    if (seen.has(value)) return value;
    seen.add(value);

    if (Array.isArray(value)) {
      let mutated = false;
      const out = value.map((item) => {
        const next = extractAndStripMcpImages(item, { collect, depth: depth + 1, seen });
        if (next !== item) mutated = true;
        return next;
      });
      return mutated ? out : value;
    }

    let mutated = false;
    const hasImages = Object.prototype.hasOwnProperty.call(value, "_mcp_images");
    if (hasImages) {
      mutated = true;
      if (collect && Array.isArray(value._mcp_images)) {
        for (const img of value._mcp_images) {
          if (collectedImages.length >= MAX_IMAGES_PER_EXEC) break;
          if (!img || typeof img !== "object") continue;
          const key = normalizeImageKey(img);
          if (!key || seenImageKeys.has(key)) continue;
          seenImageKeys.add(key);
          collectedImages.push(img);
        }
      }
    }

    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "_mcp_images") continue;
      const next = extractAndStripMcpImages(v, { collect, depth: depth + 1, seen });
      if (next !== v) mutated = true;
      out[k] = next;
    }
    return mutated ? out : value;
  }

  function collectImagesFromEnvelope(res) {
    return extractAndStripMcpImages(res, { collect: true });
  }

  return {
    collectedImages,
    extractAndStripMcpImages,
    collectImagesFromEnvelope,
  };
}
