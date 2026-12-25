import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function getAuditFilePath() {
  const baseDir = process.env.LOCALAPPDATA || os.tmpdir();
  return path.join(baseDir, "ZulvakoHost", "audit", "audit.jsonl");
}

function sanitizeAuditEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const ts = raw.ts || raw.timestamp || raw.time || "";
  const action = raw.action || raw.tool || raw.event || "event";
  const domain = raw.domain || raw.category || "";
  const ok = typeof raw.ok === "boolean" ? raw.ok : raw.status !== "error";
  const risk = raw.risk || raw.level || raw.policy || "";
  const summaryRaw = raw.summary || raw.message || raw.reason || raw.error || "";
  const summary = String(summaryRaw)
    .replace(/(bearer\s+)[a-zA-Z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/(token|secret|password|pin)\s*[:=]\s*\S+/gi, "$1=[REDACTED]")
    .slice(0, 180);
  return { ts: String(ts), action: String(action), domain: String(domain), ok, risk: String(risk), summary };
}

export function readRecentAuditEvents(limit = 20) {
  try {
    const filePath = getAuditFilePath();
    if (!fs.existsSync(filePath)) return [];
    const content = fs.readFileSync(filePath, "utf8");
    const lines = content.trim().split(/\r?\n/).filter(Boolean);
    const slice = lines.slice(-Math.max(1, limit)).reverse();
    const events = [];
    for (const line of slice) {
      try {
        const parsed = JSON.parse(line);
        const clean = sanitizeAuditEntry(parsed);
        if (clean) events.push(clean);
      } catch {
        // Ignore malformed audit line
      }
    }
    return events;
  } catch {
    return [];
  }
}

