/**
 * SAKIRO (by Saniko) — ZERO-DEPENDENCY TERMINAL UX HELPER (v2.0.0)
 * Clack-inspired minimalist terminal output supporting NO_COLOR, FORCE_COLOR,
 * non-TTY fallback, --plain, --json, status badges, and secret redaction.
 */

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  gray: "\x1b[90m",
};

export function shouldUseColor({ plain = false, json = false, env = process.env, stream = process.stdout } = {}) {
  if (plain || json) return false;
  if (env.NO_COLOR !== undefined && String(env.NO_COLOR) !== "") return false;
  if (env.FORCE_COLOR !== undefined && String(env.FORCE_COLOR) !== "" && String(env.FORCE_COLOR) !== "0") return true;
  return Boolean(stream?.isTTY);
}

export function createUi({ plain = false, json = false, env = process.env, stream = process.stdout } = {}) {
  const color = shouldUseColor({ plain, json, env, stream });
  const c = (code, s) => (color ? `${code}${s}${ANSI.reset}` : String(s ?? ""));
  const width = Math.max(48, Math.min(92, Number(stream?.columns || 76) - 2));

  return {
    color,
    width,
    bold: (s) => c(ANSI.bold, s),
    dim: (s) => c(ANSI.dim, s),
    ok: (s) => c(ANSI.green, s),
    warn: (s) => c(ANSI.yellow, s),
    err: (s) => c(ANSI.red, s),
    accent: (s) => c(ANSI.cyan, s),
    muted: (s) => c(ANSI.gray, s),
    badge(status) {
      const up = String(status || "").toUpperCase();
      if (up === "ACTIVO" || up === "ACTIVE" || up === "OK" || up === "CONNECTED" || up === "ON" || up === "HUD ON" || up === "SOUND ON") {
        return c(ANSI.green + ANSI.bold, `[${up}]`);
      }
      if (up === "PAUSADO" || up === "PAUSED" || up === "WARN" || up === "RECONECTANDO" || up === "RECONNECTING" || up === "HUD OFF" || up === "MUTE" || up === "OFF") {
        return c(ANSI.yellow + ANSI.bold, `[${up}]`);
      }
      if (up === "FAIL" || up === "ERROR" || up === "OFFLINE") return c(ANSI.red + ANSI.bold, `[${up}]`);
      return c(ANSI.gray + ANSI.bold, `[${up}]`);
    },
    hr(ch = "-") {
      return c(ANSI.gray, ch.repeat(width));
    },
    banner(title, subtitle = "") {
      const lines = [
        this.hr("="),
        `  ${this.bold(this.accent(title))}${subtitle ? `  ${this.muted(subtitle)}` : ""}`,
        this.hr("="),
      ];
      return lines.join("\n");
    },
    kv(key, value, pad = 18) {
      const k = String(key ?? "").padEnd(pad);
      return `  ${this.muted(k)}: ${value ?? ""}`;
    },
    clack({ title, subtitle = "", rows = [], footer = "" } = {}) {
      const rail = c(ANSI.gray, "│");
      const diamond = c(ANSI.cyan + ANSI.bold, "◆");
      const corner = c(ANSI.gray, "└");
      const maxKey = rows.reduce((m, r) => Math.max(m, String(r[0] || "").length), 9);
      const lines = [
        `  ${diamond} ${this.bold(title)}${subtitle ? ` ${this.muted("· " + subtitle)}` : ""}`,
        `  ${rail}`,
        ...rows.map(([k, v]) => `  ${rail}  ${this.muted(String(k ?? "").padEnd(maxKey))}  ${v ?? ""}`),
        `  ${rail}`,
        `  ${corner}  ${this.muted(footer)}`,
      ];
      return lines.join("\n");
    },
  };
}

export function formatDuration(sec = 0) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const remS = s % 60;
  if (m < 60) return `${m}m ${remS}s`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m`;
}

export function formatBytes(bytes = 0) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function redactTerminalText(raw) {
  return String(raw ?? "")
    .replace(/(bearer\s+)[a-zA-Z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/((?:x-sakiro-admin-token|x-zulvako-admin-token|x-pulse-token|token|secret|password|authorization)\s*[:=]\s*)\S+/gi, "$1[REDACTED]");
}
