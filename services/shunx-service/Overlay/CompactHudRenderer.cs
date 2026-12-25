using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace SakiroShunX.Overlay;

/// <summary>
/// Renders the compact 340x220 logical HUD canvas with zero per-frame GDI+ object allocations.
/// Supports Gemini App lane, Antigravity (AGY) lane, dual-lane chips, vector checkmarks, and drawer.
/// </summary>
internal sealed class CompactHudRenderer : IDisposable
{
    public const int LogicalWidth = 340;
    public const int LogicalHeight = 220;
    public const int TopMargin = 6;
    public const int BarTopY = 52;
    public const int PillHeight = 30;
    public const int IconSize = 40;
    public const int SubIconSize = 32;

    private readonly Font _pillFont;
    private readonly Font _rowFont;
    private readonly Font _badgeFont;
    private readonly SolidBrush _capsuleBrush;
    private readonly SolidBrush _drawerBrush;
    private readonly SolidBrush _chipBrush;
    private readonly SolidBrush _textBrush;
    private readonly SolidBrush _mutedBrush;
    private readonly SolidBrush _emeraldBrush;
    private readonly SolidBrush _blueBrush;
    private readonly SolidBrush _redBrush;
    private readonly Pen _rimPen;
    private readonly Pen _checkPen;
    private readonly Pen _dividerPen;
    private readonly StringFormat _ellipsisFormat;
    private readonly StringFormat _centerFormat;
    private bool _disposed;

    public RectangleF InteractiveIconRect { get; private set; }
    public RectangleF InteractivePillRect { get; private set; }
    public RectangleF InteractiveDrawerRect { get; private set; }

    public CompactHudRenderer()
    {
        string fam = HudAssets.HudFontFamily;
        _pillFont = new Font(fam, 9.5f, FontStyle.Bold, GraphicsUnit.Point);
        _rowFont = new Font(fam, 8.5f, FontStyle.Regular, GraphicsUnit.Point);
        _badgeFont = new Font(fam, 7.5f, FontStyle.Bold, GraphicsUnit.Point);

        _capsuleBrush = new SolidBrush(Color.FromArgb(232, 26, 28, 34)); // #1A1C22 obsidian glass
        _drawerBrush = new SolidBrush(Color.FromArgb(240, 22, 24, 30));
        _chipBrush = new SolidBrush(Color.FromArgb(40, 255, 255, 255));
        _textBrush = new SolidBrush(Color.FromArgb(245, 244, 246, 251));
        _mutedBrush = new SolidBrush(Color.FromArgb(180, 176, 184, 200));
        _emeraldBrush = new SolidBrush(Color.FromArgb(255, 16, 185, 129));
        _blueBrush = new SolidBrush(Color.FromArgb(255, 66, 133, 244));
        _redBrush = new SolidBrush(Color.FromArgb(255, 239, 68, 68));

        _rimPen = new Pen(Color.FromArgb(48, 255, 255, 255), 1f);
        _checkPen = new Pen(Color.FromArgb(255, 52, 211, 153), 2f) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round };
        _dividerPen = new Pen(Color.FromArgb(28, 255, 255, 255), 1f);

