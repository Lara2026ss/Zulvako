/**
 * ZALVRYX PLUS — Tolerant Minecraft F3 / GUI OCR Parser & Hotbar Geometry
 * Fixes common Windows.Media.Ocr misreads on Minecraft's pixelated font
 * (including degraded pause/GUI overlays) and prioritizes F3 sky light over avg_lum.
 */

const PAUSE_RE = /\b(men[uú]\s+del\s+juego|salir\s+al\s+men[uú]\s+principal|sa\s*l?\s*ir\s+a\w*\s+men[uúu]\s+pr\w*|volver\s+al\s+juego|u[ao]l[uv]er\s+al\s+[uj]?ueg[oa]|back\s+to\s+game|save\s+and\s+quit|guardar\s+y\s+salir|opciones\.\.\.|options\.\.\.)\b/i;
const GUI_RE = /\b(fabricaci[oó]n|crafting|inventario|inventory|mochila|backpack|sophisticated|buscar\s+en\s+emi|search\s+emi|\bemi\b|\bjei\b|mesa\s+de\s+trabajo|horno|furnace|cofre|chest|yunque|anvil)\b/i;

function fixNumericToken(tok) {
  return String(tok || "")
    .replace(/[gGoOqQ]/g, "0")
    .replace(/[sS]/g, "8")
    .replace(/B/g, "8")
    .replace(/[lI|]/g, "1")
    .replace(/,/g, ".");
}

function fixBlockId(raw) {
  let s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  s = s
    .replace(/\b(?:r?m[ni]?n?ecr[•.\s]*a(?:ft)?|m1necraft)\s*[:;._\s-]*/gi, "minecraft:")
    .replace(/\b_?\s*p\s*an\s*s\b/gi, "spruce_planks")
    .replace(/\bspruce[\s_.-]*[aei]?g\b/gi, "spruce_log")
    .replace(/\bspruce[\s_.-]*log\b/gi, "spruce_log")
    .replace(/\b([a-z0-9_]+?)[\s_.-]*eaues\b/gi, "$1_leaves")
    .replace(/\beaves\b/gi, "leaves")
    .replace(/\bal[ao]ck\b/gi, "block")
    .replace(/\s+_\s*/g, "_")
    .replace(/[^a-z0-9_:/-]/g, "");
  return s || null;
}

export function normalizeMinecraftOcrText(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(/\r\n/g, "\n")
    .replace(/\b(?:xrz|xy2|x7z|xyz)\b/gi, "XYZ")
    .replace(/\btar\s*eted\s+(?:al[ao]ck|bl[ao]ck)\b/gi, "Targeted Block")
    .replace(/\btar\s*eted\s+fl[uv]id\b/gi, "Targeted Fluid")
    .replace(/\bal[ao]ck\b/gi, "Block")
    .replace(/\bblack\b/gi, "block")
    .replace(/\bskg\b/gi, "sky")
    .replace(/\bsauth\b/gi, "south")
    .replace(/\b(?:r?m[ni]?n?ecr[•.\s]*a(?:ft)?|m1necraft)\s*[:;.]\s*/gi, "minecraft:")
    .replace(/spruce[\s_.-]*eaues/gi, "spruce_leaves")
    .replace(/eaues/gi, "leaves")
    .replace(/spruce[\s_.-]*[a]?ag\b/gi, "spruce_log")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function computeMinecraftHotbarRects(clientW, clientH, guiScale = 2, originX = 0, originY = 0) {
  const gs = Math.max(1, Math.min(6, Number(guiScale) || 2));
  const slotSize = 20 * gs;
  const hotbarW = 182 * gs;
  const hotbarH = 22 * gs;
  const startX = originX + Math.floor((clientW - hotbarW) / 2);
  const startY = originY + Math.max(0, clientH - hotbarH);
  const pad = Math.max(2, 2 * gs);
  const slots = [];
  for (let i = 0; i < 9; i++) {
    const sx = startX + gs + i * slotSize + pad;
    const sy = startY + gs + pad;
    const sw = Math.max(6, slotSize - pad * 2);
    const sh = Math.max(6, slotSize - pad * 2);
    slots.push({
      slot: i + 1,
      x: Math.round(sx + sw / 2),
      y: Math.round(sy + sh / 2),
      rect: { x: sx, y: sy, width: sw, height: sh },
      center: { x: Math.round(sx + sw / 2), y: Math.round(sy + sh / 2) },
    });
  }
  return { gui_scale: gs, slot_size: slotSize, hotbar_width: hotbarW, hotbar_height: hotbarH, start_x: startX, start_y: startY, slots };
}

function parseCoordsTriple(lineMatch) {
  if (!lineMatch) return null;
  const x = Number.parseInt(fixNumericToken(lineMatch[1]), 10);
  const y = Number.parseInt(fixNumericToken(lineMatch[2]), 10);
  const z = Number.parseInt(fixNumericToken(lineMatch[3]), 10);
  if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) return { x, y, z };
  return null;
}

