/**
 * ZULVAKO v7.2 — UNIFIED ASYNC JOB MANAGER
 * Tracks long-running operations (Remotion, Blender, pipelines) with AbortSignal cancellation,
 * bounded log buffers, and automatic TTL cleanup with .unref() timers.
 */

import crypto from "node:crypto";
import { execFile } from "node:child_process";

function killProcessTreeBestEffort(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return;
  if (process.platform === "win32") {
    try {
      execFile("taskkill", ["/T", "/F", "/PID", String(n)], { windowsHide: true }, () => {});
    } catch {}
  } else {
    try { process.kill(n, "SIGKILL"); } catch {}
  }
}

export class JobManager {
  constructor({ ttlMs = 15 * 60_000, maxJobs = 64, onLog = null } = {}) {
    this.ttlMs = ttlMs;
    this.maxJobs = maxJobs;
    this._onLog = typeof onLog === "function" ? onLog : null;
    this.jobs = new Map();
    this._cleanupTimer = setInterval(() => this._prune(), 60_000);
    this._cleanupTimer.unref?.();
  }

  setLogger(fn) {
    this._onLog = typeof fn === "function" ? fn : null;
  }

  _emit(level, data) {
    if (!this._onLog) return;
    try {
      this._onLog(level, "job-manager", data);
    } catch {}
  }

  _prune() {
    const now = Date.now();
    for (const [id, job] of this.jobs.entries()) {
      if (job.status !== "running" && job.finishedAt && now - job.finishedAt > this.ttlMs) {
        this.jobs.delete(id);
      }
    }
    while (this.jobs.size > this.maxJobs) {
      const oldestKey = this.jobs.keys().next().value;
      if (!oldestKey) break;
      const oldest = this.jobs.get(oldestKey);
      if (oldest?.status === "running") break;
      this.jobs.delete(oldestKey);
    }
  }

  start(fn, meta = {}) {
    if (typeof fn !== "function") {
      throw new Error("JobManager.start requiere una función async (ctx) => ...");
    }
    const id = `job_${crypto.randomBytes(5).toString("hex")}`;
    const ctrl = new AbortController();
    const job = {
      id,
      label: String(meta.label || meta.domain || "async-job"),
      domain: meta.domain || null,
      action: meta.action || null,
      status: "running",
      createdAt: Date.now(),
      finishedAt: null,
      logs: [],
      result: null,
      error: null,
      pids: new Set(),
      _ctrl: ctrl,
    };
    this.jobs.set(id, job);
    this._emit("info", { event: "job_started", job_id: id, label: job.label });

    const log = (msg) => {
      if (job.logs.length >= 200) job.logs.shift();
      job.logs.push(`[${new Date().toISOString()}] ${String(msg).slice(0, 600)}`);
    };
    const registerPid = (pid) => {
      const n = Number(pid);
      if (Number.isInteger(n) && n > 0) job.pids.add(n);
    };

    Promise.resolve()
      .then(() => fn({ signal: ctrl.signal, log, registerPid, jobId: id }))
      .then(
        (res) => {
          if (job.status === "cancelled") return;
          job.status = "completed";
          job.finishedAt = Date.now();
          job.result = res ?? null;
          this._emit("info", { event: "job_completed", job_id: id, label: job.label, duration_ms: job.finishedAt - job.createdAt });
        },
        (err) => {
          if (job.status === "cancelled" || ctrl.signal.aborted) {
            job.status = "cancelled";
            this._emit("warning", { event: "job_cancelled", job_id: id, label: job.label });
          } else {
            job.status = "failed";
            job.error = err?.message || String(err);
            this._emit("error", { event: "job_failed", job_id: id, label: job.label, error: job.error });
          }
          job.finishedAt = Date.now();
        }
      );

    return {
      ok: true,
      job_id: id,
      label: job.label,
      status: job.status,
      created_at: new Date(job.createdAt).toISOString(),
    };
  }

  status(id) {
    const job = this.jobs.get(String(id || ""));
    if (!job) return { ok: false, error: `Job '${id}' no encontrado.` };
    return {
      ok: true,
      job_id: job.id,
      label: job.label,
      status: job.status,
      duration_ms: (job.finishedAt || Date.now()) - job.createdAt,
      result: job.status === "completed" ? job.result : null,
      error: job.error,
      logs_count: job.logs.length,
    };
  }

  list() {
    const items = [...this.jobs.values()]
      .reverse()
      .slice(0, 40)
      .map((j) => ({
        job_id: j.id,
        label: j.label,
        status: j.status,
        duration_ms: (j.finishedAt || Date.now()) - j.createdAt,
      }));
    return { ok: true, count: items.length, jobs: items };
  }

  logs(id, opts = {}) {
    const job = this.jobs.get(String(id || ""));
    if (!job) return { ok: false, error: `Job '${id}' no encontrado.` };
    const tail = Number(opts?.tail);
    const lines = Number.isFinite(tail) && tail > 0 ? job.logs.slice(-Math.floor(tail)) : [...job.logs];
    return { ok: true, job_id: job.id, status: job.status, total_logs: job.logs.length, logs: lines };
  }

  stop(id) {
    return this.cancel(id);
  }

  cancel(id) {
    const job = this.jobs.get(String(id || ""));
    if (!job) return { ok: false, error: `Job '${id}' no encontrado.` };
    if (job.status !== "running") {
      return { ok: true, job_id: job.id, status: job.status, already_finished: true };
    }
    job.status = "cancelled";
    job.finishedAt = Date.now();
    job._ctrl.abort(new Error("Cancelled by user"));
    for (const pid of job.pids || []) killProcessTreeBestEffort(pid);
    return { ok: true, job_id: job.id, status: "cancelled" };
  }

  shutdown() {
    clearInterval(this._cleanupTimer);
    for (const job of this.jobs.values()) {
      if (job.status === "running") {
        job.status = "cancelled";
        job._ctrl.abort(new Error("Server shutdown"));
        for (const pid of job.pids || []) killProcessTreeBestEffort(pid);
      }
    }
  }
}
