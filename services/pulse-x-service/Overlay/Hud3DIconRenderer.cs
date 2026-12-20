using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;

namespace ZalvryxPulseX.Overlay;

/// <summary>
/// Renders genuine Blender 5.3.1 supersampled 3D icons (256x256 RGBA heroes + 12-frame 3D turntable
/// animated sprite strips in Assets/icons3d/) at 60 FPS with spring tilt physics, fractional frame
/// blending ("ultra" quality), chromatic domain aura, and perspective 3D Y-axis flip morphing.
/// </summary>
internal sealed class Hud3DIconRenderer
{
    private static readonly Dictionary<string, Bitmap> Icons3D;
    private static readonly Dictionary<string, Bitmap> IconStrips3D;
    private static readonly Dictionary<string, Bitmap> Icons2DFallback;

    static Hud3DIconRenderer()
    {
        var all3D = LoadResourcesByPrefix("icons3d");
        Icons3D = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
        IconStrips3D = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in all3D)
        {
            if (kv.Key.EndsWith("_strip", StringComparison.OrdinalIgnoreCase))
            {
                string baseName = kv.Key[..^6];
                IconStrips3D[baseName] = kv.Value;
            }
            else
            {
                Icons3D[kv.Key] = kv.Value;
            }
        }
        Icons2DFallback = LoadResourcesByPrefix("icons");
    }

    public static int Loaded3DIconCount => Icons3D.Count;
    public static int Loaded3DStripCount => IconStrips3D.Count;

    private static readonly Dictionary<string, string> TaskTo3DAlias = new(StringComparer.OrdinalIgnoreCase)
    {
        ["gemini"] = "gemini_star",
        ["gemini_blue"] = "gemini_star",
        ["gemini_purple"] = "gemini_star",
        ["gemini_red"] = "gemini_star",
        ["gemini_alt"] = "gemini_star",
        ["antigravity"] = "antigravity",
        ["swarm"] = "antigravity",
        ["terminal"] = "terminal",
        ["bash"] = "terminal",
        ["cmd"] = "terminal",
        ["powershell"] = "terminal",
        ["code"] = "code",
        ["pencil"] = "code",
        ["github"] = "code",
        ["git"] = "code",
        ["browser"] = "browser",
        ["chrome"] = "browser",
        ["web"] = "browser",
        ["compass"] = "browser",
        ["files"] = "files",
        ["drive"] = "files",
        ["video"] = "video",
        ["youtube"] = "video",
        ["rec"] = "video",
        ["blender"] = "blender_3d",
        ["blender_3d"] = "blender_3d",
        ["vision"] = "vision_camera",
        ["camera"] = "vision_camera",
        ["camera_live"] = "vision_camera",
        ["vision_camera"] = "vision_camera",
        ["photos"] = "vision_camera",
        ["search"] = "search",
        ["security"] = "security_shield",
        ["security_shield"] = "security_shield",
        ["shield"] = "security_shield",
        ["audio"] = "audio_music",
        ["audio_music"] = "audio_music",
        ["music"] = "audio_music",
        ["docs"] = "docs",
        ["plan"] = "docs",
        ["sheets"] = "docs",
        ["slides"] = "docs",
        ["message"] = "docs",
        ["roblox"] = "roblox",
        ["game"] = "roblox",
        ["system"] = "system",
        ["settings"] = "settings",
        ["tool"] = "settings",
    };

    private static Dictionary<string, Bitmap> LoadResourcesByPrefix(string folder)
    {
        var map = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
        string needle = $".{folder}.";
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            foreach (string resName in asm.GetManifestResourceNames())
            {
                if (!resName.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) continue;
                if (!resName.Contains(needle, StringComparison.OrdinalIgnoreCase)) continue;
                string key = Path.GetFileNameWithoutExtension(resName);
                int lastDot = key.LastIndexOf('.');
                if (lastDot >= 0) key = key[(lastDot + 1)..];
                using var stream = asm.GetManifestResourceStream(resName);
                if (stream != null)
                {
                    using var raw = new Bitmap(stream);
                    map[key] = new Bitmap(raw);
                }
            }
        }
        catch { }
        return map;
    }

    public static string Resolve3DKey(string iconKind)
    {
        if (string.IsNullOrWhiteSpace(iconKind)) return "gemini_star";
        string k = iconKind.Trim().ToLowerInvariant();
        if (Icons3D.ContainsKey(k) || IconStrips3D.ContainsKey(k)) return k;
        if (TaskTo3DAlias.TryGetValue(k, out string mapped) && (Icons3D.ContainsKey(mapped) || IconStrips3D.ContainsKey(mapped)))
            return mapped;
        return k;
    }

    public static bool IsGeminiStarKey(string iconKind)
    {
        string k = (iconKind ?? "").Trim().ToLowerInvariant();
        return k is "" or "gemini" or "gemini_blue" or "gemini_star" or "gemini_purple" or "gemini_red" or "gemini_alt";
    }

    public static void DrawIconWithMorph(
        Graphics g,
        float cx,
        float cy,
        float baseSize,
        float alpha,
        double animSec,
        string activeKey,
        string fromKey,
        float morphProgress,
        bool isHovered,
        bool isSpawning,
        float spawnT,
        float springScale = 1f,
        float springTiltDeg = 0f,
        bool ultraQuality = true)
    {
        if (alpha <= 0.01f) return;

        // Organic floating & breathing
        float breath = 1f + 0.036f * MathF.Sin((float)(animSec * 2.5));
        float floatY = MathF.Sin((float)(animSec * 2.05)) * 2.8f;
        float hoverBoost = isHovered ? 1.13f : 1.0f;

        float spawnScale = 1f;
        float spawnTilt = 0f;
        if (isSpawning)
        {
            float t = Math.Clamp(spawnT, 0f, 1f);
            float overshoot = 1f - MathF.Exp(-6.0f * t) * MathF.Cos(t * 9.5f);
            spawnScale = Math.Max(0.06f, overshoot);
            spawnTilt = (1f - t) * -18f;
        }

        float m = Math.Clamp(morphProgress, 0f, 1f);
        bool morphing = m > 0.001f && m < 0.999f && !string.Equals(fromKey, activeKey, StringComparison.OrdinalIgnoreCase);

        string drawKey = activeKey;
        float flipScaleX = 1f;
        float squashY = 1f;
        float morphTilt = 0f;
        float sweepAlpha = 0f;

        if (morphing)
        {
            // Perspective 3D Y-axis rotation with area-preserving squash/stretch & specular flash
            float angle = m * MathF.PI;
            flipScaleX = Math.Max(0.07f, MathF.Abs(MathF.Cos(angle)));
            squashY = 1f + 0.18f * MathF.Sin(angle);
            drawKey = m < 0.5f ? fromKey : activeKey;
            morphTilt = MathF.Sin(angle) * (m < 0.5f ? 14f : -14f);
            sweepAlpha = MathF.Pow(MathF.Sin(angle), 1.4f) * 0.78f;
        }

        float size = baseSize * breath * hoverBoost * spawnScale * Math.Clamp(springScale, 0.75f, 1.35f);
        var accent = HudLayoutEngine.GetAccentColor(drawKey);
        var secondary = HudLayoutEngine.GetSecondaryAccent(drawKey);

        // Multi-layered chromatic 3D aura behind the sculpted object
        float auraR = size * 0.94f;
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(cx - auraR, cy + floatY - auraR, auraR * 2f, auraR * 2f);
            using var pgb = new PathGradientBrush(path)
            {
                CenterColor = Color.FromArgb((int)(96 * alpha), accent.R, accent.G, accent.B),
                SurroundColors = new[] { Color.FromArgb(0, secondary.R, secondary.G, secondary.B) }
            };
            g.FillEllipse(pgb, cx - auraR, cy + floatY - auraR, auraR * 2f, auraR * 2f);
        }

        // Dynamic 3D ground contact shadow
        float shW = size * 0.58f * flipScaleX;
        float shH = size * 0.13f;
        using (var shBrush = new SolidBrush(Color.FromArgb((int)(72 * alpha), 0, 0, 0)))
        {
            g.FillEllipse(shBrush, cx - shW * 0.5f, cy + size * 0.45f, shW, shH);
        }

        var state = g.Save();
        g.TranslateTransform(cx, cy + floatY);
        float totalTilt = spawnTilt + morphTilt + springTiltDeg + (isHovered ? MathF.Sin((float)(animSec * 4.2)) * 4.5f : 0f);
        if (MathF.Abs(totalTilt) > 0.05f)
            g.RotateTransform(totalTilt);
        g.ScaleTransform(flipScaleX, squashY);

        string resolved3D = Resolve3DKey(drawKey);
        if (IconStrips3D.TryGetValue(resolved3D, out var stripBmp) && stripBmp != null && stripBmp.Height > 0)
        {
            DrawAnimated3DStrip(g, stripBmp, size, animSec, alpha, morphing, isHovered, ultraQuality);
        }
        else if (Icons3D.TryGetValue(resolved3D, out var heroBmp) && heroBmp != null)
        {
            DrawSingle3DBitmap(g, heroBmp, size, alpha);
        }
        else if (IsGeminiStarKey(drawKey))
        {
            float yaw = MathF.Sin((float)(animSec * 1.4)) * 0.28f;
            float pitch = MathF.Cos((float)(animSec * 1.1)) * 0.16f;
            DrawRealTime3DGeminiStar(g, size * 0.49f, yaw, pitch, (float)animSec, alpha, drawKey);
        }
        else
        {
            Bitmap fb = ResolveFallbackBitmap(drawKey, resolved3D);
            if (fb != null) DrawSingle3DBitmap(g, fb, size, alpha);
            else DrawRealTime3DGeminiStar(g, size * 0.46f, 0f, 0f, (float)animSec, alpha, "gemini_star");
        }

        // Specular gleam burst at 3D morph apex
        if (sweepAlpha > 0.02f)
        {
            float sr = size * 0.50f;
            using var sp = new GraphicsPath();
            sp.AddEllipse(-sr, -sr, sr * 2f, sr * 2f);
            using var sgb = new PathGradientBrush(sp)
            {
                CenterColor = Color.FromArgb((int)(200 * sweepAlpha * alpha), 255, 255, 255),
                SurroundColors = new[] { Color.FromArgb(0, accent.R, accent.G, accent.B) }
            };
            g.FillEllipse(sgb, -sr, -sr, sr * 2f, sr * 2f);
        }

        g.Restore(state);
    }

    private static void DrawAnimated3DStrip(
        Graphics g,
        Bitmap strip,
        float size,
        double animSec,
        float alpha,
        bool morphing,
        bool isHovered,
        bool ultraQuality)
    {
        int tile = strip.Height;
        int frameCount = Math.Max(1, strip.Width / Math.Max(1, tile));
        double fps = isHovered ? 13.5 : (morphing ? 16.0 : 9.5);
        double exactFrame = (animSec * fps) % frameCount;
        if (exactFrame < 0) exactFrame += frameCount;

        int f0 = ((int)Math.Floor(exactFrame)) % frameCount;
        int f1 = (f0 + 1) % frameCount;
        float frac = (float)(exactFrame - Math.Floor(exactFrame));

        float half = size * 0.54f;
        var dstRect = Rectangle.Round(new RectangleF(-half, -half, half * 2f, half * 2f));
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;

        if (!ultraQuality || frameCount == 1 || frac < 0.04f)
        {
            var cm = new ColorMatrix { Matrix33 = Math.Clamp(alpha, 0f, 1f) };
            using var ia = new ImageAttributes();
            ia.SetColorMatrix(cm);
            g.DrawImage(strip, dstRect, f0 * tile, 0, tile, tile, GraphicsUnit.Pixel, ia);
            return;
        }

        // Smooth fractional frame cross-interpolation for 60 FPS liquid 3D motion
        var cm0 = new ColorMatrix { Matrix33 = Math.Clamp(alpha * (1f - frac * 0.42f), 0f, 1f) };
        using (var ia0 = new ImageAttributes())
        {
            ia0.SetColorMatrix(cm0);
            g.DrawImage(strip, dstRect, f0 * tile, 0, tile, tile, GraphicsUnit.Pixel, ia0);
        }
        var cm1 = new ColorMatrix { Matrix33 = Math.Clamp(alpha * frac, 0f, 1f) };
        using (var ia1 = new ImageAttributes())
        {
            ia1.SetColorMatrix(cm1);
            g.DrawImage(strip, dstRect, f1 * tile, 0, tile, tile, GraphicsUnit.Pixel, ia1);
        }
    }

    private static void DrawSingle3DBitmap(Graphics g, Bitmap bmp, float size, float alpha)
    {
        float half = size * 0.54f;
        var dstRect = Rectangle.Round(new RectangleF(-half, -half, half * 2f, half * 2f));
        var cm = new ColorMatrix { Matrix33 = Math.Clamp(alpha, 0f, 1f) };
        using var ia = new ImageAttributes();
        ia.SetColorMatrix(cm);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.DrawImage(bmp, dstRect, 0, 0, bmp.Width, bmp.Height, GraphicsUnit.Pixel, ia);
    }

    private static Bitmap ResolveFallbackBitmap(string iconKey, string k3d)
    {
        if (Icons2DFallback.TryGetValue(iconKey, out var b2d)) return b2d;
        if (Icons2DFallback.TryGetValue(k3d, out var b2dAlias)) return b2dAlias;
        return null;
    }

    public static void DrawRealTime3DGeminiStar(
        Graphics g,
        float radius,
        float yawRad,
        float pitchRad,
        float animSec,
        float alpha,
        string variantKey = "gemini_star")
    {
        const int Samples = 32;
        float depth = radius * 0.34f;
        float cosY = MathF.Cos(yawRad);
        float sinY = MathF.Sin(yawRad);
        float cosP = MathF.Cos(pitchRad);
        float sinP = MathF.Sin(pitchRad);

        (float X, float Y, float Z) Proj(float x, float y, float z)
        {
            float x1 = x * cosY + z * sinY;
            float z1 = -x * sinY + z * cosY;
            float y2 = y * cosP - z1 * sinP;
            float z2 = y * sinP + z1 * cosP;
            float persp = 1f / (1f - z2 / (radius * 5.2f));
            return (x1 * persp, y2 * persp, z2);
        }

        var rim = new PointF[Samples];
        for (int i = 0; i < Samples; i++)
        {
            float a = i * (MathF.Tau / Samples);
            float ca = MathF.Cos(a);
            float sa = MathF.Sin(a);
            float r = radius * (0.28f + 0.72f * MathF.Pow(Math.Max(MathF.Abs(ca), MathF.Abs(sa)), 3.2f));
            float rAlt = radius * (0.30f + 0.68f * (MathF.Pow(MathF.Abs(ca), 1.9f) + MathF.Pow(MathF.Abs(sa), 1.9f)) * 0.58f);
            float rf = r * 0.45f + rAlt * 0.55f;
            var p = Proj(ca * rf, sa * rf, 0f);
            rim[i] = new PointF(p.X, p.Y);
        }

        var apexF = Proj(0f, 0f, depth);
        var apexB = Proj(0f, 0f, -depth);
        bool frontFacing = apexF.Z >= apexB.Z;
        var visibleApex = frontFacing ? apexF : apexB;

        Color cBlue = Color.FromArgb((int)(255 * alpha), 66, 133, 244);
        Color cCyan = Color.FromArgb((int)(255 * alpha), 36, 193, 224);
        Color cViolet = Color.FromArgb((int)(255 * alpha), 155, 114, 203);
        Color cPink = Color.FromArgb((int)(255 * alpha), 217, 101, 112);

        float phase = 0.5f + 0.5f * MathF.Sin(animSec * 1.4f);
        var backCenter = new PointF(frontFacing ? apexB.X : apexF.X, frontFacing ? apexB.Y : apexF.Y);
        for (int i = 0; i < Samples; i++)
        {
            int j = (i + 1) % Samples;
            float nx = (rim[i].X + rim[j].X) * 0.5f / Math.Max(1f, radius);
            float ny = (rim[i].Y + rim[j].Y) * 0.5f / Math.Max(1f, radius);
            float shade = Math.Clamp(0.42f - nx * 0.25f - ny * 0.28f + phase * 0.14f, 0.15f, 0.92f);
            Color baseC = BlendColor(cViolet, cBlue, shade);
            using var br = new SolidBrush(Color.FromArgb((int)(235 * alpha), (int)(baseC.R * 0.62f), (int)(baseC.G * 0.62f), (int)(baseC.B * 0.72f)));
            g.FillPolygon(br, new[] { rim[i], rim[j], backCenter });
        }

        for (int i = 0; i < Samples; i++)
        {
            int j = (i + 1) % Samples;
            float ang = i * (MathF.Tau / Samples);
            float g1 = 0.5f + 0.5f * MathF.Cos(ang - animSec * 1.2f);
            float g2 = 0.5f + 0.5f * MathF.Sin(ang + animSec * 0.9f);
            Color col = BlendColor(BlendColor(cBlue, cCyan, g1), BlendColor(cViolet, cPink, g2), 0.45f);
            float fx = (rim[i].X + rim[j].X) * 0.5f / Math.Max(1f, radius);
            float fy = (rim[i].Y + rim[j].Y) * 0.5f / Math.Max(1f, radius);
            float lit = Math.Clamp(0.72f - fx * 0.24f - fy * 0.30f, 0.42f, 1.0f);
            float spec = MathF.Pow(Math.Clamp(0.65f - fx * 0.55f - fy * 0.65f, 0f, 1f), 6f) * 0.65f;
            int r = Math.Clamp((int)(col.R * lit + 255 * spec), 0, 255);
            int gr = Math.Clamp((int)(col.G * lit + 255 * spec), 0, 255);
            int b = Math.Clamp((int)(col.B * lit + 255 * spec), 0, 255);
            using var fbr = new SolidBrush(Color.FromArgb((int)(250 * alpha), r, gr, b));
            g.FillPolygon(fbr, new[] { rim[i], rim[j], new PointF(visibleApex.X, visibleApex.Y) });
        }

        using var rimPen = new Pen(Color.FromArgb((int)(140 * alpha), 255, 255, 255), 1.0f);
        g.DrawPolygon(rimPen, rim);
    }

    private static Color BlendColor(Color a, Color b, float t)
    {
        t = Math.Clamp(t, 0f, 1f);
        return Color.FromArgb(
            (int)(a.A + (b.A - a.A) * t),
            (int)(a.R + (b.R - a.R) * t),
            (int)(a.G + (b.G - a.G) * t),
            (int)(a.B + (b.B - a.B) * t));
    }
}