export function parseMinecraftF3(leftText = "", rightText = "", fullText = "") {
  const normLeft = normalizeMinecraftOcrText(leftText);
  const normRight = normalizeMinecraftOcrText(rightText);
  const combined = normalizeMinecraftOcrText([normLeft, normRight, fullText].filter(Boolean).join("\n"));

  // Pause & GUI detection (tolerant to degraded Minecraft OCR)
  const paused = PAUSE_RE.test(combined);
  let gui_open = null;
  const guiMatch = combined.match(GUI_RE);
  if (guiMatch) gui_open = guiMatch[1].trim();

  // XYZ: "XYZ: 38.714 / 72.ggggg / 121.788"
  let xyz = null;
  const xyzMatch = normLeft.match(/XYZ\s*[:;]?\s*([-\dgGoOqQsSBlI.,]+)\s*[/\\|]\s*([-\dgGoOqQsSBlI.,]+)\s*[/\\|]\s*([-\dgGoOqQsSBlI.,]+)/i);
  if (xyzMatch) {
    const x = Number(fixNumericToken(xyzMatch[1]));
    const y = Number(fixNumericToken(xyzMatch[2]));
    const z = Number(fixNumericToken(xyzMatch[3]));
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
      xyz = { x, y, z };
    }
  }

  // Block: "Block: 31 72 121"
  const block = parseCoordsTriple(
    normLeft.match(/(?<!Targeted\s)Block\s*[:;]?\s*([-\dgGoOqQsSBlI]+)[,\s]+([-\dgGoOqQsSBlI]+)[,\s]+([-\dgGoOqQsSBlI]+)/i)
  );

  // Chunk: "Chunk: 15 8 9"
  const chunk = parseCoordsTriple(
    normLeft.match(/Chunk\s*[:;]?\s*([-\dgGoOqQsSBlI]+)[,\s]+([-\dgGoOqQsSBlI]+)[,\s]+([-\dgGoOqQsSBlI]+)/i)
  );

  // Facing: "Facing: south (Towards positive Z) (-2.1 / 12.1)"
  let facing = null;
  const facMatch = normLeft.match(/Facing\s*[:;]?\s*(north|south|east|west)(?:\s*\([^)]*\))?(?:\s*\(([-\d.]+)\s*[/\\|]\s*([-\d.]+)\))?/i);
  if (facMatch) {
    facing = {
      direction: facMatch[1].toLowerCase(),
      yaw: facMatch[2] !== undefined ? Number(facMatch[2]) : null,
      pitch: facMatch[3] !== undefined ? Number(facMatch[3]) : null,
    };
  }

  // Client Light: "Client Light: 14 (14 skg. g black)"
  let client_light = null;
  const lightMatch = normLeft.match(/Client\s+Light\s*[:;]?\s*([\dgGoOqQsSBlI]+)(?:\s*\(([\dgGoOqQsSBlI]+)\s*sky[.,;\s]+([\dgGoOqQsSBlI]+)\s*block\))?/i);
  if (lightMatch) {
    const total = Number.parseInt(fixNumericToken(lightMatch[1]), 10);
    const sky = lightMatch[2] !== undefined ? Number.parseInt(fixNumericToken(lightMatch[2]), 10) : null;
    const blk = lightMatch[3] !== undefined ? Number.parseInt(fixNumericToken(lightMatch[3]), 10) : null;
    if (Number.isFinite(total)) {
      client_light = {
        total,
        sky: Number.isFinite(sky) ? sky : null,
        block: Number.isFinite(blk) ? blk : null,
      };
    }
  }

  // Biome: "Biome: minecraft:taiga"
  let biome = null;
  const bioMatch = normLeft.match(/Biome\s*[:;]?\s*([a-z0-9_.:/-]+)/i);
  if (bioMatch) biome = fixBlockId(bioMatch[1]);

  // Targeted Block: coordinates + optional block ID
  let target_block = null;
  const tgtBlockCoordMatch = normRight.match(/Targeted\s+Block\s*[:;]?\s*([-\dgGoOqQsSBlI]+)[,\s]+([-\dgGoOqQsSBlI]+)[,\s]+([-\dgGoOqQsSBlI]+)/i);
  const tgtIdMatch = normRight.match(/Targeted\s+Block[^\n]*\n\s*([^\n]+)/i);
  if (tgtBlockCoordMatch) {
    const coords = parseCoordsTriple(tgtBlockCoordMatch);
    const id = tgtIdMatch ? fixBlockId(tgtIdMatch[1]) : null;
    if (coords) target_block = { ...coords, ...(id ? { id } : {}) };
  } else {
    const idMatch = normRight.match(/(minecraft:[a-z0-9_/-]+|create:[a-z0-9_/-]+)/i);
    if (idMatch) target_block = { id: fixBlockId(idMatch[1]) };
  }

  // Targeted Fluid: coordinates + optional fluid ID
  let target_fluid = null;
  const tgtFluidCoordMatch = normRight.match(/Targeted\s+Fluid\s*[:;]?\s*([-\dgGoOqQsSBlI]+)[,\s]+([-\dgGoOqQsSBlI]+)[,\s]+([-\dgGoOqQsSBlI]+)/i);
  if (tgtFluidCoordMatch) {
    target_fluid = parseCoordsTriple(tgtFluidCoordMatch);
  }

  return {
    xyz,
    block,
    chunk,
    facing,
    client_light,
    biome,
    target_block,
    target_fluid,
    paused,
    gui_open,
  };
}

