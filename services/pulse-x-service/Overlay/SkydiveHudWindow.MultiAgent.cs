using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace ZalvryxPulseX.Overlay;

internal sealed partial class SkydiveHudWindow
{
    private sealed class AgentSlot
    {
        public string Id;            // Unique per-agent ID (e.g. "antigravity", "gemini_a1b2", "gemini_sub_a1b2_9f3c")
        public string Title;         // Tab display title
        public string BaseIcon;      // "gemini" | "antigravity" | "gemini_blue" | "gemini_purple" | "gemini_red"
        public string IconKey;       // Active tool icon or BaseIcon
        public string Label;         // Current action label
        public string Thought;       // Latest thought (for remote)
        public bool IsRemote;
        public bool HasRealSteps;    // True when Antigravity sent real update_steps checklist
        public DateTime CreatedUtc;
        public DateTime LastUpdateUtc;
        public int TtlMs;
        public float OffsetX;        // Smooth spring X offset for separation/merge
        public float OffsetXV;       // Spring velocity for silky elastic split/merge
        public float SlotAlpha = 0f; // 0 -> 1 on split-in, 1 -> 0 on merge-out
        public float Scale = 0.58f;  // Smooth scale in/out
        public bool IsMergingOut;    // True while gliding smoothly back before removal
        public List<HudStepEntry> Log = new();
    }

    private sealed class AgentIdentityRecord
    {
        public string AgentId;
        public string Title;
        public string BaseIcon;
        public bool IsSubagent;
        public DateTime LastSeenUtc;
    }

    private static readonly string[] SubagentColorPool = { "gemini_blue", "gemini_purple", "gemini_red" };
    private static readonly TimeSpan AgentIdentityTtl = TimeSpan.FromMinutes(30);

    private readonly Dictionary<string, AgentIdentityRecord> _knownAgents = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, AgentSlot> _slots = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<RectangleF> _lastTabBounds = new();
    private readonly List<RectangleF> _lastCompactBarBounds = new();
    private int _selectedTabIdx = 0;
    private int _hoverSlotIdx = -1;
    private int _lastLiveSlotCount = 0;
    private float _barSplitAnim = 0f; // 0 = unified single bar, 1 = fully split compact bars

    private static string GetAgentColorDisplayName(string baseIcon) => baseIcon switch
    {
        "antigravity" => "Antigravity",
        "gemini_blue" => "Gemini Azul",
        "gemini_purple" => "Gemini Morado",
        "gemini_red" => "Gemini Rojo",
        _ => "Gemini",
    };

    private static Color GetAgentBadgeColor(string baseIcon) => baseIcon switch
    {
        "antigravity" => Color.FromArgb(255, 249, 115, 22),
        "gemini_blue" => Color.FromArgb(255, 56, 189, 248),
        "gemini_purple" => Color.FromArgb(255, 168, 85, 247),
        "gemini_red" => Color.FromArgb(255, 244, 63, 94),
        _ => Color.FromArgb(255, 66, 133, 244),
    };

    private static string GetToolFriendlyName(string iconKey) => (iconKey ?? "").ToLowerInvariant() switch
    {
        "docs" => "Documento",
        "sheets" => "Hoja de cálculo",
        "slides" => "Presentación",
        "drive" => "Drive",
        "gmail" => "Gmail",
        "calendar" => "Calendario",
        "photos" => "Fotos",
        "youtube" => "YouTube",
        "meet" => "Meet",
        "tasks" => "Tareas",
        "translate" => "Traductor",
        "wallet" => "Wallet",
        "pencil" => "Código",
        "terminal" => "Terminal",
        "browser" => "Navegador",
        "github" => "GitHub",
        "vision" => "Pantalla",
        "camera" => "Cámara",
        "camera_live" => "Cámara en vivo",
        "compass" => "Coordenadas",
        "game" => "Juego",
        "draw" => "Imagen",
        "files" => "Archivos",
        "plan" => "Plan",
        "figma" => "Figma",
        "canva" => "Canva",
        "notebook" => "Notas",
        "tool" => "Herramienta",
        _ => "",
    };

