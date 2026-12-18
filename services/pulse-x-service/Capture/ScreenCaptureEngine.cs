using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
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

        var monitors = GetMonitorsMetadata();
        bool hasMonitorParam = b["monitor"] != null || b["monitor_index"] != null;
        bool targetWindow = (b["hwnd"] != null || b["window_title"] != null || b["window"] != null) && !hasMonitorParam;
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
                monitors,
                capture_ms = sw.ElapsedMilliseconds
            };
        }

        int vx = Win32.GetSystemMetrics(Win32.SM_XVIRTUALSCREEN);
        int vy = Win32.GetSystemMetrics(Win32.SM_YVIRTUALSCREEN);
        int vw = Math.Max(16, Win32.GetSystemMetrics(Win32.SM_CXVIRTUALSCREEN));
        int vh = Math.Max(16, Win32.GetSystemMetrics(Win32.SM_CYVIRTUALSCREEN));

        int x = b["x"]?.GetValue<int>() ?? vx;
        int y = b["y"]?.GetValue<int>() ?? vy;
        int w = b["width"]?.GetValue<int>() ?? vw;
        int h = b["height"]?.GetValue<int>() ?? vh;
        string captureMode = "desktop_region";

        if (hasMonitorParam)
        {
            var screens = SWF.Screen.AllScreens;
            SWF.Screen chosen = null;
            string monStr = b["monitor"]?.ToString()?.Trim().ToLowerInvariant() ?? "";
            if (b["monitor_index"] != null && int.TryParse(b["monitor_index"]!.ToString(), out int idxNum) && idxNum >= 0 && idxNum < screens.Length)
            {
                chosen = screens[idxNum];
            }
            else if (int.TryParse(monStr, out int monIdx) && monIdx >= 0 && monIdx < screens.Length)
            {
                chosen = screens[monIdx];
            }
            else if (monStr == "primary")
            {
                chosen = SWF.Screen.PrimaryScreen ?? screens.FirstOrDefault();
            }
            else if (monStr == "window")
            {
                IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
                if (hwnd == IntPtr.Zero) hwnd = Win32.GetForegroundWindow();
                if (hwnd != IntPtr.Zero) chosen = SWF.Screen.FromHandle(hwnd);
            }

            if (chosen != null)
            {
                x = chosen.Bounds.Left;
                y = chosen.Bounds.Top;
                w = chosen.Bounds.Width;
                h = chosen.Bounds.Height;
                captureMode = "monitor";
            }
            else if (monStr == "virtual")
            {
                x = vx;
                y = vy;
                w = vw;
                h = vh;
                captureMode = "virtual_screen";
            }
        }

        w = Math.Clamp(w, 16, vw);
        h = Math.Clamp(h, 16, vh);

        using var sbmp = new SD.Bitmap(w, h, SDI.PixelFormat.Format24bppRgb);
        using (var g = SD.Graphics.FromImage(sbmp))
            g.CopyFromScreen(x, y, 0, 0, new SD.Size(w, h), SD.CopyPixelOperation.SourceCopy);
        SaveEncoded(sbmp, outPath, format, maxWidth, quality);
        return new
        {
            ok = true,
            mode = captureMode,
            format,
            mime_type = mimeType,
            path = outPath,
            bounds = new { x, y, width = w, height = h },
            monitors,
            capture_ms = sw.ElapsedMilliseconds
        };
    }

    public static List<object> GetMonitorsMetadata()
    {
        var list = new List<object>();
        var screens = SWF.Screen.AllScreens;
        for (int i = 0; i < screens.Length; i++)
        {
            var sc = screens[i];
            float dpiScale = 1.0f;
            try
            {
                var pt = new Win32.POINT(sc.Bounds.Left + sc.Bounds.Width / 2, sc.Bounds.Top + sc.Bounds.Height / 2);
                IntPtr hMon = Win32.MonitorFromPoint(pt, Win32.MONITOR_DEFAULTTONEAREST);
                if (hMon != IntPtr.Zero && Win32.GetDpiForMonitor(hMon, Win32.MDT_EFFECTIVE_DPI, out uint dpiX, out _) == 0 && dpiX >= 96)
                {
                    dpiScale = dpiX / 96.0f;
                }
            }
            catch { }

            list.Add(new
            {
                index = i,
                primary = sc.Primary,
                device = sc.DeviceName,
                bounds = new { x = sc.Bounds.Left, y = sc.Bounds.Top, width = sc.Bounds.Width, height = sc.Bounds.Height },
                working_area = new { x = sc.WorkingArea.Left, y = sc.WorkingArea.Top, width = sc.WorkingArea.Width, height = sc.WorkingArea.Height },
                dpi_scale = Math.Round(dpiScale, 2)
            });
        }
        return list;
    }
}
