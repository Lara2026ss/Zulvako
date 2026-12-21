using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace ZalvryxPulseX.Overlay;

internal sealed partial class SkydiveHudWindow
{
    private sealed class AgentSlot
    {
        public string Id;           // "gemini_app" | "antigravity" | "subagent_1" | "subagent_2"
        public string Title;        // Tab display title
        public string BaseIcon;     // "gemini" | "antigravity" | "gemini_blue" | "gemini_purple" | "gemini_red"
        public string IconKey;      // Active tool icon or BaseIcon
        public string Label;        // Current action label
        public string Thought;      // Latest full thought
        public bool IsRemote;
        public DateTime LastUpdateUtc;
        public int TtlMs;
        public float OffsetX;       // Smooth spring X offset for separation/merge
        public float OffsetXV;      // Spring velocity for silky elastic split/merge
        public float SlotAlpha = 0f;// 0 -> 1 on split-in, 1 -> 0 on merge-out
        public float Scale = 0.58f; // Smooth scale in/out
        public bool IsMergingOut;   // True while gliding smoothly back to center before removal
        public List<HudStepEntry> Log = new();
    }

    private readonly Dictionary<string, AgentSlot> _slots = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<RectangleF> _lastTabBounds = new();
    private int _selectedTabIdx = 0;
    private int _lastLiveSlotCount = 0;
    private float _barSplitAnim = 0f; // 0 = unified single bar, 1 = fully split 2-3 compact bars

    private void ResetMultiAgentSlots()
    {
        _slots.Clear();
        _lastTabBounds.Clear();
        _selectedTabIdx = 0;
        _lastLiveSlotCount = 0;
        _barSplitAnim = 0f;
    }

    private AgentSlot GetSelectedLiveSlot(List<AgentSlot> allSlots)
    {
        var live = new List<AgentSlot>(3);
        foreach (var s in allSlots) if (!s.IsMergingOut) live.Add(s);
        if (live.Count < 2) return null;
        int idx = Math.Clamp(_selectedTabIdx, 0, live.Count - 1);
        return live[idx];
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
        if (_slots.TryGetValue(slotId, out var s) && !s.IsMergingOut)
        {
            s.IsMergingOut = true;
        }
    }

