import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const WINDOWS_FALLBACK_BINS = {
  tailscale: [
    path.join(process.env.ProgramFiles || "C:\\Program Files", "Tailscale", "tailscale.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Tailscale", "tailscale.exe"),
  ],
  cloudflared: [
    path.join(process.env.ProgramFiles || "C:\\Program Files", "cloudflared", "cloudflared.exe"),
    path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "cloudflared", "cloudflared.exe"),
  ],
  ngrok: [
    path.join(process.env.LOCALAPPDATA || "", "Microsoft", "WinGet", "Links", "ngrok.exe"),
  ],
};

const INSTALL_HINTS = {
  tailscale: {
    winget: "winget install Tailscale.Tailscale",
    retry: "npm run remote -- --tunnel tailscale",
  },
  cloudflared: {
    winget: "winget install Cloudflare.cloudflared",
    retry: "npm run remote -- --tunnel cloudflared",
  },
  ngrok: {
    winget: "winget install Ngrok.Ngrok",
    retry: "npm run remote -- --tunnel ngrok",
  },
};

export function buildTunnelCommand(provider, port = 8765) {
  const p = Number(port) || 8765;
  const kind = String(provider || "").trim().toLowerCase();
  if (kind === "tailscale") {
    return { provider: "tailscale", bin: "tailscale", args: ["funnel", String(p)] };
  }
  if (kind === "cloudflared") {
    return { provider: "cloudflared", bin: "cloudflared", args: ["tunnel", "--url", `http://127.0.0.1:${p}`] };
  }
  if (kind === "ngrok") {
    return { provider: "ngrok", bin: "ngrok", args: ["http", String(p), "--log=stdout"] };
  }
  return null;
}

