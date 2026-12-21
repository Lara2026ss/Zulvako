/** Official version & identity constants for Zulvako (dynamically synced with package.json). */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_PATH = path.resolve(__dirname, "..", "..", "package.json");

function readPackageVersion() {
  try {
    if (fs.existsSync(PKG_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(PKG_PATH, "utf8"));
      if (parsed?.version) return String(parsed.version);
    }
  } catch {
    // fallback below
  }
  return "10.0.2";
}

export const VERSION = readPackageVersion();
export const PRODUCT_NAME = "Zulvako";
export const PRODUCT_VERSION = `v${VERSION}`;
export const PRODUCT_LABEL = `${PRODUCT_NAME} ${VERSION}`;
export const SERVER_IDENTIFIER = "zulvako";
export const RESOURCE_SCHEME = "zulvako://";