    private void UpsertAgentSlot(string normState, string sourceKey, bool isRemote, string iconKey, string label, string fullThought, int ttlMs, int agents, List<HudStepEntry> externalSteps)
    {
        var now = DateTime.UtcNow;
        string slotId = sourceKey == "antigravity" ? "antigravity" : "gemini_app";

        if (normState is "idle" or "off" or "hide")
        {
            BeginSlotMergeOut(slotId);
            if (agents <= 1)
            {
                BeginSlotMergeOut("subagent_1");
                BeginSlotMergeOut("subagent_2");
            }
            CheckSlotCountAudioTransition();
            return;
        }

        if (!_slots.TryGetValue(slotId, out var slot))
        {
            slot = new AgentSlot
            {
                Id = slotId,
                Title = isRemote ? "Gemini App" : "Antigravity",
                BaseIcon = BaseAgentKey(isRemote),
                IconKey = string.IsNullOrWhiteSpace(iconKey) ? BaseAgentKey(isRemote) : iconKey,
                IsRemote = isRemote,
                LastUpdateUtc = now,
                TtlMs = Math.Clamp(ttlMs, 2000, 45000),
                SlotAlpha = _slots.Count == 0 ? 1f : 0.05f,
                Scale = _slots.Count == 0 ? 1f : 0.58f,
            };
            _slots[slotId] = slot;
        }

        slot.IsMergingOut = false;
        slot.IsRemote = isRemote;
        slot.BaseIcon = BaseAgentKey(isRemote);
        slot.LastUpdateUtc = now;
        slot.TtlMs = normState is "done" or "error" ? (isRemote ? 2800 : 1200) : Math.Clamp(ttlMs, 2500, 45000);
        slot.IconKey = normState is "done" or "error" or "standby"
            ? slot.BaseIcon
            : (string.IsNullOrWhiteSpace(iconKey) ? slot.BaseIcon : ResolveSpriteKey(iconKey));
        slot.Label = normState is "done" ? "Listo" : (normState is "error" ? "Error" : TruncateLabel(label, 28));
        if (!string.IsNullOrWhiteSpace(fullThought) && fullThought != "Listo" && fullThought != "Pulse X")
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
        if (normState is "done" or "error" && slot.Log.Count > 0 && slot.Log[^1].State == "active")
            slot.Log[^1].State = normState == "done" ? "done" : "error";
        if (externalSteps != null && externalSteps.Count > 0)
            slot.Log = new List<HudStepEntry>(externalSteps);

        // Manage colored Gemini subagents (blue, purple, red) when 2 or 3 parallel workers are active
        int subCount = Math.Clamp(agents - 1, 0, 2);
        if (subCount >= 1)
        {
            string subIcon1 = isRemote ? "gemini_purple" : "gemini_blue";
            if (!_slots.TryGetValue("subagent_1", out var s1))
            {
                s1 = new AgentSlot { Id = "subagent_1", Title = "Subagente 1", BaseIcon = subIcon1, IconKey = subIcon1, Label = "Subagente activo...", LastUpdateUtc = now, TtlMs = 20000, SlotAlpha = 0.05f, Scale = 0.56f };
                _slots["subagent_1"] = s1;
            }
            s1.IsMergingOut = false;
            s1.IconKey = subIcon1;
            s1.LastUpdateUtc = now;
            s1.TtlMs = 20000;
            if (!string.IsNullOrWhiteSpace(fullThought)) s1.Label = TruncateLabel(fullThought, 22);
        }
        else if (normState is "done" or "error")
        {
            BeginSlotMergeOut("subagent_1");
        }

        if (subCount >= 2)
        {
            string subIcon2 = isRemote ? "gemini_red" : "gemini_purple";
            if (!_slots.TryGetValue("subagent_2", out var s2))
            {
                s2 = new AgentSlot { Id = "subagent_2", Title = "Subagente 2", BaseIcon = subIcon2, IconKey = subIcon2, Label = "Subagente 2...", LastUpdateUtc = now, TtlMs = 20000, SlotAlpha = 0.05f, Scale = 0.56f };
                _slots["subagent_2"] = s2;
            }
            s2.IsMergingOut = false;
            s2.IconKey = subIcon2;
            s2.LastUpdateUtc = now;
            s2.TtlMs = 20000;
        }
        else if (normState is "done" or "error" || subCount < 2)
        {
            BeginSlotMergeOut("subagent_2");
        }

        CheckSlotCountAudioTransition();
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
            PlayHudSound("sfx_split", 0.65f);
            _jellyScaleV += 2.0f;
        }
        else if (live < _lastLiveSlotCount && _lastLiveSlotCount >= 2 && live >= 1)
        {
            PlayHudSound("sfx_merge", 0.62f);
            _jellyScaleV += 1.6f;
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

        var list = new List<AgentSlot>(4);
        if (_slots.TryGetValue("gemini_app", out var g)) list.Add(g);
        if (_slots.TryGetValue("antigravity", out var a)) list.Add(a);
        if (_slots.TryGetValue("subagent_1", out var s1) && list.Count < 4) list.Add(s1);
        if (_slots.TryGetValue("subagent_2", out var s2) && list.Count < 4) list.Add(s2);
        int liveCount = 0;
        foreach (var s in list) if (!s.IsMergingOut) liveCount++;
        if (_selectedTabIdx >= Math.Max(1, liveCount)) _selectedTabIdx = Math.Max(0, liveCount - 1);
        return list;
    }