export function enrichScanRegionsResult(res) {
  if (!res || typeof res !== "object" || res.ok === false) return res;
  const leftText = String(res.regions?.f3_left?.ocr_text || "");
  const rightText = String(res.regions?.f3_right?.ocr_text || "");
  const customTexts = [];
  if (res.regions && typeof res.regions === "object") {
    for (const [k, v] of Object.entries(res.regions)) {
      if (k !== "f3_left" && k !== "f3_right" && typeof v?.ocr_text === "string" && v.ocr_text.trim()) {
        customTexts.push(v.ocr_text.trim());
      }
    }
  }
  const combinedOcr =
    typeof res.ocr_text === "string" && res.ocr_text.trim()
      ? res.ocr_text.trim()
      : [leftText, rightText, ...customTexts].map((s) => s.trim()).filter(Boolean).join("\n");

  const parsed = parseMinecraftF3(leftText, rightText, combinedOcr);
  const full = res.full && typeof res.full === "object" ? { ...res.full } : undefined;
  let day_phase_source = "luminance";

  if (full) {
    if (parsed.paused) {
      full.raw_day_phase = full.day_phase;
      full.day_phase = "paused";
      day_phase_source = "pause_menu";
    } else if (parsed.gui_open) {
      full.raw_day_phase = full.day_phase;
      full.day_phase = "gui_open";
      day_phase_source = "gui_overlay";
    } else if (parsed.client_light && Number.isFinite(parsed.client_light.sky)) {
      full.raw_day_phase = full.day_phase;
      const sky = parsed.client_light.sky;
      full.day_phase = sky >= 12 ? "day" : sky >= 7 ? "dusk" : "night";
      day_phase_source = "f3_sky";
    }
  }

  return {
    ...res,
    ...(full ? { full } : {}),
    day_phase_source,
    ocr_text: combinedOcr,
    parsed,
  };
}
