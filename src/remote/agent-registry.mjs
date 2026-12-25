/**
 * ZULVAKO / SAKIRO — DETERMINISTIC AGENT & SUBAGENT IDENTITY REGISTRY
 * - Strict channel isolation: remote HTTP -> "gemini_app", local STDIO -> "agy".
 * - Deterministic reusable concurrency lease slots:
 *   first active call -> "<prefix>_main" (role: "main"),
 *   overlapping concurrent calls -> "<prefix>_worker_1", "<prefix>_worker_2", ...
 * - Optional _meta.agent_id / _meta.role / X-Sakiro-Agent-Id override supported.
 * - 30-min idle TTL sweep with .unref?.(). Zero tokens or secrets stored.
 */

const DEFAULT_TTL_MS = 30 * 60_000;
const SWEEP_INTERVAL_MS = 60_000;

export function normalizeSourceClient(raw, isRemote) {
  if (isRemote === true) return "gemini_app";
  if (isRemote === false) return "agy";
  const s = String(raw || "").trim().toLowerCase();
  if (/gemini|google/.test(s)) return "gemini_app";
  return "agy";
}

function sanitizeToken(value, fallback = "", maxLen = 64) {
  const clean = String(value || "")
    .trim()
    .replace(/[^a-zA-Z0-9_.-]/g, "_")
    .slice(0, maxLen);
  return clean || fallback;
}

export class AgentRegistry {
  constructor({ ttlMs = DEFAULT_TTL_MS } = {}) {
    this.ttlMs = Number(ttlMs) > 0 ? Number(ttlMs) : DEFAULT_TTL_MS;
    this._sessions = new Map(); // sessionKey -> sessionState
    this._activeLeases = new Map(); // leaseId -> lease
    this._seq = 0;
    this._sweepTimer = setInterval(() => this.pruneIdle(), SWEEP_INTERVAL_MS);
    this._sweepTimer.unref?.();
  }

  _getOrCreateSession(sourceClient, parentSessionId) {
    const key = `${sourceClient}:${parentSessionId}`;
    let rec = this._sessions.get(key);
    const now = Date.now();
    if (!rec) {
      rec = {
        key,
        source_client: sourceClient,
        parent_session_id: parentSessionId,
        activeSlots: new Set(),
        activeLeases: new Map(),
        knownAgents: new Map(),
        lastSeenAt: now,
      };
      this._sessions.set(key, rec);
    } else {
      rec.lastSeenAt = now;
    }
    return rec;
  }

  acquireLease({ isRemote = false, sourceClient = null, parentSessionId = null, metaAgentId = null, metaRole = null, headerAgentId = null } = {}) {
    const src = normalizeSourceClient(sourceClient, isRemote);
    const sid = sanitizeToken(parentSessionId || (isRemote ? "remote_default" : "stdio_default_session"), "default", 96);
    const prefix = src === "gemini_app" ? "gemini" : "agy";
    const rec = this._getOrCreateSession(src, sid);
    const now = Date.now();
    const explicitId = (metaAgentId || headerAgentId) ? sanitizeToken(metaAgentId || headerAgentId, "", 64) : "";
    const explicitRole = metaRole ? sanitizeToken(metaRole, "", 40) : "";

    let slotIndex = null;
    let agentId;
    let role;

    if (explicitId) {
      agentId = explicitId;
      role = explicitRole || (explicitId.endsWith("_main") ? "main" : "custom");
    } else {
      let slot = 0;
      while (rec.activeSlots.has(slot)) slot += 1;
      rec.activeSlots.add(slot);
      slotIndex = slot;
      if (slot === 0) {
        agentId = `${prefix}_main`;
        role = explicitRole || "main";
      } else {
        agentId = `${prefix}_worker_${slot}`;
        role = explicitRole || `worker-${slot}`;
      }
    }

    const prevKnown = rec.knownAgents.get(agentId);
    rec.knownAgents.set(agentId, {
      agent_id: agentId,
      role,
      source_client: src,
      parent_session_id: sid,
      last_seen_at: now,
      calls: (prevKnown?.calls || 0) + 1,
    });

    this._seq += 1;
    const leaseId = `lease_${this._seq}`;
    const lease = {
      leaseId,
      sessionKey: rec.key,
      source_client: src,
      parent_session_id: sid,
      agent_id: agentId,
      role,
      slotIndex,
      acquired_at: now,
    };

    rec.activeLeases.set(leaseId, lease);
    this._activeLeases.set(leaseId, lease);
    return lease;
  }

  releaseLease(leaseOrId) {
    const leaseId = typeof leaseOrId === "string" ? leaseOrId : leaseOrId?.leaseId;
    if (!leaseId) return false;
    const lease = this._activeLeases.get(leaseId);
    if (!lease) return false;

    this._activeLeases.delete(leaseId);
    const rec = this._sessions.get(lease.sessionKey);
    if (rec) {
      rec.activeLeases.delete(leaseId);
      if (lease.slotIndex !== null && lease.slotIndex !== undefined) {
        rec.activeSlots.delete(lease.slotIndex);
      }
      rec.lastSeenAt = Date.now();
    }
    return true;
  }

  deriveSubCallAgent(parentLease, index = 0) {
    const n = Math.max(0, Math.floor(Number(index) || 0)) + 1;
    const src = normalizeSourceClient(parentLease?.source_client, parentLease?.source_client === "gemini_app");
    const sid = parentLease?.parent_session_id || "default";
    const baseId = sanitizeToken(parentLease?.agent_id, src === "gemini_app" ? "gemini_main" : "agy_main", 48);
    return {
      source_client: src,
      parent_session_id: sid,
      agent_id: `${baseId}_sub_${n}`,
      role: `sub-${n}`,
    };
  }

  getActiveCount(sourceClient = null, parentSessionId = null) {
    if (sourceClient && parentSessionId) {
      const rec = this._sessions.get(`${sourceClient}:${parentSessionId}`);
      return rec ? rec.activeLeases.size : 0;
    }
    return this._activeLeases.size;
  }

  pruneIdle(now = Date.now()) {
    for (const [key, rec] of this._sessions.entries()) {
      if (rec.activeLeases.size === 0 && now - rec.lastSeenAt > this.ttlMs) {
        this._sessions.delete(key);
      }
    }
  }

  getSnapshot() {
    this.pruneIdle();
    const active_leases = [];
    for (const lease of this._activeLeases.values()) {
      active_leases.push({
        agent_id: lease.agent_id,
        role: lease.role,
        source_client: lease.source_client,
        parent_session_id: lease.parent_session_id,
        acquired_at: lease.acquired_at,
      });
    }

    const known_agents = [];
    const by_source = {
      gemini_app: { active: 0, known: 0 },
      agy: { active: 0, known: 0 },
    };

    for (const rec of this._sessions.values()) {
      const bucket = by_source[rec.source_client] || (by_source[rec.source_client] = { active: 0, known: 0 });
      bucket.active += rec.activeLeases.size;
      bucket.known += rec.knownAgents.size;
      for (const agent of rec.knownAgents.values()) {
        known_agents.push({ ...agent });
      }
    }

    return { active_leases, known_agents, by_source };
  }

  destroy() {
    if (this._sweepTimer) {
      clearInterval(this._sweepTimer);
      this._sweepTimer = null;
    }
    this._activeLeases.clear();
    this._sessions.clear();
  }
}
