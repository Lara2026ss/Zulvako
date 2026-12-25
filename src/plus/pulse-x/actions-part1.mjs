/**
 * ZULVAKO v7.0 — PULSE X DOMAIN (SKYDIVE-STYLE BACKGROUND DESKTOP ENGINE)
 * Compresses all desktop automation into 4 fast, zero-bloat actions inside Workspace:
 *   1. pulse_run     — Burst pipeline (`steps`: attach/launch/find/click/fill/type/hotkey/scroll/wait_until/assert/read/close) OR JS `code` with short-circuit + automatic compact `snapshot_diff`
 *   2. pulse_see     — Unified perception (<45ms UIA TTL cache): windows, compact snapshot (+ diff), text, PrintWindow/DXGI capture, or all
 *   3. pulse_act     — Single background action (`click`, `double_click`, `right_click`, `fill`, `type`, `hotkey`, `scroll`, `wait`, `find`, `attach`, `launch`, `close`)
 *   4. pulse_service — Headless Pulse X daemon status/stop & Virtual Display (VDD) topology
 */

import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runPulseXScript } from "../pulse-x-engine.mjs";
import { enrichScanRegionsResult } from "../minecraft-f3-parser.mjs";
import {
  buildSemanticSnapshot,
  computeSemanticDelta,
  findInSemanticSnapshot,
  projectSemanticSnapshot,
  globalSemanticStore,
} from "../semantic-perception.mjs";
import { validateSafePath } from "../../../host/src/security/guards.mjs";

import { PULSE_X_PORT, PULSE_X_EXE, pingPulseX, readPulseToken, PULSE_X_URL, getPulseConfigPath, loadPulseConfig, savePulseConfig, applyPulseConfigLive, ensurePulseXService, notifyHudStateBestEffort, callPulseXService, ok, err, runPs, findVddControlPath, computeUnderstandSemanticDiff, LAST_UNDERSTAND_SNAPSHOTS, MAX_UNDERSTAND_SNAPSHOTS } from "./service-client.mjs";

