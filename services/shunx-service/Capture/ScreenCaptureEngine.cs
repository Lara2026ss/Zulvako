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
using SakiroShunX.Native;
using SakiroShunX.Uia;

namespace SakiroShunX.Capture;

internal static class ScreenCaptureEngine
{
    public static bool IsBitmapBlankOrFlat(SD.Bitmap bmp)
    {
        int stepX = Math.Max(1, bmp.Width / 14);
        int stepY = Math.Max(1, bmp.Height / 14);
        double sum = 0;
        double sumSq = 0;
        int n = 0;
        for (int y = stepY; y < bmp.Height - stepY; y += stepY)
        {
            for (int x = stepX; x < bmp.Width - stepX; x += stepX)
            {
                var px = bmp.GetPixel(x, y);
                double lum = px.A > 10 ? (0.299 * px.R + 0.587 * px.G + 0.114 * px.B) : 0.0;
                sum += lum;
                sumSq += lum * lum;
                n++;
            }
        }
        if (n == 0) return true;
        double avg = sum / n;
        double variance = Math.Max(0, (sumSq / n) - (avg * avg));
        double std = Math.Sqrt(variance);
        return avg < 2.0 && std < 1.5;
    }

    private static bool IsMostlyBlack(SD.Bitmap bmp) => IsBitmapBlankOrFlat(bmp);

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

    private static void DrawCoordinateGridOverlay(SD.Bitmap bmp, int originX, int originY, int srcW, int srcH)
    {
        using var g = SD.Graphics.FromImage(bmp);
        g.SmoothingMode = SD2D.SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
        using var linePen = new SD.Pen(SD.Color.FromArgb(95, 0, 220, 255), 1f) { DashStyle = SD2D.DashStyle.Dash };
        using var font = new SD.Font("Segoe UI", 9f, SD.FontStyle.Bold);
        using var bg = new SD.SolidBrush(SD.Color.FromArgb(165, 10, 14, 24));
        using var fg = new SD.SolidBrush(SD.Color.FromArgb(240, 165, 243, 252));
        for (int i = 1; i < 10; i++)
        {
            int px = (int)Math.Round(srcW * i / 10.0);
            int py = (int)Math.Round(srcH * i / 10.0);
            g.DrawLine(linePen, px, 0, px, srcH);
            g.DrawLine(linePen, 0, py, srcW, py);
            string lblX = $"{i * 100}";
            var szX = g.MeasureString(lblX, font);
            g.FillRectangle(bg, px + 2, 2, szX.Width + 2, szX.Height);
            g.DrawString(lblX, font, fg, px + 3, 2);
            string lblY = $"{i * 100}";
            var szY = g.MeasureString(lblY, font);
            g.FillRectangle(bg, 2, py + 2, szY.Width + 2, szY.Height);
            g.DrawString(lblY, font, fg, 3, py + 2);
        }
        // Subtle corner pixel reference
        string info = $"({originX},{originY}) {srcW}x{srcH} | n=0..1000";
        var isz = g.MeasureString(info, font);
        g.FillRectangle(bg, srcW - isz.Width - 10, srcH - isz.Height - 6, isz.Width + 8, isz.Height + 4);
        g.DrawString(info, font, fg, srcW - isz.Width - 6, srcH - isz.Height - 4);
    }

