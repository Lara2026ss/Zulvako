import { spawn, spawnSync } from "node:child_process";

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

export function isBinaryAvailable(bin, env = process.env) {
  if (!bin) return false;
  const cmd = process.platform === "win32" ? "where.exe" : "which";
  try {
    const res = spawnSync(cmd, [bin], {
      env,
      windowsHide: true,
      encoding: "utf8",
      timeout: 3000,
    });
    return res.status === 0 && Boolean(String(res.stdout || "").trim());
  } catch {
    return false;
  }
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
  const preferred = matches.find((u) => /\.(ts\.net|trycloudflare\.com|ngrok-free\.app|ngrok\.io)/i.test(u));
  return (preferred || matches[0]).replace(/\/+$/, "");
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
  const child = spawn(spec.bin, spec.args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let settled = false;
  let detectedUrl = null;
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
    warning: detectedUrl ? undefined : `No se detectó URL HTTPS en ${resolved.provider} dentro de ${timeoutMs} ms.`,
    stop,
  };
}
