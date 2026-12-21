using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;

namespace ZulvakoPulseX.Overlay;

/// <summary>
/// Computes dynamic pill geometry, task-adaptive accent colors, workArea clamping,
/// and hit-test rectangles for the Pulse X 3D HUD and interactive drawer.
/// </summary>
internal static class HudLayoutEngine
{
    public const int BaseCanvasW = 460;
    public const int BaseCanvasH = 260;
    public const float BaseCompactW = 248f;
    public const float BaseCompactH = 40f;
    public const float BarTopY = 92f;
    public const float IconCenterY = 44f;

    public static Color GetAccentColor(string iconKey)
    {
        string k = (iconKey ?? "").Trim().ToLowerInvariant();
        if (k is "terminal" or "bash" or "powershell" or "cmd")
            return Color.FromArgb(16, 185, 129); // emerald
        if (k is "code" or "pencil" or "github" or "git")
            return Color.FromArgb(245, 158, 11); // amber
        if (k is "blender" or "blender_3d")
            return Color.FromArgb(234, 88, 12); // orange
        if (k is "video" or "youtube" or "rec" or "camera_live")
            return Color.FromArgb(225, 29, 72); // coral/red
        if (k is "browser" or "chrome" or "web" or "compass")
            return Color.FromArgb(6, 182, 212); // cyan
        if (k is "security" or "security_shield" or "shield")
            return Color.FromArgb(20, 184, 166); // teal
        if (k is "vision" or "vision_camera" or "camera" or "photos")
            return Color.FromArgb(56, 189, 248); // sky
        if (k is "docs" or "drive" or "files")
            return Color.FromArgb(59, 130, 246); // blue
        if (k is "roblox" or "game")
            return Color.FromArgb(244, 63, 94); // rose
        if (k is "audio" or "audio_music" or "music")
            return Color.FromArgb(168, 85, 247); // violet
        if (k is "system")
            return Color.FromArgb(14, 165, 233); // azure
        if (k is "settings" or "tool" or "search")
            return Color.FromArgb(139, 92, 246); // indigo-violet
        return Color.FromArgb(66, 133, 244); // Official Google Gemini Blue
    }

    public static Color GetSecondaryAccent(string iconKey)
    {
        string k = (iconKey ?? "").Trim().ToLowerInvariant();
        if (k is "gemini" or "gemini_blue" or "gemini_star" or "antigravity" or "swarm")
            return Color.FromArgb(155, 114, 203); // Gemini Violet
        var p = GetAccentColor(iconKey);
        return Color.FromArgb(
            Math.Min(255, p.R + 28),
            Math.Min(255, p.G + 24),
            Math.Min(255, p.B + 32));
    }

    public static string MapIconToSoundKey(string iconKey)
    {
        string k = (iconKey ?? "").Trim().ToLowerInvariant();
        return k switch
        {
            "blender" or "blender_3d" => "sfx_blender_3d",
            "video" => "sfx_video",
            "security" or "security_shield" or "shield" => "sfx_security",
            "audio" or "audio_music" or "music" => "sfx_audio",
            "roblox" => "sfx_roblox",
            "search" => "sfx_search",
            "settings" or "system" => "sfx_settings",
            "vision_camera" => "sfx_camera",
            "gemini_star" => "sfx_gemini",
            "terminal" => "sfx_terminal",
            "code" or "pencil" => "sfx_pencil",
            "browser" => "sfx_browser",
            "files" => "sfx_files",
            "docs" => "sfx_docs",
            "antigravity" => "sfx_antigravity",
            _ => "sfx_" + k
        };
    }

    public static (float TargetW, float TargetH) ComputeTargetPillSize(
        Graphics g,
        Font font,
        string label,
        bool drawerOpen,
        int stepCount)
    {
        string safe = string.IsNullOrWhiteSpace(label) ? "Pulse X" : label;
        float textW = 140f;
        try
        {
            var sz = g.MeasureString(safe, font, 320, StringFormat.GenericTypographic);
            textW = sz.Width;
        }
        catch { }

        // Icon dot (24) + text + origin badge (44) + ESC chip (36) + paddings (36)
        float w = Math.Clamp(textW + 136f, 200f, 412f);
        if (drawerOpen)
        {
            int rows = Math.Clamp(stepCount, 1, 6);
            w = Math.Max(w, 304f);
            float h = BaseCompactH + 16f + rows * 20f;
            return (w, Math.Min(h, 162f));
        }
        return (w, BaseCompactH);
    }

    public static RectangleF ComputeIconHitRect(float centerX, float centerY, float size = 62f)
    {
        return new RectangleF(centerX - size * 0.5f, centerY - size * 0.5f, size, size);
    }

    public static (int X, int Y) ClampTopCenterToWorkArea(Rectangle workArea, int canvasW, int topMargin = 8)
    {
        int x = workArea.Left + (workArea.Width - canvasW) / 2;
        int y = workArea.Top + topMargin;
        if (x < workArea.Left) x = workArea.Left;
        if (y < workArea.Top) y = workArea.Top;
        return (x, y);
    }

    public static GraphicsPath RoundedRect(float x, float y, float w, float h, float r)
    {
        var path = new GraphicsPath();
        float d = Math.Max(1f, Math.Min(r * 2f, Math.Min(w, h)));
        path.AddArc(x, y, d, d, 180, 90);
        path.AddArc(x + w - d, y, d, d, 270, 90);
        path.AddArc(x + w - d, y + h - d, d, d, 0, 90);
        path.AddArc(x, y + h - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }
}