export const PULSE_X_ACTIONS_PART1 = {
  pulse_run: {
    description:
      "Motor ShunX (75 FPS) / Pulse X (Skydive + Barra Dinámica): ejecuta ráfagas en 1 llamada MCP con 'steps' ([{op, label?, ...}]) con task_label, hud (true por defecto), short-circuit, snapshot_diff, screenshot_on_fail y live_summary; o JS async 'code'.",
    handler: async (params = {}, ctx = {}) => runPulseXScript(callPulseXService, params, ctx),
  },

  pulse_see: {
    description:
      "Percepción ultrarrápida ShunX (75 FPS) / Pulse X (<45ms): what='windows' | 'snapshot' (árbol compacto @N + diff, soporta interactive_only) | 'text' | 'ocr' (líneas livianas {text,cx,cy,x,y,width,height} en coords de pantalla; include_words/include_text/compact opcionales) | 'capture' (incluye scale_x/scale_y/source_width/source_height) | 'cursor' | 'find_target' | 'all'. Default: 'snapshot' si pasas window_title/hwnd, o 'windows' si no.",
    handler: async (params = {}, ctx = {}) => {
      const hasTarget = params.hwnd != null || Boolean(params.window_title) || Boolean(params.window);
      const what = String(params.what || params.mode || (hasTarget ? "snapshot" : "windows")).toLowerCase();
      const snapParams = { compact: params.compact !== false, ...params };
      if (params.interactive_only !== undefined) {
        snapParams.interactive_only = Boolean(params.interactive_only);
      }
      const capParams = ctx?.isRemote
        ? { format: "jpeg", max_width: 1280, quality: 75, ...params }
        : params;

      if (what === "windows") {
        const res = await callPulseXService("/windows", { title_filter: params.title_filter || params.query || "" });
        return ok("pulse_see", res);
      }
      if (what === "understand" || what === "semantic") {
        const res = await callPulseXService("/understand", params, 15_000, ctx?.signal);
        if (res?.ok === false) {
          return err("pulse_see", res.error || "desktop.understand falló.", res.error_code || "UNDERSTAND_ERROR");
        }
        const diffKey = String(ctx?.sessionId || params.window_title || params.hwnd || "default");
        const wantDiff = Boolean(params.since_last || params.diff || params.previous_outline);
        const prevSnap = params.previous_outline
          ? { outline: String(params.previous_outline), windowTitle: String(params.previous_window || "") }
          : LAST_UNDERSTAND_SNAPSHOTS.get(diffKey) || null;

        if (LAST_UNDERSTAND_SNAPSHOTS.size >= MAX_UNDERSTAND_SNAPSHOTS) {
          const firstKey = LAST_UNDERSTAND_SNAPSHOTS.keys().next().value;
          if (firstKey !== undefined) LAST_UNDERSTAND_SNAPSHOTS.delete(firstKey);
        }
        LAST_UNDERSTAND_SNAPSHOTS.set(diffKey, {
          outline: String(res?.readable_outline || ""),
          windowTitle: String(res?.window?.title || ""),
          ts: Date.now(),
        });

        if (wantDiff) {
          const semanticDiff = prevSnap
            ? computeUnderstandSemanticDiff(prevSnap, res)
            : { changed: true, changed_window: false, previous_window: null, added_lines: [], removed_lines: [], summary: "Primera captura semántica en esta sesión." };
          const enriched = { ...res, semantic_diff: semanticDiff };
          if (params.diff_only && prevSnap && !semanticDiff.changed) {
            return ok("pulse_see", {
              ok: true,
              window: res.window,
              cursor: res.cursor,
              semantic_diff: semanticDiff,
              elements: [],
              readable_outline: "(sin cambios)",
            });
          }
          return ok("pulse_see", enriched);
        }
        return ok("pulse_see", res);
      }
      if (what === "cursor" || what === "mouse_position") {
        const res = await callPulseXService("/cursor", params);
        return ok("pulse_see", res);
      }
      if (what === "find_target") {
        const res = await callPulseXService("/find_target", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "Elemento no encontrado.", res.error_code || "ELEMENT_NOT_FOUND") : ok("pulse_see", res);
      }
      if (what === "text") {
        const res = await callPulseXService("/read_text", params);
        return ok("pulse_see", res);
      }
      if (what === "ocr") {
        const res = await callPulseXService("/ocr", params, 20_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "OCR falló.", res.error_code || "OCR_ERROR") : ok("pulse_see", res);
      }
      if (what === "scene_map" || what === "scenemap") {
        const res = await callPulseXService("/scene_map", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "scene_map falló.", res.error_code || "SCENE_MAP_ERROR") : ok("pulse_see", res);
      }
      if (what === "find_color_blobs" || what === "color_blobs" || what === "blobs") {
        const res = await callPulseXService("/find_color_blobs", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "find_color_blobs falló.", res.error_code || "COLOR_BLOBS_ERROR") : ok("pulse_see", res);
      }
      if (what === "capture_diff" || what === "diff") {
        const res = await callPulseXService("/capture_diff", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "capture_diff falló.", res.error_code || "CAPTURE_DIFF_ERROR") : ok("pulse_see", res);
      }
      if (what === "find_hotbar" || what === "hotbar") {
        const res = await callPulseXService("/find_hotbar", params, 15_000, ctx?.signal);
        return res?.ok === false ? err("pulse_see", res.error || "find_hotbar falló.", res.error_code || "HOTBAR_ERROR") : ok("pulse_see", res);
      }
      if (what === "perceive" || what === "delta" || what === "find_semantic" || what === "inspect_semantic") {
        const sessionKey = String(params.session_id || ctx?.sessionId || "default");
        if (what === "find_semantic") {
          let snap = params.snapshot_id ? globalSemanticStore.get(params.snapshot_id) : globalSemanticStore.get(sessionKey);
          if (!snap) return err("pulse_see", "No hay snapshot semántico previo. Ejecuta desktop.perceive() primero.", "NO_SEMANTIC_SNAPSHOT");
          return ok("pulse_see", findInSemanticSnapshot(snap, params.query || ""));
        }
        if (what === "inspect_semantic") {
          let snap = params.snapshot_id ? globalSemanticStore.get(params.snapshot_id) : globalSemanticStore.get(sessionKey);
          if (!snap) return err("pulse_see", "No hay snapshot semántico previo. Ejecuta desktop.perceive() primero.", "NO_SEMANTIC_SNAPSHOT");
          return ok("pulse_see", projectSemanticSnapshot(snap, params));
        }
        const includeOcr = params.include_ocr !== false;
        const includeUia = params.include_uia !== false;
        const includeSceneMap = Boolean(params.include_scene_map);
        const includeColors = Array.isArray(params.color_presets) && params.color_presets.length > 0;
        const [winRes, curRes, uiaRes, ocrRes, smRes, ...blobResults] = await Promise.allSettled([
          callPulseXService("/windows", { title_filter: params.window_title || "" }, 5_000, ctx?.signal),
          callPulseXService("/cursor", { hwnd: params.hwnd, window_title: params.window_title }, 3_000, ctx?.signal),
          includeUia ? callPulseXService("/snapshot", { ...params, compact: true }, 6_000, ctx?.signal) : Promise.resolve(null),
          includeOcr ? callPulseXService("/ocr", { ...params, compact: true, include_text: true }, 12_000, ctx?.signal) : Promise.resolve(null),
          includeSceneMap ? callPulseXService("/scene_map", { ...params, save: false, cols: params.cols || 40, rows: params.rows || 18 }, 8_000, ctx?.signal) : Promise.resolve(null),
          ...(includeColors ? params.color_presets.slice(0, 4).map((preset) =>
            callPulseXService("/find_color_blobs", { ...params, preset, max_results: 10 }, 6_000, ctx?.signal)
          ) : []),
        ]);
        const wins = winRes.status === "fulfilled" ? (winRes.value?.windows || []) : [];
        const activeWin = params.hwnd
          ? wins.find((w) => Number(w.hwnd) === Number(params.hwnd)) || wins[0] || null
          : params.window_title
          ? wins.find((w) => String(w.title || "").toLowerCase().includes(String(params.window_title).toLowerCase())) || wins[0] || null
          : wins[0] || null;
        const curVal = curRes.status === "fulfilled" ? curRes.value : null;
        const uiaVal = uiaRes.status === "fulfilled" ? uiaRes.value : null;
        const ocrVal = ocrRes.status === "fulfilled" ? ocrRes.value : null;
        const smVal = smRes.status === "fulfilled" ? smRes.value : null;
        const uiaElements = Array.isArray(uiaVal?.elements) ? uiaVal.elements : (Array.isArray(uiaVal?.nodes) ? uiaVal.nodes : []);
        const ocrBoxes = Array.isArray(ocrVal?.boxes) ? ocrVal.boxes : (Array.isArray(ocrVal?.lines) ? ocrVal.lines : []);
        const colorBlobs = [];
        if (includeColors) {
          blobResults.forEach((br, idx) => {
            if (br.status === "fulfilled" && Array.isArray(br.value?.blobs)) {
              for (const b of br.value.blobs) colorBlobs.push({ ...b, preset: params.color_presets[idx] });
            }
          });
        }
        const rect = ocrVal?.space_rect || uiaVal?.window_rect || (activeWin ? { x: activeWin.x, y: activeWin.y, w: activeWin.width, h: activeWin.height } : null);
        const snap = buildSemanticSnapshot({
          windowInfo: activeWin,
          cursor: curVal ? { x: curVal.x ?? curVal.screen_x, y: curVal.y ?? curVal.screen_y } : null,
          uiaElements,
          ocrBoxes,
          colorBlobs,
          sceneMap: smVal?.ok ? smVal : null,
          rect,
          maxElements: params.max_elements || 40,
        });
        const prev = what === "delta" ? globalSemanticStore.get(params.since_id || sessionKey) : null;
        globalSemanticStore.save(snap, sessionKey);
        if (what === "delta") {
          if (!prev) return ok("pulse_see", { ...projectSemanticSnapshot(snap, { detail: params.detail || "overview" }), delta_mode: "baseline_created" });
          return ok("pulse_see", computeSemanticDelta(prev, snap));
        }
        return ok("pulse_see", projectSemanticSnapshot(snap, {
          detail: params.detail,
          include: params.include,
          facet: params.facet,
          zone: params.zone,
          role: params.role,
          color: params.color,
          shape: params.shape,
          cell: params.cell,
          interactive: params.interactive,
          limit: params.limit,
          offset: params.offset,
        }));
      }
      if (what === "live_start" || what === "live_stop" || what === "live_status" || what === "live_frame" || what === "live_peek" || what === "live_wait_for_change" || what === "live_watch") {
        const endpoint = "/" + what.replace("live_", "live/");
        const res = await callPulseXService(endpoint, params, Math.max(15_000, Number(params.timeout_ms || 0) + 5_000), ctx?.signal);
        if (res?.ok === false) return err("pulse_see", res.error || `${what} falló.`, res.error_code || "LIVE_STREAM_ERROR");
        const isRemote = Boolean(ctx?.isRemote);
        if ((what === "live_frame" || what === "live_peek") && res?.image_base64) {
          const mime = res.mime_type || "image/jpeg";
          const imgB64 = res.image_base64;
          const cleaned = {
            ...res,
            image_base64: undefined,
            image_delivery: isRemote ? "metadata_only_or_mcp_image" : "mcp_image_block",
            _mcp_images: [{ data: imgB64, mimeType: mime }],
          };
          return ok("pulse_see", cleaned);
        }
        return ok("pulse_see", res);
      }
      if (what === "scan_regions" || what === "regions" || what === "hud_read") {
        const res = await callPulseXService("/scan_regions", params, 20_000, ctx?.signal);
        if (res?.ok === false) return err("pulse_see", res.error || "scan_regions falló.", res.error_code || "SCAN_ERROR");
        const enriched = enrichScanRegionsResult(res);
        if (enriched?.image_path) {
          enriched._mcp_images = [{ path: enriched.image_path, mimeType: enriched.mime_type || "image/jpeg" }];
        }
        return ok("pulse_see", enriched);
      }
      if (what === "image" || what === "view_image") {
        const rawPath = String(params.path || params.file_path || params.file || "").trim();
        if (!rawPath) return err("pulse_see", "Falta 'path' para what='image'.", "INVALID_ARGUMENT");
        let safePath;
        try {
          safePath = validateSafePath(rawPath, { mustExist: true });
        } catch (e) {
          return err("pulse_see", e?.message || "Ruta no permitida.", "SECURITY_VIOLATION");
        }
        const ext = path.extname(safePath).toLowerCase();
        const mimeType =
          ext === ".jpg" || ext === ".jpeg" ? "image/jpeg"
          : ext === ".webp" ? "image/webp"
          : ext === ".png" ? "image/png"
          : "";
        if (!mimeType) {
          return err("pulse_see", `Formato no soportado (${ext || "sin extensión"}). Usa .png, .jpg, .jpeg o .webp.`, "INVALID_ARGUMENT");
        }
        const st = fs.statSync(safePath);
        if (!st.isFile()) return err("pulse_see", "La ruta no es un archivo regular.", "INVALID_ARGUMENT");
        if (st.size <= 0 || st.size > 4 * 1024 * 1024) {
          return err("pulse_see", `Tamaño de imagen fuera de rango (${st.size} bytes, máx 4 MB).`, "PAYLOAD_TOO_LARGE");
        }
        const dataB64 = fs.readFileSync(safePath).toString("base64");
        return ok("pulse_see", {
          ok: true,
          path: safePath,
          mime_type: mimeType,
          size_bytes: st.size,
          _mcp_images: [{ data: dataB64, mimeType }],
        });
      }
      if (what === "capture") {
        const res = await callPulseXService("/capture", capParams);
        if (res?.ok === false) return err("pulse_see", res.error || "No se pudo capturar.", "NOT_FOUND");
        const mime = res?.mime_type || (String(res?.path || "").endsWith(".jpg") ? "image/jpeg" : "image/png");
        const payload = { ...res, _mcp_images: res?.path ? [{ path: res.path, mimeType: mime }] : [] };
        if (params.fallback_map) {
          const sm = await callPulseXService("/scene_map", { ...params, save: false, cols: params.cols || 36, rows: params.rows || 18 }, 10_000, ctx?.signal).catch(() => null);
          if (sm?.ok) payload.scene_map = { cols: sm.cols, rows: sm.rows, legend: sm.legend, grid_lines: sm.grid_lines, origin_x: sm.origin_x, origin_y: sm.origin_y, step_x: sm.step_x, step_y: sm.step_y };
          payload.elements_count = Array.isArray(res?.elements) ? res.elements.length : Number(res?.annotated_count || 0);
        }
        return ok("pulse_see", payload);
      }
      if (what === "burst") {
        const count = Math.max(2, Math.min(8, Number(params.frames || 3)));
        const intervalMs = Math.max(100, Math.min(3000, Number(params.interval_ms || (params.live ? 220 : 650))));
        const useLive = Boolean(params.live || params.mode === "live");
        const onlyChanged = Boolean(params.only_changed);
        const captured = [];
        const imgs = [];
        let lastHash = "";

        if (useLive && params.auto_start !== false) {
          const st = await callPulseXService("/live/status", {}, 5_000, ctx?.signal).catch(() => null);
          if (!st?.running) {
            await callPulseXService("/live/start", {
              hwnd: params.hwnd,
              window_title: params.window_title || params.window,
              fps: Math.max(4, Math.min(30, Number(params.fps || 12))),
              max_width: Number(capParams.max_width || 960),
              quality: Number(capParams.quality || 72),
            }, 8_000, ctx?.signal).catch(() => null);
          }
        }

        for (let i = 0; i < count; i++) {
          if (ctx?.signal?.aborted) break;
          let pushed = false;
          if (useLive) {
            const lf = await callPulseXService("/live/frame", {
              return_image: true,
              include_scene_map: Boolean(params.include_scene_map && i === count - 1),
              max_width: Number(capParams.max_width || 960),
              quality: Number(capParams.quality || 72),
            }, 6_000, ctx?.signal).catch(() => null);
            if (lf?.ok !== false && lf?.image_base64) {
              const frameHash = String(lf.frame_hash || lf.hash || lf.seq || "");
              if (!onlyChanged || !frameHash || frameHash !== lastHash || i === 0) {
                lastHash = frameHash || lastHash;
                const mime = lf.mime_type || "image/jpeg";
                captured.push({ frame: i + 1, source: "live", seq: lf.seq ?? null, width: lf.width, height: lf.height, changed: lf.changed ?? null });
                imgs.push({ data: lf.image_base64, mimeType: mime });
                pushed = true;
              }
            }
          }
          if (!pushed && !useLive) {
            const res = await callPulseXService("/capture", capParams);
            if (res?.ok !== false && res?.path) {
              const mime = res?.mime_type || (String(res.path).endsWith(".jpg") ? "image/jpeg" : "image/png");
              captured.push({ frame: i + 1, source: "capture", path: res.path, width: res.width, height: res.height });
              imgs.push({ path: res.path, mimeType: mime });
            }
          }
          if (i < count - 1) await new Promise((r) => { const t = setTimeout(r, intervalMs); t.unref?.(); });
        }
        if (imgs.length === 0 && useLive) {
          const fallback = await callPulseXService("/capture", capParams);
          if (fallback?.ok !== false && fallback?.path) {
            const mime = fallback?.mime_type || (String(fallback.path).endsWith(".jpg") ? "image/jpeg" : "image/png");
            captured.push({ frame: 1, source: "capture_fallback", path: fallback.path, width: fallback.width, height: fallback.height });
            imgs.push({ path: fallback.path, mimeType: mime });
          }
        }
        if (imgs.length === 0) return err("pulse_see", "No se pudieron capturar frames.", "CAPTURE_FAILED");
        return ok("pulse_see", { frames: captured, count: imgs.length, interval_ms: intervalMs, mode: useLive ? "live" : "capture", _mcp_images: imgs });
      }
      if (what === "all") {
        const [cap, snap, cur, ocr] = await Promise.all([
          callPulseXService("/capture", capParams),
          callPulseXService("/snapshot", snapParams),
          callPulseXService("/cursor", params),
          callPulseXService("/ocr", { ...params, compact: true, include_text: true }),
        ]);
        const ocrText =
          typeof ocr?.text === "string" && ocr.text
            ? ocr.text
            : Array.isArray(ocr?.lines)
            ? ocr.lines.map((l) => l?.text || "").filter(Boolean).join("\n")
            : "";
        const data = { capture: cap, snapshot: snap, cursor: cur, ocr_text: ocrText };
        if (params.fallback_map) {
          const sm = await callPulseXService("/scene_map", { ...params, save: false, cols: params.cols || 36, rows: params.rows || 18 }, 10_000, ctx?.signal).catch(() => null);
          if (sm?.ok) data.scene_map = { cols: sm.cols, rows: sm.rows, legend: sm.legend, grid_lines: sm.grid_lines, origin_x: sm.origin_x, origin_y: sm.origin_y, step_x: sm.step_x, step_y: sm.step_y };
          data.elements_count = Array.isArray(cap?.elements) ? cap.elements.length : Number(cap?.annotated_count || 0);
        }
        const mime = cap?.mime_type || (String(cap?.path || "").endsWith(".jpg") ? "image/jpeg" : "image/png");
        if (cap?.path) data._mcp_images = [{ path: cap.path, mimeType: mime }];
        return ok("pulse_see", data);
      }
      const res = await callPulseXService("/snapshot", snapParams);
      return ok("pulse_see", res);
    },
  },
};
