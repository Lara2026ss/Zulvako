using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace ZalvryxPulseX.Overlay;

/// <summary>
/// Renders the modern Gemini Agent translucent rounded pill, task-adaptive glowing accent border,
/// spinning Gemini star indicator, origin badge (Gemini / AGY), ESC chip, and interactive drawer.
/// </summary>
internal static class HudPillRenderer
{
    public static void DrawModernPill(
        Graphics g,
        RectangleF bounds,
        float alpha,
        float pillAlpha,
        double animSec,
        string iconKey,
        string label,
        string agentSource,
        bool isRemote,
        bool drawerOpen,
        List<HudStepEntry> steps,
        List<HudStepEntry> remoteThoughts,
        Font labelFont,
        Font badgeFont,
        Font stepFont)
    {
        float effectiveA = Math.Clamp(alpha * pillAlpha, 0f, 1f);
        if (effectiveA <= 0.01f) return;

        float r = drawerOpen ? 18f : bounds.Height * 0.5f;
        var accent = HudLayoutEngine.GetAccentColor(iconKey);
        var secondary = HudLayoutEngine.GetSecondaryAccent(iconKey);

        using var path = HudLayoutEngine.RoundedRect(bounds.X, bounds.Y, bounds.Width, bounds.Height, r);

        // Soft drop shadow
        using (var shPath = HudLayoutEngine.RoundedRect(bounds.X, bounds.Y + 4f, bounds.Width, bounds.Height, r))
        using (var shBr = new SolidBrush(Color.FromArgb((int)(96 * effectiveA), 0, 0, 0)))
        {
            g.FillPath(shBr, shPath);
        }

        // Translucent obsidian glass body
        using (var fill = new LinearGradientBrush(
            bounds,
            Color.FromArgb((int)(236 * effectiveA), 12, 14, 20),
            Color.FromArgb((int)(244 * effectiveA), 7, 8, 12),
            LinearGradientMode.Vertical))
        {
            g.FillPath(fill, path);
        }

        // Task-adaptive animated glowing border
        float shift = (float)((animSec * 0.45) % 1.0);
        using (var borderBrush = new LinearGradientBrush(
            bounds,
            Color.FromArgb((int)(185 * effectiveA), accent.R, accent.G, accent.B),
            Color.FromArgb((int)(135 * effectiveA), secondary.R, secondary.G, secondary.B),
            LinearGradientMode.Horizontal))
        {
            borderBrush.RotateTransform(shift * 40f - 20f);
            using var borderPen = new Pen(borderBrush, 1.35f);
            g.DrawPath(borderPen, path);
        }

        float rowCy = bounds.Y + 20f;

        // Mini rotating rainbow Gemini status star on left
        DrawMiniStatusStar(g, bounds.X + 18f, rowCy, 6.2f, (float)(animSec * 42.0), effectiveA);

        // Main status text
        float textLeft = bounds.X + 32f;
        float textRight = bounds.Right - 88f;
        var textRect = new RectangleF(textLeft, bounds.Y + 9f, Math.Max(40f, textRight - textLeft), 22f);
        using (var textBr = new SolidBrush(Color.FromArgb((int)(245 * effectiveA), 241, 245, 249)))
        using (var sf = new StringFormat(StringFormat.GenericTypographic) { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap })
        {
            g.DrawString(string.IsNullOrWhiteSpace(label) ? "Pulse X" : label, labelFont, textBr, textRect, sf);
        }

        // Origin badge ("Gemini" | "AGY")
        bool showAgy = !isRemote && string.Equals(agentSource, "antigravity", StringComparison.OrdinalIgnoreCase);
        string badgeText = showAgy ? "AGY" : (isRemote || string.Equals(agentSource, "gemini_app", StringComparison.OrdinalIgnoreCase) ? "Gemini" : "PX");
        float badgeW = showAgy ? 34f : 44f;
        var badgeRect = new RectangleF(bounds.Right - 40f - badgeW - 4f, rowCy - 8.5f, badgeW, 17f);
        using (var bp = HudLayoutEngine.RoundedRect(badgeRect.X, badgeRect.Y, badgeRect.Width, badgeRect.Height, 8.5f))
        using (var bf = new SolidBrush(Color.FromArgb((int)(52 * effectiveA), accent.R, accent.G, accent.B)))
        using (var bt = new SolidBrush(Color.FromArgb((int)(235 * effectiveA), 226, 232, 240)))
        using (var bsf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
        {
            g.FillPath(bf, bp);
            g.DrawString(badgeText, badgeFont, bt, badgeRect, bsf);
        }

        // Subtle ESC chip
        var escRect = new RectangleF(bounds.Right - 40f, rowCy - 8.5f, 30f, 17f);
        using (var ep = HudLayoutEngine.RoundedRect(escRect.X, escRect.Y, escRect.Width, escRect.Height, 8.5f))
        using (var ef = new SolidBrush(Color.FromArgb((int)(34 * effectiveA), 255, 255, 255)))
        using (var et = new SolidBrush(Color.FromArgb((int)(185 * effectiveA), 203, 213, 225)))
        using (var esf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
        {
            g.FillPath(ef, ep);
            g.DrawString("ESC", badgeFont, et, escRect, esf);
        }

        // Drawer content (antigravity steps vs gemini_app thoughts)
        if (drawerOpen && bounds.Height > HudLayoutEngine.BaseCompactH + 10f)
        {
            using (var sep = new Pen(Color.FromArgb((int)(40 * effectiveA), 255, 255, 255), 1f))
            {
                g.DrawLine(sep, bounds.X + 14f, bounds.Y + 40f, bounds.Right - 14f, bounds.Y + 40f);
            }

            var list = isRemote ? remoteThoughts : (steps != null && steps.Count > 0 ? steps : remoteThoughts);
            float y = bounds.Y + 46f;
            if (list == null || list.Count == 0)
            {
                using var muted = new SolidBrush(Color.FromArgb((int)(155 * effectiveA), 148, 163, 184));
                g.DrawString(isRemote ? "Sin pensamientos registrados aún." : "Sin pasos registrados aún.", stepFont, muted, new PointF(bounds.X + 16f, y));
            }
            else
            {
                int count = Math.Min(6, list.Count);
                for (int i = 0; i < count; i++)
                {
                    var st = list[i];
                    Color dotCol = st.State == "done"
                        ? Color.FromArgb((int)(230 * effectiveA), 52, 211, 153)
                        : st.State == "error"
                        ? Color.FromArgb((int)(230 * effectiveA), 248, 113, 113)
                        : Color.FromArgb((int)(230 * effectiveA), accent.R, accent.G, accent.B);
                    using (var db = new SolidBrush(dotCol))
                    {
                        g.FillEllipse(db, bounds.X + 16f, y + 5f, 6f, 6f);
                    }
                    string rowText = st.Label ?? "";
                    var rowRect = new RectangleF(bounds.X + 28f, y, bounds.Width - 42f, 18f);
                    using var rb = new SolidBrush(Color.FromArgb((int)(225 * effectiveA), 226, 232, 240));
                    using var rsf = new StringFormat(StringFormat.GenericTypographic) { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap };
                    g.DrawString(rowText, stepFont, rb, rowRect, rsf);
                    y += 19f;
                }
            }
        }
    }

    private static void DrawMiniStatusStar(Graphics g, float cx, float cy, float r, float rotDeg, float alpha)
    {
        var st = g.Save();
        g.TranslateTransform(cx, cy);
        g.RotateTransform(rotDeg);
        var pts = new PointF[8];
        for (int i = 0; i < 8; i++)
        {
            float a = i * (MathF.PI / 4f);
            float rad = (i % 2 == 0) ? r : r * 0.36f;
            pts[i] = new PointF(MathF.Cos(a) * rad, MathF.Sin(a) * rad);
        }
        using (var path = new GraphicsPath())
        {
            path.AddPolygon(pts);
            using var br = new LinearGradientBrush(
                new RectangleF(-r, -r, r * 2f, r * 2f),
                Color.FromArgb((int)(250 * alpha), 66, 133, 244),
                Color.FromArgb((int)(250 * alpha), 155, 114, 203),
                LinearGradientMode.ForwardDiagonal);
            g.FillPath(br, path);
        }
        g.Restore(st);
    }
}