    private static string FormatSlotActivityBanner(string agentTitle, string baseIcon, string iconKey, string currentLabel)
    {
        string who = string.IsNullOrWhiteSpace(agentTitle) ? GetAgentColorDisplayName(baseIcon) : agentTitle;
        string tool = (!string.IsNullOrWhiteSpace(iconKey) && !string.Equals(iconKey, baseIcon, StringComparison.OrdinalIgnoreCase))
            ? GetToolFriendlyName(iconKey)
            : "";
        string lbl = (currentLabel ?? "").Trim();
        if (!string.IsNullOrEmpty(tool) && !tool.Equals("Herramienta", StringComparison.OrdinalIgnoreCase))
        {
            if (string.IsNullOrEmpty(lbl) || lbl.Equals("Listo", StringComparison.OrdinalIgnoreCase) || lbl.Equals(who, StringComparison.OrdinalIgnoreCase))
                return $"{who} usando {tool}";
            if (lbl.Contains(tool, StringComparison.OrdinalIgnoreCase))
                return $"{who} · {lbl}";
            return $"{who} ({tool}) · {lbl}";
        }
        if (string.IsNullOrEmpty(lbl) || lbl.Equals(who, StringComparison.OrdinalIgnoreCase))
            return $"{who} activo";
        return $"{who} · {lbl}";
    }

    private void PruneExpiredAgentIdentities(DateTime now)
    {
        var expired = new List<string>();
        foreach (var kv in _knownAgents)
            if ((now - kv.Value.LastSeenUtc) > AgentIdentityTtl) expired.Add(kv.Key);
        foreach (var k in expired) _knownAgents.Remove(k);
    }

    private AgentIdentityRecord ResolveOrRememberAgent(string slotId, bool isRemote, DateTime now)
    {
        PruneExpiredAgentIdentities(now);
        if (_knownAgents.TryGetValue(slotId, out var existing))
        {
            existing.LastSeenUtc = now;
            return existing;
        }
        bool isSub = slotId.Contains("_sub_", StringComparison.OrdinalIgnoreCase)
            || slotId.StartsWith("subagent_", StringComparison.OrdinalIgnoreCase);
        bool isPrimaryAgy = !isRemote && !isSub && (slotId == "antigravity" || slotId.StartsWith("antigravity_", StringComparison.OrdinalIgnoreCase));
        bool isFirstRemote = isRemote && !isSub && !HasAnyLiveRemoteSlot();

        string baseIcon;
        string title;
        if (isPrimaryAgy)
        {
            baseIcon = BaseAgentKey(false);
            title = "Antigravity";
        }
        else if (isFirstRemote)
        {
            baseIcon = BaseAgentKey(true);
            title = "Gemini";
        }
        else
        {
            baseIcon = PickDistinctSubagentColor();
            string baseTitle = GetAgentColorDisplayName(baseIcon);
            int dupCount = 0;
            foreach (var kv in _slots)
                if (!kv.Value.IsMergingOut && string.Equals(kv.Value.BaseIcon, baseIcon, StringComparison.OrdinalIgnoreCase))
                    dupCount++;
            title = dupCount > 0 ? $"{baseTitle} #{dupCount + 1}" : baseTitle;
        }

        var rec = new AgentIdentityRecord
        {
            AgentId = slotId,
            Title = title,
            BaseIcon = baseIcon,
            IsSubagent = isSub,
            LastSeenUtc = now,
        };
        _knownAgents[slotId] = rec;
        return rec;
    }

    private bool IsCompactSwarmMode() => CountLiveSlots() > 4;

    private void ResetMultiAgentSlots()
    {
        _slots.Clear();
        _lastTabBounds.Clear();
        _lastCompactBarBounds.Clear();
        _selectedTabIdx = 0;
        _lastLiveSlotCount = 0;
        _barSplitAnim = 0f;
    }

