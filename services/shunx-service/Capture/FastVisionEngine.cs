using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using SD = System.Drawing;
using SDI = System.Drawing.Imaging;
using SWF = System.Windows.Forms;
using SakiroShunX.Native;
using SakiroShunX.Uia;

namespace SakiroShunX.Capture;

internal sealed class BaselineEntry
{
    public byte[] Bgra { get; init; } = Array.Empty<byte>();
    public int Width { get; init; }
    public int Height { get; init; }
    public int OriginX { get; init; }
    public int OriginY { get; init; }
    public string Path { get; init; } = "";
    public long ExpiresAtMs { get; init; }
}

internal static class FastVisionEngine
{
    private static readonly ConcurrentDictionary<string, BaselineEntry> BaselineCache = new(StringComparer.Ordinal);
    private const long DefaultBaselineTtlMs = 60_000;
    private const int MaxCachedBaselines = 16;

    private static readonly Dictionary<string, (int r, int g, int b, int tol)> ColorPresets = new(StringComparer.OrdinalIgnoreCase)
    {
        ["roblox_play_blue"] = (51, 95, 255, 65),
        ["grass_green"] = (76, 153, 56, 65),
        ["water_blue"] = (48, 128, 224, 65),
        ["dark_slot"] = (32, 34, 38, 28),
        ["bright_ui"] = (238, 240, 244, 32),
        ["red_accent"] = (220, 56, 56, 60),
        ["red"] = (214, 48, 49, 65),
        ["yellow"] = (241, 196, 15, 65),
        ["gold"] = (218, 165, 32, 60),
        ["orange"] = (230, 126, 34, 60),
        ["brown"] = (139, 90, 43, 58),
        ["navy"] = (25, 42, 86, 55),
        ["dark_gray"] = (64, 68, 75, 42),
        ["white"] = (245, 245, 245, 28),
    };

    private static void PruneBaselines()
    {
        long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        foreach (var kv in BaselineCache)
        {
            if (kv.Value.ExpiresAtMs <= now) BaselineCache.TryRemove(kv.Key, out _);
        }
        if (BaselineCache.Count > MaxCachedBaselines)
        {
            var oldest = BaselineCache.OrderBy(k => k.Value.ExpiresAtMs).Take(BaselineCache.Count - MaxCachedBaselines).Select(k => k.Key).ToList();
            foreach (var k in oldest) BaselineCache.TryRemove(k, out _);
        }
    }

