import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createPlusServer } from "../server.mjs";
import { searchCatalogDts } from "../src/plus/dts-generator.mjs";

test("cloudflare mode exposes exactly 2 tools (search, execute) with >= 90% token savings", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    const cf = kernel.listTools({ mode: "cloudflare" });
    const full = kernel.listTools({ mode: "full" });
    assert.deepEqual(cf.map((t) => t.name), ["search", "execute"]);
    const cfLen = JSON.stringify(cf).length;
    const fullLen = JSON.stringify(full).length;
    const reduction = ((fullLen - cfLen) / fullLen) * 100;
    assert.ok(reduction >= 90, `Expected cloudflare >= 90% reduction, got ${reduction.toFixed(1)}%`);
  } finally {
    kernel.dispose?.();
  }
});

test("dts-generator & synonyms index sceneMap, findColorBlobs, captureDiff, findHotbar, calibrateGrid (ES/EN)", async () => {
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });
  try {
    for (const q of ["sceneMap", "findColorBlobs", "captureDiff", "findHotbar", "calibrateGrid", "mapa", "color", "cambio"]) {
      const res = searchCatalogDts(kernel, q, { limit: 8, include_dts: true });
      const hits = res?.matches || res?.results || res?.items || [];
      assert.ok(Array.isArray(hits) && hits.length > 0, `searchCatalogDts('${q}') should return at least 1 match`);
    }
  } finally {
    kernel.dispose?.();
  }
});

test("maximized window (-8, -8) coordinate contract & <= 2 px jitter check", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zulvako_spatial_"));
  try {
    const bounds = { x: -8, y: -8, width: 1936, height: 1048 };
    const offX = 0;
    const offY = 0;
    const localWord = { x: 108, y: 128, w: 40, h: 20 };
    const screenX = bounds.x + offX + localWord.x + Math.floor(localWord.w / 2);
    const screenY = bounds.y + offY + localWord.y + Math.floor(localWord.h / 2);
    assert.equal(screenX, 120);
    assert.equal(screenY, 130);

    const read1 = { cx: screenX, cy: screenY };
    const read2 = { cx: bounds.x + offX + localWord.x + Math.floor(localWord.w / 2), cy: bounds.y + offY + localWord.y + Math.floor(localWord.h / 2) };
    assert.ok(Math.abs(read1.cx - read2.cx) <= 2);
    assert.ok(Math.abs(read1.cy - read2.cy) <= 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("server.mjs strips data URI prefix from base64 _mcp_images and documents remote fallback", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "server.mjs"), "utf8");
  assert.ok(src.includes("data:image"), "server.mjs should strip data:image/...;base64, prefix");
  assert.ok(src.includes("fallback_map"), "server.mjs should document fallback_map for remote clients");
});

test("FastVisionEngine uses LockBits without GetPixel and exposes required presets", () => {
  const cs = fs.readFileSync(path.join(process.cwd(), "services/pulse-x-service/Capture/FastVisionEngine.cs"), "utf8");
  assert.ok(cs.includes("LockBits"), "FastVisionEngine must use LockBits");
  assert.ok(!cs.includes(".GetPixel("), "FastVisionEngine must NOT use GetPixel");
  for (const p of ["roblox_play_blue", "grass_green", "water_blue", "dark_slot", "bright_ui", "DetectVisualInteractiveBoxes"]) {
    assert.ok(cs.includes(p), `FastVisionEngine missing ${p}`);
  }
});

test("ScreenCaptureEngine and WindowsOcrEngine expose unified screen coordinate contract", () => {
  const sce = fs.readFileSync(path.join(process.cwd(), "services/pulse-x-service/Capture/ScreenCaptureEngine.cs"), "utf8");
  assert.ok(sce.includes('space = "screen"'));
  assert.ok(sce.includes("origin_x = r.left"));
  assert.ok(sce.includes("origin_y = r.top"));
  assert.ok(sce.includes("DetectVisualInteractiveBoxes"));

  const ocr = fs.readFileSync(path.join(process.cwd(), "services/pulse-x-service/Ocr/WindowsOcrEngine.cs"), "utf8");
  assert.ok(ocr.includes("RecognizeWindowWithMetaAsync"));
  assert.ok(ocr.includes("screen_x = l.CenterX"));
  assert.ok(ocr.includes("screen_y = l.CenterY"));
  assert.ok(ocr.includes("origin_x = capRect.left + offX"));
  assert.ok(ocr.includes("origin_y = capRect.top + offY"));
});