    private static (int count, List<object> elements) DrawSetOfMarkOverlayWithElements(SD.Bitmap bmp, IntPtr hwnd, int originX, int originY, int maxElements = 45)
    {
        var els = new List<object>();
        if (hwnd == IntPtr.Zero) return (0, els);
        int drawn = 0;
        int spaceW = Math.Max(1, bmp.Width);
        int spaceH = Math.Max(1, bmp.Height);
        try
        {
            var (_, items, _) = UiaIndexerCache.GetIndexedItems(hwnd, Math.Max(60, maxElements + 15), forceRefresh: false);
            using var g = SD.Graphics.FromImage(bmp);
            g.SmoothingMode = SD2D.SmoothingMode.AntiAlias;
            g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAlias;
            using var boxPen = new SD.Pen(SD.Color.FromArgb(200, 250, 204, 21), 1.6f);
            using var tagBg = new SD.SolidBrush(SD.Color.FromArgb(225, 15, 23, 42));
            using var tagFg = new SD.SolidBrush(SD.Color.FromArgb(255, 253, 224, 71));
            using var font = new SD.Font("Segoe UI", 8.5f, SD.FontStyle.Bold);
            foreach (var it in items)
            {
                if (it.Width < 12 || it.Height < 12) continue;
                int rx = it.X - originX;
                int ry = it.Y - originY;
                if (rx < -2 || ry < -2 || rx >= bmp.Width || ry >= bmp.Height) continue;
                g.DrawRectangle(boxPen, rx, ry, it.Width, it.Height);
                string tag = $"@{drawn + 1}";
                var sz = g.MeasureString(tag, font);
                float ty = Math.Max(0, ry - sz.Height);
                g.FillRectangle(tagBg, rx, ty, sz.Width + 2, sz.Height);
                g.DrawString(tag, font, tagFg, rx + 1, ty);
                int cx = it.X + it.Width / 2;
                int cy = it.Y + it.Height / 2;
                int nx = Math.Clamp((int)Math.Round((cx - originX) * 1000.0 / spaceW), 0, 1000);
                int ny = Math.Clamp((int)Math.Round((cy - originY) * 1000.0 / spaceH), 0, 1000);
                string lbl = it.Name ?? "";
                if (lbl.Length > 48) lbl = lbl[..47] + "…";
                els.Add(new { id = tag, source = "uia", role = it.Type ?? "", label = lbl, x = it.X, y = it.Y, w = it.Width, h = it.Height, cx, cy, screen_x = cx, screen_y = cy, nx, ny, color_hex = "" });
                drawn++;
                if (drawn >= maxElements) break;
            }

            // Hybrid Set-of-Mark: if UIA returns 0 or very few elements (e.g. canvas/icon-only web UIs),
            // run lightweight LockBits visual fallback inside the client area.
            if (drawn < 5 && drawn < maxElements)
            {
                int clientLocalX = 0, clientLocalY = 0, clientW = bmp.Width, clientH = bmp.Height;
                if (hwnd != IntPtr.Zero && Win32.GetClientRect(hwnd, out var cr))
                {
                    var ptC = new Win32.POINT(0, 0);
                    if (Win32.ClientToScreen(hwnd, ref ptC))
                    {
                        clientLocalX = Math.Clamp(ptC.X - originX, 0, Math.Max(0, bmp.Width - 1));
                        clientLocalY = Math.Clamp(ptC.Y - originY, 0, Math.Max(0, bmp.Height - 1));
                        clientW = Math.Clamp(cr.Width, 1, Math.Max(1, bmp.Width - clientLocalX));
                        clientH = Math.Clamp(cr.Height, 1, Math.Max(1, bmp.Height - clientLocalY));
                    }
                }
                var visualBoxes = FastVisionEngine.DetectVisualInteractiveBoxes(bmp, originX, originY, clientLocalX, clientLocalY, clientW, clientH, maxElements - drawn);
                using var visPen = new SD.Pen(SD.Color.FromArgb(215, 56, 189, 248), 1.6f);
                using var visTagFg = new SD.SolidBrush(SD.Color.FromArgb(255, 125, 211, 252));
                foreach (var vb in visualBoxes)
                {
                    int rx = vb.x - originX;
                    int ry = vb.y - originY;
                    if (rx < -2 || ry < -2 || rx >= bmp.Width || ry >= bmp.Height) continue;
                    g.DrawRectangle(visPen, rx, ry, vb.w, vb.h);
                    string tag = $"@{drawn + 1}";
                    var sz = g.MeasureString(tag, font);
                    float ty = Math.Max(0, ry - sz.Height);
                    g.FillRectangle(tagBg, rx, ty, sz.Width + 2, sz.Height);
                    g.DrawString(tag, font, visTagFg, rx + 1, ty);
                    int cx = vb.x + vb.w / 2;
                    int cy = vb.y + vb.h / 2;
                    int nx = Math.Clamp((int)Math.Round((cx - originX) * 1000.0 / spaceW), 0, 1000);
                    int ny = Math.Clamp((int)Math.Round((cy - originY) * 1000.0 / spaceH), 0, 1000);
                    els.Add(new { id = tag, source = "visual", role = "visual_control", label = vb.colorHex, x = vb.x, y = vb.y, w = vb.w, h = vb.h, cx, cy, screen_x = cx, screen_y = cy, nx, ny, color_hex = vb.colorHex });
                    drawn++;
                    if (drawn >= maxElements) break;
                }
            }
        }
        catch { }
        return (drawn, els);
    }