export function renderLocalDashboardHtml({
  port = 8765,
  publicUrl = "",
  adminToken = "",
  paused = false,
  remotePolicy = "balanced",
  activeSessions = 0,
  pinInfo = { active: false, pin: "", expiresAt: 0 },
  auditEvents = [],
  version = "2.0.0",
  toolMode = "cloudflare",
  tunnelProvider = "none",
  tunnelState = "local",
  uptimeSec = 0,
  stats = { callsTotal: 0, callsError: 0, avgLatencyMs: 0, lastToolLabel: "" },
  pulseX = { alive: false, config: { pulse_x_enabled: true, hud_enabled: true, hud_sound_enabled: true, hud_animation_quality: "ultra", hud_hotkey: "Ctrl+Alt+Shift+P" } },
} = {}) {
  const mcpUrl = `${(publicUrl || `http://127.0.0.1:${port}`).replace(/\/+$/, "")}/mcp`;
  const statusLabel = paused ? "PAUSED" : "ACTIVE";
  const statusClass = paused ? "badge-paused" : "badge-active";
  const toggleText = paused ? "Reanudar Acceso Remoto" : "Pausar Acceso Remoto";
  const pinDisplay = pinInfo?.active && pinInfo?.pin ? pinInfo.pin : "------";
  const expiresAt = Number(pinInfo?.expiresAt || 0);

  const initialStateJson = JSON.stringify({
    adminToken,
    paused: Boolean(paused),
    remotePolicy,
    activeSessions,
    mcpUrl,
    pinDisplay,
    expiresAt,
    auditEvents,
    version,
    toolMode,
    tunnelProvider,
    tunnelState,
    uptimeSec,
    stats,
    pulseX,
    clients: [],
  }).replaceAll("<", "\\u003c");

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Sakiro Remote — Saniko Control</title>
  <style>
    :root {
      --bg: #0b0d12;
      --card: #12161f;
      --surface: #1a202c;
      --border: #242c3d;
      --text: #f8fafc;
      --muted: #94a3b8;
      --green: #10b981;
      --red: #ef4444;
      --accent: #38bdf8;
      --accent-hover: #0ea5e9;
      --amber: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      padding: 24px;
      line-height: 1.45;
    }
    .wrap { max-width: 960px; margin: 0 auto; display: grid; gap: 16px; }
    .header {
      display: flex; justify-content: space-between; align-items: center;
      flex-wrap: wrap; gap: 12px; padding: 16px 20px;
      background: var(--card); border: 1px solid var(--border); border-radius: 10px;
    }
    .brand { display: flex; align-items: center; gap: 12px; }
    .brand-mark {
      width: 36px; height: 36px; flex-shrink: 0; border-radius: 8px;
      background: var(--bg); border: 1px solid var(--border);
      display: inline-flex; align-items: center; justify-content: center;
    }
    .title { font-size: 1.15rem; font-weight: 700; margin: 0; letter-spacing: -0.01em; }
    .sub { font-size: 0.84rem; color: var(--muted); margin-top: 2px; }
    .badge {
      padding: 5px 12px; border-radius: 999px; font-weight: 700;
      font-size: 0.8rem; letter-spacing: 0.05em;
    }
    .badge-active { background: rgba(16, 185, 129, 0.14); color: var(--green); border: 1px solid rgba(16, 185, 129, 0.38); }
    .badge-paused { background: rgba(239, 68, 68, 0.14); color: var(--red); border: 1px solid rgba(239, 68, 68, 0.38); }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 16px; }
    .card {
      background: var(--card); border: 1px solid var(--border); border-radius: 10px;
      padding: 16px 20px; display: flex; flex-direction: column; gap: 10px;
    }
    .label { font-size: 0.76rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); font-weight: 600; }
    .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; word-break: break-all; }
    .pin { font-size: 2rem; font-weight: 800; letter-spacing: 0.22em; color: var(--text); }
    .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
    button, select {
      border-radius: 8px; border: 1px solid var(--border); background: var(--surface);
      color: var(--text); padding: 8px 14px; font-size: 0.88rem; cursor: pointer; font-weight: 600;
    }
    button:hover { background: #232b3b; }
    .btn-primary { background: var(--accent); border-color: var(--accent); color: #0b0d12; }
    .btn-primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
    .btn-danger { background: rgba(239, 68, 68, 0.14); border-color: rgba(239, 68, 68, 0.45); color: #fca5a5; }
    .btn-danger:hover { background: rgba(239, 68, 68, 0.26); }
    .btn-toggle { width: 100%; padding: 12px 14px; font-size: 0.96rem; }
    .audit-list { display: flex; flex-direction: column; gap: 6px; max-height: 280px; overflow-y: auto; }
    .audit-item {
      display: grid; grid-template-columns: 150px 1fr auto; gap: 10px;
      padding: 8px 10px; background: var(--bg); border: 1px solid var(--border);
      border-radius: 8px; font-size: 0.82rem; align-items: center;
    }
    .ok-dot { width: 8px; height: 8px; border-radius: 50%; display: inline-block; margin-right: 6px; }
    .ok-true { background: var(--green); }
    .ok-false { background: var(--red); }
    .muted { color: var(--muted); font-size: 0.82rem; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
            <path d="M23 41L15 33C9.5 27.5 9.5 18.5 15 13C20.5 7.5 29.5 7.5 35 13L38 16" stroke="#F8FAFC" stroke-width="5.2" stroke-linecap="butt"/>
            <path d="M41 23L49 31C54.5 36.5 54.5 45.5 49 51C43.5 56.5 34.5 56.5 29 51L26 48" stroke="#F8FAFC" stroke-width="5.2" stroke-linecap="butt"/>
            <path d="M23 23L31 15C36.5 9.5 45.5 9.5 51 15C56.5 20.5 56.5 29.5 51 35L48 38" stroke="#F8FAFC" stroke-width="5.2" stroke-linecap="butt"/>
            <path d="M41 41L33 49C27.5 54.5 18.5 54.5 13 49C7.5 43.5 7.5 34.5 13 29L16 26" stroke="#F8FAFC" stroke-width="5.2" stroke-linecap="butt"/>
            <path d="M26 26L38 38" stroke="#0B0D12" stroke-width="7.4"/>
            <path d="M26 38L38 26" stroke="#0B0D12" stroke-width="7.4"/>
            <path d="M24 24L40 40" stroke="#F8FAFC" stroke-width="5.2" stroke-linecap="butt"/>
            <path d="M24 40L40 24" stroke="#F8FAFC" stroke-width="5.2" stroke-linecap="butt"/>
          </svg>
        </span>
        <div>
          <h1 class="title">Sakiro Remote v${escapeHtml(version)} — Control Local</h1>
          <div class="sub">Saniko · loopback (127.0.0.1) · <span id="modeMeta">${escapeHtml(toolMode)}</span> · túnel: <span id="tunnelMeta">${escapeHtml(tunnelProvider)} (${escapeHtml(tunnelState)})</span> · ShunX 75 FPS: <span id="pulseMeta">${pulseX?.alive ? "activo" : "offline"}</span></div>
        </div>
      </div>
      <span id="statusBadge" class="badge ${statusClass}">${statusLabel}</span>
    </div>

    <div class="card">
      <div class="row" style="justify-content: space-between;">
        <div class="label">Kill-Switch Maestro</div>
        <span id="statsMeta" class="muted mono">uptime=${uptimeSec}s · calls=${stats?.callsTotal ?? 0} · err=${stats?.callsError ?? 0} · avg=${stats?.avgLatencyMs ?? 0}ms${stats?.lastToolLabel ? ` · last=${escapeHtml(stats.lastToolLabel)}` : ""}</span>
      </div>
      <button id="togglePauseBtn" class="btn-toggle ${paused ? "btn-primary" : "btn-danger"}">${escapeHtml(toggleText)}</button>
    </div>

    <div class="grid">
      <div class="card">
        <div class="label">URL MCP Pública / Local</div>
        <div id="mcpUrlText" class="mono">${escapeHtml(mcpUrl)}</div>
        <div class="row">
          <button id="copyUrlBtn" class="btn-primary">Copiar URL</button>
          <span id="copyFeedback" class="muted"></span>
        </div>
      </div>

      <div class="card">
        <div class="label">PIN de Emparejamiento (OAuth 2.1)</div>
        <div id="pinText" class="pin mono">${escapeHtml(pinDisplay)}</div>
        <div class="row">
          <span id="pinCountdown" class="muted">--</span>
          <button id="rotatePinBtn">Rotar PIN</button>
        </div>
      </div>

      <div class="card">
        <div class="label">Política Remota &amp; Sesiones</div>
        <div class="row">
          <label for="policySelect" class="muted">Perfil:</label>
          <select id="policySelect">
            <option value="readonly"${remotePolicy === "readonly" ? " selected" : ""}>readonly</option>
            <option value="balanced"${remotePolicy === "balanced" ? " selected" : ""}>balanced</option>
            <option value="full"${remotePolicy === "full" ? " selected" : ""}>full</option>
          </select>
        </div>
        <div class="row">
          <span class="muted">Sesiones activas: <strong id="sessionsCount">${activeSessions}</strong></span>
          <button id="revokeAllBtn" class="btn-danger">Revocar Todas las Sesiones</button>
        </div>
      </div>

      <div class="card">
        <div class="label">ShunX 75 FPS &amp; HUD Control</div>
        <div class="row">
          <button id="togglePulseBtn">ShunX: --</button>
          <button id="toggleHudBtn" class="btn-primary">ShunX HUD: --</button>
          <button id="toggleSoundBtn">Sonido: --</button>
          <button id="toggleStreamBtn">Stream Live: --</button>
        </div>
        <div class="row">
          <label for="hudQualitySelect" class="muted">Calidad HUD:</label>
          <select id="hudQualitySelect">
            <option value="ultra">Ultra (75 FPS + Blend)</option>
            <option value="balanced">Balanced (45 FPS)</option>
          </select>
          <span id="hudHotkeyMeta" class="muted mono"></span>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="row" style="justify-content: space-between;">
        <div class="label">Clientes OAuth Emparejados</div>
        <span id="clientsCountMeta" class="muted">0 cliente(s)</span>
      </div>
      <div id="clientsList" class="audit-list"></div>
    </div>

    <div class="card">
      <div class="row" style="justify-content: space-between;">
        <div class="label">Últimos 20 Eventos de Auditoría</div>
        <button id="refreshBtn">Actualizar</button>
      </div>
      <div id="auditList" class="audit-list"></div>
    </div>
  </div>

  <script>
    const state = ${initialStateJson};
    const headers = () => ({
      "Content-Type": "application/json",
      "X-Zulvako-Admin-Token": state.adminToken,
    });

    function esc(s) {
      return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    }

    function render() {
      const badge = document.getElementById("statusBadge");
      badge.textContent = state.paused ? "PAUSED" : "ACTIVE";
      badge.className = "badge " + (state.paused ? "badge-paused" : "badge-active");

      const toggleBtn = document.getElementById("togglePauseBtn");
      toggleBtn.textContent = state.paused ? "Reanudar Acceso Remoto" : "Pausar Acceso Remoto";
      toggleBtn.className = "btn-toggle " + (state.paused ? "btn-primary" : "btn-danger");

      document.getElementById("pinText").textContent = state.pinDisplay || "------";
      document.getElementById("sessionsCount").textContent = String(state.activeSessions ?? 0);
      document.getElementById("policySelect").value = state.remotePolicy || "balanced";
      const tm = document.getElementById("tunnelMeta");
      if (tm) tm.textContent = (state.tunnelProvider || "none") + " (" + (state.tunnelState || "local") + ")";
      const pm = document.getElementById("pulseMeta");
      const pcfg = (state.pulseX && state.pulseX.config) || {};
      if (pm) pm.textContent = (state.pulseX && state.pulseX.alive ? "activo" : "offline") + (pcfg.hud_enabled === false ? " (HUD off)" : "");
      const pBtn = document.getElementById("togglePulseBtn");
      if (pBtn) pBtn.textContent = "ShunX: " + (pcfg.pulse_x_enabled !== false ? "ON" : "OFF");
      const hBtn = document.getElementById("toggleHudBtn");
      if (hBtn) {
        hBtn.textContent = "ShunX HUD: " + (pcfg.hud_enabled !== false ? "ON" : "OFF");
        hBtn.className = pcfg.hud_enabled !== false ? "btn-primary" : "";
      }
      const sBtn = document.getElementById("toggleSoundBtn");
      if (sBtn) sBtn.textContent = "Sonido: " + (pcfg.hud_sound_enabled !== false ? "ON" : "MUTE");
      const qSel = document.getElementById("hudQualitySelect");
      if (qSel && pcfg.hud_animation_quality) qSel.value = pcfg.hud_animation_quality;
      const hkMeta = document.getElementById("hudHotkeyMeta");
      if (hkMeta) hkMeta.textContent = pcfg.hud_hotkey || "Ctrl+Alt+Shift+P";
      const sm = document.getElementById("statsMeta");
      if (sm) {
        const st = state.stats || {};
        sm.textContent = "uptime=" + (state.uptimeSec ?? 0) + "s · calls=" + (st.callsTotal ?? 0) + " · err=" + (st.callsError ?? 0) + " · avg=" + (st.avgLatencyMs ?? 0) + "ms" + (st.lastToolLabel ? " · last=" + st.lastToolLabel : "");
      }

      const clist = document.getElementById("clientsList");
      const cmeta = document.getElementById("clientsCountMeta");
      const clientsArr = state.clients || [];
      if (cmeta) cmeta.textContent = clientsArr.length + " cliente(s)";
      if (clist) {
        if (clientsArr.length === 0) {
          clist.innerHTML = '<div class="muted">Sin clientes OAuth registrados.</div>';
        } else {
          clist.innerHTML = clientsArr.map((c) => {
            const dt = c.lastUsedAt ? new Date(c.lastUsedAt).toISOString().slice(0, 16).replace("T", " ") : "--";
            const badge = c.hasActiveToken ? '<span class="ok-dot ok-true"></span>token activo' : '<span class="ok-dot ok-false"></span>sin token';
            return '<div class="audit-item">'
              + '<span class="mono muted">' + esc(c.shortId || c.id) + '</span>'
              + '<span><strong>' + esc(c.clientName || "MCP Client") + '</strong> · ' + badge + ' · ' + esc(dt) + '</span>'
              + '<button class="btn-danger" data-revoke-id="' + esc(c.id) + '">Revocar</button>'
              + '</div>';
          }).join("");
          clist.querySelectorAll("button[data-revoke-id]").forEach((btn) => {
            btn.addEventListener("click", async () => {
              const cid = btn.getAttribute("data-revoke-id");
              if (!cid || !confirm("¿Revocar solo este cliente (" + cid.slice(-8) + ")?")) return;
              await fetch("/admin/revoke-client", { method: "POST", headers: headers(), body: JSON.stringify({ client_id: cid }) });
              await refreshStatus();
            });
          });
        }
      }

      const list = document.getElementById("auditList");
      if (!state.auditEvents || state.auditEvents.length === 0) {
        list.innerHTML = '<div class="muted">Sin eventos recientes en audit.jsonl.</div>';
      } else {
        list.innerHTML = state.auditEvents.map((ev) => {
          const dot = ev.ok ? "ok-true" : "ok-false";
          return '<div class="audit-item">'
            + '<span class="mono muted">' + esc(ev.ts) + '</span>'
            + '<span><span class="ok-dot ' + dot + '"></span><strong>' + esc(ev.action) + '</strong> ' + esc(ev.summary) + '</span>'
            + '<span class="muted">' + esc(ev.risk || ev.domain) + '</span>'
            + '</div>';
        }).join("");
      }
    }

    function updateCountdown() {
      const el = document.getElementById("pinCountdown");
      if (!state.expiresAt) {
        el.textContent = "PIN inactivo";
        return;
      }
      const left = Math.max(0, Math.ceil((state.expiresAt - Date.now()) / 1000));
      el.textContent = left > 0 ? ("Expira en " + left + "s") : "PIN expirado";
    }

    async function refreshStatus() {
      const res = await fetch("/admin/status", { headers: headers() });
      if (!res.ok) return;
      const data = await res.json();
      state.paused = Boolean(data.paused);
      state.remotePolicy = data.remotePolicy || state.remotePolicy;
      state.activeSessions = data.activeSessions ?? 0;
      state.pinDisplay = data.pinInfo?.active ? data.pinInfo.pin : "------";
      state.expiresAt = data.pinInfo?.expiresAt || 0;
      state.auditEvents = data.auditEvents || [];
      if (data.tunnelProvider) state.tunnelProvider = data.tunnelProvider;
      if (data.tunnelState) state.tunnelState = data.tunnelState;
      if (typeof data.uptimeSec === "number") state.uptimeSec = data.uptimeSec;
      if (data.stats) state.stats = data.stats;
      if (data.pulseX) state.pulseX = data.pulseX;
      if (data.liveStream) state.liveStream = data.liveStream;
      if (Array.isArray(data.clients)) state.clients = data.clients;
      render();
      updateCountdown();
    }

    document.getElementById("copyUrlBtn").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(state.mcpUrl);
        document.getElementById("copyFeedback").textContent = "Copiado";
      } catch {
        document.getElementById("copyFeedback").textContent = "Usa Ctrl+C";
      }
    });

    document.getElementById("togglePauseBtn").addEventListener("click", async () => {
      const endpoint = state.paused ? "/admin/resume" : "/admin/pause";
      await fetch(endpoint, { method: "POST", headers: headers(), body: "{}" });
      await refreshStatus();
    });

    document.getElementById("rotatePinBtn").addEventListener("click", async () => {
      await fetch("/admin/rotate-pin", { method: "POST", headers: headers(), body: "{}" });
      await refreshStatus();
    });

    document.getElementById("revokeAllBtn").addEventListener("click", async () => {
      await fetch("/admin/revoke-all", { method: "POST", headers: headers(), body: "{}" });
      await refreshStatus();
    });

    document.getElementById("policySelect").addEventListener("change", async (e) => {
      await fetch("/admin/policy", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify({ policy: e.target.value }),
      });
      await refreshStatus();
    });

    async function postPulseToggle(payload) {
      await fetch("/admin/pulse/toggle", {
        method: "POST",
        headers: headers(),
        body: JSON.stringify(payload),
      });
      await refreshStatus();
    }

    document.getElementById("togglePulseBtn").addEventListener("click", () => {
      const pcfg = (state.pulseX && state.pulseX.config) || {};
      const nextOn = pcfg.pulse_x_enabled === false;
      postPulseToggle({ pulse_x_enabled: nextOn, stop_daemon: !nextOn, start_daemon: nextOn });
    });
    document.getElementById("toggleHudBtn").addEventListener("click", () => {
      postPulseToggle({ toggle: true, show_feedback: true, start_daemon: true });
    });
    document.getElementById("toggleSoundBtn").addEventListener("click", () => {
      postPulseToggle({ toggle_sound: true });
    });
    const streamBtn = document.getElementById("toggleStreamBtn");
    if (streamBtn) {
      streamBtn.addEventListener("click", async () => {
        const curOn = Boolean(state.liveStream && state.liveStream.enabled);
        await fetch("/admin/stream/toggle", {
          method: "POST",
          headers: headers(),
          body: JSON.stringify({ enabled: !curOn }),
        });
        await refreshStatus();
      });
    }
    document.getElementById("hudQualitySelect").addEventListener("change", (e) => {
      postPulseToggle({ hud_animation_quality: e.target.value });
    });

    document.getElementById("refreshBtn").addEventListener("click", refreshStatus);

    render();
    updateCountdown();
    setInterval(updateCountdown, 1000);
  </script>
</body>
</html>`;
}
