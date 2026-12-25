/**
 * ZULVAKO — Reliable Physical Input Guard & Hold State Manager
 * Prevents focus leaks, incompatible concurrent holds, and chat text pollution.
 */

import crypto from "node:crypto";

export class InputGuardManager {
  constructor() {
    this.activeHolds = new Map();
    this.activeLocks = new Set();
    this.history = [];
  }

  newOpId(prefix = "op") {
    return `${prefix}_${crypto.randomBytes(4).toString("hex")}`;
  }

  getState() {
    return {
      active_holds: Array.from(this.activeHolds.values()),
      active_locks: Array.from(this.activeLocks),
      recent_inputs: this.history.slice(-20),
    };
  }

  recordInput(entry) {
    this.history.push({ ts: Date.now(), ...entry });
    if (this.history.length > 100) this.history.shift();
  }

  acquireLock(lockName) {
    if (this.activeLocks.has(lockName)) {
      return { ok: false, error_code: "CONCURRENT_INPUT_CONFLICT", error: `Operación incompatible en curso: ${lockName}` };
    }
    this.activeLocks.add(lockName);
    return { ok: true };
  }

  releaseLock(lockName) {
    this.activeLocks.delete(lockName);
  }

  registerHold({ hold_id, kind, target, hwnd, duration_ms }) {
    const id = hold_id || this.newOpId("hold");
    const rec = { hold_id: id, kind, target, hwnd: hwnd ?? null, duration_ms: duration_ms ?? null, started_at: Date.now(), status: "started" };
    this.activeHolds.set(id, rec);
    return rec;
  }

  completeHold(holdId, status = "completed") {
    const rec = this.activeHolds.get(holdId);
    if (rec) {
      rec.status = status;
      rec.completed_at = Date.now();
      this.activeHolds.delete(holdId);
    }
    return rec || null;
  }

  /**
   * Verifies that the target Minecraft window is currently in the foreground.
   * If focus was lost, aborts active holds and returns a recoverable FOCUS_LOST error.
   */
  async verifyForegroundWindow(checkForegroundFn, expectedTitleOrHwnd, releaseAllFn) {
    if (typeof checkForegroundFn !== "function") return { ok: true, verified: false };
    const fg = await checkForegroundFn().catch(() => null);
    if (!fg) return { ok: true, verified: false };

    const fgTitle = String(fg.title || "").toLowerCase();
    const fgHwnd = fg.hwnd != null ? Number(fg.hwnd) : null;
    let matches = true;
    if (typeof expectedTitleOrHwnd === "number" && fgHwnd !== null) {
      matches = fgHwnd === expectedTitleOrHwnd;
    } else if (typeof expectedTitleOrHwnd === "string" && expectedTitleOrHwnd.trim()) {
      matches = fgTitle.includes(expectedTitleOrHwnd.trim().toLowerCase());
    }

    if (!matches) {
      const aborted = [];
      for (const h of this.activeHolds.values()) {
        aborted.push(h.hold_id);
      }
      if (typeof releaseAllFn === "function" && aborted.length > 0) {
        await releaseAllFn().catch(() => {});
      }
      this.activeHolds.clear();
      return {
        ok: false,
        error_code: "FOCUS_LOST",
        recoverable: true,
        error: `Minecraft perdió el foco (ventana activa: "${fg.title || "desconocida"}"). Entradas sostenidas detenidas.`,
        active_window: fg,
        aborted_holds: aborted,
      };
    }

    return { ok: true, verified: true, active_window: fg };
  }

  /**
   * Prevents typing EMI/JEI search text into Minecraft's world chat.
   */
  guardTextEntry({ purpose = "general", ui_state = "unknown", search_focused = false } = {}) {
    if (purpose === "emi_search" || purpose === "jei_search") {
      if (ui_state === "chat" || ui_state === "world") {
        return {
          ok: false,
          error_code: "TEXT_TARGET_MISMATCH",
          error: `Bloqueado: no se permite escribir búsqueda EMI/JEI cuando ui_state='${ui_state}' (riesgo de escribir en el chat). Enfoca primero el buscador.`,
        };
      }
      if (!search_focused) {
        return {
          ok: false,
          error_code: "SEARCH_BOX_NOT_FOCUSED",
          error: "El campo de búsqueda de EMI/JEI no tiene foco confirmado.",
        };
      }
    }
    if (ui_state === "unknown" && purpose !== "chat_explicit") {
      return {
        ok: false,
        error_code: "UNSAFE_UI_STATE",
        error: "Estado de interfaz 'unknown': entrada de texto bloqueada para evitar efectos no deseados.",
      };
    }
    return { ok: true };
  }
}

export const globalInputGuard = new InputGuardManager();
