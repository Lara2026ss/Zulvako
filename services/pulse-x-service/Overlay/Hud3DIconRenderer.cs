using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;

namespace ZalvryxPulseX.Overlay;

/// <summary>
/// Renders the genuine real-time 3D Google Gemini Star (beveled concave 4-point geometry,
/// live Yaw/Pitch rotation, Google 4-color gradient & specular highlight) and composites
/// the 15 Blender 5.3.1 3D RGBA icons (Assets/icons3d/*.png) with fluid 3D flip morphing
/// and clean fallback to legacy Assets/icons/*.png.
/// </summary>
internal sealed class Hud3DIconRenderer
{
    private static readonly Dictionary<string, Bitmap> Icons3D = LoadResourcesByPrefix("icons3d");
    private static readonly Dictionary<string, Bitmap> Icons2DFallback = LoadResourcesByPrefix("icons");

    public static int Loaded3DIconCount => Icons3D.Count;

    private static readonly Dictionary<string, string> TaskTo3DAlias = new(StringComparer.OrdinalIgnoreCase)
    {
        ["gemini"] = "gemini_star",
        ["gemini_blue"] = "gemini_star",
        ["gemini_purple"] = "gemini_star",
        ["gemini_red"] = "gemini_star",
        ["antigravity"] = "antigravity",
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
        ["roblox"] = "roblox",
        ["game"] = "roblox",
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
        if (Icons3D.ContainsKey(k)) return k;
        if (TaskTo3DAlias.TryGetValue(k, out string mapped) && Icons3D.ContainsKey(mapped))
            return mapped;
        return k;
    }

    public static bool IsGeminiStarKey(string iconKind)
    {
        string k = (iconKind ?? "").Trim().ToLowerInvariant();
        return k is "" or "gemini" or "gemini_blue" or "gemini_star" or "gemini_purple" or "gemini_red";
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
        float spawnT)
    {
        if (alpha <= 0.01f) return;

        // Subtle living hover / breathing
        float breath = 1f + 0.032f * MathF.Sin((float)(animSec * 2.6));
        float floatY = MathF.Sin((float)(animSec * 1.9)) * 2.4f;
        float hoverBoost = isHovered ? 1.12f : 1.0f;

        // Elastic spring spawn entrance
        float spawnScale = 1f;
        float spawnYaw = 0f;
        if (isSpawning)
        {
            float t = Math.Clamp(spawnT, 0f, 1f);
            float overshoot = 1f - MathF.Exp(-6.2f * t) * MathF.Cos(t * 9.8f);
            spawnScale = Math.Max(0.05f, overshoot);
            spawnYaw = (1f - t) * 1.45f;
        }

        // Morph transition (0 -> 1): 3D Y-axis flip + squash/stretch + specular sweep
        float m = Math.Clamp(morphProgress, 0f, 1f);
        bool morphing = m > 0.001f && m < 0.999f && !string.Equals(fromKey, activeKey, StringComparison.OrdinalIgnoreCase);

        string drawKey = activeKey;
        float flipScaleX = 1f;
        float squashY = 1f;
        float yaw = spawnYaw + MathF.Sin((float)(animSec * 1.35)) * (isHovered ? 0.34f : 0.16f);
        float pitch = MathF.Cos((float)(animSec * 1.1)) * (isHovered ? 0.22f : 0.10f);
        float sweepAlpha = 0f;

        if (morphing)
        {
            // Cosine flip around Y axis: switches sprite at edge-on (m = 0.5)
            float angle = m * MathF.PI;
            flipScaleX = Math.Max(0.06f, MathF.Abs(MathF.Cos(angle)));
            squashY = 1f + 0.16f * MathF.Sin(angle);
            drawKey = m < 0.5f ? fromKey : activeKey;
            yaw += (m < 0.5f ? m : (m - 1f)) * 1.8f;
            sweepAlpha = MathF.Sin(angle) * 0.72f;
        }

        float size = baseSize * breath * hoverBoost * spawnScale;
        var accent = HudLayoutEngine.GetAccentColor(drawKey);
        var secondary = HudLayoutEngine.GetSecondaryAccent(drawKey);

        // Soft 3D ambient aura glow behind the icon
        float auraR = size * 0.88f;
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(cx - auraR, cy + floatY - auraR, auraR * 2f, auraR * 2f);
            using var pgb = new PathGradientBrush(path)
            {
                CenterColor = Color.FromArgb((int)(88 * alpha), accent.R, accent.G, accent.B),
                SurroundColors = new[] { Color.FromArgb(0, secondary.R, secondary.G, secondary.B) }
            };
            g.FillEllipse(pgb, cx - auraR, cy + floatY - auraR, auraR * 2f, auraR * 2f);
        }

        // Ground contact shadow inside HUD space
        float shW = size * 0.56f * flipScaleX;
        float shH = size * 0.12f;
        using (var shBrush = new SolidBrush(Color.FromArgb((int)(65 * alpha), 0, 0, 0)))
        {
            g.FillEllipse(shBrush, cx - shW * 0.5f, cy + size * 0.44f, shW, shH);
        }

        var state = g.Save();
        g.TranslateTransform(cx, cy + floatY);
        g.ScaleTransform(flipScaleX, squashY);

