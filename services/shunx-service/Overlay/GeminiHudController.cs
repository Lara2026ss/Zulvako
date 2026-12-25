using System;
using System.Collections.Generic;
using System.Drawing;
using System.Text;

namespace SakiroShunX.Overlay;

internal sealed class GeminiSlot
{
    public string AgentKey;
    public string Role;
    public string Label;
    public string IconKind;
    public Color BadgeColor;
    public long LastSeenMs;
    public long ExpiresAtMs;
    public float SpringScale = 1f;
}

internal sealed class GeminiHistoryItem
{
    public string Label;
    public string IconKind;
    public Color BadgeColor;
    public long TimestampMs;
}

/// <summary>
/// 100% isolated Gemini App HUD state controller.
/// Zero shared dictionaries/queues with AgyHudController.
/// </summary>
internal sealed class GeminiHudController
{
    private const long IdentityTtlMs = 30 * 60 * 1000L; // 30 min
    private const int MaxFrontSlots = 4;
    private const int MaxHistoryItems = 12;
    public const string DefaultWorkingLabel = "Trabajando...";

    private static readonly Color[] BadgePalette =
    {
        Color.FromArgb(66, 133, 244),  // Google Blue
        Color.FromArgb(168, 85, 247),  // Gemini Purple
        Color.FromArgb(234, 67, 53),   // Google Red
        Color.FromArgb(16, 185, 129),  // Emerald
    };

    private readonly Dictionary<string, GeminiSlot> _slots = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, int> _roleColorIndex = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<GeminiHistoryItem> _history = new(MaxHistoryItems);

    private string _state = "idle", _label = DefaultWorkingLabel, _iconKind = "gemini", _recordingLabel = "Grabando...";
    private long _ttlExpiresAtMs;
    private bool _stayStandby, _isLive, _isRecording;
    private float _pulsePhase;

    public bool IsActive =>
        _isRecording ||
        _isLive ||
        !string.Equals(_state, "idle", StringComparison.OrdinalIgnoreCase) &&
        !string.Equals(_state, "hidden", StringComparison.OrdinalIgnoreCase);

    public string State => _state;
    public string DisplayLabel => _isRecording ? _recordingLabel : _label;
    public string IconKind => _isRecording ? "rec" : (_isLive ? "camera_live" : _iconKind);
    public bool IsLive => _isLive;
    public bool IsRecording => _isRecording;
    public float PulsePhase => _pulsePhase;
    public IReadOnlyList<GeminiHistoryItem> History => _history;

    public int SlotCount { get { PruneExpired(Environment.TickCount64); return _slots.Count; } }

    public List<GeminiSlot> GetFrontSlots()
    {
        long now = Environment.TickCount64;
        PruneExpired(now);
        var list = new List<GeminiSlot>(_slots.Values);
        list.Sort((a, b) =>
        {
            bool aMain = string.Equals(a.AgentKey, "main", StringComparison.OrdinalIgnoreCase);
            bool bMain = string.Equals(b.AgentKey, "main", StringComparison.OrdinalIgnoreCase);
            if (aMain != bMain) return aMain ? -1 : 1;
            return b.LastSeenMs.CompareTo(a.LastSeenMs);
        });
        if (list.Count > MaxFrontSlots) list.RemoveRange(MaxFrontSlots, list.Count - MaxFrontSlots);
        return list;
    }

    public static string SanitizeLabel(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return DefaultWorkingLabel;
        string cleaned = raw.Replace(":", " ").Trim();
        var sb = new StringBuilder(cleaned.Length);
        bool prevSpace = false;
        foreach (char c in cleaned)
        {
            if (char.IsWhiteSpace(c)) { if (!prevSpace) { sb.Append(' '); prevSpace = true; } }
            else { sb.Append(c); prevSpace = false; }
        }
        cleaned = sb.ToString().Trim();
        if (cleaned.Length == 0) return DefaultWorkingLabel;
        string low = cleaned.ToLowerInvariant();
        if (low.Contains("pensando") || low.Contains("pensamiento")) return DefaultWorkingLabel;
        return cleaned.Length > 44 ? cleaned[..41].TrimEnd() + "..." : cleaned;
    }