    private static int DrawSetOfMarkOverlay(SD.Bitmap bmp, IntPtr hwnd, int originX, int originY)
        => DrawSetOfMarkOverlayWithElements(bmp, hwnd, originX, originY).count;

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
            if (Win32.IsPrivacyExcludedWindow(hwnd, out string privTitle))
                return new { ok = false, error_code = "PRIVACY_EXCLUDED", error = $"Captura omitida por privacidad en ventana protegida ({privTitle}).", hwnd = (long)hwnd };

            string reqCaptureMode = (b["capture_mode"]?.GetValue<string>() ?? "auto").Trim().ToLowerInvariant();
            bool isForeground = Win32.GetForegroundWindow() == hwnd;
            bool tryForegroundFirst = reqCaptureMode == "foreground" || (reqCaptureMode == "auto" && isForeground);

            using var bmp = new SD.Bitmap(r.Width, r.Height, SDI.PixelFormat.Format32bppArgb);
            string mode = "background_printwindow";
            if (tryForegroundFirst && !Win32.IsIconic(hwnd))
            {
                using (var gFg = SD.Graphics.FromImage(bmp))
                    gFg.CopyFromScreen(r.left, r.top, 0, 0, new SD.Size(r.Width, r.Height), SD.CopyPixelOperation.SourceCopy);
                mode = reqCaptureMode == "foreground" ? "foreground_screen" : "auto_foreground_screen";
            }
            else
            {
                using (var g = SD.Graphics.FromImage(bmp))
                {
                    IntPtr hdc = g.GetHdc();
                    try
                    {
                        bool printed = Win32.PrintWindow(hwnd, hdc, Win32.PW_RENDERFULLCONTENT);
                        if (!printed) Win32.PrintWindow(hwnd, hdc, 0);
                    }
                    finally
                    {
                        g.ReleaseHdc(hdc);
                    }
                }
                if (reqCaptureMode != "background" && IsBitmapBlankOrFlat(bmp) && !Win32.IsIconic(hwnd))
                {
                    using var gFallback = SD.Graphics.FromImage(bmp);
                    gFallback.CopyFromScreen(r.left, r.top, 0, 0, new SD.Size(r.Width, r.Height), SD.CopyPixelOperation.SourceCopy);
                    mode = IsBitmapBlankOrFlat(bmp) ? "capture_black" : "desktop_region_fallback";
                }
            }

            bool wantGrid = b["grid"]?.GetValue<bool>() ?? false;
            bool wantAnnotated = b["annotated"]?.GetValue<bool>() ?? false;
            int maxEl = Math.Clamp(b["max_elements"]?.GetValue<int>() ?? 45, 5, 80);
            int markCount = 0;
            var elements = new List<object>();
            if (wantAnnotated) (markCount, elements) = DrawSetOfMarkOverlayWithElements(bmp, hwnd, r.left, r.top, maxEl);
            if (wantGrid) DrawCoordinateGridOverlay(bmp, r.left, r.top, bmp.Width, bmp.Height);

            SaveEncoded(bmp, outPath, format, maxWidth, quality);
            int savedW = (maxWidth > 0 && bmp.Width > maxWidth) ? maxWidth : bmp.Width;
            int savedH = (maxWidth > 0 && bmp.Width > maxWidth) ? Math.Max(1, (int)Math.Round(bmp.Height * (savedW / (double)bmp.Width))) : bmp.Height;
            float dpiScale = 1.0f;
            try
            {
                uint dpi = Win32.GetDpiForWindow(hwnd);
                if (dpi >= 96) dpiScale = dpi / 96.0f;
            }
            catch { }
            Win32.GetClientRect(hwnd, out var cr);
            var ptClient = new Win32.POINT(0, 0);
            Win32.ClientToScreen(hwnd, ref ptClient);

