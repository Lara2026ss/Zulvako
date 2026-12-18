using System;
using System.Diagnostics;
using System.IO;
using System.Text.Json.Nodes;
using SD = System.Drawing;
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

    public static object Capture(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        string rawOutPath = b["output_path"]?.GetValue<string>()
            ?? Path.Combine(Path.GetTempPath(), $"pulsex_bg_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.png");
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

            bmp.Save(outPath, SDI.ImageFormat.Png);
            return new
            {
                ok = true,
                mode,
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
        sbmp.Save(outPath, SDI.ImageFormat.Png);
        return new
        {
            ok = true,
            mode = "desktop_bitblt",
            path = outPath,
            bounds = new { x, y, width = w, height = h },
            capture_ms = sw.ElapsedMilliseconds
        };
    }
}