    private void StepMultiAgentPhysics(List<AgentSlot> slots, float dt)
    {
        int liveCount = 0;
        foreach (var s in slots) if (!s.IsMergingOut) liveCount++;

        float targetBarSplit = liveCount >= 2 ? 1f : 0f;
        float barRate = liveCount >= 2 ? 10.5f : 11.5f;
        _barSplitAnim += (targetBarSplit - _barSplitAnim) * (1f - MathF.Exp(-barRate * dt));
        if (_barSplitAnim < 0.008f && targetBarSplit == 0f) _barSplitAnim = 0f;
        if (_barSplitAnim > 0.992f && targetBarSplit == 1f) _barSplitAnim = 1f;

        float spacing = liveCount == 2 ? 56f : 74f;
        float startOff = liveCount >= 2 ? -spacing * (liveCount - 1) * 0.5f : 0f;
        float targetLiveScale = liveCount <= 1 ? 1.0f : (liveCount == 2 ? 0.86f : 0.78f);

        const float omega = 13.5f;
        const float zeta = 0.72f;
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
            float aRate = sl.IsMergingOut ? 11.0f : 13.0f;
            sl.SlotAlpha += (targetAlpha - sl.SlotAlpha) * (1f - MathF.Exp(-aRate * dt));
            if (sl.SlotAlpha < 0.01f && sl.IsMergingOut) sl.SlotAlpha = 0f;

            float targetSc = sl.IsMergingOut ? 0.48f : targetLiveScale;
            sl.Scale += (targetSc - sl.Scale) * (1f - MathF.Exp(-12f * dt));
        }
    }

    // Soft gelatinous slime/glucose bridge drawn between two icons while splitting apart or merging together
    private void DrawViscousBridge(Graphics g, float x1, float y1, float x2, float y2, string key1, string key2, float alpha)
    {
        float dist = MathF.Abs(x2 - x1);
        if (dist < 6f || dist > 62f || alpha < 0.05f) return;

        float stretch = 1f - Smooth(10f, 60f, dist); // Peaks when icons are pulling apart / fusing
        if (stretch < 0.04f) return;

        float midX = (x1 + x2) * 0.5f;
        float midY = (y1 + y2) * 0.5f;
        float neckH = (12f + 16f * stretch) * stretch;
        float bridgeW = dist * 0.92f;
        var (c1, _) = GetRealIconGlowColors(key1);
        var (c2, _) = GetRealIconGlowColors(key2);

        using var path = new GraphicsPath();
        path.AddEllipse(midX - bridgeW * 0.5f, midY - neckH * 0.5f, Math.Max(4f, bridgeW), Math.Max(4f, neckH));
        using var br = new LinearGradientBrush(
            new RectangleF(midX - bridgeW * 0.5f, midY - neckH * 0.5f, Math.Max(4f, bridgeW), Math.Max(4f, neckH)),
            Color.FromArgb((int)(120 * stretch * alpha), c1.R, c1.G, c1.B),
            Color.FromArgb((int)(120 * stretch * alpha), c2.R, c2.G, c2.B),
            LinearGradientMode.Horizontal);
        g.FillPath(br, path);
    }

    private void DrawMultiAgentCompactBars(Graphics g, List<AgentSlot> allSlots, float sc, float effPillAlpha, float py)
    {
        var visibleSlots = new List<AgentSlot>(3);
        foreach (var s in allSlots)
            if (s.SlotAlpha > 0.02f && visibleSlots.Count < 3) visibleSlots.Add(s);
        int count = visibleSlots.Count;
        if (count < 2) return;

        float splitEase = Smooth(0f, 1f, _barSplitAnim);
        float gap = (8f * sc) * splitEase;
        float totalMaxW = BaseCanvasW - 24f;
        float eachW = Math.Clamp((totalMaxW - gap * (count - 1)) / count, 118f, count == 2 ? 215f : 162f);
        float totalW = eachW * count + gap * (count - 1);
        float startX = (BaseCanvasW - totalW) * 0.5f;
        float centerBarX = (BaseCanvasW - eachW) * 0.5f;
        float bh = 38f * sc;
        float cornerR = bh * 0.5f;

        _lastPillBounds = new RectangleF(startX, py, totalW, bh);
        _stepFontCache ??= new Font(HudFontFamily, 9.4f, FontStyle.Regular, GraphicsUnit.Point);
        using var sf = new StringFormat(StringFormatFlags.NoWrap)
        {
            Alignment = StringAlignment.Center,
            LineAlignment = StringAlignment.Center,
            Trimming = StringTrimming.EllipsisCharacter,
        };

        for (int i = 0; i < count; i++)
        {
            var sl = visibleSlots[i];
            float targetBx = startX + i * (eachW + gap);
            // Smoothly glide each compact bar outward from center on split, and back to center on merge!
            float bx = centerBarX + (targetBx - centerBarX) * splitEase;
            float barAlpha = effPillAlpha * Math.Clamp(0.25f + 0.75f * splitEase * sl.SlotAlpha, 0f, 1f);
            if (barAlpha < 0.02f) continue;

            using var path = RoundedRect(bx, py, eachW, bh, cornerR);
            using (var bg = new LinearGradientBrush(
                new RectangleF(bx, py, eachW, bh),
                Color.FromArgb((int)(236 * barAlpha), 34, 36, 40),
                Color.FromArgb((int)(242 * barAlpha), 21, 22, 26),
                LinearGradientMode.Vertical))
            {
                g.FillPath(bg, path);
            }
            using (var rim = new Pen(Color.FromArgb((int)(28 * barAlpha), 255, 255, 255), 1.0f * sc))
                g.DrawPath(rim, path);

            // Soft icon-matched top reflection per bar
            var (c1, c2) = GetRealIconGlowColors(sl.IconKey);
            var prevClip = g.Clip;
            g.SetClip(path, CombineMode.Intersect);
            using (var ge = new GraphicsPath())
            {
                float gw = eachW * 0.78f;
                float gx = bx + (eachW - gw) * 0.5f;
                ge.AddEllipse(gx, py - 10f * sc, gw, 26f * sc);
                using var gb = new PathGradientBrush(ge)
                {
                    CenterPoint = new PointF(bx + eachW * 0.5f, py + 1f),
                    CenterColor = Color.FromArgb((int)(54 * barAlpha), c1.R, c1.G, c1.B),
                    SurroundColors = new[] { Color.FromArgb(0, c2.R, c2.G, c2.B) },
                };
                g.FillPath(gb, ge);
            }
            g.Clip = prevClip;

            string txt = string.IsNullOrWhiteSpace(sl.Label) ? sl.Title : sl.Label;
            using var tb = new SolidBrush(Color.FromArgb((int)(244 * barAlpha), 245, 247, 250));
            g.DrawString(txt, _stepFontCache, tb, new RectangleF(bx + 10f * sc, py, eachW - 20f * sc, bh), sf);
        }
    }

    private float DrawDrawerTabsIfNeeded(Graphics g, List<AgentSlot> allSlots, float px, float py, float pw, float sc, float drawerAlpha)
    {
        _lastTabBounds.Clear();
        var liveSlots = new List<AgentSlot>(3);
        foreach (var s in allSlots) if (!s.IsMergingOut) liveSlots.Add(s);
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
            var (c1, _) = GetRealIconGlowColors(sl.IconKey);
            using var tp = RoundedRect(rect.X, rect.Y, rect.Width, rect.Height, rect.Height * 0.5f);
            using var tbg = new SolidBrush(sel
                ? Color.FromArgb((int)(62 * drawerAlpha), c1.R, c1.G, c1.B)
                : Color.FromArgb((int)(22 * drawerAlpha), 255, 255, 255));
            g.FillPath(tbg, tp);
            if (sel)
            {
                using var trim = new Pen(Color.FromArgb((int)(95 * drawerAlpha), c1.R, c1.G, c1.B), 1.0f * sc);
                g.DrawPath(trim, tp);
            }
            using var tfg = new SolidBrush(Color.FromArgb((int)((sel ? 250 : 180) * drawerAlpha), 240, 244, 250));
            g.DrawString(sl.Title, _stepFontCache, tfg, rect, sf);
        }
        return tabBarH;
    }
}
