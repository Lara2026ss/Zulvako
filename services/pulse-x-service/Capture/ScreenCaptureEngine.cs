using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.Json.Nodes;
using SD = System.Drawing;
using SD2D = System.Drawing.Drawing2D;
using SDI = System.Drawing.Imaging;
using SWF = System.Windows.Forms;
using ZalvryxPulseX.Native;
using ZalvryxPulseX.Uia;

namespace ZalvryxPulseX.Capture;

internal static class ScreenCaptureEngine
{
    private static bool IsMostlyBlack(SD.Bitmap bmp)
    {
        int stepX = Math.Max(1, bmp.Width / 12);
        int stepY = Math.Max(1, bmp.Height / 12);
        int nonBlack = 0;
        for (int y = stepY; y < bmp.Height - stepY; y += stepY)
        {
            for (int x = stepX; x < bmp.Width - stepX; x += stepX)
            {
                var px = bmp.GetPixel(x, y);
                if (px.A > 10 && (px.R > 6 || px.G > 6 || px.B > 6))
                {
                    if (++nonBlack >= 4) return false;
                }
            }
        }
        return true;
    }

    private static SD.Bitmap ResizeIfNeeded(SD.Bitmap src, int maxWidth)
    {
        if (maxWidth <= 0 || src.Width <= maxWidth) return src;
        int newW = maxWidth;
        int newH = Math.Max(1, (int)Math.Round(src.Height * (newW / (double)src.Width)));
        var resized = new SD.Bitmap(newW, newH, SDI.PixelFormat.Format24bppRgb);
        using var g = SD.Graphics.FromImage(resized);
        g.InterpolationMode = SD2D.InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = SD2D.PixelOffsetMode.HighQuality;
        g.SmoothingMode = SD2D.SmoothingMode.HighQuality;
        g.DrawImage(src, 0, 0, newW, newH);
        return resized;
    }

    private static void SaveEncoded(SD.Bitmap bmp, string outPath, string format, int maxWidth, int quality)
    {
        SD.Bitmap toSave = ResizeIfNeeded(bmp, maxWidth);
        bool ownsResized = !ReferenceEquals(toSave, bmp);
        try
        {
            if (format == "jpeg" || format == "jpg")
            {
                var codec = SDI.ImageCodecInfo.GetImageEncoders().FirstOrDefault(c => c.MimeType == "image/jpeg");
                if (codec != null)
                {
                    using var ep = new SDI.EncoderParameters(1);
                    ep.Param[0] = new SDI.EncoderParameter(SDI.Encoder.Quality, (long)Math.Clamp(quality, 1, 100));
                    toSave.Save(outPath, codec, ep);
                    return;
                }
                toSave.Save(outPath, SDI.ImageFormat.Jpeg);
                return;
            }
            toSave.Save(outPath, SDI.ImageFormat.Png);
        }
        finally
        {
            if (ownsResized) toSave.Dispose();
        }
    }

    public static object Capture(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        string format = (b["format"]?.GetValue<string>() ?? "png").Trim().ToLowerInvariant();
        if (format == "jpg") format = "jpeg";
        if (format != "jpeg") format = "png";
        int maxWidth = b["max_width"]?.GetValue<int>() ?? 0;
        int quality = Math.Clamp(b["quality"]?.GetValue<int>() ?? 75, 1, 100);
        string ext = format == "jpeg" ? "jpg" : "png";
        string mimeType = format == "jpeg" ? "image/jpeg" : "image/png";

        string rawOutPath = b["output_path"]?.GetValue<string>()
            ?? Path.Combine(Path.GetTempPath(), $"pulsex_bg_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.{ext}");
        string outPath = Path.GetFullPath(rawOutPath);
        Directory.CreateDirectory(Path.GetDirectoryName(outPath)!);

        bool targetWindow = b["hwnd"] != null || b["window_title"] != null || b["window"] != null;
        if (targetWindow)
        {
            IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
            if (hwnd == IntPtr.Zero || !Win32.GetWindowRect(hwnd, out var r) || r.Width <= 0 || r.Height <= 0)
                return new { ok = false, error = "Ventana objetivo no encontrada o sin dimensiones válidas." };

            using var bmp = new SD.Bitmap(r.Width, r.Height, SDI.PixelFormat.Format32bppArgb);
            using (var g = SD.Graphics.FromImage(bmp))
            {
                IntPtr hdc = g.GetHdc();
                bool printed = Win32.PrintWindow(hwnd, hdc, Win32.PW_RENDERFULLCONTENT);
                if (!printed) Win32.PrintWindow(hwnd, hdc, 0);
                g.ReleaseHdc(hdc);
            }

            string mode = "background_printwindow";
            if (IsMostlyBlack(bmp) && !Win32.IsIconic(hwnd))
            {
                using var gFallback = SD.Graphics.FromImage(bmp);
                gFallback.CopyFromScreen(r.left, r.top, 0, 0, new SD.Size(r.Width, r.Height), SD.CopyPixelOperation.SourceCopy);
                mode = "desktop_region_fallback";
            }

            SaveEncoded(bmp, outPath, format, maxWidth, quality);
            return new
            {
                ok = true,
                mode,
                format,
                mime_type = mimeType,
                hwnd = (long)hwnd,
                path = outPath,
                bounds = new { x = r.left, y = r.top, width = r.Width, height = r.Height },
                capture_ms = sw.ElapsedMilliseconds
            };
        }

        var vs = SWF.SystemInformation.VirtualScreen;
        int x = b["x"]?.GetValue<int>() ?? vs.Left;
        int y = b["y"]?.GetValue<int>() ?? vs.Top;
        int w = Math.Clamp(b["width"]?.GetValue<int>() ?? vs.Width, 16, vs.Width);
        int h = Math.Clamp(b["height"]?.GetValue<int>() ?? vs.Height, 16, vs.Height);

        using var sbmp = new SD.Bitmap(w, h, SDI.PixelFormat.Format24bppRgb);
        using (var g = SD.Graphics.FromImage(sbmp))
            g.CopyFromScreen(x, y, 0, 0, new SD.Size(w, h), SD.CopyPixelOperation.SourceCopy);
        SaveEncoded(sbmp, outPath, format, maxWidth, quality);
        return new
        {
            ok = true,
            mode = "desktop_region",
            format,
            mime_type = mimeType,
            path = outPath,
            bounds = new { x, y, width = w, height = h },
            capture_ms = sw.ElapsedMilliseconds
        };
    }
}