    private static byte[] ExtractBgra32(SD.Bitmap bmp, out int width, out int height)
    {
        width = bmp.Width;
        height = bmp.Height;
        var rect = new SD.Rectangle(0, 0, width, height);
        var data = bmp.LockBits(rect, SDI.ImageLockMode.ReadOnly, SDI.PixelFormat.Format32bppArgb);
        try
        {
            int rowBytes = width * 4;
            byte[] buf = new byte[rowBytes * height];
            if (data.Stride == rowBytes)
            {
                Marshal.Copy(data.Scan0, buf, 0, buf.Length);
            }
            else
            {
                for (int y = 0; y < height; y++)
                {
                    Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), buf, y * rowBytes, rowBytes);
                }
            }
            return buf;
        }
        finally
        {
            bmp.UnlockBits(data);
        }
    }

    private static (SD.Bitmap bmp, int originX, int originY, IntPtr hwnd, string captureMode, string error) CaptureTargetBitmap(JsonObject b)
    {
        bool hasWin = b["hwnd"] != null || b["window_title"] != null || b["window"] != null;
        IntPtr hwnd = hasWin ? UiaIndexerCache.ResolveTargetHwnd(b) : IntPtr.Zero;
        if (hasWin && hwnd == IntPtr.Zero)
            return (null, 0, 0, IntPtr.Zero, "none", "Ventana objetivo no encontrada.");

        IntPtr privCheck = hwnd != IntPtr.Zero ? hwnd : Win32.GetForegroundWindow();
        if (Win32.IsPrivacyExcludedWindow(privCheck, out string privTitle))
            return (null, 0, 0, hwnd, "privacy_excluded", $"Captura omitida por privacidad en ventana protegida ({privTitle}).");

        int capX = 0, capY = 0, capW = 0, capH = 0;
        string captureMode = "screen";

        if (hwnd != IntPtr.Zero)
        {
            if (!Win32.GetWindowRect(hwnd, out var wr) || wr.Width <= 0 || wr.Height <= 0)
                return (null, 0, 0, hwnd, "none", "Ventana sin dimensiones válidas.");
            capX = wr.left;
            capY = wr.top;
            capW = wr.Width;
            capH = wr.Height;

            if (b["region"] is JsonObject reg)
            {
                int rx = reg["x"]?.GetValue<int>() ?? 0;
                int ry = reg["y"]?.GetValue<int>() ?? 0;
                int rw = Math.Max(8, reg["w"]?.GetValue<int>() ?? reg["width"]?.GetValue<int>() ?? capW);
                int rh = Math.Max(8, reg["h"]?.GetValue<int>() ?? reg["height"]?.GetValue<int>() ?? capH);
                bool rel = reg["relative"]?.GetValue<bool>() ?? true;
                if (rel) { capX += rx; capY += ry; }
                else { capX = rx; capY = ry; }
                capW = Math.Clamp(rw, 8, Math.Max(8, wr.Width));
                capH = Math.Clamp(rh, 8, Math.Max(8, wr.Height));
            }
        }
        else if (b["region"] is JsonObject sreg)
        {
            capX = sreg["x"]?.GetValue<int>() ?? 0;
            capY = sreg["y"]?.GetValue<int>() ?? 0;
            capW = Math.Max(8, sreg["w"]?.GetValue<int>() ?? sreg["width"]?.GetValue<int>() ?? 800);
            capH = Math.Max(8, sreg["h"]?.GetValue<int>() ?? sreg["height"]?.GetValue<int>() ?? 600);
            captureMode = "region";
        }
        else
        {
            var prim = SWF.Screen.PrimaryScreen ?? (SWF.Screen.AllScreens.Length > 0 ? SWF.Screen.AllScreens[0] : null);
            capX = prim?.Bounds.Left ?? 0;
            capY = prim?.Bounds.Top ?? 0;
            capW = Math.Max(16, prim?.Bounds.Width ?? 1920);
            capH = Math.Max(16, prim?.Bounds.Height ?? 1080);
            captureMode = "primary_screen";
        }

        var bmp = new SD.Bitmap(capW, capH, SDI.PixelFormat.Format32bppArgb);
        bool isFg = hwnd == IntPtr.Zero || Win32.GetForegroundWindow() == hwnd;
        string reqMode = (b["capture_mode"]?.GetValue<string>() ?? "auto").Trim().ToLowerInvariant();
        if (hwnd != IntPtr.Zero && reqMode == "background" && b["region"] == null)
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
            captureMode = "background_printwindow";
        }
        else
        {
            using (var g = SD.Graphics.FromImage(bmp))
                g.CopyFromScreen(capX, capY, 0, 0, new SD.Size(capW, capH), SD.CopyPixelOperation.SourceCopy);
            captureMode = isFg ? "foreground_screen" : "screen_region";
        }
        return (bmp, capX, capY, hwnd, captureMode, null);
    }

    private static string SaveTempJpeg(SD.Bitmap bmp, int quality = 72)
    {
        string outPath = Path.Combine(Path.GetTempPath(), $"pulsex_vis_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}".Substring(0, 28) + ".jpg");
        var codec = SDI.ImageCodecInfo.GetImageEncoders().FirstOrDefault(c => c.MimeType == "image/jpeg");
        if (codec != null)
        {
            using var ep = new SDI.EncoderParameters(1);
            ep.Param[0] = new SDI.EncoderParameter(SDI.Encoder.Quality, (long)Math.Clamp(quality, 20, 95));
            bmp.Save(outPath, codec, ep);
        }
        else
        {
            bmp.Save(outPath, SDI.ImageFormat.Jpeg);
        }
        return outPath;
    }

    private static char ClassifyCell(int r, int g, int b)
    {
        int lum = (int)(0.299 * r + 0.587 * g + 0.114 * b);
        int maxC = Math.Max(r, Math.Max(g, b));
        int minC = Math.Min(r, Math.Min(g, b));
        int sat = maxC - minC;

        if (lum < 50) return 'd';
        if (lum > 215 && sat < 35) return 'b';
        if (g >= r + 18 && g >= b + 18 && g > 70) return 'g';
        if (b >= r + 24 && b >= g + 8 && b > 85) return 'w';
        if (r >= g + 35 && r >= b + 35 && r > 100) return 'r';
        if (sat < 26 && lum >= 50 && lum <= 215) return 'u';
        return '-';
    }

    public static object BuildSceneMapFromBitmap(SD.Bitmap bmp, int originX, int originY, int cols = 40, int rows = 20, string capturePath = "")
    {
        var sw = Stopwatch.StartNew();
        cols = Math.Clamp(cols, 8, 80);
        rows = Math.Clamp(rows, 4, 45);
        byte[] bgra = ExtractBgra32(bmp, out int w, out int h);
        int stepX = Math.Max(1, w / cols);
        int stepY = Math.Max(1, h / rows);
        var gridLines = new List<string>(rows);

        for (int row = 0; row < rows; row++)
        {
            int y0 = row * h / rows;
            int y1 = Math.Min(h, (row + 1) * h / rows);
            int syStep = Math.Max(1, (y1 - y0) / 3);
            var chars = new char[cols];
            for (int col = 0; col < cols; col++)
            {
                int x0 = col * w / cols;
                int x1 = Math.Min(w, (col + 1) * w / cols);
                int sxStep = Math.Max(1, (x1 - x0) / 3);
                long sr = 0, sg = 0, sb = 0;
                int cnt = 0;
                for (int y = y0; y < y1; y += syStep)
                {
                    int rowOff = y * w * 4;
                    for (int x = x0; x < x1; x += sxStep)
                    {
                        int idx = rowOff + x * 4;
                        sb += bgra[idx];
                        sg += bgra[idx + 1];
                        sr += bgra[idx + 2];
                        cnt++;
                    }
                }
                if (cnt == 0) chars[col] = '-';
                else chars[col] = ClassifyCell((int)(sr / cnt), (int)(sg / cnt), (int)(sb / cnt));
            }
            gridLines.Add(new string(chars));
        }

        return new
        {
            ok = true,
            space = "screen",
            cols,
            rows,
            legend = new { g = "grass", w = "water", r = "red", d = "dark", b = "bright", u = "ui/neutral", other = "-" },
            grid_lines = gridLines,
            origin_x = originX,
            origin_y = originY,
            step_x = stepX,
            step_y = stepY,
            width = w,
            height = h,
            scale_x = 1.0,
            scale_y = 1.0,
            capture_path = capturePath,
            vision_ms = sw.ElapsedMilliseconds
        };
    }

    private static byte[] ResizeBgra32(byte[] srcBgra, int srcW, int srcH, int dstW, int dstH)
    {
        if (srcW == dstW && srcH == dstH) return srcBgra;
        using var srcBmp = new SD.Bitmap(srcW, srcH, SDI.PixelFormat.Format32bppArgb);
        var srcData = srcBmp.LockBits(new SD.Rectangle(0, 0, srcW, srcH), SDI.ImageLockMode.WriteOnly, SDI.PixelFormat.Format32bppArgb);
        try
        {
            int rowBytes = srcW * 4;
            for (int y = 0; y < srcH; y++)
                Marshal.Copy(srcBgra, y * rowBytes, IntPtr.Add(srcData.Scan0, y * srcData.Stride), rowBytes);
        }
        finally { srcBmp.UnlockBits(srcData); }

        using var dstBmp = new SD.Bitmap(dstW, dstH, SDI.PixelFormat.Format32bppArgb);
        using (var g = SD.Graphics.FromImage(dstBmp))
        {
            g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
            g.DrawImage(srcBmp, 0, 0, dstW, dstH);
        }
        return ExtractBgra32(dstBmp, out _, out _);
    }

    private static bool TryResolveBaseline(string baseId, string basePath, out byte[] bgra, out int w, out int h, out string resolvedPath, out string error)
    {
        bgra = null; w = 0; h = 0; resolvedPath = basePath ?? ""; error = null;
        if (!string.IsNullOrEmpty(baseId))
        {
            if (BaselineCache.TryGetValue(baseId, out var entry))
            {
                bgra = entry.Bgra; w = entry.Width; h = entry.Height;
                if (string.IsNullOrEmpty(resolvedPath)) resolvedPath = entry.Path;
                return true;
            }
            if (LiveFrameHub.TryGetFrameBgra(baseId, out var liveBgra, out int lw, out int lh, out _, out _))
            {
                bgra = liveBgra; w = lw; h = lh;
                return true;
            }
        }
        if (!string.IsNullOrEmpty(basePath))
        {
            if (!File.Exists(basePath)) { error = $"baseline_path no existe: {basePath}"; return false; }
            try
            {
                using var baseBmp = new SD.Bitmap(basePath);
                bgra = ExtractBgra32(baseBmp, out w, out h);
                return true;
            }
            catch (Exception ex) { error = $"Error leyendo baseline_path: {ex.Message}"; return false; }
        }
        error = "Se requiere baseline_path o baseline_id válido (o save_baseline: true).";
        return false;
    }

    public static object SceneMap(JsonObject b)
    {
        PruneBaselines();
        var (bmp, ox, oy, hwnd, mode, err) = CaptureTargetBitmap(b);
        if (bmp == null) return new { ok = false, error = err ?? "Captura fallida." };
        using (bmp)
        {
            int cols = Math.Clamp(b["cols"]?.GetValue<int>() ?? 40, 8, 80);
            int rows = Math.Clamp(b["rows"]?.GetValue<int>() ?? 20, 4, 40);
            string palette = (b["palette"]?.GetValue<string>() ?? "default").Trim().ToLowerInvariant();
            string baseId = (b["baseline_id"]?.GetValue<string>() ?? "").Trim();
            string basePath = (b["baseline_path"]?.GetValue<string>() ?? "").Trim();
            bool save = b["save"]?.GetValue<bool>() ?? true;
            string capPath = save ? SaveTempJpeg(bmp, 70) : "";

            if (palette == "voxel_diff" && (!string.IsNullOrEmpty(baseId) || !string.IsNullOrEmpty(basePath)))
            {
                if (!TryResolveBaseline(baseId, basePath, out var baseBgra, out int bw, out int bh, out _, out var bErr))
                    return new { ok = false, error_code = "BASELINE_NOT_FOUND", error = bErr };
                var sw = Stopwatch.StartNew();
                byte[] curBgra = ExtractBgra32(bmp, out int w, out int h);
                if (bw != w || bh != h) baseBgra = ResizeBgra32(baseBgra, bw, bh, w, h);
                int threshold = Math.Clamp(b["threshold"]?.GetValue<int>() ?? 24, 5, 200);
                var gridLines = new List<string>(rows);
                int added = 0, changed = 0;
                for (int row = 0; row < rows; row++)
                {
                    int y0 = row * h / rows, y1 = Math.Min(h, (row + 1) * h / rows);
                    int syStep = Math.Max(1, (y1 - y0) / 3);
                    var chars = new char[cols];
                    for (int col = 0; col < cols; col++)
                    {
                        int x0 = col * w / cols, x1 = Math.Min(w, (col + 1) * w / cols);
                        int sxStep = Math.Max(1, (x1 - x0) / 3);
                        long sr = 0, sg = 0, sb = 0, br = 0, bg = 0, bb = 0;
                        int cnt = 0;
                        for (int y = y0; y < y1; y += syStep)
                        {
                            int rowOff = y * w * 4;
                            for (int x = x0; x < x1; x += sxStep)
                            {
                                int idx = rowOff + x * 4;
                                sb += curBgra[idx]; sg += curBgra[idx + 1]; sr += curBgra[idx + 2];
                                bb += baseBgra[idx]; bg += baseBgra[idx + 1]; br += baseBgra[idx + 2];
                                cnt++;
                            }
                        }
                        if (cnt == 0) { chars[col] = '.'; continue; }
                        int cr = (int)(sr / cnt), cg = (int)(sg / cnt), cb = (int)(sb / cnt);
                        int pr = (int)(br / cnt), pg = (int)(bg / cnt), pb = (int)(bb / cnt);
                        int dist = Math.Abs(cr - pr) + Math.Abs(cg - pg) + Math.Abs(cb - pb);
                        int curLum = (int)(0.299 * cr + 0.587 * cg + 0.114 * cb);
                        int baseLum = (int)(0.299 * pr + 0.587 * pg + 0.114 * pb);
                        if (dist <= threshold) chars[col] = '.';
                        else if (Math.Abs(curLum - baseLum) > threshold * 0.8) { chars[col] = '+'; added++; }
                        else { chars[col] = 'c'; changed++; }
                    }
                    gridLines.Add(new string(chars));
                }
                return new
                {
                    ok = true,
                    space = "screen",
                    palette = "voxel_diff",
                    baseline_id = baseId,
                    cols, rows,
                    legend = new { added = "+", color_changed = "c", unchanged = "." },
                    added_cells = added,
                    changed_cells = changed,
                    grid_lines = gridLines,
                    origin_x = ox, origin_y = oy,
                    step_x = Math.Max(1, w / cols), step_y = Math.Max(1, h / rows),
                    width = w, height = h,
                    capture_path = capPath,
                    vision_ms = sw.ElapsedMilliseconds
                };
            }

            return BuildSceneMapFromBitmap(bmp, ox, oy, cols, rows, capPath);
        }
    }

    private static bool TryParseTargetColor(JsonObject b, out int tr, out int tg, out int tb, out int defaultTol, out string presetName)
    {
        tr = 0; tg = 0; tb = 0; defaultTol = 45; presetName = "";
        string preset = (b["preset"]?.GetValue<string>() ?? "").Trim();
        if (!string.IsNullOrEmpty(preset) && ColorPresets.TryGetValue(preset, out var p))
        {
            tr = p.r; tg = p.g; tb = p.b; defaultTol = p.tol; presetName = preset;
            return true;
        }
        if (b["target_rgb"] is JsonObject rgbObj)
        {
            tr = Math.Clamp(rgbObj["r"]?.GetValue<int>() ?? 0, 0, 255);
            tg = Math.Clamp(rgbObj["g"]?.GetValue<int>() ?? 0, 0, 255);
            tb = Math.Clamp(rgbObj["b"]?.GetValue<int>() ?? 0, 0, 255);
            return true;
        }
        if (b["target_rgb"] is JsonArray arr && arr.Count >= 3)
        {
            tr = Math.Clamp(arr[0]?.GetValue<int>() ?? 0, 0, 255);
            tg = Math.Clamp(arr[1]?.GetValue<int>() ?? 0, 0, 255);
            tb = Math.Clamp(arr[2]?.GetValue<int>() ?? 0, 0, 255);
            return true;
        }
        string hex = (b["color_hex"]?.GetValue<string>() ?? b["hex"]?.GetValue<string>() ?? "").Trim().TrimStart('#');
        if (hex.Length == 6 &&
            int.TryParse(hex[..2], System.Globalization.NumberStyles.HexNumber, null, out int hr) &&
            int.TryParse(hex.Substring(2, 2), System.Globalization.NumberStyles.HexNumber, null, out int hg) &&
            int.TryParse(hex.Substring(4, 2), System.Globalization.NumberStyles.HexNumber, null, out int hb))
        {
            tr = hr; tg = hg; tb = hb;
            return true;
        }
        return false;
    }

    public static object FindColorBlobsFromBitmap(
        SD.Bitmap bmp, int originX, int originY,
        int tr, int tg, int tb, int tol, int minArea, int maxResults, string presetName = "")
    {
        var sw = Stopwatch.StartNew();
        byte[] bgra = ExtractBgra32(bmp, out int w, out int h);
        int step = (w * h > 600_000) ? 4 : 2;
        int gw = Math.Max(1, (w + step - 1) / step);
        int gh = Math.Max(1, (h + step - 1) / step);
        bool[] mask = new bool[gw * gh];
        int tolSq = tol * tol;

        for (int gy = 0; gy < gh; gy++)
        {
            int py = Math.Min(h - 1, gy * step);
            int rowOff = py * w * 4;
            int gRow = gy * gw;
            for (int gx = 0; gx < gw; gx++)
            {
                int px = Math.Min(w - 1, gx * step);
                int idx = rowOff + px * 4;
                int db = bgra[idx] - tb;
                int dg = bgra[idx + 1] - tg;
                int dr = bgra[idx + 2] - tr;
                if (dr * dr + dg * dg + db * db <= tolSq)
                    mask[gRow + gx] = true;
            }
        }

        bool[] visited = new bool[gw * gh];
        var blobs = new List<(int x, int y, int bw, int bh, int area, string hex)>();
        var q = new Queue<int>();
        int cellArea = step * step;

        for (int i = 0; i < mask.Length; i++)
        {
            if (!mask[i] || visited[i]) continue;
            visited[i] = true;
            q.Enqueue(i);
            int minX = int.MaxValue, minY = int.MaxValue, maxX = int.MinValue, maxY = int.MinValue;
            int count = 0;
            long sumR = 0, sumG = 0, sumB = 0;

            while (q.Count > 0)
            {
                int cur = q.Dequeue();
                int gx = cur % gw;
                int gy = cur / gw;
                if (gx < minX) minX = gx;
                if (gy < minY) minY = gy;
                if (gx > maxX) maxX = gx;
                if (gy > maxY) maxY = gy;
                count++;

                int px = Math.Min(w - 1, gx * step);
                int py = Math.Min(h - 1, gy * step);
                int idx = (py * w + px) * 4;
                sumB += bgra[idx];
                sumG += bgra[idx + 1];
                sumR += bgra[idx + 2];

                if (gx > 0 && mask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = true; q.Enqueue(cur - 1); }
                if (gx + 1 < gw && mask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = true; q.Enqueue(cur + 1); }
                if (gy > 0 && mask[cur - gw] && !visited[cur - gw]) { visited[cur - gw] = true; q.Enqueue(cur - gw); }
                if (gy + 1 < gh && mask[cur + gw] && !visited[cur + gw]) { visited[cur + gw] = true; q.Enqueue(cur + gw); }
            }

            int estArea = count * cellArea;
            if (estArea < minArea) continue;
            int bx = originX + minX * step;
            int by = originY + minY * step;
            int bw = Math.Max(step, (maxX - minX + 1) * step);
            int bh = Math.Max(step, (maxY - minY + 1) * step);
            int avgR = (int)(sumR / Math.Max(1, count));
            int avgG = (int)(sumG / Math.Max(1, count));
            int avgB = (int)(sumB / Math.Max(1, count));
            string hex = $"#{avgR:X2}{avgG:X2}{avgB:X2}";
            blobs.Add((bx, by, bw, bh, estArea, hex));
        }

        var top = blobs.OrderByDescending(x => x.area).Take(Math.Clamp(maxResults, 1, 100)).Select(x =>
        {
            int cx = x.x + x.bw / 2;
            int cy = x.y + x.bh / 2;
            return new { x = x.x, y = x.y, w = x.bw, h = x.bh, cx, cy, screen_x = cx, screen_y = cy, area = x.area, color_hex = x.hex };
        }).ToList();

        return new
        {
            ok = true,
            space = "screen",
            origin_x = originX,
            origin_y = originY,
            scale_x = 1.0,
            scale_y = 1.0,
            preset = presetName,
            target_rgb = new { r = tr, g = tg, b = tb },
            tol,
            min_area = minArea,
            count = top.Count,
            blobs = top,
            vision_ms = sw.ElapsedMilliseconds
        };
    }

    public static object FindColorBlobs(JsonObject b)
    {
        bool hasRange = b["r_min"] != null || b["r_max"] != null || b["g_min"] != null || b["g_max"] != null || b["b_min"] != null || b["b_max"] != null;
        if (!hasRange && !TryParseTargetColor(b, out int tr, out int tg, out int tb, out int defTol, out string presetName))
        {
            return new
            {
                ok = false,
                error_code = "INVALID_PARAMS",
                error = "Especifica preset válido, target_rgb {r,g,b}, hex/color_hex o rangos RGB (r_min/r_max/g_min/g_max/b_min/b_max).",
                expected_schema = new
                {
                    presets = ColorPresets.Keys.ToArray(),
                    target_rgb = "{ r: 0..255, g: 0..255, b: 0..255 } | [r,g,b]",
                    color_hex = "#RRGGBB",
                    rgb_range = "{ r_min?, r_max?, g_min?, g_max?, b_min?, b_max? }",
                    tol = "1..255",
                    min_area = "number (default 120)",
                    max_results = "1..100 (default 20)"
                }
            };
        }

        var (bmp, ox, oy, _, _, err) = CaptureTargetBitmap(b);
        if (bmp == null) return new { ok = false, error = err ?? "Captura fallida." };
        using (bmp)
        {
            if (hasRange)
            {
                int rMin = Math.Clamp(b["r_min"]?.GetValue<int>() ?? 0, 0, 255);
                int rMax = Math.Clamp(b["r_max"]?.GetValue<int>() ?? 255, rMin, 255);
                int gMin = Math.Clamp(b["g_min"]?.GetValue<int>() ?? 0, 0, 255);
                int gMax = Math.Clamp(b["g_max"]?.GetValue<int>() ?? 255, gMin, 255);
                int bMin = Math.Clamp(b["b_min"]?.GetValue<int>() ?? 0, 0, 255);
                int bMax = Math.Clamp(b["b_max"]?.GetValue<int>() ?? 255, bMin, 255);
                int minArea = Math.Max(1, b["min_area"]?.GetValue<int>() ?? 120);
                int maxResults = Math.Clamp(b["max_results"]?.GetValue<int>() ?? 20, 1, 100);
                return FindColorRangeBlobsFromBitmap(bmp, ox, oy, rMin, rMax, gMin, gMax, bMin, bMax, minArea, maxResults);
            }
            TryParseTargetColor(b, out tr, out tg, out tb, out defTol, out presetName);
            int tol = Math.Clamp(b["tol"]?.GetValue<int>() ?? defTol, 1, 255);
            int minA = Math.Max(1, b["min_area"]?.GetValue<int>() ?? 120);
            int maxR = Math.Clamp(b["max_results"]?.GetValue<int>() ?? 20, 1, 100);
            return FindColorBlobsFromBitmap(bmp, ox, oy, tr, tg, tb, tol, minA, maxR, presetName);
        }
    }

    private static object FindColorRangeBlobsFromBitmap(
        SD.Bitmap bmp, int originX, int originY,
        int rMin, int rMax, int gMin, int gMax, int bMin, int bMax, int minArea, int maxResults)
    {
        var sw = Stopwatch.StartNew();
        byte[] bgra = ExtractBgra32(bmp, out int w, out int h);
        int step = (w * h > 600_000) ? 4 : 2;
        int gw = Math.Max(1, (w + step - 1) / step);
        int gh = Math.Max(1, (h + step - 1) / step);
        bool[] mask = new bool[gw * gh];
        for (int gy = 0; gy < gh; gy++)
        {
            int py = Math.Min(h - 1, gy * step);
            int rowOff = py * w * 4;
            int gRow = gy * gw;
            for (int gx = 0; gx < gw; gx++)
            {
                int px = Math.Min(w - 1, gx * step);
                int idx = rowOff + px * 4;
                int pb = bgra[idx], pg = bgra[idx + 1], pr = bgra[idx + 2];
                if (pr >= rMin && pr <= rMax && pg >= gMin && pg <= gMax && pb >= bMin && pb <= bMax)
                    mask[gRow + gx] = true;
            }
        }
        bool[] visited = new bool[gw * gh];
        var blobs = new List<(int x, int y, int bw, int bh, int area, string hex)>();
        var q = new Queue<int>();
        int cellArea = step * step;
        for (int i = 0; i < mask.Length; i++)
        {
            if (!mask[i] || visited[i]) continue;
            visited[i] = true;
            q.Enqueue(i);
            int minX = int.MaxValue, minY = int.MaxValue, maxX = int.MinValue, maxY = int.MinValue, count = 0;
            long sumR = 0, sumG = 0, sumB = 0;
            while (q.Count > 0)
            {
                int cur = q.Dequeue();
                int gx = cur % gw, gy = cur / gw;
                if (gx < minX) minX = gx; if (gy < minY) minY = gy;
                if (gx > maxX) maxX = gx; if (gy > maxY) maxY = gy;
                count++;
                int px = Math.Min(w - 1, gx * step), py = Math.Min(h - 1, gy * step);
                int idx = (py * w + px) * 4;
                sumB += bgra[idx]; sumG += bgra[idx + 1]; sumR += bgra[idx + 2];
                if (gx > 0 && mask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = true; q.Enqueue(cur - 1); }
                if (gx + 1 < gw && mask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = true; q.Enqueue(cur + 1); }
                if (gy > 0 && mask[cur - gw] && !visited[cur - gw]) { visited[cur - gw] = true; q.Enqueue(cur - gw); }
                if (gy + 1 < gh && mask[cur + gw] && !visited[cur + gw]) { visited[cur + gw] = true; q.Enqueue(cur + gw); }
            }
            int estArea = count * cellArea;
            if (estArea < minArea) continue;
            int bx = originX + minX * step, by = originY + minY * step;
            int bw = Math.Max(step, (maxX - minX + 1) * step), bh = Math.Max(step, (maxY - minY + 1) * step);
            string hex = $"#{(int)(sumR / Math.Max(1, count)):X2}{(int)(sumG / Math.Max(1, count)):X2}{(int)(sumB / Math.Max(1, count)):X2}";
            blobs.Add((bx, by, bw, bh, estArea, hex));
        }
        var top = blobs.OrderByDescending(x => x.area).Take(maxResults).Select(x =>
        {
            int cx = x.x + x.bw / 2, cy = x.y + x.bh / 2;
            return new { x = x.x, y = x.y, w = x.bw, h = x.bh, cx, cy, screen_x = cx, screen_y = cy, area = x.area, color_hex = x.hex };
        }).ToList();
        return new { ok = true, space = "screen", origin_x = originX, origin_y = originY, filter_mode = "rgb_range", r_min = rMin, r_max = rMax, g_min = gMin, g_max = gMax, b_min = bMin, b_max = bMax, min_area = minArea, count = top.Count, blobs = top, vision_ms = sw.ElapsedMilliseconds };
    }

    private static bool IsPointIgnored(int screenX, int screenY, List<SD.Rectangle> ignoreRects)
    {
        if (ignoreRects == null || ignoreRects.Count == 0) return false;
        for (int i = 0; i < ignoreRects.Count; i++)
        {
            if (ignoreRects[i].Contains(screenX, screenY)) return true;
        }
        return false;
    }

    private static List<SD.Rectangle> ParseIgnoreRegions(JsonObject b)
    {
        var list = new List<SD.Rectangle>();
        if (b["ignore_regions"] is JsonArray arr)
        {
            foreach (var item in arr)
            {
                if (item is JsonObject ro)
                {
                    int rx = ro["x"]?.GetValue<int>() ?? 0;
                    int ry = ro["y"]?.GetValue<int>() ?? 0;
                    int rw = ro["w"]?.GetValue<int>() ?? ro["width"]?.GetValue<int>() ?? 0;
                    int rh = ro["h"]?.GetValue<int>() ?? ro["height"]?.GetValue<int>() ?? 0;
                    if (rw > 0 && rh > 0) list.Add(new SD.Rectangle(rx, ry, rw, rh));
                }
            }
        }
        return list;
    }

    public static object CaptureDiffFromBuffers(
        byte[] baseBgra, int baseW, int baseH,
        byte[] curBgra, int curW, int curH,
        int originX, int originY, int threshold, int minArea,
        string baselinePath = "", string currentPath = "", string baselineId = "",
        bool autoResize = true, List<SD.Rectangle> ignoreRects = null)
    {
        var sw = Stopwatch.StartNew();
        bool baselineResized = false;
        double scaleX = 1.0, scaleY = 1.0;
        int origBaseW = baseW, origBaseH = baseH;
        if (baseW != curW || baseH != curH)
        {
            if (!autoResize)
                return new { ok = false, error_code = "DIMENSION_MISMATCH", error = $"Dimensiones no coinciden: baseline {baseW}x{baseH} vs actual {curW}x{curH}." };
            scaleX = Math.Round(curW / (double)Math.Max(1, baseW), 4);
            scaleY = Math.Round(curH / (double)Math.Max(1, baseH), 4);
            baseBgra = ResizeBgra32(baseBgra, baseW, baseH, curW, curH);
            baseW = curW;
            baseH = curH;
            baselineResized = true;
        }

        int step = (curW * curH > 600_000) ? 4 : 2;
        int gw = Math.Max(1, (curW + step - 1) / step);
        int gh = Math.Max(1, (curH + step - 1) / step);
        bool[] mask = new bool[gw * gh];
        int changedCells = 0;
        int totalCells = 0;

        for (int gy = 0; gy < gh; gy++)
        {
            int py = Math.Min(curH - 1, gy * step);
            int screenY = originY + py;
            int rowOff = py * curW * 4;
            int gRow = gy * gw;
            for (int gx = 0; gx < gw; gx++)
            {
                int px = Math.Min(curW - 1, gx * step);
                if (IsPointIgnored(originX + px, screenY, ignoreRects)) continue;
                totalCells++;
                int idx = rowOff + px * 4;
                int diff = Math.Abs(curBgra[idx] - baseBgra[idx])
                         + Math.Abs(curBgra[idx + 1] - baseBgra[idx + 1])
                         + Math.Abs(curBgra[idx + 2] - baseBgra[idx + 2]);
                if (diff > threshold * 3)
                {
                    mask[gRow + gx] = true;
                    changedCells++;
                }
            }
        }

        bool[] visited = new bool[gw * gh];
        var boxes = new List<(int x, int y, int bw, int bh, int area)>();
        var q = new Queue<int>();
        int cellArea = step * step;

        for (int i = 0; i < mask.Length; i++)
        {
            if (!mask[i] || visited[i]) continue;
            visited[i] = true;
            q.Enqueue(i);
            int minX = int.MaxValue, minY = int.MaxValue, maxX = int.MinValue, maxY = int.MinValue;
            int count = 0;
            while (q.Count > 0)
            {
                int cur = q.Dequeue();
                int gx = cur % gw;
                int gy = cur / gw;
                if (gx < minX) minX = gx;
                if (gy < minY) minY = gy;
                if (gx > maxX) maxX = gx;
                if (gy > maxY) maxY = gy;
                count++;

                if (gx > 0 && mask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = true; q.Enqueue(cur - 1); }
                if (gx + 1 < gw && mask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = true; q.Enqueue(cur + 1); }
                if (gy > 0 && mask[cur - gw] && !visited[cur - gw]) { visited[cur - gw] = true; q.Enqueue(cur - gw); }
                if (gy + 1 < gh && mask[cur + gw] && !visited[cur + gw]) { visited[cur + gw] = true; q.Enqueue(cur + gw); }
            }
            int estArea = count * cellArea;
            if (estArea < minArea) continue;
            boxes.Add((originX + minX * step, originY + minY * step, Math.Max(step, (maxX - minX + 1) * step), Math.Max(step, (maxY - minY + 1) * step), estArea));
        }

        var top = boxes.OrderByDescending(x => x.area).Take(30).Select(x =>
        {
            int cx = x.x + x.bw / 2;
            int cy = x.y + x.bh / 2;
            return new { x = x.x, y = x.y, w = x.bw, h = x.bh, cx, cy, screen_x = cx, screen_y = cy, area = x.area };
        }).ToList();

        double ratio = totalCells > 0 ? Math.Round(changedCells / (double)totalCells, 5) : 0.0;
        return new
        {
            ok = true,
            space = "screen",
            origin_x = originX,
            origin_y = originY,
            scale_x = scaleX,
            scale_y = scaleY,
            baseline_resized = baselineResized,
            baseline_width = origBaseW,
            baseline_height = origBaseH,
            current_width = curW,
            current_height = curH,
            ignored_regions_count = ignoreRects?.Count ?? 0,
            changed = top.Count > 0 || ratio > 0.002,
            changed_ratio = ratio,
            changed_boxes = top,
            baseline_path = baselinePath,
            baseline_id = baselineId,
            current_path = currentPath,
            vision_ms = sw.ElapsedMilliseconds
        };
    }

    public static object CaptureDiff(JsonObject b)
    {
        PruneBaselines();
        string basePath = (b["baseline_path"]?.GetValue<string>() ?? "").Trim();
        string baseId = (b["baseline_id"]?.GetValue<string>() ?? "").Trim();
        bool saveAsBaseline = b["save_baseline"]?.GetValue<bool>() ?? false;

        var (curBmp, ox, oy, _, _, err) = CaptureTargetBitmap(b);
        if (curBmp == null) return new { ok = false, error = err ?? "Captura fallida." };
        using (curBmp)
        {
            byte[] curBgra = ExtractBgra32(curBmp, out int curW, out int curH);
            string curPath = SaveTempJpeg(curBmp, 75);

            if (saveAsBaseline && string.IsNullOrEmpty(basePath) && string.IsNullOrEmpty(baseId))
            {
                string id = $"base_{Guid.NewGuid():N}".Substring(0, 14);
                BaselineCache[id] = new BaselineEntry
                {
                    Bgra = curBgra,
                    Width = curW,
                    Height = curH,
                    OriginX = ox,
                    OriginY = oy,
                    Path = curPath,
                    ExpiresAtMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + DefaultBaselineTtlMs
                };
                return new { ok = true, saved = true, baseline_id = id, baseline_path = curPath, width = curW, height = curH, origin_x = ox, origin_y = oy, space = "screen" };
            }

            if (!TryResolveBaseline(baseId, basePath, out var baseBgra, out int baseW, out int baseH, out var resolvedBasePath, out var bErr))
                return new { ok = false, error_code = "BASELINE_NOT_FOUND", error = bErr };

            int threshold = Math.Clamp(b["threshold"]?.GetValue<int>() ?? 22, 1, 200);
            int minArea = Math.Max(1, b["min_area"]?.GetValue<int>() ?? 64);
            bool autoResize = b["auto_resize"]?.GetValue<bool>() ?? true;
            var ignoreRects = ParseIgnoreRegions(b);
            return CaptureDiffFromBuffers(baseBgra, baseW, baseH, curBgra, curW, curH, ox, oy, threshold, minArea, resolvedBasePath, curPath, baseId, autoResize, ignoreRects);
        }
    }

    public static object FindHotbar(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        var (bmp, ox, oy, _, _, err) = CaptureTargetBitmap(b);
        if (bmp == null) return new { ok = false, error = err ?? "Captura fallida." };
        using (bmp)
        {
            byte[] bgra = ExtractBgra32(bmp, out int w, out int h);
            int bandY0 = (b["region"] != null) ? 0 : (int)(h * 0.78);
            int bandH = Math.Max(32, h - bandY0);

            // Detect dark or bordered square-ish slots using adaptive luminance + horizontal edge transitions
            int step = 2;
            int gw = Math.Max(1, w / step);
            int gh = Math.Max(1, bandH / step);
            bool[] darkMask = new bool[gw * gh];

            for (int gy = 0; gy < gh; gy++)
            {
                int py = Math.Min(h - 1, bandY0 + gy * step);
                int rowOff = py * w * 4;
                int gRow = gy * gw;
                for (int gx = 0; gx < gw; gx++)
                {
                    int px = Math.Min(w - 1, gx * step);
                    int idx = rowOff + px * 4;
                    int pb = bgra[idx], pg = bgra[idx + 1], pr = bgra[idx + 2];
                    int lum = (int)(0.299 * pr + 0.587 * pg + 0.114 * pb);
                    int maxC = Math.Max(pr, Math.Max(pg, pb));
                    int minC = Math.Min(pr, Math.Min(pg, pb));
                    int sat = maxC - minC;
                    // Roblox/Minecraft hotbar slots: dark translucent OR neutral bordered boxes
                    if (lum <= 95 && sat <= 75) darkMask[gRow + gx] = true;
                }
            }

            bool[] visited = new bool[gw * gh];
            var rawSlots = new List<(int x, int y, int bw, int bh, int area, string hex, bool active, bool hasIcon, double conf)>();
            var q = new Queue<int>();

            for (int i = 0; i < darkMask.Length; i++)
            {
                if (!darkMask[i] || visited[i]) continue;
                visited[i] = true;
                q.Enqueue(i);
                int minX = int.MaxValue, minY = int.MaxValue, maxX = int.MinValue, maxY = int.MinValue, count = 0;
                long sumR = 0, sumG = 0, sumB = 0;
                while (q.Count > 0)
                {
                    int cur = q.Dequeue();
                    int gx = cur % gw, gy = cur / gw;
                    if (gx < minX) minX = gx; if (gy < minY) minY = gy;
                    if (gx > maxX) maxX = gx; if (gy > maxY) maxY = gy;
                    count++;
                    int px = Math.Min(w - 1, gx * step), py = Math.Min(h - 1, bandY0 + gy * step);
                    int idx = (py * w + px) * 4;
                    sumB += bgra[idx]; sumG += bgra[idx + 1]; sumR += bgra[idx + 2];
                    if (gx > 0 && darkMask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = true; q.Enqueue(cur - 1); }
                    if (gx + 1 < gw && darkMask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = true; q.Enqueue(cur + 1); }
                    if (gy > 0 && darkMask[cur - gw] && !visited[cur - gw]) { visited[cur - gw] = true; q.Enqueue(cur - gw); }
                    if (gy + 1 < gh && darkMask[cur + gw] && !visited[cur + gw]) { visited[cur + gw] = true; q.Enqueue(cur + gw); }
                }

                int bw = (maxX - minX + 1) * step;
                int bh = (maxY - minY + 1) * step;
                int area = count * step * step;
                double aspect = bw / (double)Math.Max(1, bh);
                if (bw >= 30 && bw <= 145 && bh >= 30 && bh <= 145 && aspect >= 0.6 && aspect <= 1.55 && area >= 550)
                {
                    int sx = ox + minX * step;
                    int sy = oy + bandY0 + minY * step;
                    int localX = minX * step, localY = bandY0 + minY * step;
                    // Measure interior variance for has_icon & border brightness for active
                    double lumSum = 0, lumSqSum = 0; int ic = 0;
                    int ix0 = Math.Clamp(localX + bw / 5, 0, w - 1), ix1 = Math.Clamp(localX + bw - bw / 5, ix0 + 1, w);
                    int iy0 = Math.Clamp(localY + bh / 5, 0, h - 1), iy1 = Math.Clamp(localY + bh - bh / 5, iy0 + 1, h);
                    for (int py = iy0; py < iy1; py += 3)
                    {
                        for (int px = ix0; px < ix1; px += 3)
                        {
                            int pidx = (py * w + px) * 4;
                            double lum = 0.299 * bgra[pidx + 2] + 0.587 * bgra[pidx + 1] + 0.114 * bgra[pidx];
                            lumSum += lum; lumSqSum += lum * lum; ic++;
                        }
                    }
                    double meanLum = ic > 0 ? lumSum / ic : 0;
                    double stdLum = ic > 0 ? Math.Sqrt(Math.Max(0, (lumSqSum / ic) - (meanLum * meanLum))) : 0;
                    bool hasIcon = stdLum >= 16.0;

                    double bLumSum = 0; int bc = 0;
                    int byTop = Math.Clamp(localY, 0, h - 1), byBot = Math.Clamp(localY + bh - 1, 0, h - 1);
                    for (int px = Math.Clamp(localX, 0, w - 1); px < Math.Min(w, localX + bw); px += 4)
                    {
                        int tIdx = (byTop * w + px) * 4, bIdx = (byBot * w + px) * 4;
                        bLumSum += 0.299 * bgra[tIdx + 2] + 0.587 * bgra[tIdx + 1] + 0.114 * bgra[tIdx];
                        bLumSum += 0.299 * bgra[bIdx + 2] + 0.587 * bgra[bIdx + 1] + 0.114 * bgra[bIdx];
                        bc += 2;
                    }
                    double borderLum = bc > 0 ? bLumSum / bc : 0;
                    bool active = borderLum >= 120.0;

                    string hex = $"#{(int)(sumR / Math.Max(1, count)):X2}{(int)(sumG / Math.Max(1, count)):X2}{(int)(sumB / Math.Max(1, count)):X2}";
                    double conf = Math.Clamp(0.5 + (hasIcon ? 0.2 : 0.0) + (active ? 0.15 : 0.0) + (Math.Abs(1.0 - aspect) < 0.25 ? 0.15 : 0.0), 0.1, 0.99);
                    rawSlots.Add((sx, sy, bw, bh, area, hex, active, hasIcon, Math.Round(conf, 2)));
                }
            }

            // Pick the strongest horizontal row (cluster by cy within 36px)
            List<(int x, int y, int bw, int bh, int area, string hex, bool active, bool hasIcon, double conf)> bestRow = new();
            foreach (var s in rawSlots)
            {
                int scy = s.y + s.bh / 2;
                var row = rawSlots.Where(o => Math.Abs((o.y + o.bh / 2) - scy) <= 36).OrderBy(o => o.x).ToList();
                if (row.Count > bestRow.Count) bestRow = row;
            }

            var dtoSlots = bestRow.Select((s, i) =>
            {
                int cx = s.x + s.bw / 2;
                int cy = s.y + s.bh / 2;
                return new
                {
                    slot = i + 1,
                    x = s.x,
                    y = s.y,
                    w = s.bw,
                    h = s.bh,
                    cx,
                    cy,
                    screen_x = cx,
                    screen_y = cy,
                    active = s.active,
                    has_icon = s.hasIcon,
                    confidence = s.conf,
                    color_hex = s.hex
                };
            }).ToList();

            int estSize = dtoSlots.Count > 0 ? (int)Math.Round(dtoSlots.Average(s => (s.w + s.h) / 2.0)) : 0;
            return new
            {
                ok = true,
                space = "screen",
                method = "adaptive_periodicity_band",
                count = dtoSlots.Count,
                slot_size_est = estSize,
                slots = dtoSlots,
                vision_ms = sw.ElapsedMilliseconds
            };
        }
    }

    public static List<(int x, int y, int w, int h, string colorHex)> DetectVisualInteractiveBoxes(
        SD.Bitmap bmp, int originX, int originY, int clientLocalX, int clientLocalY, int clientW, int clientH, int maxBoxes = 24)
    {
        var results = new List<(int x, int y, int w, int h, string colorHex)>();
        byte[] bgra = ExtractBgra32(bmp, out int w, out int h);
        int x0 = Math.Clamp(clientLocalX, 0, Math.Max(0, w - 1));
        int y0 = Math.Clamp(clientLocalY, 0, Math.Max(0, h - 1));
        int x1 = Math.Clamp(clientLocalX + Math.Max(1, clientW), x0 + 1, w);
        int y1 = Math.Clamp(clientLocalY + Math.Max(1, clientH), y0 + 1, h);

        int step = 4;
        int gw = Math.Max(1, (x1 - x0) / step);
        int gh = Math.Max(1, (y1 - y0) / step);
        bool[] mask = new bool[gw * gh];

        // Detect high-saturation interactive buttons/badges (e.g., Roblox Play blue, CTAs, colored icons)
        for (int gy = 0; gy < gh; gy++)
        {
            int py = Math.Min(y1 - 1, y0 + gy * step);
            int rowOff = py * w * 4;
            int gRow = gy * gw;
            for (int gx = 0; gx < gw; gx++)
            {
                int px = Math.Min(x1 - 1, x0 + gx * step);
                int idx = rowOff + px * 4;
                int pb = bgra[idx], pg = bgra[idx + 1], pr = bgra[idx + 2];
                int maxC = Math.Max(pr, Math.Max(pg, pb));
                int minC = Math.Min(pr, Math.Min(pg, pb));
                int sat = maxC - minC;
                if (sat >= 90 && maxC >= 120) mask[gRow + gx] = true;
            }
        }

        bool[] visited = new bool[gw * gh];
        var q = new Queue<int>();
        var candidates = new List<(int x, int y, int bw, int bh, int area, string hex)>();

        for (int i = 0; i < mask.Length; i++)
        {
            if (!mask[i] || visited[i]) continue;
            visited[i] = true;
            q.Enqueue(i);
            int minX = int.MaxValue, minY = int.MaxValue, maxX = int.MinValue, maxY = int.MinValue;
            int count = 0;
            long sr = 0, sg = 0, sb = 0;

            while (q.Count > 0)
            {
                int cur = q.Dequeue();
                int gx = cur % gw;
                int gy = cur / gw;
                if (gx < minX) minX = gx;
                if (gy < minY) minY = gy;
                if (gx > maxX) maxX = gx;
                if (gy > maxY) maxY = gy;
                count++;
                int px = Math.Min(x1 - 1, x0 + gx * step);
                int py = Math.Min(y1 - 1, y0 + gy * step);
                int idx = (py * w + px) * 4;
                sb += bgra[idx]; sg += bgra[idx + 1]; sr += bgra[idx + 2];

                if (gx > 0 && mask[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = true; q.Enqueue(cur - 1); }
                if (gx + 1 < gw && mask[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = true; q.Enqueue(cur + 1); }
                if (gy > 0 && mask[cur - gw] && !visited[cur - gw]) { visited[cur - gw] = true; q.Enqueue(cur - gw); }
                if (gy + 1 < gh && mask[cur + gw] && !visited[cur + gw]) { visited[cur + gw] = true; q.Enqueue(cur + gw); }
            }

            int bw = (maxX - minX + 1) * step;
            int bh = (maxY - minY + 1) * step;
            int area = count * step * step;
            // Filter out tiny noise and huge background regions
            if (bw < 24 || bh < 18 || bw > (x1 - x0) * 0.75 || bh > (y1 - y0) * 0.65 || area < 350) continue;
            string hex = $"#{(int)(sr / count):X2}{(int)(sg / count):X2}{(int)(sb / count):X2}";
            candidates.Add((originX + x0 + minX * step, originY + y0 + minY * step, bw, bh, area, hex));
        }

        foreach (var c in candidates.OrderByDescending(x => x.area).Take(Math.Clamp(maxBoxes, 1, 40)))
        {
            results.Add((c.x, c.y, c.bw, c.bh, c.hex));
        }
        return results;
    }
}