export function resolveBinaryPath(bin, env = process.env) {
  if (!bin) return null;
  const cmd = process.platform === "win32" ? "where.exe" : "which";
  try {
    const res = spawnSync(cmd, [bin], {
      env,
      windowsHide: true,
      encoding: "utf8",
      timeout: 3000,
    });
    const first = String(res.stdout || "").split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (res.status === 0 && first) return first;
  } catch {}
  if (process.platform === "win32") {
    const fallbacks = WINDOWS_FALLBACK_BINS[String(bin).toLowerCase()] || [];
    for (const candidate of fallbacks) {
      if (candidate && fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

export function isBinaryAvailable(bin, env = process.env) {
  return Boolean(resolveBinaryPath(bin, env));
}

export function resolveTunnelProvider(requested = "auto", { isAvailable = isBinaryAvailable } = {}) {
  const mode = String(requested || "auto").trim().toLowerCase();
  if (mode === "none" || mode === "local" || mode === "local-only") {
    return { provider: "none", available: true };
  }
  if (mode === "auto") {
    for (const candidate of ["tailscale", "cloudflared", "ngrok"]) {
      if (isAvailable(candidate)) {
        return { provider: candidate, available: true };
      }
    }
    return { provider: "none", available: true, fallbackLocal: true };
  }
  const spec = buildTunnelCommand(mode, 8765);
  if (!spec) {
    return { provider: mode, available: false, error: `Túnel desconocido: ${mode}` };
  }
  if (!isAvailable(spec.bin)) {
    const hint = INSTALL_HINTS[mode] || {};
    return {
      provider: mode,
      available: false,
      missing: true,
      installCmd: hint.winget || "",
      retryCmd: hint.retry || `npm run remote -- --tunnel ${mode}`,
    };
  }
  return { provider: mode, available: true };
}

function extractHttpsUrl(text) {
  const matches = String(text || "").match(/https:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?::\d+)?(?:\/[^\s"'<>]*)?/g);
  if (!matches || matches.length === 0) return null;
  const tunnelUrl = matches.find((u) => /\.(ts\.net|trycloudflare\.com|ngrok-free\.app|ngrok\.io|ngrok\.app)(?:[/?#:]|$)/i.test(u));
  return tunnelUrl ? tunnelUrl.replace(/\/+$/, "") : null;
}

function extractActionUrl(text) {
  const matches = String(text || "").match(/https:\/\/login\.tailscale\.com\/[^\s"'<>]+/g);
  return matches && matches.length > 0 ? matches[0] : null;
}

export const DEFAULT_BACKOFF_MS = [2000, 5000, 10000, 20000, 30000];

export function computeBackoffDelay(attempt = 0, schedule = DEFAULT_BACKOFF_MS) {
  const arr = Array.isArray(schedule) && schedule.length > 0 ? schedule : DEFAULT_BACKOFF_MS;
  const idx = Math.min(Math.max(0, Number(attempt) || 0), arr.length - 1);
  return arr[idx];
}

export async function startResilientTunnel({
  tunnel = "auto",
  port = 8765,
  publicUrl = "",
  timeoutMs = 15_000,
  maxRetries = Infinity,
  backoffSchedule = DEFAULT_BACKOFF_MS,
  onUrlChanged = null,
  onStateChanged = null,
  starter = startTunnel,
  isAvailable = isBinaryAvailable,
} = {}) {
  let stopped = false;
  let retryAttempt = 0;
  let reconnectTimer = null;
  let current = await starter({ tunnel, port, publicUrl, timeoutMs, isAvailable });

  if (current.provider === "none" || current.provider === "public-url" || current.missing) {
    return {
      ...current,
      state: current.ok ? (current.provider === "none" ? "local" : "connected") : "error",
      reconnect: async () => current,
      stop: async () => {
        stopped = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        await current.stop?.();
      },
    };
  }

  const scheduleReconnect = () => {
    if (stopped || retryAttempt >= maxRetries) return;
    const delay = computeBackoffDelay(retryAttempt++, backoffSchedule);
    onStateChanged?.({ state: "reconnecting", attempt: retryAttempt, delayMs: delay, provider: current.provider });
    reconnectTimer = setTimeout(async () => {
      if (stopped) return;
      try {
        const next = await starter({ tunnel, port, publicUrl, timeoutMs, isAvailable });
        if (stopped) {
          await next.stop?.();
          return;
        }
        current = next;
        if (next.ok && next.publicUrl) {
          retryAttempt = 0;
          onStateChanged?.({ state: "connected", attempt: 0, provider: next.provider, publicUrl: next.publicUrl });
          onUrlChanged?.(next.publicUrl, next);
          watchChild(next);
        } else {
          scheduleReconnect();
        }
      } catch {
        scheduleReconnect();
      }
    }, delay);
    reconnectTimer.unref?.();
  };

  const watchChild = (resObj) => {
    const ch = resObj?.child;
    if (!ch || typeof ch.once !== "function") return;
    ch.once("exit", () => {
      if (!stopped) scheduleReconnect();
    });
  };

  if (current.ok) {
    onStateChanged?.({ state: "connected", attempt: 0, provider: current.provider, publicUrl: current.publicUrl });
    watchChild(current);
  } else {
    onStateChanged?.({ state: "error", provider: current.provider, warning: current.warning });
  }

  return {
    ...current,
    state: current.ok ? "connected" : "error",
    reconnect: async () => {
      if (stopped) return current;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      await current.stop?.().catch(() => {});
      retryAttempt = 0;
      const next = await starter({ tunnel, port, publicUrl, timeoutMs, isAvailable });
      current = next;
      if (next.ok && next.publicUrl) {
        onStateChanged?.({ state: "connected", attempt: 0, provider: next.provider, publicUrl: next.publicUrl });
        onUrlChanged?.(next.publicUrl, next);
        watchChild(next);
      } else {
        onStateChanged?.({ state: "error", provider: next.provider, warning: next.warning });
      }
      return next;
    },
    stop: async () => {
      stopped = true;
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      await current.stop?.();
    },
  };
}

export async function startTunnel({
  tunnel = "auto",
  port = 8765,
  publicUrl = "",
  timeoutMs = 15_000,
  isAvailable = isBinaryAvailable,
} = {}) {
  if (publicUrl) {
    return {
      ok: true,
      provider: "public-url",
      publicUrl: String(publicUrl).replace(/\/+$/, ""),
      stop: async () => {},
    };
  }

  const resolved = resolveTunnelProvider(tunnel, { isAvailable });
  if (!resolved.available) {
    return {
      ok: false,
      provider: resolved.provider,
      missing: Boolean(resolved.missing),
      installCmd: resolved.installCmd || "",
      retryCmd: resolved.retryCmd || "",
      error: resolved.error || `No se encontró '${resolved.provider}' en PATH.`,
      stop: async () => {},
    };
  }

  if (resolved.provider === "none") {
    return {
      ok: true,
      provider: "none",
      publicUrl: `http://127.0.0.1:${port}`,
      fallbackLocal: Boolean(resolved.fallbackLocal),
      stop: async () => {},
    };
  }

  const spec = buildTunnelCommand(resolved.provider, port);
  const exePath = resolveBinaryPath(spec.bin) || spec.bin;
  const child = spawn(exePath, spec.args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let settled = false;
  let detectedUrl = null;
  let actionUrl = null;
  let logs = "";

  const stop = async () => {
    if (child.killed) return;
    try {
      child.kill("SIGTERM");
    } catch {}
    await new Promise((resolve) => {
      const t = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {}
        resolve();
      }, 1500);
      t.unref?.();
      child.once("exit", () => {
        clearTimeout(t);
        resolve();
      });
    });
  };

  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, timeoutMs);
    timer.unref?.();

    const onChunk = (chunk) => {
      const text = chunk.toString("utf8");
      logs = (logs + text).slice(-4096);
      const act = extractActionUrl(text);
      if (act && !actionUrl) {
        actionUrl = act;
      }
      const url = extractHttpsUrl(text);
      if (url && !settled) {
        detectedUrl = url;
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    };

    child.stdout?.on("data", onChunk);
    child.stderr?.on("data", onChunk);
    child.once("error", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    });
    child.once("exit", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve();
      }
    });
  });

  return {
    ok: Boolean(detectedUrl),
    provider: resolved.provider,
    publicUrl: detectedUrl || `http://127.0.0.1:${port}`,
    ...(actionUrl ? { actionUrl } : {}),
    warning: detectedUrl
      ? undefined
      : actionUrl
      ? `Habilita Funnel en tu navegador y reintenta: ${actionUrl}`
      : `No se detectó URL HTTPS en ${resolved.provider} dentro de ${timeoutMs} ms.`,
    child,
    stop,
  };
}