        _ellipsisFormat = new StringFormat { Trimming = StringTrimming.EllipsisCharacter, FormatFlags = StringFormatFlags.NoWrap, LineAlignment = StringAlignment.Center };
        _centerFormat = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center, FormatFlags = StringFormatFlags.NoWrap };
    }

    public bool HitTestInteractive(Point logicalPt) =>
        InteractiveIconRect.Contains(logicalPt) ||
        InteractivePillRect.Contains(logicalPt) ||
        (!InteractiveDrawerRect.IsEmpty && InteractiveDrawerRect.Contains(logicalPt));

    public void Render(
        Graphics g,
        float dpiScale,
        GeminiHudController gemini,
        AgyHudController agy,
        bool drawerOpen,
        bool burstSuppressed)
    {
        if (_disposed || g == null) return;
        var gState = g.Save();
        g.ScaleTransform(dpiScale, dpiScale);

        InteractiveIconRect = RectangleF.Empty;
        InteractivePillRect = RectangleF.Empty;
        InteractiveDrawerRect = RectangleF.Empty;

        bool showGemini = gemini != null && gemini.IsActive;
        bool showAgy = agy != null && agy.ShouldShow;
        if (!showGemini && !showAgy)
        {
            g.Restore(gState);
            return;
        }

        float centerX = LogicalWidth * 0.5f;
        RenderFloatingIcons(g, centerX, gemini, agy, showGemini, showAgy, burstSuppressed);

        if (showGemini && showAgy)
        {
            RenderDualCompactChips(g, centerX, gemini, agy);
        }
        else if (showGemini)
        {
            RenderSinglePill(g, centerX, gemini.DisplayLabel, gemini.IsRecording ? Color.FromArgb(239, 68, 68) : Color.FromArgb(66, 133, 244), gemini.PulsePhase, null);
        }
        else
        {
            string badge = agy.TotalCount > 0 ? $"{agy.DoneCount}/{agy.TotalCount}" : (agy.ActiveSubagentsCount > 0 ? $"{agy.ActiveSubagentsCount} sub" : null);
            RenderSinglePill(g, centerX, agy.SummaryLabel, Color.FromArgb(16, 185, 129), agy.PulsePhase, badge);
        }

        if (drawerOpen)
        {
            RenderDrawer(g, centerX, gemini, agy, showGemini, showAgy);
        }

        g.Restore(gState);
    }

    private void RenderFloatingIcons(Graphics g, float centerX, GeminiHudController gemini, AgyHudController agy, bool showGemini, bool showAgy, bool burstSuppressed)
    {
        if (showGemini)
        {
            var slots = gemini.GetFrontSlots();
            int count = Math.Max(1, slots.Count);
            float totalW = IconSize + (count - 1) * (SubIconSize + 6);
            float startX = centerX - totalW * 0.5f;
            float iconY = TopMargin;

            InteractiveIconRect = new RectangleF(startX - 4, iconY - 2, totalW + 8, IconSize + 4);

            string primaryKind = slots.Count > 0 ? slots[0].IconKind : gemini.IconKind;
            float scale = (!burstSuppressed && slots.Count > 0) ? slots[0].SpringScale : 1f;
            DrawIconOrb(g, startX, iconY, IconSize * scale, primaryKind, slots.Count > 0 ? slots[0].BadgeColor : Color.FromArgb(66, 133, 244));

            float sx = startX + IconSize + 6;
            for (int i = 1; i < slots.Count; i++)
            {
                float ss = burstSuppressed ? 1f : slots[i].SpringScale;
                DrawIconOrb(g, sx, TopMargin + 4, SubIconSize * ss, slots[i].IconKind, slots[i].BadgeColor);
                sx += SubIconSize + 6;
            }
        }
        else if (showAgy)
        {
            float iconX = centerX - IconSize * 0.5f;
            InteractiveIconRect = new RectangleF(iconX - 4, TopMargin - 2, IconSize + 8, IconSize + 4);
            DrawIconOrb(g, iconX, TopMargin, IconSize, "antigravity", Color.FromArgb(16, 185, 129));
        }
    }

    private void DrawIconOrb(Graphics g, float x, float y, float size, string iconKind, Color tint)
    {
        using var glowBrush = new SolidBrush(Color.FromArgb(52, tint));
        g.FillEllipse(glowBrush, x - 3, y - 3, size + 6, size + 6);
        g.FillEllipse(_capsuleBrush, x, y, size, size);
        g.DrawEllipse(_rimPen, x, y, size, size);

        Bitmap bmp = HudAssets.GetIcon(iconKind);
        if (bmp != null)
        {
            float pad = size * 0.18f;
            g.DrawImage(bmp, x + pad, y + pad, size - pad * 2, size - pad * 2);
        }
    }

    private void RenderSinglePill(Graphics g, float centerX, string text, Color accent, float pulsePhase, string badgeText)
    {
        SizeF measured = g.MeasureString(text, _pillFont);
        float badgeW = string.IsNullOrEmpty(badgeText) ? 0f : 42f;
        float w = Math.Clamp(measured.Width + 36f + badgeW, 168f, 236f);
        float x = centerX - w * 0.5f;
        var rect = new RectangleF(x, BarTopY, w, PillHeight);
        InteractivePillRect = rect;

        DrawGlassCapsule(g, rect, 15f, accent);

        float dotAlpha = 180 + 75 * MathF.Sin(pulsePhase);
        using var dotBrush = new SolidBrush(Color.FromArgb((int)Math.Clamp(dotAlpha, 90, 255), accent));
        g.FillEllipse(dotBrush, x + 12f, BarTopY + 11f, 8f, 8f);

        float textW = w - 28f - badgeW;
        g.DrawString(text, _pillFont, _textBrush, new RectangleF(x + 24f, BarTopY, textW, PillHeight), _ellipsisFormat);

        if (!string.IsNullOrEmpty(badgeText))
        {
            var bRect = new RectangleF(x + w - badgeW - 4f, BarTopY + 6f, badgeW - 2f, 18f);
            FillRoundedRect(g, _chipBrush, bRect, 9f);
            g.DrawString(badgeText, _badgeFont, _emeraldBrush, bRect, _centerFormat);
        }
    }

    private void RenderDualCompactChips(Graphics g, float centerX, GeminiHudController gemini, AgyHudController agy)
    {
        const float gap = 6f;
        const float chipW = 152f;
        float totalW = chipW * 2 + gap;
        float leftX = centerX - totalW * 0.5f;

        var gemRect = new RectangleF(leftX, BarTopY, chipW, PillHeight);
        var agyRect = new RectangleF(leftX + chipW + gap, BarTopY, chipW, PillHeight);
        InteractivePillRect = new RectangleF(leftX, BarTopY, totalW, PillHeight);

        DrawGlassCapsule(g, gemRect, 15f, Color.FromArgb(66, 133, 244));
        g.FillEllipse(_blueBrush, gemRect.X + 10f, gemRect.Y + 11f, 7f, 7f);
        g.DrawString(gemini.DisplayLabel, _pillFont, _textBrush, new RectangleF(gemRect.X + 21f, gemRect.Y, chipW - 27f, PillHeight), _ellipsisFormat);

        DrawGlassCapsule(g, agyRect, 15f, Color.FromArgb(16, 185, 129));
        g.FillEllipse(_emeraldBrush, agyRect.X + 10f, agyRect.Y + 11f, 7f, 7f);
        string agyChip = agy.TotalCount > 0 ? $"AGY {agy.DoneCount}/{agy.TotalCount}" : agy.SummaryLabel;
        g.DrawString(agyChip, _pillFont, _textBrush, new RectangleF(agyRect.X + 21f, agyRect.Y, chipW - 27f, PillHeight), _ellipsisFormat);
    }

    private void RenderDrawer(Graphics g, float centerX, GeminiHudController gemini, AgyHudController agy, bool showGemini, bool showAgy)
    {
        int rowCount = 0;
        if (showAgy && agy.Steps.Count > 0) rowCount = Math.Min(5, agy.Steps.Count);
        else if (showGemini) rowCount = Math.Clamp(gemini.History.Count, 1, 5);
        else if (showAgy) rowCount = 1;

        float drawerW = 308f;
        float drawerH = Math.Clamp(34f + rowCount * 24f, 132f, 190f);
        float dx = centerX - drawerW * 0.5f;
        float dy = BarTopY + PillHeight + 8f;
        if (dy + drawerH > LogicalHeight - 4f) drawerH = LogicalHeight - 4f - dy;

        var dRect = new RectangleF(dx, dy, drawerW, drawerH);
        InteractiveDrawerRect = dRect;

        FillRoundedRect(g, _drawerBrush, dRect, 14f);
        DrawRoundedRect(g, _rimPen, dRect, 14f);

        float ry = dy + 10f;
        if (showAgy && agy.Steps.Count > 0)
        {
            int max = Math.Min(5, agy.Steps.Count);
            for (int i = 0; i < max; i++)
            {
                var step = agy.Steps[i];
                DrawStepRow(g, dx + 12f, ry, drawerW - 24f, step, agy.PulsePhase);
                ry += 24f;
            }
        }
        else if (showGemini && gemini.History.Count > 0)
        {
            int max = Math.Min(5, gemini.History.Count);
            for (int i = 0; i < max; i++)
            {
                var item = gemini.History[i];
                using var dot = new SolidBrush(item.BadgeColor);
                g.FillEllipse(dot, dx + 14f, ry + 7f, 6f, 6f);
                g.DrawString(item.Label, _rowFont, i == 0 ? _textBrush : _mutedBrush, new RectangleF(dx + 26f, ry, drawerW - 38f, 20f), _ellipsisFormat);
                ry += 24f;
            }
        }
        else if (showAgy)
        {
            g.FillEllipse(_emeraldBrush, dx + 14f, ry + 7f, 6f, 6f);
            g.DrawString(agy.SummaryLabel, _rowFont, _textBrush, new RectangleF(dx + 26f, ry, drawerW - 38f, 20f), _ellipsisFormat);
        }
    }

    private void DrawStepRow(Graphics g, float x, float y, float w, HudStepEntry step, float pulsePhase)
    {
        if (AgyHudController.IsDoneState(step.State))
        {
            DrawVectorCheckmark(g, x + 2f, y + 5f, 10f);
        }
        else if (AgyHudController.IsActiveState(step.State))
        {
            float a = 170 + 85 * MathF.Sin(pulsePhase);
            using var b = new SolidBrush(Color.FromArgb((int)Math.Clamp(a, 90, 255), 66, 133, 244));
            g.FillEllipse(b, x + 3f, y + 6f, 7f, 7f);
        }
        else if (string.Equals(step.State, "error", StringComparison.OrdinalIgnoreCase))
        {
            g.FillEllipse(_redBrush, x + 3f, y + 6f, 7f, 7f);
        }
        else
        {
            g.DrawEllipse(_rimPen, x + 3f, y + 6f, 7f, 7f);
        }

        var brush = AgyHudController.IsDoneState(step.State) ? _mutedBrush : _textBrush;
        g.DrawString(step.Label, _rowFont, brush, new RectangleF(x + 18f, y, w - 18f, 20f), _ellipsisFormat);
    }

    private void DrawVectorCheckmark(Graphics g, float x, float y, float size)
    {
        var pts = new[]
        {
            new PointF(x + size * 0.12f, y + size * 0.52f),
            new PointF(x + size * 0.42f, y + size * 0.82f),
            new PointF(x + size * 0.90f, y + size * 0.18f),
        };
        g.DrawLines(_checkPen, pts);
    }

    private void DrawGlassCapsule(Graphics g, RectangleF rect, float radius, Color accent)
    {
        using var glow = new SolidBrush(Color.FromArgb(26, accent));
        FillRoundedRect(g, glow, new RectangleF(rect.X - 2f, rect.Y - 1f, rect.Width + 4f, rect.Height + 2f), radius + 1f);
        FillRoundedRect(g, _capsuleBrush, rect, radius);
        DrawRoundedRect(g, _rimPen, rect, radius);
    }

    private static void FillRoundedRect(Graphics g, Brush brush, RectangleF r, float radius)
    {
        using var path = BuildRoundedPath(r, radius);
        g.FillPath(brush, path);
    }

    private static void DrawRoundedRect(Graphics g, Pen pen, RectangleF r, float radius)
    {
        using var path = BuildRoundedPath(r, radius);
        g.DrawPath(pen, path);
    }

    private static GraphicsPath BuildRoundedPath(RectangleF r, float radius)
    {
        float d = Math.Min(radius * 2f, Math.Min(r.Width, r.Height));
        var path = new GraphicsPath();
        if (d <= 0.5f) { path.AddRectangle(r); return path; }
        path.AddArc(r.X, r.Y, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _pillFont.Dispose();
        _rowFont.Dispose();
        _badgeFont.Dispose();
        _capsuleBrush.Dispose();
        _drawerBrush.Dispose();
        _chipBrush.Dispose();
        _textBrush.Dispose();
        _mutedBrush.Dispose();
        _emeraldBrush.Dispose();
        _blueBrush.Dispose();
        _redBrush.Dispose();
        _rimPen.Dispose();
        _checkPen.Dispose();
        _dividerPen.Dispose();
        _ellipsisFormat.Dispose();
        _centerFormat.Dispose();
    }
}