    public bool ApplyState(
        string state,
        string label,
        string iconKind,
        int ttlMs,
        string agentId,
        string role,
        bool? stayStandby,
        int? standbyMs,
        bool burstSuppressed)
    {
        long now = Environment.TickCount64;
        string normState = string.IsNullOrWhiteSpace(state) ? "idle" : state.Trim().ToLowerInvariant();
        string normIcon = string.IsNullOrWhiteSpace(iconKind) ? "gemini" : iconKind.Trim().ToLowerInvariant();
        string cleanLabel = SanitizeLabel(label);

        if (normState is "idle" or "hidden" or "off")
        {
            _state = "idle"; _label = DefaultWorkingLabel; _ttlExpiresAtMs = 0; _stayStandby = false;
            return true;
        }
        if (normState is "done" or "success" or "error" or "cancelled")
        {
            _state = normState; _label = cleanLabel; _iconKind = normIcon; _stayStandby = stayStandby ?? false;
            int hold = standbyMs ?? (ttlMs > 0 ? Math.Min(ttlMs, 3500) : 2200);
            _ttlExpiresAtMs = now + Math.Max(400, hold);
            RecordHistory(cleanLabel, normIcon, AssignBadgeColor(agentId, role), now);
            return true;
        }
        _state = normState; _label = cleanLabel; _iconKind = normIcon;
        _ttlExpiresAtMs = now + Math.Clamp(ttlMs > 0 ? ttlMs : 15000, 1500, 120_000);
        _stayStandby = stayStandby ?? false;

        string key = !string.IsNullOrWhiteSpace(agentId) ? agentId.Trim() : (!string.IsNullOrWhiteSpace(role) ? role.Trim() : "main");
        Color badge = AssignBadgeColor(key, role);

        if (!_slots.TryGetValue(key, out var slot))
        {
            slot = new GeminiSlot
            {
                AgentKey = key,
                Role = string.IsNullOrWhiteSpace(role) ? key : role.Trim(),
                BadgeColor = badge,
                SpringScale = burstSuppressed ? 1f : 0.72f,
            };
            _slots[key] = slot;
        }
        slot.Label = cleanLabel;
        slot.IconKind = normIcon;
        slot.LastSeenMs = now;
        slot.ExpiresAtMs = now + IdentityTtlMs;
        if (!burstSuppressed) slot.SpringScale = 1.14f;

        RecordHistory(cleanLabel, normIcon, badge, now);
        return true;
    }

    public void SetLiveState(bool live)
    {
        _isLive = live;
        if (live && !IsActive)
        {
            _state = "live";
            _label = "Voz en vivo";
        }
        else if (!live && string.Equals(_state, "live", StringComparison.OrdinalIgnoreCase))
        {
            _state = "idle";
            _label = DefaultWorkingLabel;
        }
    }

    public void SetRecordingState(bool recording, string label = "Grabando...")
    {
        _isRecording = recording;
        _recordingLabel = SanitizeLabel(string.IsNullOrWhiteSpace(label) ? "Grabando..." : label);
    }

    public bool Tick(float dt)
    {
        bool dirty = false;
        long now = Environment.TickCount64;
        PruneExpired(now);

        if (IsActive)
        {
            _pulsePhase = (_pulsePhase + dt * 3.2f) % (MathF.PI * 2f);
            dirty = true;
        }

        if (_ttlExpiresAtMs > 0 && now >= _ttlExpiresAtMs && !_stayStandby && !_isLive && !_isRecording)
        {
            _state = "idle";
            _label = DefaultWorkingLabel;
            _ttlExpiresAtMs = 0;
            dirty = true;
        }

        foreach (var slot in _slots.Values)
        {
            if (MathF.Abs(slot.SpringScale - 1f) > 0.005f)
            {
                slot.SpringScale += (1f - slot.SpringScale) * Math.Min(1f, dt * 14f);
                dirty = true;
            }
            else
            {
                slot.SpringScale = 1f;
            }
        }

        return dirty;
    }

    public void Clear()
    {
        _slots.Clear();
        _history.Clear();
        _state = "idle";
        _label = DefaultWorkingLabel;
        _iconKind = "gemini";
        _ttlExpiresAtMs = 0;
        _stayStandby = false;
        _isLive = false;
        _isRecording = false;
    }

    private Color AssignBadgeColor(string key, string role)
    {
        string k = !string.IsNullOrWhiteSpace(key) ? key : (!string.IsNullOrWhiteSpace(role) ? role : "main");
        if (!_roleColorIndex.TryGetValue(k, out int idx))
        {
            idx = _roleColorIndex.Count % BadgePalette.Length;
            _roleColorIndex[k] = idx;
        }
        return BadgePalette[idx];
    }

    private void PruneExpired(long now)
    {
        if (_slots.Count == 0) return;
        List<string> expired = null;
        foreach (var kv in _slots) { if (now >= kv.Value.ExpiresAtMs) { expired ??= new List<string>(); expired.Add(kv.Key); } }
        if (expired != null) foreach (string k in expired) _slots.Remove(k);
    }

    private void RecordHistory(string label, string icon, Color color, long now)
    {
        if (_history.Count > 0 && string.Equals(_history[0].Label, label, StringComparison.Ordinal))
            return;
        _history.Insert(0, new GeminiHistoryItem { Label = label, IconKind = icon, BadgeColor = color, TimestampMs = now });
        if (_history.Count > MaxHistoryItems) _history.RemoveAt(_history.Count - 1);
    }
}
