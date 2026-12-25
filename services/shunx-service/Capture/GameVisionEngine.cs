using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Text.Json.Nodes;
using System.Threading.Tasks;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using SD = System.Drawing;
using SDI = System.Drawing.Imaging;
using SakiroShunX.Native;
using SakiroShunX.Ocr;
using SakiroShunX.Uia;

namespace SakiroShunX.Capture;

/// <summary>
/// Fast native in-memory vision scanner for games and complex UIs.
/// Eliminates slow PowerShell System.Drawing pixel counting by returning compact color class
/// percentages (sky, water, foliage, wood, stone, shadow), avg_lum/day_phase, hotbar occupancy,
/// and 2x-3x upscaled high-contrast OCR for pixelated fonts (e.g. Minecraft F3).
/// </summary>
internal static class GameVisionEngine
{
    private static string ClassifyPixel(byte r, byte g, byte b)
    {
        float lum = 0.299f * r + 0.587f * g + 0.114f * b;
        if (lum < 38f) return "shadow";

        int max = Math.Max(r, Math.Max(g, b));
        int min = Math.Min(r, Math.Min(g, b));
        int sat = max - min;

        // Sky: bright cyan/blue in upper luminance range
        if (b >= r + 24 && b >= g && lum >= 95f) return "sky";
        // Water: blue-dominant darker/mid luminance
        if (b >= r + 18 && b >= g - 6 && lum < 165f) return "water";
        // Foliage: green-dominant
        if (g >= r + 12 && g >= b + 8) return "foliage";
        // Wood: warm brown/tan (red > green > blue)
        if (r >= g + 10 && g >= b + 8 && r >= 55 && r <= 200 && sat >= 18) return "wood";
        // Stone / sand / rock: low saturation mid-to-bright gray or beige
        if (sat <= 26 && lum >= 55f) return "stone";

        return "other";
    }

    private static object AnalyzeRegionPixels(byte[] buf, int stride, int bmpW, int bmpH, Rectangle reg)
    {
        int x0 = Math.Clamp(reg.X, 0, Math.Max(0, bmpW - 1));
        int y0 = Math.Clamp(reg.Y, 0, Math.Max(0, bmpH - 1));
        int x1 = Math.Clamp(reg.Right, x0 + 1, bmpW);
        int y1 = Math.Clamp(reg.Bottom, y0 + 1, bmpH);
        int rw = x1 - x0;
        int rh = y1 - y0;

        int stepX = Math.Max(1, rw / 48);
        int stepY = Math.Max(1, rh / 36);

        var counts = new Dictionary<string, int>
        {
            ["sky"] = 0, ["water"] = 0, ["foliage"] = 0,
            ["wood"] = 0, ["stone"] = 0, ["shadow"] = 0, ["other"] = 0
        };
        double sumLum = 0;
        double sumLumSq = 0;
        int samples = 0;

        for (int y = y0; y < y1; y += stepY)
        {
            int row = y * stride;
            for (int x = x0; x < x1; x += stepX)
            {
                int idx = row + x * 4;
                byte b = buf[idx];
                byte g = buf[idx + 1];
                byte r = buf[idx + 2];
                double lum = 0.299 * r + 0.587 * g + 0.114 * b;
                sumLum += lum;
                sumLumSq += lum * lum;
                counts[ClassifyPixel(r, g, b)]++;
                samples++;
            }
        }

        if (samples == 0) samples = 1;
        double avgLum = sumLum / samples;
        double variance = Math.Max(0, (sumLumSq / samples) - (avgLum * avgLum));
        double stdDev = Math.Sqrt(variance);
        string dayPhase = avgLum >= 105 ? "day" : avgLum >= 58 ? "dusk" : "night";

        var pcts = new Dictionary<string, double>();
        foreach (var kv in counts)
            pcts[kv.Key] = Math.Round((kv.Value * 100.0) / samples, 1);