    private string PickDistinctSubagentColor()
    {
        var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in _slots)
            if (!kv.Value.IsMergingOut && !string.IsNullOrEmpty(kv.Value.BaseIcon))
                used.Add(kv.Value.BaseIcon);
        foreach (var c in SubagentColorPool)
            if (!used.Contains(c)) return c;
        // All 3 colors in use -> randomize cleanly among blue, purple, red
        return SubagentColorPool[Random.Shared.Next(SubagentColorPool.Length)];
    }

    private AgentSlot GetSelectedLiveSlot(List<AgentSlot> allSlots)
    {
        var live = new List<AgentSlot>(4);
        foreach (var s in allSlots) if (!s.IsMergingOut && live.Count < 4) live.Add(s);
        if (live.Count < 2) return null;
        int idx = Math.Clamp(_selectedTabIdx, 0, live.Count - 1);
        return live[idx];
    }

    private int HitTestSlotIndex(float localX, float localY, float iconRadius = 54f)
    {
        if (!_drawerOpen && _lastCompactBarBounds.Count >= 2)
        {
            for (int bi = 0; bi < _lastCompactBarBounds.Count; bi++)
                if (_lastCompactBarBounds[bi].Contains(localX, localY)) return bi;
        }

        float baseX = BaseCanvasW * 0.5f + _magX;
        float baseY = 58f + _magY;
        var ordered = new List<AgentSlot>(_slots.Values);
        ordered.Sort((a, b) => a.CreatedUtc.CompareTo(b.CreatedUtc));
        var live = new List<AgentSlot>(4);
        foreach (var s in ordered)
            if (!s.IsMergingOut && s.SlotAlpha >= 0.10f && live.Count < 4) live.Add(s);

        if (live.Count >= 2)
        {
            int bestIdx = -1;
            float bestD2 = iconRadius * iconRadius;
            for (int i = 0; i < live.Count; i++)
            {
                float dx = localX - (baseX + live[i].OffsetX);
                float dy = localY - baseY;
                float d2 = dx * dx + dy * dy;
                if (d2 <= bestD2) { bestD2 = d2; bestIdx = i; }
            }
            if (bestIdx >= 0) return bestIdx;
        }
        return -1;
    }

    private bool IsPointOverAnySlotIcon(float localX, float localY, float radius = 50f)
    {
        float baseX = BaseCanvasW * 0.5f + _magX;
        float baseY = 58f + _magY;
        if (_slots.Count >= 2)
        {
            foreach (var kv in _slots)
            {
                var sl = kv.Value;
                if (sl.SlotAlpha < 0.10f) continue;
                float dx = localX - (baseX + sl.OffsetX);
                float dy = localY - baseY;
                if (dx * dx + dy * dy <= radius * radius) return true;
            }
        }
        float cdx = localX - baseX;
        float cdy = localY - baseY;
        return cdx * cdx + cdy * cdy <= radius * radius;
    }

    private void BeginSlotMergeOut(string slotId)
    {
        if (!string.IsNullOrEmpty(slotId) && _slots.TryGetValue(slotId, out var s) && !s.IsMergingOut)
            s.IsMergingOut = true;
    }

    private void UpsertAgentSlot(string normState, string sourceKey, string agentId, bool isRemote, string iconKey, string label, string fullThought, int ttlMs, int agents, List<HudStepEntry> externalSteps)
    {
        var now = DateTime.UtcNow;
        string slotId = !string.IsNullOrWhiteSpace(agentId)
            ? agentId.Trim()
            : (sourceKey == "antigravity" ? "antigravity" : "gemini_app");

        if (normState is "idle" or "off" or "hide")
        {
            BeginSlotMergeOut(slotId);
            if (agents <= 1 && (slotId == "antigravity" || slotId == "gemini_app"))
            {
                foreach (var k in new List<string>(_slots.Keys))
                    if (k.StartsWith("subagent_", StringComparison.OrdinalIgnoreCase)) BeginSlotMergeOut(k);
            }
            CheckSlotCountAudioTransition();
            return;
        }

        if (!_slots.TryGetValue(slotId, out var slot))
        {
            var identity = ResolveOrRememberAgent(slotId, isRemote, now);
            slot = new AgentSlot
            {
                Id = slotId,
                Title = identity.Title,
                BaseIcon = identity.BaseIcon,
                IconKey = string.IsNullOrWhiteSpace(iconKey) ? identity.BaseIcon : ResolveSpriteKey(iconKey),
                IsRemote = isRemote,
                CreatedUtc = now,
                LastUpdateUtc = now,
                TtlMs = Math.Clamp(ttlMs, 2000, 45000),
                SlotAlpha = _slots.Count == 0 ? 1f : 0.05f,
                Scale = _slots.Count == 0 ? 1f : 0.54f,
            };
            _slots[slotId] = slot;
        }
        else
        {
            ResolveOrRememberAgent(slotId, isRemote, now);
        }

        slot.IsMergingOut = false;
        slot.IsRemote = isRemote;
        slot.LastUpdateUtc = now;
        slot.TtlMs = Math.Clamp(Math.Max(40000, ttlMs), 40000, 600000);
        slot.IconKey = normState is "done" or "error" or "standby"
            ? slot.BaseIcon
            : (string.IsNullOrWhiteSpace(iconKey) ? slot.BaseIcon : ResolveSpriteKey(iconKey));
        slot.Label = normState is "done" ? "Listo" : (normState is "error" ? "Error" : TruncateLabel(label, 28));

        // Real Antigravity update_steps checklist takes strict priority when present; otherwise fall back cleanly to past-tense steps!
        if (externalSteps != null && externalSteps.Count > 0)
        {
            slot.Log = new List<HudStepEntry>(externalSteps);
            slot.HasRealSteps = true;
        }
        else
        {
            if (externalSteps == null && normState is "thinking" or "acting" && label.Contains("iniciando", StringComparison.OrdinalIgnoreCase))
            {
                slot.HasRealSteps = false;
                slot.Log.Clear();
            }
            if (!slot.HasRealSteps && !string.IsNullOrWhiteSpace(fullThought) && fullThought != "Listo" && fullThought != "Pulse X")
            {
                slot.Thought = fullThought;
                if (slot.Log.Count == 0 || !string.Equals(slot.Log[^1].Label, fullThought, StringComparison.Ordinal))
                {
                    if (slot.Log.Count > 0 && slot.Log[^1].State == "active")
                        slot.Log[^1].State = "done";
                    slot.Log.Add(new HudStepEntry { Label = fullThought, State = "active", ElapsedMs = 0 });
                    while (slot.Log.Count > 8) slot.Log.RemoveAt(0);
                }
            }
        }
        if (normState is "done" or "error")
        {
            if (!slot.HasRealSteps && slot.Log.Count > 0 && slot.Log[^1].State == "active")
                slot.Log[^1].State = normState == "done" ? "done" : "error";
        }

        // Support explicit `agents` count hint (e.g., Antigravity invoke_subagent / swarm) when individual agent_ids aren't sent
        int subCount = Math.Clamp(agents - 1, 0, 5);
        for (int si = 1; si <= 5; si++)
        {
            string sid = $"subagent_{si}";
            if (si <= subCount && normState is not ("done" or "error"))
            {
                if (!_slots.TryGetValue(sid, out var sub))
                {
                    string col = PickDistinctSubagentColor();
                    sub = new AgentSlot
                    {
                        Id = sid,
                        Title = GetAgentColorDisplayName(col),
                        BaseIcon = col,
                        IconKey = col,
                        Label = "Subagente activo...",
                        CreatedUtc = now,
                        LastUpdateUtc = now,
                        TtlMs = 45000,
                        SlotAlpha = 0.05f,
                        Scale = 0.54f,
                    };
                    _slots[sid] = sub;
                }
                sub.IsMergingOut = false;
                sub.LastUpdateUtc = now;
                sub.TtlMs = 45000;
            }
            else if (si > subCount || normState is "done" or "error")
            {
                BeginSlotMergeOut(sid);
            }
        }

        if (IsCompactSwarmMode())
        {
            _drawerOpen = false;
        }
        CheckSlotCountAudioTransition();
    }

    private bool HasAnyLiveRemoteSlot()
    {
        foreach (var kv in _slots)
            if (!kv.Value.IsMergingOut && kv.Value.IsRemote) return true;
        return false;
    }

    private int CountLiveSlots()
    {
        int n = 0;
        foreach (var kv in _slots)
            if (!kv.Value.IsMergingOut) n++;
        return n;
    }

    private void CheckSlotCountAudioTransition()
    {
        int live = CountLiveSlots();
        if (live > _lastLiveSlotCount && live >= 2)
        {
            PlayHudSound("sfx_split", 0.62f);
            _jellyScaleV += 1.8f;
        }
        else if (live < _lastLiveSlotCount && _lastLiveSlotCount >= 2 && live >= 1)
        {
            PlayHudSound("sfx_merge", 0.60f);
            _jellyScaleV += 1.5f;
        }
        _lastLiveSlotCount = live;
    }

    private List<AgentSlot> GetOrderedActiveSlots(DateTime now)
    {
        bool anyExpired = false;
        var toRemove = new List<string>();
        foreach (var kv in _slots)
        {
            var sl = kv.Value;
            if (!sl.IsMergingOut && !_drawerOpen && (now - sl.LastUpdateUtc).TotalMilliseconds > sl.TtlMs)
            {
                sl.IsMergingOut = true;
                anyExpired = true;
            }
            if (sl.IsMergingOut && sl.SlotAlpha <= 0.02f)
            {
                toRemove.Add(kv.Key);
            }
        }
        foreach (var k in toRemove) _slots.Remove(k);
        if (anyExpired) CheckSlotCountAudioTransition();

        // Keep stable creation order, capping front display to 4 icons cleanly
        var list = new List<AgentSlot>(_slots.Values);
        list.Sort((a, b) => a.CreatedUtc.CompareTo(b.CreatedUtc));
        if (list.Count > 4)
            list = list.GetRange(0, 4);

        int liveCount = 0;
        foreach (var s in list) if (!s.IsMergingOut) liveCount++;
        if (_selectedTabIdx >= Math.Max(1, liveCount)) _selectedTabIdx = Math.Max(0, liveCount - 1);
        return list;
    }

    private void StepMultiAgentPhysics(List<AgentSlot> slots, float dt)
    {
        int totalLive = CountLiveSlots();
        bool compactMiniMode = totalLive > 4;
        int frontLive = 0;
        foreach (var s in slots) if (!s.IsMergingOut) frontLive++;

        // In >4 compact mini-Gemini mode, suppress split pill bars (no mini HUD!)
        float targetBarSplit = (!compactMiniMode && frontLive >= 2) ? 1f : 0f;
        float barRate = targetBarSplit > 0.5f ? 10.5f : 12.0f;
        _barSplitAnim += (targetBarSplit - _barSplitAnim) * (1f - MathF.Exp(-barRate * dt));
        if (_barSplitAnim < 0.008f && targetBarSplit == 0f) _barSplitAnim = 0f;
        if (_barSplitAnim > 0.992f && targetBarSplit == 1f) _barSplitAnim = 1f;

        float spacing = compactMiniMode
            ? 56f
            : frontLive == 2 ? 58f : (frontLive == 3 ? 72f : 68f);
        float startOff = frontLive >= 2 ? -spacing * (frontLive - 1) * 0.5f : 0f;
        float targetLiveScale = compactMiniMode
            ? 0.62f
            : frontLive <= 1 ? 1.0f : (frontLive == 2 ? 0.86f : (frontLive == 3 ? 0.78f : 0.72f));

        const float omega = 13.5f;
        const float zeta = 0.74f;
        int liveIdx = 0;
        for (int i = 0; i < slots.Count; i++)
        {
            var sl = slots[i];
            float targetX = sl.IsMergingOut ? 0f : (startOff + liveIdx * spacing);
            if (!sl.IsMergingOut) liveIdx++;

            float acc = omega * omega * (targetX - sl.OffsetX) - 2f * zeta * omega * sl.OffsetXV;
            sl.OffsetXV += acc * dt;
            sl.OffsetX += sl.OffsetXV * dt;

            float targetAlpha = sl.IsMergingOut ? 0f : 1f;
            float aRate = sl.IsMergingOut ? 11.5f : 13.5f;
            sl.SlotAlpha += (targetAlpha - sl.SlotAlpha) * (1f - MathF.Exp(-aRate * dt));
            if (sl.SlotAlpha < 0.01f && sl.IsMergingOut) sl.SlotAlpha = 0f;

            float targetSc = sl.IsMergingOut ? 0.44f : targetLiveScale;
            sl.Scale += (targetSc - sl.Scale) * (1f - MathF.Exp(-12.5f * dt));
        }
    }

    // Double-layer viscous gelatinous slime/glucose bridge with silky inner specular filament while splitting or merging
    private void DrawViscousBridge(Graphics g, float x1, float y1, float x2, float y2, string key1, string key2, float alpha)
    {
        float dist = MathF.Abs(x2 - x1);
        if (dist < 5f || dist > 68f || alpha < 0.04f) return;

        float stretch = 1f - Smooth(8f, 66f, dist);
        if (stretch < 0.03f) return;

        float midX = (x1 + x2) * 0.5f;
        float midY = (y1 + y2) * 0.5f;
        float neckH = (11f + 19f * stretch) * stretch;
        float bridgeW = dist * 0.96f;
        var (c1, _) = GetRealIconGlowColors(key1);
        var (c2, _) = GetRealIconGlowColors(key2);

        var outerRect = new RectangleF(midX - bridgeW * 0.5f, midY - neckH * 0.5f, Math.Max(4f, bridgeW), Math.Max(4f, neckH));
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(outerRect);
            using var br = new LinearGradientBrush(
                outerRect,
                Color.FromArgb((int)(128 * stretch * alpha), c1.R, c1.G, c1.B),
                Color.FromArgb((int)(128 * stretch * alpha), c2.R, c2.G, c2.B),
                LinearGradientMode.Horizontal);
            g.FillPath(br, path);
        }

        // Silky luminous inner core filament
        float innerH = Math.Max(2.5f, neckH * 0.44f);
        var innerRect = new RectangleF(midX - bridgeW * 0.42f, midY - innerH * 0.5f - neckH * 0.08f, Math.Max(3f, bridgeW * 0.84f), innerH);
        using (var ip = new GraphicsPath())
        {
            ip.AddEllipse(innerRect);
            using var ib = new SolidBrush(Color.FromArgb((int)(72 * stretch * alpha), 245, 250, 255));
            g.FillPath(ib, ip);
        }
    }

    private void DrawMultiAgentCompactBars(Graphics g, List<AgentSlot> allSlots, float sc, float effPillAlpha, float py)
    {
        _lastCompactBarBounds.Clear();
        if (IsCompactSwarmMode()) return; // >4 mini-Geminis: NO mini HUD bars!
        var visibleSlots = new List<AgentSlot>(4);
        foreach (var s in allSlots)
            if (s.SlotAlpha > 0.02f && visibleSlots.Count < 4) visibleSlots.Add(s);
        int count = visibleSlots.Count;
        if (count < 2) return;

        float splitEase = Smooth(0f, 1f, _barSplitAnim);
        float midPulse = MathF.Sin(splitEase * MathF.PI); // Elastic liquid squeeze mid-split/merge
        float gap = (8f * sc) * splitEase;
        float totalMaxW = BaseCanvasW - 20f;
        float maxBarW = count == 2 ? 215f : (count == 3 ? 160f : 122f);
        float eachW = Math.Clamp((totalMaxW - gap * (count - 1)) / count, 102f, maxBarW);
        float totalW = eachW * count + gap * (count - 1);
        float startX = (BaseCanvasW - totalW) * 0.5f;
        float centerBarX = (BaseCanvasW - eachW) * 0.5f;
        float bh = (38f - 3.0f * midPulse) * sc;
        float adjPy = py + 1.5f * midPulse * sc;
        float cornerR = bh * 0.5f;

        _lastPillBounds = new RectangleF(startX, adjPy, totalW, bh);
        _stepFontCache ??= new Font(HudFontFamily, 9.2f, FontStyle.Regular, GraphicsUnit.Point);
        using var sf = new StringFormat(StringFormatFlags.NoWrap)
        {
            Alignment = StringAlignment.Center,
            LineAlignment = StringAlignment.Center,
            Trimming = StringTrimming.EllipsisCharacter,
        };

        // Subtle connecting glow bridge between splitting/merging bars
        if (midPulse > 0.08f)
        {
            using var bridgePath = RoundedRect(startX + 12f, adjPy + bh * 0.25f, Math.Max(8f, totalW - 24f), bh * 0.5f, bh * 0.25f);
            using var bridgeBg = new SolidBrush(Color.FromArgb((int)(95 * midPulse * effPillAlpha), 24, 26, 30));
            g.FillPath(bridgeBg, bridgePath);
        }

        int liveBarIdx = 0;
        for (int i = 0; i < count; i++)
        {
            var sl = visibleSlots[i];
            float targetBx = startX + i * (eachW + gap);
            float bx = centerBarX + (targetBx - centerBarX) * splitEase;
            float barAlpha = effPillAlpha * Math.Clamp(0.25f + 0.75f * splitEase * sl.SlotAlpha, 0f, 1f);
            int myBarIdx = sl.IsMergingOut ? -1 : liveBarIdx++;
            if (!sl.IsMergingOut)
                _lastCompactBarBounds.Add(new RectangleF(bx, adjPy, eachW, bh));
            if (barAlpha < 0.02f) continue;

            bool isHoveredBar = myBarIdx >= 0 && myBarIdx == _hoverSlotIdx;
            Color badgeCol = GetAgentBadgeColor(sl.BaseIcon);
            using var path = RoundedRect(bx, adjPy, eachW, bh, cornerR);
            using (var bg = new LinearGradientBrush(
                new RectangleF(bx, adjPy, eachW, bh),
                Color.FromArgb((int)(236 * barAlpha), isHoveredBar ? 42 : 34, isHoveredBar ? 45 : 36, isHoveredBar ? 52 : 40),
                Color.FromArgb((int)(242 * barAlpha), 21, 22, 26),
                LinearGradientMode.Vertical))
            {
                g.FillPath(bg, path);
            }
            using (var rim = new Pen(
                isHoveredBar
                    ? Color.FromArgb((int)(115 * barAlpha), badgeCol.R, badgeCol.G, badgeCol.B)
                    : Color.FromArgb((int)(28 * barAlpha), 255, 255, 255),
                (isHoveredBar ? 1.3f : 1.0f) * sc))
                g.DrawPath(rim, path);

            var (c1, c2) = GetRealIconGlowColors(sl.IconKey);
            var prevClip = g.Clip;
            g.SetClip(path, CombineMode.Intersect);
            using (var ge = new GraphicsPath())
            {
                float gw = eachW * 0.78f;
                float gx = bx + (eachW - gw) * 0.5f;
                ge.AddEllipse(gx, adjPy - 10f * sc, gw, 26f * sc);
                using var gb = new PathGradientBrush(ge)
                {
                    CenterPoint = new PointF(bx + eachW * 0.5f, adjPy + 1f),
                    CenterColor = Color.FromArgb((int)((isHoveredBar ? 78 : 54) * barAlpha), c1.R, c1.G, c1.B),
                    SurroundColors = new[] { Color.FromArgb(0, c2.R, c2.G, c2.B) },
                };
                g.FillPath(gb, ge);
            }
            g.Clip = prevClip;

            // Agent identity color dot on the left of each separated bar
            float dotD = 6.4f * sc;
            using (var db = new SolidBrush(Color.FromArgb((int)(235 * barAlpha), badgeCol.R, badgeCol.G, badgeCol.B)))
                g.FillEllipse(db, bx + 11f * sc, adjPy + (bh - dotD) * 0.5f, dotD, dotD);

            string txt = string.IsNullOrWhiteSpace(sl.Label) ? sl.Title : sl.Label;
            using var tb = new SolidBrush(Color.FromArgb((int)(244 * barAlpha), 245, 247, 250));
            g.DrawString(txt, _stepFontCache, tb, new RectangleF(bx + 22f * sc, adjPy, Math.Max(12f, eachW - 32f * sc), bh), sf);
        }
    }

    private float DrawDrawerTabsIfNeeded(Graphics g, List<AgentSlot> allSlots, float px, float py, float pw, float sc, float drawerAlpha)
    {
        _lastTabBounds.Clear();
        if (IsCompactSwarmMode()) return 0f;
        var liveSlots = new List<AgentSlot>(4);
        foreach (var s in allSlots) if (!s.IsMergingOut && liveSlots.Count < 4) liveSlots.Add(s);
        if (liveSlots.Count < 2 || drawerAlpha < 0.12f) return 0f;

        float tabBarH = 26f * sc;
        float padX = 12f * sc;
        float gap = 6f * sc;
        float availW = Math.Max(40f, pw - padX * 2f);
        float tabW = (availW - gap * (liveSlots.Count - 1)) / liveSlots.Count;
        _stepFontCache ??= new Font(HudFontFamily, 9.0f, FontStyle.Regular, GraphicsUnit.Point);
        using var sf = new StringFormat(StringFormatFlags.NoWrap)
        {
            Alignment = StringAlignment.Center,
            LineAlignment = StringAlignment.Center,
            Trimming = StringTrimming.EllipsisCharacter,
        };

        for (int i = 0; i < liveSlots.Count; i++)
        {
            var sl = liveSlots[i];
            float tx = px + padX + i * (tabW + gap);
            var rect = new RectangleF(tx, py, tabW, tabBarH - 4f * sc);
            _lastTabBounds.Add(rect);
            bool sel = i == _selectedTabIdx;
            Color badgeCol = GetAgentBadgeColor(sl.BaseIcon);
            using var tp = RoundedRect(rect.X, rect.Y, rect.Width, rect.Height, rect.Height * 0.5f);
            using var tbg = new SolidBrush(sel
                ? Color.FromArgb((int)(62 * drawerAlpha), badgeCol.R, badgeCol.G, badgeCol.B)
                : Color.FromArgb((int)(22 * drawerAlpha), 255, 255, 255));
            g.FillPath(tbg, tp);
            if (sel)
            {
                using var trim = new Pen(Color.FromArgb((int)(110 * drawerAlpha), badgeCol.R, badgeCol.G, badgeCol.B), 1.0f * sc);
                g.DrawPath(trim, tp);
            }
            float dotD = 6.0f * sc;
            using (var db = new SolidBrush(Color.FromArgb((int)((sel ? 250 : 195) * drawerAlpha), badgeCol.R, badgeCol.G, badgeCol.B)))
                g.FillEllipse(db, rect.X + 8f * sc, rect.Y + (rect.Height - dotD) * 0.5f, dotD, dotD);

            var textRect = new RectangleF(rect.X + 17f * sc, rect.Y, Math.Max(10f, rect.Width - 22f * sc), rect.Height);
            using var tfg = new SolidBrush(Color.FromArgb((int)((sel ? 250 : 185) * drawerAlpha), 240, 244, 250));
            g.DrawString(sl.Title, _stepFontCache, tfg, textRect, sf);
        }
        return tabBarH;
    }
}
