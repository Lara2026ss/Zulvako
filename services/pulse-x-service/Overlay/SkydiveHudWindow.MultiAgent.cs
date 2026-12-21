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
        public float Scale = 1f;
        public List<HudStepEntry> Log = new();
    }

    private readonly Dictionary<string, AgentSlot> _slots = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<RectangleF> _lastTabBounds = new();
    private int _selectedTabIdx = 0;

    private void UpsertAgentSlot(string normState, string sourceKey, bool isRemote, string iconKey, string label, string fullThought, int ttlMs, int agents, List<HudStepEntry> externalSteps)
    {
        var now = DateTime.UtcNow;
        string slotId = sourceKey == "antigravity" ? "antigravity" : "gemini_app";

        if (normState is "idle" or "off" or "hide")
        {
            _slots.Remove(slotId);
            if (agents <= 1)
            {
                _slots.Remove("subagent_1");
                _slots.Remove("subagent_2");
            }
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
            };
            _slots[slotId] = slot;
        }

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
                s1 = new AgentSlot { Id = "subagent_1", Title = "Subagente 1", BaseIcon = subIcon1, IconKey = subIcon1, Label = "Subagente activo...", LastUpdateUtc = now, TtlMs = 20000 };
                _slots["subagent_1"] = s1;
            }
            s1.IconKey = subIcon1;
            s1.LastUpdateUtc = now;
            s1.TtlMs = 20000;
            if (!string.IsNullOrWhiteSpace(fullThought)) s1.Label = TruncateLabel(fullThought, 22);
        }
        else if (normState is "done" or "error")
        {
            _slots.Remove("subagent_1");
        }

        if (subCount >= 2)
        {
            string subIcon2 = isRemote ? "gemini_red" : "gemini_purple";
            if (!_slots.TryGetValue("subagent_2", out var s2))
            {
                s2 = new AgentSlot { Id = "subagent_2", Title = "Subagente 2", BaseIcon = subIcon2, IconKey = subIcon2, Label = "Subagente 2...", LastUpdateUtc = now, TtlMs = 20000 };
                _slots["subagent_2"] = s2;
            }
            s2.IconKey = subIcon2;
            s2.LastUpdateUtc = now;
            s2.TtlMs = 20000;
        }
        else if (normState is "done" or "error" || subCount < 2)
        {
            _slots.Remove("subagent_2");
        }
    }

    private List<AgentSlot> GetOrderedActiveSlots(DateTime now)
    {
        var expired = new List<string>();
        foreach (var kv in _slots)
        {
            if (!_drawerOpen && (now - kv.Value.LastUpdateUtc).TotalMilliseconds > kv.Value.TtlMs)
                expired.Add(kv.Key);
        }
        foreach (var k in expired) _slots.Remove(k);

        var list = new List<AgentSlot>(3);
        if (_slots.TryGetValue("gemini_app", out var g)) list.Add(g);
        if (_slots.TryGetValue("antigravity", out var a)) list.Add(a);
        if (_slots.TryGetValue("subagent_1", out var s1) && list.Count < 3) list.Add(s1);
        if (_slots.TryGetValue("subagent_2", out var s2) && list.Count < 3) list.Add(s2);
        if (_selectedTabIdx >= list.Count) _selectedTabIdx = Math.Max(0, list.Count - 1);
        return list;
    }

    private void DrawMultiAgentCompactBars(Graphics g, List<AgentSlot> activeSlots, float sc, float effPillAlpha, float py)
    {
        int count = activeSlots.Count;
        if (count < 2) return;
        float gap = 8f * sc;
        float totalMaxW = BaseCanvasW - 24f;
        float eachW = Math.Clamp((totalMaxW - gap * (count - 1)) / count, 118f, count == 2 ? 215f : 162f);
        float totalW = eachW * count + gap * (count - 1);
        float startX = (BaseCanvasW - totalW) * 0.5f;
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
            var sl = activeSlots[i];
            float bx = startX + i * (eachW + gap);
            using var path = RoundedRect(bx, py, eachW, bh, cornerR);
            using (var bg = new LinearGradientBrush(
                new RectangleF(bx, py, eachW, bh),
                Color.FromArgb((int)(236 * effPillAlpha), 34, 36, 40),
                Color.FromArgb((int)(242 * effPillAlpha), 21, 22, 26),
                LinearGradientMode.Vertical))
            {
                g.FillPath(bg, path);
            }
            using (var rim = new Pen(Color.FromArgb((int)(28 * effPillAlpha), 255, 255, 255), 1.0f * sc))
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
                    CenterColor = Color.FromArgb((int)(56 * effPillAlpha), c1.R, c1.G, c1.B),
                    SurroundColors = new[] { Color.FromArgb(0, c2.R, c2.G, c2.B) },
                };
                g.FillPath(gb, ge);
            }
            g.Clip = prevClip;

            string txt = string.IsNullOrWhiteSpace(sl.Label) ? sl.Title : sl.Label;
            using var tb = new SolidBrush(Color.FromArgb((int)(244 * effPillAlpha), 245, 247, 250));
            g.DrawString(txt, _stepFontCache, tb, new RectangleF(bx + 10f * sc, py, eachW - 20f * sc, bh), sf);
        }
    }

    private float DrawDrawerTabsIfNeeded(Graphics g, List<AgentSlot> activeSlots, float px, float py, float pw, float sc, float drawerAlpha)
    {
        _lastTabBounds.Clear();
        if (activeSlots.Count < 2 || drawerAlpha < 0.12f) return 0f;

        float tabBarH = 26f * sc;
        float padX = 12f * sc;
        float gap = 6f * sc;
        float availW = Math.Max(40f, pw - padX * 2f);
        float tabW = (availW - gap * (activeSlots.Count - 1)) / activeSlots.Count;
        _stepFontCache ??= new Font(HudFontFamily, 9.0f, FontStyle.Regular, GraphicsUnit.Point);
        using var sf = new StringFormat(StringFormatFlags.NoWrap)
        {
            Alignment = StringAlignment.Center,
            LineAlignment = StringAlignment.Center,
            Trimming = StringTrimming.EllipsisCharacter,
        };

        for (int i = 0; i < activeSlots.Count; i++)
        {
            var sl = activeSlots[i];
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