        return new
        {
            bounds = new { x = x0, y = y0, width = rw, height = rh },
            avg_lum = Math.Round(avgLum, 1),
            contrast_std = Math.Round(stdDev, 1),
            day_phase = dayPhase,
            samples,
            colors_pct = pcts
        };
    }

    private static async Task<string> RunUpscaledOcrAsync(SD.Bitmap src, Rectangle reg, int scale, bool highContrast)
    {
        var engine = OcrEngine.TryCreateFromUserProfileLanguages();
        if (engine == null)
        {
            try { engine = OcrEngine.TryCreateFromLanguage(new Language("en-US")); } catch { return ""; }
        }
        if (engine == null) return "";

        int x0 = Math.Clamp(reg.X, 0, Math.Max(0, src.Width - 1));
        int y0 = Math.Clamp(reg.Y, 0, Math.Max(0, src.Height - 1));
        int x1 = Math.Clamp(reg.Right, x0 + 1, src.Width);
        int y1 = Math.Clamp(reg.Bottom, y0 + 1, src.Height);
        int rw = x1 - x0;
        int rh = y1 - y0;
        int sc = Math.Clamp(scale, 1, 3);
        int dw = Math.Max(8, rw * sc);
        int dh = Math.Max(8, rh * sc);

        using var up = new SD.Bitmap(dw, dh, SDI.PixelFormat.Format32bppPArgb);
        using (var g = SD.Graphics.FromImage(up))
        {
            g.InterpolationMode = InterpolationMode.NearestNeighbor; // Keeps pixelated game fonts crisp
            g.PixelOffsetMode = PixelOffsetMode.Half;
            g.DrawImage(src, new Rectangle(0, 0, dw, dh), new Rectangle(x0, y0, rw, rh), GraphicsUnit.Pixel);
        }

        var data = up.LockBits(new Rectangle(0, 0, dw, dh), SDI.ImageLockMode.ReadWrite, SDI.PixelFormat.Format32bppPArgb);
        byte[] pixels;
        try
        {
            int stride = Math.Abs(data.Stride);
            pixels = new byte[dw * 4 * dh];
            for (int y = 0; y < dh; y++)
            {
                IntPtr rowPtr = IntPtr.Add(data.Scan0, y * data.Stride);
                Marshal.Copy(rowPtr, pixels, y * dw * 4, dw * 4);
            }
            if (highContrast)
            {
                for (int i = 0; i < pixels.Length; i += 4)
                {
                    int lum = (int)(0.299 * pixels[i + 2] + 0.587 * pixels[i + 1] + 0.114 * pixels[i]);
                    byte v = lum > 155 ? (byte)255 : (byte)Math.Max(0, lum - 70);
                    pixels[i] = v;
                    pixels[i + 1] = v;
                    pixels[i + 2] = v;
                    pixels[i + 3] = 255;
                }
            }
        }
        finally
        {
            up.UnlockBits(data);
        }

        using var soft = SoftwareBitmap.CreateCopyFromBuffer(
            pixels.AsBuffer(),
            BitmapPixelFormat.Bgra8,
            dw, dh,
            BitmapAlphaMode.Premultiplied);
        var res = await engine.RecognizeAsync(soft);
        return res?.Text ?? "";
    }