            return new
            {
                ok = true,
                mode,
                capture_mode_used = mode,
                annotated = wantAnnotated,
                annotated_count = markCount,
                grid = wantGrid,
                space = "screen",
                origin_x = r.left,
                origin_y = r.top,
                space_rect = new { x = r.left, y = r.top, w = r.Width, h = r.Height },
                elements = wantAnnotated ? elements : null,
                format,
                mime_type = mimeType,
                hwnd = (long)hwnd,
                path = outPath,
                width = savedW,
                height = savedH,
                source_width = r.Width,
                source_height = r.Height,
                scale_x = Math.Round(r.Width / (double)Math.Max(1, savedW), 4),
                scale_y = Math.Round(r.Height / (double)Math.Max(1, savedH), 4),
                dpi_scale = Math.Round(dpiScale, 2),
                bounds = new { x = r.left, y = r.top, width = r.Width, height = r.Height },
                client_bounds = new { x = ptClient.X, y = ptClient.Y, width = cr.Width, height = cr.Height },
                client_rect = new { x = ptClient.X, y = ptClient.Y, width = cr.Width, height = cr.Height },
                monitors,
                capture_ms = sw.ElapsedMilliseconds
            };
        }

        int vx = Win32.GetSystemMetrics(Win32.SM_XVIRTUALSCREEN);
        int vy = Win32.GetSystemMetrics(Win32.SM_YVIRTUALSCREEN);
        int vw = Math.Max(16, Win32.GetSystemMetrics(Win32.SM_CXVIRTUALSCREEN));
        int vh = Math.Max(16, Win32.GetSystemMetrics(Win32.SM_CYVIRTUALSCREEN));

        IntPtr fgPriv = Win32.GetForegroundWindow();
        if (Win32.IsPrivacyExcludedWindow(fgPriv, out string fgPrivTitle))
            return new { ok = false, error_code = "PRIVACY_EXCLUDED", error = $"Captura omitida por privacidad en ventana protegida ({fgPrivTitle}).", hwnd = (long)fgPriv };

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
        bool wantGrid2 = b["grid"]?.GetValue<bool>() ?? false;
        bool wantAnnotated2 = b["annotated"]?.GetValue<bool>() ?? false;
        int maxEl2 = Math.Clamp(b["max_elements"]?.GetValue<int>() ?? 45, 5, 80);
        int markCount2 = 0;
        var elements2 = new List<object>();
        if (wantAnnotated2)
        {
            var fgHwnd = Win32.GetForegroundWindow();
            (markCount2, elements2) = DrawSetOfMarkOverlayWithElements(sbmp, fgHwnd, x, y, maxEl2);
        }
        if (wantGrid2)
            DrawCoordinateGridOverlay(sbmp, x, y, sbmp.Width, sbmp.Height);
        SaveEncoded(sbmp, outPath, format, maxWidth, quality);
        int savedW2 = (maxWidth > 0 && sbmp.Width > maxWidth) ? maxWidth : sbmp.Width;
        int savedH2 = (maxWidth > 0 && sbmp.Width > maxWidth) ? Math.Max(1, (int)Math.Round(sbmp.Height * (savedW2 / (double)sbmp.Width))) : sbmp.Height;
        return new
        {
            ok = true,
            mode = captureMode,
            annotated = wantAnnotated2,
            annotated_count = markCount2,
            grid = wantGrid2,
            space = "screen",
            origin_x = x,
            origin_y = y,
            space_rect = new { x, y, w, h },
            elements = wantAnnotated2 ? elements2 : null,
            format,
            mime_type = mimeType,
            path = outPath,
            width = savedW2,
            height = savedH2,
            source_width = w,
            source_height = h,
            scale_x = Math.Round(w / (double)Math.Max(1, savedW2), 4),
            scale_y = Math.Round(h / (double)Math.Max(1, savedH2), 4),
            virtual_screen = new { x = vx, y = vy, width = vw, height = vh },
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
