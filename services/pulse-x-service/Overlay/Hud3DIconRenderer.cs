using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;

namespace ZalvryxPulseX.Overlay;

/// <summary>
/// Renders the v10.0.0 Gemini Agent-faithful HUD icon engine:
/// - Exact cubic-Bezier 4-point official Google Gemini star with animated 4-color liquid gradient,
///   inner luminous bevel, curved specular highlight, and soft ambient shadow.
/// - Ultra-crisp 3D-shaded vector task icons (terminal, code, browser, files, video, blender_3d,
///   vision_camera, search, security_shield, audio_music, docs, roblox, settings, system, antigravity)
///   with coherent studio lighting, rounded 3D glass depth, and task-adaptive chromatic aura.
/// - Smooth area-preserving squash-and-stretch morphs with specular sweep between Gemini <-> Task.
/// - Retains Assets/icons3d/ manifest resource loading for backwards compatibility.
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
        ["gemini_purple"] = "gemini_purple",
        ["gemini_red"] = "gemini_red",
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
        if (TaskTo3DAlias.TryGetValue(k, out string mapped)) return mapped;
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

        g.SmoothingMode = SmoothingMode.HighQuality;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.CompositingQuality = CompositingQuality.HighQuality;

        // Gentle Gemini Agent organic breath & micro-float
        float breath = 1f + 0.032f * MathF.Sin((float)(animSec * 2.4));
        float floatY = MathF.Sin((float)(animSec * 1.95)) * 2.4f;
        float hoverBoost = isHovered ? 1.11f : 1.0f;

        float spawnScale = 1f;
        float spawnTilt = 0f;
        if (isSpawning)
        {
            float t = Math.Clamp(spawnT, 0f, 1f);
            float overshoot = 1f - MathF.Exp(-6.2f * t) * MathF.Cos(t * 9.2f);
            spawnScale = Math.Max(0.06f, overshoot);
            spawnTilt = (1f - t) * -16f;
        }

        float m = Math.Clamp(morphProgress, 0f, 1f);
        bool morphing = m > 0.001f && m < 0.999f && !string.Equals(fromKey, activeKey, StringComparison.OrdinalIgnoreCase);

        string drawKey = activeKey;
        float scaleX = 1f;
        float scaleY = 1f;
        float morphTilt = 0f;
        float sweepAlpha = 0f;

        if (morphing)
        {
            // Area-preserving squash-and-stretch + clean luminous sweep
            float angle = m * MathF.PI;
            float squeeze = MathF.Sin(angle);
            scaleX = Math.Max(0.14f, MathF.Abs(MathF.Cos(angle)));
            scaleY = 1f + 0.20f * squeeze;
            drawKey = m < 0.5f ? fromKey : activeKey;
            morphTilt = squeeze * (m < 0.5f ? 11f : -11f);
            sweepAlpha = MathF.Pow(squeeze, 1.35f) * 0.85f;
        }

        float size = baseSize * breath * hoverBoost * spawnScale * Math.Clamp(springScale, 0.78f, 1.32f);
        string resolved = Resolve3DKey(drawKey);
        var accent = HudLayoutEngine.GetAccentColor(resolved);
        var secondary = HudLayoutEngine.GetSecondaryAccent(resolved);

        // Soft ambient chromatic aura behind icon
        float auraR = size * 0.86f;
        using (var auraPath = new GraphicsPath())
        {
            auraPath.AddEllipse(cx - auraR, cy + floatY - auraR, auraR * 2f, auraR * 2f);
            using var pgb = new PathGradientBrush(auraPath)
            {
                CenterColor = Color.FromArgb((int)(88 * alpha), accent.R, accent.G, accent.B),
                SurroundColors = new[] { Color.FromArgb(0, secondary.R, secondary.G, secondary.B) }
            };
            g.FillEllipse(pgb, cx - auraR, cy + floatY - auraR, auraR * 2f, auraR * 2f);
        }

        // Soft grounded contact shadow
        float shW = size * 0.52f * scaleX;
        float shH = size * 0.11f;
        using (var shBrush = new SolidBrush(Color.FromArgb((int)(64 * alpha), 0, 0, 0)))
        {
            g.FillEllipse(shBrush, cx - shW * 0.5f, cy + size * 0.44f, shW, shH);
        }

        var state = g.Save();
        g.TranslateTransform(cx, cy + floatY);
        float totalTilt = spawnTilt + morphTilt + springTiltDeg + (isHovered ? MathF.Sin((float)(animSec * 3.8)) * 3.5f : 0f);
        if (MathF.Abs(totalTilt) > 0.05f)
            g.RotateTransform(totalTilt);
        g.ScaleTransform(scaleX, scaleY);

        if (IsGeminiStarKey(drawKey) || IsGeminiStarKey(resolved))
        {
            DrawOfficialGeminiBezierStar(g, size * 0.48f, (float)animSec, alpha, drawKey);
        }
        else
        {
            DrawCrispTaskIcon3D(g, resolved, size * 0.48f, (float)animSec, alpha, accent, secondary, ultraQuality);
        }

        // Luminous sweep burst at morph apex
        if (sweepAlpha > 0.02f)
        {
            float sr = size * 0.48f;
            using var sp = new GraphicsPath();
            sp.AddEllipse(-sr, -sr, sr * 2f, sr * 2f);
            using var sgb = new PathGradientBrush(sp)
            {
                CenterColor = Color.FromArgb((int)(210 * sweepAlpha * alpha), 255, 255, 255),
                SurroundColors = new[] { Color.FromArgb(0, accent.R, accent.G, accent.B) }
            };
            g.FillEllipse(sgb, -sr, -sr, sr * 2f, sr * 2f);
        }

        g.Restore(state);
    }

    /// <summary>
    /// Builds the mathematically exact 4-point cubic-Bezier path of the official Google Gemini sparkle.
    /// </summary>
    public static GraphicsPath CreateOfficialGeminiStarPath(float r)
    {
        var path = new GraphicsPath();
        // Exact concave cubic-Bezier control point factor (matches Google Gemini sparkle geometry)
        float c = r * 0.105f;
        // Top -> Right -> Bottom -> Left -> Top
        path.AddBezier(0f, -r,   c, -c,   c, -c,   r, 0f);
        path.AddBezier(r, 0f,    c,  c,   c,  c,   0f, r);
        path.AddBezier(0f, r,   -c,  c,  -c,  c,  -r, 0f);
        path.AddBezier(-r, 0f,  -c, -c,  -c, -c,   0f, -r);
        path.CloseFigure();
        return path;
    }

    /// <summary>
    /// Official Google Gemini 4-point star with animated 4-color liquid gradient,
    /// inner luminous bevel, and curved top-left specular highlight.
    /// </summary>
    public static void DrawOfficialGeminiBezierStar(
        Graphics g,
        float r,
        float animSec,
        float alpha,
        string variantKey = "gemini_star")
    {
        float a = Math.Clamp(alpha, 0f, 1f);
        string v = (variantKey ?? "gemini_star").Trim().ToLowerInvariant();
        bool isPurple = v == "gemini_purple";
        bool isRed = v == "gemini_red";

        // Soft outer volumetric glow matching the exact star silhouette
        using (var glowPath = CreateOfficialGeminiStarPath(r * 1.07f))
        using (var glowBr = new PathGradientBrush(glowPath))
        {
            Color glowCenter = isRed
                ? Color.FromArgb((int)(110 * a), 239, 68, 68)
                : isPurple
                ? Color.FromArgb((int)(110 * a), 168, 85, 247)
                : Color.FromArgb((int)(115 * a), 66, 133, 244);
            glowBr.CenterColor = glowCenter;
            glowBr.SurroundColors = new[] { Color.FromArgb(0, glowCenter.R, glowCenter.G, glowCenter.B) };
            g.FillPath(glowBr, glowPath);
        }

        using var starPath = CreateOfficialGeminiStarPath(r);

        // Animated 4-color liquid Google gradient rotating smoothly across the star
        float gradAngle = (animSec * 38f) % 360f;
        var rect = new RectangleF(-r, -r, r * 2f, r * 2f);
        using (var lgb = new LinearGradientBrush(rect, Color.Transparent, Color.Transparent, gradAngle))
        {
            var cb = new ColorBlend();
            if (isRed)
            {
                cb.Positions = new[] { 0f, 0.35f, 0.7f, 1f };
                cb.Colors = new[]
                {
                    Color.FromArgb((int)(255 * a), 248, 113, 113),
                    Color.FromArgb((int)(255 * a), 239, 68, 68),
                    Color.FromArgb((int)(255 * a), 217, 70, 112),
                    Color.FromArgb((int)(255 * a), 251, 146, 60),
                };
            }
            else if (isPurple)
            {
                cb.Positions = new[] { 0f, 0.35f, 0.7f, 1f };
                cb.Colors = new[]
                {
                    Color.FromArgb((int)(255 * a), 129, 140, 248),
                    Color.FromArgb((int)(255 * a), 155, 114, 203),
                    Color.FromArgb((int)(255 * a), 192, 132, 252),
                    Color.FromArgb((int)(255 * a), 217, 101, 112),
                };
            }
            else
            {
                // Official Google Gemini 4-color liquid spectrum
                cb.Positions = new[] { 0f, 0.34f, 0.68f, 1f };
                cb.Colors = new[]
                {
                    Color.FromArgb((int)(255 * a), 66, 133, 244),   // Google Blue #4285F4
                    Color.FromArgb((int)(255 * a), 36, 193, 224),   // Liquid Cyan #24C1E0
                    Color.FromArgb((int)(255 * a), 155, 114, 203),  // Gemini Violet #9B72CB
                    Color.FromArgb((int)(255 * a), 217, 101, 112),  // Warm Coral #D96570
                };
            }
            lgb.InterpolationColors = cb;
            g.FillPath(lgb, starPath);
        }

        // Inner luminous depth core (3D pillow/gem volume)
        using (var corePath = CreateOfficialGeminiStarPath(r * 0.78f))
        using (var pgb = new PathGradientBrush(corePath))
        {
            pgb.CenterPoint = new PointF(-r * 0.14f, -r * 0.16f);
            pgb.CenterColor = Color.FromArgb((int)(145 * a), 255, 255, 255);
            pgb.SurroundColors = new[] { Color.FromArgb(0, 255, 255, 255) };
            g.FillPath(pgb, corePath);
        }

        // Subtle curved specular highlight on upper-left facet
        var prevClip = g.Clip;
        g.SetClip(starPath, CombineMode.Intersect);
        using (var specBr = new LinearGradientBrush(
            new RectangleF(-r, -r, r * 1.4f, r * 1.2f),
            Color.FromArgb((int)(165 * a), 255, 255, 255),
            Color.FromArgb(0, 255, 255, 255),
            LinearGradientMode.ForwardDiagonal))
        {
            g.FillEllipse(specBr, -r * 0.62f, -r * 0.84f, r * 0.96f, r * 0.64f);
        }
        g.Clip = prevClip;

        // Crisp translucent rim edge
        using var rimPen = new Pen(Color.FromArgb((int)(155 * a), 255, 255, 255), 1.15f);
        g.DrawPath(rimPen, starPath);
    }

    /// <summary>
    /// Ultra-crisp 3D-shaded vector task icons inside a sculpted dark-glass squircle badge
    /// with studio top-light bevel, domain chromatic rim, and precision vector glyphs.
    /// </summary>
    private static void DrawCrispTaskIcon3D(
        Graphics g,
        string key,
        float r,
        float animSec,
        float alpha,
        Color accent,
        Color secondary,
        bool ultraQuality)
    {
        float a = Math.Clamp(alpha, 0f, 1f);
        float box = r * 1.88f;
        float half = box * 0.5f;
        float rad = box * 0.28f;

        // 3D base rim thickness (subtle bottom extrusion)
        using (var basePath = HudLayoutEngine.RoundedRect(-half, -half + 2.4f, box, box, rad))
        using (var baseBr = new SolidBrush(Color.FromArgb((int)(195 * a),
            (int)(accent.R * 0.28f), (int)(accent.G * 0.28f), (int)(accent.B * 0.34f))))
        {
            g.FillPath(baseBr, basePath);
        }

        // Main sculpted squircle body
        using var cardPath = HudLayoutEngine.RoundedRect(-half, -half, box, box, rad);
        using (var bodyBr = new LinearGradientBrush(
            new RectangleF(-half, -half, box, box),
            Color.FromArgb((int)(246 * a), 26, 32, 46),
            Color.FromArgb((int)(250 * a), 11, 14, 22),
            LinearGradientMode.ForwardDiagonal))
        {
            g.FillPath(bodyBr, cardPath);
        }

        // Top glass specular sheen
        if (ultraQuality)
        {
            var prevClip = g.Clip;
            g.SetClip(cardPath, CombineMode.Intersect);
            using (var sheen = new LinearGradientBrush(
                new RectangleF(-half, -half, box, half * 1.1f),
                Color.FromArgb((int)(72 * a), 255, 255, 255),
                Color.FromArgb(0, 255, 255, 255),
                LinearGradientMode.Vertical))
            {
                g.FillEllipse(sheen, -half * 0.9f, -half * 1.15f, box * 0.92f, box * 0.65f);
            }
            g.Clip = prevClip;
        }

        // Domain chromatic glowing border
        float angle = (animSec * 30f) % 360f;
        using (var rimBr = new LinearGradientBrush(
            new RectangleF(-half, -half, box, box),
            Color.FromArgb((int)(235 * a), accent.R, accent.G, accent.B),
            Color.FromArgb((int)(185 * a), secondary.R, secondary.G, secondary.B),
            angle))
        using (var rimPen = new Pen(rimBr, 1.55f))
        {
            g.DrawPath(rimPen, cardPath);
        }

        // Render precision vector glyph for each domain
        float s = r * 0.56f;
        using var glyphPen = new Pen(Color.FromArgb((int)(248 * a), 245, 248, 255), Math.Max(1.8f, s * 0.16f))
        {
            StartCap = LineCap.Round,
            EndCap = LineCap.Round,
            LineJoin = LineJoin.Round
        };
        using var accentBrush = new SolidBrush(Color.FromArgb((int)(245 * a), accent.R, accent.G, accent.B));
        using var lightBrush = new SolidBrush(Color.FromArgb((int)(245 * a), 244, 247, 255));

        switch (key)
        {
            case "terminal":
                g.DrawLines(glyphPen, new[] { new PointF(-s * 0.72f, -s * 0.44f), new PointF(-s * 0.12f, 0f), new PointF(-s * 0.72f, s * 0.44f) });
                using (var curPen = new Pen(Color.FromArgb((int)(245 * a), accent.R, accent.G, accent.B), Math.Max(2.0f, s * 0.18f)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                    g.DrawLine(curPen, s * 0.08f, s * 0.42f, s * 0.78f, s * 0.42f);
                break;

            case "code":
                g.DrawLines(glyphPen, new[] { new PointF(-s * 0.36f, -s * 0.48f), new PointF(-s * 0.82f, 0f), new PointF(-s * 0.36f, s * 0.48f) });
                g.DrawLines(glyphPen, new[] { new PointF(s * 0.36f, -s * 0.48f), new PointF(s * 0.82f, 0f), new PointF(s * 0.36f, s * 0.48f) });
                using (var slPen = new Pen(Color.FromArgb((int)(245 * a), accent.R, accent.G, accent.B), Math.Max(1.8f, s * 0.15f)) { StartCap = LineCap.Round, EndCap = LineCap.Round })
                    g.DrawLine(slPen, s * 0.14f, -s * 0.56f, -s * 0.14f, s * 0.56f);
                break;

            case "browser":
                g.DrawEllipse(glyphPen, -s * 0.78f, -s * 0.78f, s * 1.56f, s * 1.56f);
                g.DrawEllipse(glyphPen, -s * 0.36f, -s * 0.78f, s * 0.72f, s * 1.56f);
                g.DrawLine(glyphPen, -s * 0.76f, 0f, s * 0.76f, 0f);
                break;

            case "files":
                using (var fp = new GraphicsPath())
                {
                    fp.AddLines(new[]
                    {
                        new PointF(-s * 0.78f, -s * 0.54f),
                        new PointF(-s * 0.18f, -s * 0.54f),
                        new PointF(0f, -s * 0.28f),
                        new PointF(s * 0.78f, -s * 0.28f),
                        new PointF(s * 0.78f, s * 0.58f),
                        new PointF(-s * 0.78f, s * 0.58f),
                    });
                    fp.CloseFigure();
                    g.FillPath(accentBrush, fp);
                    g.DrawPath(glyphPen, fp);
                }
                break;

            case "video":
                var tri = new[] { new PointF(-s * 0.42f, -s * 0.56f), new PointF(s * 0.64f, 0f), new PointF(-s * 0.42f, s * 0.56f) };
                g.FillPolygon(accentBrush, tri);
                g.DrawPolygon(glyphPen, tri);
                break;

            case "blender_3d":
                // Isometric 3D cube with 3 shaded faces
                var top = new[] { new PointF(0, -s * 0.82f), new PointF(s * 0.72f, -s * 0.40f), new PointF(0, 0), new PointF(-s * 0.72f, -s * 0.40f) };
                var left = new[] { new PointF(-s * 0.72f, -s * 0.40f), new PointF(0, 0), new PointF(0, s * 0.82f), new PointF(-s * 0.72f, s * 0.40f) };
                var right = new[] { new PointF(0, 0), new PointF(s * 0.72f, -s * 0.40f), new PointF(s * 0.72f, s * 0.40f), new PointF(0, s * 0.82f) };
                using (var brTop = new SolidBrush(Color.FromArgb((int)(245 * a), 251, 146, 60))) g.FillPolygon(brTop, top);
                using (var brLeft = new SolidBrush(Color.FromArgb((int)(245 * a), 56, 189, 248))) g.FillPolygon(brLeft, left);
                using (var brRight = new SolidBrush(Color.FromArgb((int)(245 * a), 234, 88, 12))) g.FillPolygon(brRight, right);
                using (var edgePen = new Pen(Color.FromArgb((int)(185 * a), 255, 255, 255), 1.1f))
                {
                    g.DrawPolygon(edgePen, top);
                    g.DrawPolygon(edgePen, left);
                    g.DrawPolygon(edgePen, right);
                }
                break;

            case "vision_camera":
                g.DrawEllipse(glyphPen, -s * 0.78f, -s * 0.78f, s * 1.56f, s * 1.56f);
                g.FillEllipse(accentBrush, -s * 0.38f, -s * 0.38f, s * 0.76f, s * 0.76f);
                g.FillEllipse(lightBrush, -s * 0.18f, -s * 0.24f, s * 0.22f, s * 0.22f);
                break;

            case "search":
                g.DrawEllipse(glyphPen, -s * 0.72f, -s * 0.72f, s * 1.10f, s * 1.10f);
                g.DrawLine(glyphPen, s * 0.24f, s * 0.24f, s * 0.76f, s * 0.76f);
                break;

            case "security_shield":
                var shPts = new[]
                {
                    new PointF(0, -s * 0.82f),
                    new PointF(s * 0.70f, -s * 0.48f),
                    new PointF(s * 0.56f, s * 0.32f),
                    new PointF(0, s * 0.84f),
                    new PointF(-s * 0.56f, s * 0.32f),
                    new PointF(-s * 0.70f, -s * 0.48f),
                };
                g.FillPolygon(accentBrush, shPts);
                g.DrawPolygon(glyphPen, shPts);
                break;

            case "audio_music":
                for (int i = -2; i <= 2; i++)
                {
                    float hBar = s * (0.34f + 0.42f * MathF.Abs(MathF.Sin(animSec * 4.5f + i * 0.85f)));
                    g.DrawLine(glyphPen, i * s * 0.34f, -hBar, i * s * 0.34f, hBar);
                }
                break;

            case "docs":
                using (var dp = HudLayoutEngine.RoundedRect(-s * 0.62f, -s * 0.78f, s * 1.24f, s * 1.56f, s * 0.20f))
                    g.DrawPath(glyphPen, dp);
                g.DrawLine(glyphPen, -s * 0.32f, -s * 0.28f, s * 0.32f, -s * 0.28f);
                g.DrawLine(glyphPen, -s * 0.32f, s * 0.08f, s * 0.32f, s * 0.08f);
                g.DrawLine(glyphPen, -s * 0.32f, s * 0.44f, s * 0.10f, s * 0.44f);
                break;

            case "roblox":
                var stR = g.Save();
                g.RotateTransform(-16f);
                g.FillRectangle(accentBrush, -s * 0.66f, -s * 0.66f, s * 1.32f, s * 1.32f);
                g.DrawRectangle(glyphPen, -s * 0.66f, -s * 0.66f, s * 1.32f, s * 1.32f);
                using (var hole = new SolidBrush(Color.FromArgb((int)(250 * a), 14, 18, 28)))
                    g.FillRectangle(hole, -s * 0.22f, -s * 0.22f, s * 0.44f, s * 0.44f);
                g.Restore(stR);
                break;

            case "antigravity":
                // Crisp Antigravity delta arch with Google-spectrum gradient
                using (var agPen = new Pen(accentBrush, Math.Max(2.6f, s * 0.26f)) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
                {
                    g.DrawBezier(agPen, -s * 0.68f, s * 0.62f, -s * 0.26f, -s * 0.88f, s * 0.26f, -s * 0.88f, s * 0.68f, s * 0.62f);
                }
                g.FillEllipse(lightBrush, -s * 0.14f, -s * 0.14f, s * 0.28f, s * 0.28f);
                break;

            default:
                // Settings / System precision gear
                g.DrawEllipse(glyphPen, -s * 0.50f, -s * 0.50f, s * 1.0f, s * 1.0f);
                for (int i = 0; i < 8; i++)
                {
                    float ang = i * (MathF.PI / 4f) + animSec * 0.4f;
                    g.DrawLine(glyphPen,
                        MathF.Cos(ang) * s * 0.54f, MathF.Sin(ang) * s * 0.54f,
                        MathF.Cos(ang) * s * 0.82f, MathF.Sin(ang) * s * 0.82f);
                }
                break;
        }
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
        // Redirect legacy callers to the exact official Bezier Gemini Star
        DrawOfficialGeminiBezierStar(g, radius, animSec, alpha, variantKey);
    }
}