    public static async Task<object> ScanRegionsAsync(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        IntPtr privCheck = hwnd != IntPtr.Zero ? hwnd : Win32.GetForegroundWindow();
        if (Win32.IsPrivacyExcludedWindow(privCheck, out string privTitle))
            return new { ok = false, error_code = "PRIVACY_EXCLUDED", error = $"Captura omitida por privacidad en ventana protegida ({privTitle})." };
        string reqCaptureMode = (b["capture_mode"]?.GetValue<string>() ?? "auto").Trim().ToLowerInvariant();
        using var bmp = WindowsOcrEngine.CaptureWindowBitmap(hwnd, out var rect, out string captureMode, reqCaptureMode);
        if (bmp == null)
            return new { ok = false, error_code = "WINDOW_NOT_FOUND", error = "No se pudo capturar ventana para scan_regions." };
        if (captureMode == "capture_black")
            return new { ok = false, error_code = "CAPTURE_BLACK", error = "La ventana devolvió una imagen negra o minimizada." };

        int w = bmp.Width;
        int h = bmp.Height;

        // Compute client_rect relative to captured bitmap
        int clientX = rect.left, clientY = rect.top, clientW = w, clientH = h;
        if (hwnd != IntPtr.Zero && Win32.GetClientRect(hwnd, out var cr) && cr.Width > 0 && cr.Height > 0)
        {
            var ptC = new Win32.POINT(0, 0);
            Win32.ClientToScreen(hwnd, ref ptC);
            clientX = ptC.X;
            clientY = ptC.Y;
            clientW = cr.Width;
            clientH = cr.Height;
        }
        int clientOffX = Math.Clamp(clientX - rect.left, 0, Math.Max(0, w - 1));
        int clientOffY = Math.Clamp(clientY - rect.top, 0, Math.Max(0, h - 1));

        string preset = (b["preset"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        bool doHotbar = preset == "minecraft_f3" || (b["hotbar"]?.GetValue<bool>() ?? false);

        var data = bmp.LockBits(new Rectangle(0, 0, w, h), SDI.ImageLockMode.ReadOnly, SDI.PixelFormat.Format32bppPArgb);
        byte[] buf;
        int stride;
        try
        {
            stride = Math.Abs(data.Stride);
            buf = new byte[stride * h];
            Marshal.Copy(data.Scan0, buf, 0, buf.Length);
        }
        finally
        {
            bmp.UnlockBits(data);
        }

        var fullStats = AnalyzeRegionPixels(buf, stride, w, h, new Rectangle(0, 0, w, h));
        var regionsOut = new Dictionary<string, object>();

        if (b["regions"] is JsonArray customRegions)
        {
            foreach (var rn in customRegions)
            {
                if (rn is not JsonObject ro) continue;
                string rName = ro["name"]?.GetValue<string>() ?? $"region_{regionsOut.Count}";
                int rx = ro["x"]?.GetValue<int>() ?? 0;
                int ry = ro["y"]?.GetValue<int>() ?? 0;
                int rw = ro["width"]?.GetValue<int>() ?? ro["w"]?.GetValue<int>() ?? Math.Max(16, w / 3);
                int rh = ro["height"]?.GetValue<int>() ?? ro["h"]?.GetValue<int>() ?? Math.Max(16, h / 3);
                var rBox = new Rectangle(rx, ry, rw, rh);
                var stats = AnalyzeRegionPixels(buf, stride, w, h, rBox);
                bool doOcr = ro["ocr"]?.GetValue<bool>() ?? false;
                if (doOcr)
                {
                    int scale = ro["scale"]?.GetValue<int>() ?? 2;
                    bool hc = ro["contrast"]?.GetValue<bool>() ?? true;
                    string text = await RunUpscaledOcrAsync(bmp, rBox, scale, hc).ConfigureAwait(false);
                    regionsOut[rName] = new { stats, ocr_text = text };
                }
                else
                {
                    regionsOut[rName] = stats;
                }
            }
        }
        else if (preset == "minecraft_f3")
        {
            bool doOcr = b["ocr"]?.GetValue<bool>() ?? true;
            var leftF3 = new Rectangle(clientOffX, clientOffY, Math.Max(120, (int)(clientW * 0.44)), Math.Max(120, (int)(clientH * 0.65)));
            var rightF3 = new Rectangle(clientOffX + (int)(clientW * 0.56), clientOffY, Math.Max(120, (int)(clientW * 0.44)), Math.Max(120, (int)(clientH * 0.60)));
            var center = new Rectangle(clientOffX + (int)(clientW * 0.35), clientOffY + (int)(clientH * 0.30), Math.Max(40, (int)(clientW * 0.30)), Math.Max(40, (int)(clientH * 0.35)));
            int sc = Math.Clamp(b["upscale"]?.GetValue<int>() ?? 2, 2, 3);
            string leftText = doOcr ? await RunUpscaledOcrAsync(bmp, leftF3, sc, highContrast: true).ConfigureAwait(false) : "";
            string rightText = doOcr ? await RunUpscaledOcrAsync(bmp, rightF3, sc, highContrast: true).ConfigureAwait(false) : "";
            regionsOut["f3_left"] = new { stats = AnalyzeRegionPixels(buf, stride, w, h, leftF3), ocr_text = leftText };
            regionsOut["f3_right"] = new { stats = AnalyzeRegionPixels(buf, stride, w, h, rightF3), ocr_text = rightText };
            regionsOut["center"] = AnalyzeRegionPixels(buf, stride, w, h, center);
        }

        // Single-capture grid scanner (replaces 40+ mouse/ocr calls with 1 in-memory pass)
        List<object> gridCells = null;
        if (b["grid"] is JsonObject gObj)
        {
            int gx0 = gObj["x0"]?.GetValue<int>() ?? 0;
            int gy0 = gObj["y0"]?.GetValue<int>() ?? 0;
            int gCols = Math.Clamp(gObj["cols"]?.GetValue<int>() ?? 9, 1, 16);
            int gRows = Math.Clamp(gObj["rows"]?.GetValue<int>() ?? 1, 1, 12);
            int gCellW = Math.Clamp(gObj["cell_w"]?.GetValue<int>() ?? 36, 8, 256);
            int gCellH = Math.Clamp(gObj["cell_h"]?.GetValue<int>() ?? 36, 8, 256);
            bool screenCoords = gObj["coord_space"]?.GetValue<string>() != "window";
            gridCells = new List<object>(gRows * gCols);
            for (int r = 0; r < gRows; r++)
            {
                for (int c = 0; c < gCols; c++)
                {
                    int absX = gx0 + c * gCellW;
                    int absY = gy0 + r * gCellH;
                    int relX = screenCoords ? (absX - rect.left) : absX;
                    int relY = screenCoords ? (absY - rect.top) : absY;
                    int pad = Math.Max(2, Math.Min(gCellW, gCellH) / 6);
                    var cb = new Rectangle(relX - gCellW / 2 + pad, relY - gCellH / 2 + pad, Math.Max(6, gCellW - pad * 2), Math.Max(6, gCellH - pad * 2));
                    dynamic st = AnalyzeRegionPixels(buf, stride, w, h, cb);
                    double cStd = (double)st.contrast_std;
                    gridCells.Add(new
                    {
                        row = r,
                        col = c,
                        x = screenCoords ? absX : rect.left + absX,
                        y = screenCoords ? absY : rect.top + absY,
                        avg_lum = st.avg_lum,
                        contrast_std = st.contrast_std,
                        likely_occupied = cStd >= 11.5,
                        center = new { x = screenCoords ? absX : rect.left + absX, y = screenCoords ? absY : rect.top + absY }
                    });
                }
            }
        }

        // Exact Minecraft GUI Scale hotbar formula: hotbar_width = 182 * gui_scale, slot_size = 20 * gui_scale
        int guiScale = b["gui_scale"]?.GetValue<int>() ?? 0;
        if (guiScale <= 0)
        {
            if (clientW >= 1900 && clientH >= 1000) guiScale = 2;
            else if (clientW >= 1200) guiScale = 2;
            else guiScale = 1;
        }
        guiScale = Math.Clamp(guiScale, 1, 6);

        List<object> hotbarSlots = null;
        if (doHotbar)
        {
            hotbarSlots = new List<object>(9);
            int slotSize = 20 * guiScale;
            int hotbarW = 182 * guiScale;
            int hotbarH = 22 * guiScale;
            int startX = clientOffX + (clientW - hotbarW) / 2;
            int startY = clientOffY + Math.Max(0, clientH - hotbarH);
            int innerPad = Math.Max(2, 2 * guiScale);
            for (int i = 0; i < 9; i++)
            {
                int sx = startX + guiScale + i * slotSize + innerPad;
                int sy = startY + guiScale + innerPad;
                int swBox = Math.Max(6, slotSize - innerPad * 2);
                int shBox = Math.Max(6, slotSize - innerPad * 2);
                var sb = new Rectangle(sx, sy, swBox, shBox);
                dynamic st = AnalyzeRegionPixels(buf, stride, w, h, sb);
                double cStd = (double)st.contrast_std;
                hotbarSlots.Add(new
                {
                    slot = i + 1,
                    x = rect.left + sb.X + sb.Width / 2,
                    y = rect.top + sb.Y + sb.Height / 2,
                    avg_lum = st.avg_lum,
                    contrast_std = st.contrast_std,
                    likely_occupied = cStd >= 11.5,
                    center = new { x = rect.left + sb.X + sb.Width / 2, y = rect.top + sb.Y + sb.Height / 2 }
                });
            }
        }

        string imagePath = null;
        if (b["include_image"]?.GetValue<bool>() ?? false)
        {
            int maxW = Math.Clamp(b["max_width"]?.GetValue<int>() ?? 960, 320, 1920);
            int qual = Math.Clamp(b["quality"]?.GetValue<int>() ?? 72, 30, 95);
            imagePath = System.IO.Path.Combine(System.IO.Path.GetTempPath(), $"pulsex_scan_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.jpg");
            int newW = bmp.Width > maxW ? maxW : bmp.Width;
            int newH = bmp.Width > maxW ? Math.Max(1, (int)Math.Round(bmp.Height * (newW / (double)bmp.Width))) : bmp.Height;
            using var resized = new SD.Bitmap(newW, newH, SDI.PixelFormat.Format24bppRgb);
            using (var rg = SD.Graphics.FromImage(resized))
            {
                rg.InterpolationMode = InterpolationMode.HighQualityBicubic;
                rg.DrawImage(bmp, 0, 0, newW, newH);
            }
            var codec = Array.Find(SDI.ImageCodecInfo.GetImageEncoders(), c => c.MimeType == "image/jpeg");
            if (codec != null)
            {
                using var ep = new SDI.EncoderParameters(1);
                ep.Param[0] = new SDI.EncoderParameter(SDI.Encoder.Quality, (long)qual);
                resized.Save(imagePath, codec, ep);
            }
            else
            {
                resized.Save(imagePath, SDI.ImageFormat.Jpeg);
            }
        }

        var ocrParts = new List<string>();
        if (regionsOut.TryGetValue("f3_left", out var lObj) && lObj != null)
        {
            dynamic ld = lObj;
            string lt = ld.ocr_text as string ?? "";
            if (!string.IsNullOrWhiteSpace(lt)) ocrParts.Add(lt.Trim());
        }
        if (regionsOut.TryGetValue("f3_right", out var rObj) && rObj != null)
        {
            dynamic rd = rObj;
            string rt = rd.ocr_text as string ?? "";
            if (!string.IsNullOrWhiteSpace(rt)) ocrParts.Add(rt.Trim());
        }

        var result = new Dictionary<string, object>
        {
            ["ok"] = true,
            ["hwnd"] = (long)hwnd,
            ["capture_mode"] = captureMode,
            ["capture_mode_used"] = captureMode,
            ["preset"] = string.IsNullOrEmpty(preset) ? "default" : preset,
            ["gui_scale"] = guiScale,
            ["bounds"] = new { x = rect.left, y = rect.top, width = w, height = h },
            ["client_rect"] = new { x = clientX, y = clientY, width = clientW, height = clientH },
            ["full"] = fullStats,
            ["ocr_text"] = string.Join("\n", ocrParts),
            ["regions"] = regionsOut,
            ["hotbar"] = hotbarSlots,
            ["scan_ms"] = sw.ElapsedMilliseconds
        };
        if (gridCells != null) result["cells"] = gridCells;
        if (!string.IsNullOrEmpty(imagePath))
        {
            result["image_path"] = imagePath;
            result["mime_type"] = "image/jpeg";
        }
        return result;
    }
}
