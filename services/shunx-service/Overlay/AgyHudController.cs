using System;
using System.Collections.Generic;

namespace SakiroShunX.Overlay;

/// <summary>
/// 100% isolated Antigravity (AGY) HUD state controller.
/// ZERO-NOISE INVARIANT: ShouldShow is true ONLY when checklist steps > 0 OR active subagents > 0.
/// Never displays narrations ("Realizo...", "Antigravity iniciando...", "Viendo imagen...").
/// </summary>
internal sealed class AgyHudController
{
    private const long SubagentTtlMs = 10 * 60 * 1000L;
    private const long DoneHoldMs = 2400L;

    private readonly List<HudStepEntry> _steps = new(8);
    private readonly Dictionary<string, long> _activeSubagents = new(StringComparer.OrdinalIgnoreCase);

    private string _activeTitle = "";
    private long _allDoneAtMs;
    private float _pulsePhase;

    public bool ShouldShow
    {
        get
        {
            PruneSubagents(Environment.TickCount64);
            return _steps.Count > 0 || _activeSubagents.Count > 0;
        }
    }

    public IReadOnlyList<HudStepEntry> Steps => _steps;
    public int ActiveSubagentsCount
    {
        get
        {
            PruneSubagents(Environment.TickCount64);
            return _activeSubagents.Count;
        }
    }

    public int DoneCount
    {
        get
        {
            int c = 0;
            for (int i = 0; i < _steps.Count; i++)
            {
                if (IsDoneState(_steps[i].State)) c++;
            }
            return c;
        }
    }

    public int TotalCount => _steps.Count;
    public float PulsePhase => _pulsePhase;

    public string SummaryLabel
    {
        get
        {
            if (_steps.Count > 0)
            {
                for (int i = 0; i < _steps.Count; i++)
                {
                    if (IsActiveState(_steps[i].State))
                        return Truncate(_steps[i].Label, 34);
                }
                if (!string.IsNullOrWhiteSpace(_activeTitle))
                    return Truncate(_activeTitle, 34);
                return $"Plan {DoneCount}/{_steps.Count}";
            }
            int subs = ActiveSubagentsCount;
            if (subs > 0) return subs == 1 ? "Subagente activo" : $"{subs} subagentes";
            return "";
        }
    }

    public void UpdateSteps(List<HudStepEntry> steps)
    {
        _steps.Clear();
        _allDoneAtMs = 0;
        if (steps != null)
        {
            for (int i = 0; i < steps.Count && _steps.Count < 8; i++)
            {
                var s = steps[i];
                if (s == null || string.IsNullOrWhiteSpace(s.Label)) continue;
                string clean = GeminiHudController.SanitizeLabel(s.Label);
                if (IsNoiseNarration(clean)) continue;
                _steps.Add(new HudStepEntry
                {
                    Label = clean,
                    State = NormalizeStepState(s.State),
                    ElapsedMs = s.ElapsedMs,
                });
            }
        }

        if (_steps.Count > 0 && DoneCount == _steps.Count)
            _allDoneAtMs = Environment.TickCount64;
    }

    public void ApplyState(string state, string label, int agents, List<HudStepEntry> externalSteps, string agentId = null)
    {
        long now = Environment.TickCount64;
        string normState = (state ?? "idle").Trim().ToLowerInvariant();

        if (normState is "idle" or "hidden" or "off")
        {
            _steps.Clear();
            _activeSubagents.Clear();
            _activeTitle = "";
            _allDoneAtMs = 0;
            return;
        }

        if (externalSteps != null)
        {
            UpdateSteps(externalSteps);
        }

        if (!string.IsNullOrWhiteSpace(agentId) && !IsRootAgyAgentId(agentId))
        {
            if (normState is "done" or "killed" or "error")
                _activeSubagents.Remove(agentId.Trim());
            else
                _activeSubagents[agentId.Trim()] = now + SubagentTtlMs;
        }
        else if (agents > 1)
        {
            int targetSubs = Math.Min(8, agents - 1);
            for (int i = 1; i <= targetSubs; i++)
                _activeSubagents[$"sub-{i}"] = now + SubagentTtlMs;
        }
        else if (agents <= 0 && externalSteps == null)
        {
            _activeSubagents.Clear();
        }

        if (!string.IsNullOrWhiteSpace(label))
        {
            string clean = GeminiHudController.SanitizeLabel(label);
            if (!IsNoiseNarration(clean))
                _activeTitle = clean;
        }
    }

    public bool Tick(float dt)
    {
        long now = Environment.TickCount64;
        PruneSubagents(now);

        if (_allDoneAtMs > 0 && (now - _allDoneAtMs) >= DoneHoldMs && _activeSubagents.Count == 0)
        {
            _steps.Clear();
            _activeTitle = "";
            _allDoneAtMs = 0;
            return true;
        }

        if (!ShouldShow) return false;
        _pulsePhase = (_pulsePhase + dt * 3.6f) % (MathF.PI * 2f);
        return true;
    }

    public void Clear()
    {
        _steps.Clear();
        _activeSubagents.Clear();
        _activeTitle = "";
        _allDoneAtMs = 0;
    }

    private void PruneSubagents(long now)
    {
        if (_activeSubagents.Count == 0) return;
        List<string> expired = null;
        foreach (var kv in _activeSubagents)
        {
            if (now >= kv.Value)
            {
                expired ??= new List<string>();
                expired.Add(kv.Key);
            }
        }
        if (expired != null)
        {
            foreach (string k in expired) _activeSubagents.Remove(k);
        }
    }

    public static bool IsRootAgyAgentId(string id)
    {
        if (string.IsNullOrWhiteSpace(id)) return true;
        string s = id.Trim();
        return string.Equals(s, "antigravity", StringComparison.OrdinalIgnoreCase)
            || string.Equals(s, "agy", StringComparison.OrdinalIgnoreCase)
            || string.Equals(s, "agy_main", StringComparison.OrdinalIgnoreCase)
            || string.Equals(s, "main", StringComparison.OrdinalIgnoreCase)
            || s.EndsWith("_main", StringComparison.OrdinalIgnoreCase);
    }

    public static bool IsDoneState(string s) =>
        string.Equals(s, "done", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(s, "completed", StringComparison.OrdinalIgnoreCase);

    public static bool IsActiveState(string s) =>
        string.Equals(s, "in_progress", StringComparison.OrdinalIgnoreCase) ||
        string.Equals(s, "active", StringComparison.OrdinalIgnoreCase);

    private static string NormalizeStepState(string s)
    {
        string low = (s ?? "pending").Trim().ToLowerInvariant();
        if (low is "done" or "completed") return "done";
        if (low is "in_progress" or "active") return "in_progress";
        if (low is "error" or "failed") return "error";
        return "pending";
    }

    private static bool IsNoiseNarration(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return true;
        string low = text.ToLowerInvariant();
        return low.StartsWith("realizó") || low.StartsWith("realizo") ||
               low.StartsWith("antigravity iniciando") || low.StartsWith("viendo imagen");
    }

    private static string Truncate(string s, int max) =>
        s.Length <= max ? s : s[..(max - 3)].TrimEnd() + "...";
}