        if (IsGeminiStarKey(drawKey))
        {
            DrawRealTime3DGeminiStar(g, size * 0.49f, yaw, pitch, (float)animSec, alpha, drawKey);
        }
        else
        {
            Bitmap bmp = ResolveBitmap(drawKey);
            if (bmp != null)
            {
                float half = size * 0.52f;
                var rect = new RectangleF(-half, -half, half * 2f, half * 2f);
                var cm = new ColorMatrix { Matrix33 = Math.Clamp(alpha, 0f, 1f) };
                using var ia = new ImageAttributes();
                ia.SetColorMatrix(cm);
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.DrawImage(bmp, Rectangle.Round(rect), 0, 0, bmp.Width, bmp.Height, GraphicsUnit.Pixel, ia);
            }
            else
            {
                DrawRealTime3DGeminiStar(g, size * 0.46f, yaw, pitch, (float)animSec, alpha, "gemini_star");
            }
        }

        // Specular flash sweep at morph peak
        if (sweepAlpha > 0.02f)
        {
            float sr = size * 0.48f;
            using var sp = new GraphicsPath();
            sp.AddEllipse(-sr, -sr, sr * 2f, sr * 2f);
            using var sgb = new PathGradientBrush(sp)
            {
                CenterColor = Color.FromArgb((int)(185 * sweepAlpha * alpha), 255, 255, 255),
                SurroundColors = new[] { Color.FromArgb(0, accent.R, accent.G, accent.B) }
            };
            g.FillEllipse(sgb, -sr, -sr, sr * 2f, sr * 2f);
        }

        g.Restore(state);
    }

    private static Bitmap ResolveBitmap(string iconKey)
    {
        string k3d = Resolve3DKey(iconKey);
        if (Icons3D.TryGetValue(k3d, out var b3d)) return b3d;
        if (Icons2DFallback.TryGetValue(iconKey, out var b2d)) return b2d;
        if (Icons2DFallback.TryGetValue(k3d, out var b2dAlias)) return b2dAlias;
        return null;
    }

    /// <summary>
    /// Draws a genuine 3D concave 4-point Google Gemini star with front/back apex vertices,
    /// beveled rim depth facets, live Y/X rotation, Google 4-color gradient & specular gleam.
    /// </summary>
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

        // Project 3D point -> 2D with mild perspective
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
        var rimZ = new float[Samples];
        for (int i = 0; i < Samples; i++)
        {
            float a = i * (MathF.Tau / Samples);
            float ca = MathF.Cos(a);
            float sa = MathF.Sin(a);
            float r = radius * (0.28f + 0.72f * MathF.Pow(Math.Max(MathF.Abs(ca), MathF.Abs(sa)), 3.2f));
            // Smooth concave diamond blend matching official Gemini star silhouette
            float rAlt = radius * (0.30f + 0.68f * (MathF.Pow(MathF.Abs(ca), 1.9f) + MathF.Pow(MathF.Abs(sa), 1.9f)) * 0.58f);
            float rf = r * 0.45f + rAlt * 0.55f;
            var p = Proj(ca * rf, sa * rf, 0f);
            rim[i] = new PointF(p.X, p.Y);
            rimZ[i] = p.Z;
        }

        var apexF = Proj(0f, 0f, depth);
        var apexB = Proj(0f, 0f, -depth);
        bool frontFacing = apexF.Z >= apexB.Z;
        var visibleApex = frontFacing ? apexF : apexB;

        // Official Google Gemini 4-color palette (Blue / Cyan / Violet / Coral-Pink)
        Color cBlue = Color.FromArgb((int)(255 * alpha), 66, 133, 244);   // #4285F4
        Color cCyan = Color.FromArgb((int)(255 * alpha), 36, 193, 224);   // #24C1E0
        Color cViolet = Color.FromArgb((int)(255 * alpha), 155, 114, 203);// #9B72CB
        Color cPink = Color.FromArgb((int)(255 * alpha), 217, 101, 112);  // #D96570

        if (variantKey.Contains("red", StringComparison.OrdinalIgnoreCase))
        {
            cBlue = Color.FromArgb((int)(255 * alpha), 234, 67, 53);
            cCyan = Color.FromArgb((int)(255 * alpha), 251, 146, 60);
        }
        else if (variantKey.Contains("purple", StringComparison.OrdinalIgnoreCase))
        {
            cBlue = Color.FromArgb((int)(255 * alpha), 147, 51, 234);
            cCyan = Color.FromArgb((int)(255 * alpha), 192, 132, 252);
        }

        // Subtle color rotation over time
        float phase = 0.5f + 0.5f * MathF.Sin(animSec * 1.4f);

        // Draw beveled rim thickness first (gives true 3D volume when turning)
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

        // Draw visible front star facets with smooth gradient shading
        for (int i = 0; i < Samples; i++)
        {
            int j = (i + 1) % Samples;
            float ang = i * (MathF.Tau / Samples);
            float g1 = 0.5f + 0.5f * MathF.Cos(ang - animSec * 1.2f);
            float g2 = 0.5f + 0.5f * MathF.Sin(ang + animSec * 0.9f);
            Color col = BlendColor(BlendColor(cBlue, cCyan, g1), BlendColor(cViolet, cPink, g2), 0.45f);

            // Pseudo-Lambert + Blinn-Phong specular highlight from top-left key light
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

        // Crisp translucent outer rim highlight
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
