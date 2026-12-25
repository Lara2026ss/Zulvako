#!/usr/bin/env node
// Deprecated forwarder: use `sakiro` (`./sakiro.mjs`) instead.
if (!process.argv.includes("--json")) {
  process.stderr.write("[zulvako] Deprecado: usa `sakiro` (bin/sakiro.mjs).\n");
}
await import("./sakiro.mjs");
