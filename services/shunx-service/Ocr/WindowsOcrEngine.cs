using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading.Tasks;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using SD = System.Drawing;
using SDI = System.Drawing.Imaging;
using SWF = System.Windows.Forms;
using SakiroShunX.Native;

namespace SakiroShunX.Ocr;

internal sealed class OcrWordBox
{
    public string Text;
    public int X;
    public int Y;
    public int Width;
    public int Height;
    public int CenterX;
    public int CenterY;
}

internal sealed class OcrLineBox
{
    public string Text;
    public int X;
    public int Y;
    public int Width;
    public int Height;
    public int CenterX;
    public int CenterY;
    public List<OcrWordBox> Words = new();
}

internal static class WindowsOcrEngine
{
    private static OcrEngine CreateEngine()
    {
        var engine = OcrEngine.TryCreateFromUserProfileLanguages();
        if (engine != null) return engine;
        try { return OcrEngine.TryCreateFromLanguage(new Language("en-US")); } catch { return null; }
    }

    public static bool IsBitmapBlankOrBlack(SD.Bitmap bmp)
    {
        if (bmp == null || bmp.Width <= 0 || bmp.Height <= 0) return true;
        int stepX = Math.Max(1, bmp.Width / 14);
        int stepY = Math.Max(1, bmp.Height / 14);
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

    public static SD.Bitmap CaptureWindowBitmap(IntPtr hwnd, out Win32.RECT rect, out string captureMode, string reqCaptureMode = "auto")
    {
        captureMode = "none";
        string reqMode = (reqCaptureMode ?? "auto").Trim().ToLowerInvariant();
        if (hwnd == IntPtr.Zero)
        {
            var prim = SWF.Screen.PrimaryScreen ?? (SWF.Screen.AllScreens.Length > 0 ? SWF.Screen.AllScreens[0] : null);
            if (prim == null) { rect = default; return null; }
            rect = new Win32.RECT { left = prim.Bounds.Left, top = prim.Bounds.Top, right = prim.Bounds.Right, bottom = prim.Bounds.Bottom };
            var fullBmp = new SD.Bitmap(rect.Width, rect.Height, SDI.PixelFormat.Format32bppPArgb);
            using (var g = SD.Graphics.FromImage(fullBmp))
                g.CopyFromScreen(rect.left, rect.top, 0, 0, new SD.Size(rect.Width, rect.Height), SD.CopyPixelOperation.SourceCopy);
            captureMode = "desktop_primary";
            return fullBmp;
        }

        if (!Win32.GetWindowRect(hwnd, out rect) || rect.Width <= 0 || rect.Height <= 0)
        {
            rect = default;
            return null;
        }

        bool isForeground = Win32.GetForegroundWindow() == hwnd;
        bool tryForegroundFirst = reqMode == "foreground" || (reqMode == "auto" && isForeground);

        var bmp = new SD.Bitmap(rect.Width, rect.Height, SDI.PixelFormat.Format32bppPArgb);
        if (tryForegroundFirst && !Win32.IsIconic(hwnd))
        {
            using (var gFg = SD.Graphics.FromImage(bmp))
                gFg.CopyFromScreen(rect.left, rect.top, 0, 0, new SD.Size(rect.Width, rect.Height), SD.CopyPixelOperation.SourceCopy);
            captureMode = reqMode == "foreground" ? "foreground_screen" : "auto_foreground_screen";
            return bmp;
        }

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

        if (reqMode != "background" && (IsBitmapBlankOrBlack(bmp) || SakiroShunX.Capture.ScreenCaptureEngine.IsBitmapBlankOrFlat(bmp)) && !Win32.IsIconic(hwnd))
        {
            using (var gFallback = SD.Graphics.FromImage(bmp))
                gFallback.CopyFromScreen(rect.left, rect.top, 0, 0, new SD.Size(rect.Width, rect.Height), SD.CopyPixelOperation.SourceCopy);
            captureMode = IsBitmapBlankOrBlack(bmp) ? "capture_black" : "desktop_region_fallback";
        }
        return bmp;
    }

    private static (SoftwareBitmap soft, int scale, int offsetX, int offsetY) ConvertBitmapForOcr(SD.Bitmap src, string preset, Rectangle? cropRegion)
    {
        int x0 = cropRegion.HasValue ? Math.Clamp(cropRegion.Value.X, 0, Math.Max(0, src.Width - 1)) : 0;
        int y0 = cropRegion.HasValue ? Math.Clamp(cropRegion.Value.Y, 0, Math.Max(0, src.Height - 1)) : 0;
        int x1 = cropRegion.HasValue ? Math.Clamp(cropRegion.Value.Right, x0 + 1, src.Width) : src.Width;
        int y1 = cropRegion.HasValue ? Math.Clamp(cropRegion.Value.Bottom, y0 + 1, src.Height) : src.Height;
        int rw = x1 - x0;
        int rh = y1 - y0;

        string p = (preset ?? "default").Trim().ToLowerInvariant();
        bool isPixel = p is "pixel_hud" or "minecraft_f3";
        int scale = isPixel ? (rw * rh <= 900_000 ? 3 : 2) : 1;

        if (scale == 1 && !cropRegion.HasValue)
        {
            return (ConvertBitmapDirectToSoftwareBitmap(src), 1, 0, 0);
        }

        int dw = Math.Max(8, rw * scale);
        int dh = Math.Max(8, rh * scale);
        using var work = new SD.Bitmap(dw, dh, SDI.PixelFormat.Format32bppPArgb);
        using (var g = SD.Graphics.FromImage(work))
        {
            g.InterpolationMode = isPixel
                ? System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor
                : System.Drawing.Drawing2D.InterpolationMode.Bilinear;
            g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.Half;
            g.DrawImage(src, new Rectangle(0, 0, dw, dh), new Rectangle(x0, y0, rw, rh), GraphicsUnit.Pixel);
        }

        if (isPixel)
        {
            var data = work.LockBits(new Rectangle(0, 0, dw, dh), SDI.ImageLockMode.ReadWrite, SDI.PixelFormat.Format32bppPArgb);
            try
            {
                int rowBytes = dw * 4;
                byte[] pixels = new byte[rowBytes * dh];
                for (int y = 0; y < dh; y++)
                {
                    IntPtr rowPtr = IntPtr.Add(data.Scan0, y * data.Stride);
                    Marshal.Copy(rowPtr, pixels, y * rowBytes, rowBytes);
                }
                for (int i = 0; i < pixels.Length; i += 4)
                {
                    int b = pixels[i], gr = pixels[i + 1], r = pixels[i + 2];
                    int lum = (int)(0.299 * r + 0.587 * gr + 0.114 * b);
                    int maxC = Math.Max(r, Math.Max(gr, b));
                    // Light/colored HUD text over translucent dark F3 backdrop -> crisp white on black
                    byte v = (lum >= 145 || maxC >= 185) ? (byte)255 : (byte)Math.Max(0, lum - 75);
                    pixels[i] = v;
                    pixels[i + 1] = v;
                    pixels[i + 2] = v;
                    pixels[i + 3] = 255;
                }
                var soft = SoftwareBitmap.CreateCopyFromBuffer(
                    pixels.AsBuffer(),
                    BitmapPixelFormat.Bgra8,
                    dw, dh,
                    BitmapAlphaMode.Premultiplied);
                return (soft, scale, x0, y0);
            }
            finally
            {
                work.UnlockBits(data);
            }
        }

        return (ConvertBitmapDirectToSoftwareBitmap(work), scale, x0, y0);
    }

    private static SoftwareBitmap ConvertBitmapDirectToSoftwareBitmap(SD.Bitmap src)
    {
        var rect = new Rectangle(0, 0, src.Width, src.Height);
        var data = src.LockBits(rect, SDI.ImageLockMode.ReadOnly, SDI.PixelFormat.Format32bppPArgb);
        try
        {
            int stride = Math.Abs(data.Stride);
            int byteCount = stride * src.Height;
            byte[] pixels = new byte[byteCount];
            if (data.Stride == src.Width * 4)
            {
                Marshal.Copy(data.Scan0, pixels, 0, byteCount);
            }
            else
            {
                int rowBytes = src.Width * 4;
                pixels = new byte[rowBytes * src.Height];
                for (int y = 0; y < src.Height; y++)
                {
                    IntPtr rowPtr = IntPtr.Add(data.Scan0, y * data.Stride);
                    Marshal.Copy(rowPtr, pixels, y * rowBytes, rowBytes);
                }
            }
            return SoftwareBitmap.CreateCopyFromBuffer(
                pixels.AsBuffer(),
                BitmapPixelFormat.Bgra8,
                src.Width,
                src.Height,
                BitmapAlphaMode.Premultiplied);
        }
        finally
        {
            src.UnlockBits(data);
        }
    }

    public static async Task<(bool ok, string text, List<OcrLineBox> lines, List<OcrWordBox> words, string language, string captureMode, long captureMs, long ocrMs, string error)> RecognizeWindowAsync(
        IntPtr hwnd,
        string reqCaptureMode = "auto",
        string preset = "default",
        Rectangle? cropRegion = null)
    {
        var r = await RecognizeWindowWithMetaAsync(hwnd, reqCaptureMode, preset, cropRegion).ConfigureAwait(false);
        return (r.ok, r.text, r.lines, r.words, r.language, r.captureMode, r.captureMs, r.ocrMs, r.error);
    }

    public static async Task<(bool ok, string text, List<OcrLineBox> lines, List<OcrWordBox> words, string language, string captureMode, long captureMs, long ocrMs, string error, Win32.RECT captureRect, int ocrScale, int offX, int offY)> RecognizeWindowWithMetaAsync(
        IntPtr hwnd,
        string reqCaptureMode = "auto",
        string preset = "default",
        Rectangle? cropRegion = null)
    {
        IntPtr privacyCheckHwnd = hwnd != IntPtr.Zero ? hwnd : Win32.GetForegroundWindow();
        if (Win32.IsPrivacyExcludedWindow(privacyCheckHwnd, out string privTitle))
            return (false, "", new List<OcrLineBox>(), new List<OcrWordBox>(), "", "privacy_excluded", 0, 0, $"OCR omitido por privacidad en ventana protegida ({privTitle}).", default, 1, 0, 0);

        var engine = CreateEngine();
        if (engine == null)
            return (false, "", new List<OcrLineBox>(), new List<OcrWordBox>(), "", "none", 0, 0, "Windows.Media.Ocr no disponible en este sistema.", default, 1, 0, 0);

        var capSw = Stopwatch.StartNew();
        using var bmp = CaptureWindowBitmap(hwnd, out var rect, out string captureMode, reqCaptureMode);
        long captureMs = capSw.ElapsedMilliseconds;
        if (bmp == null)
            return (false, "", new List<OcrLineBox>(), new List<OcrWordBox>(), "", captureMode, captureMs, 0, "Ventana no válida para OCR.", rect, 1, 0, 0);
        if (captureMode == "capture_black")
            return (false, "", new List<OcrLineBox>(), new List<OcrWordBox>(), "", captureMode, captureMs, 0, "CAPTURE_BLACK: la ventana devolvió imagen negra o minimizada.", rect, 1, 0, 0);

        var ocrSw = Stopwatch.StartNew();
        var (softBmp, scale, offX, offY) = ConvertBitmapForOcr(bmp, preset, cropRegion);
        OcrResult result;
        using (softBmp)
        {
            result = await engine.RecognizeAsync(softBmp);
        }
        long ocrMs = ocrSw.ElapsedMilliseconds;

        var words = new List<OcrWordBox>();
        var lines = new List<OcrLineBox>();
        var lineTexts = new List<string>();

        foreach (var line in result.Lines)
        {
            if (!string.IsNullOrWhiteSpace(line.Text)) lineTexts.Add(line.Text);
            var lineWords = new List<OcrWordBox>();
            int minX = int.MaxValue, minY = int.MaxValue, maxX = int.MinValue, maxY = int.MinValue;

            foreach (var w in line.Words)
            {
                var r = w.BoundingRect;
                int sx = rect.left + offX + (int)Math.Round(r.X / (double)scale);
                int sy = rect.top + offY + (int)Math.Round(r.Y / (double)scale);
                int sw = Math.Max(1, (int)Math.Round(r.Width / (double)scale));
                int sh = Math.Max(1, (int)Math.Round(r.Height / (double)scale));
                var wb = new OcrWordBox
                {
                    Text = w.Text,
                    X = sx,
                    Y = sy,
                    Width = sw,
                    Height = sh,
                    CenterX = sx + sw / 2,
                    CenterY = sy + sh / 2
                };
                words.Add(wb);
                lineWords.Add(wb);
                if (sx < minX) minX = sx;
                if (sy < minY) minY = sy;
                if (sx + sw > maxX) maxX = sx + sw;
                if (sy + sh > maxY) maxY = sy + sh;
            }

            if (lineWords.Count > 0)
            {
                int lw = Math.Max(1, maxX - minX);
                int lh = Math.Max(1, maxY - minY);
                lines.Add(new OcrLineBox
                {
                    Text = line.Text ?? "",
                    X = minX,
                    Y = minY,
                    Width = lw,
                    Height = lh,
                    CenterX = minX + lw / 2,
                    CenterY = minY + lh / 2,
                    Words = lineWords
                });
            }
        }

        string fullText = lineTexts.Count > 0 ? string.Join("\n", lineTexts) : (result.Text ?? "");
        return (true, fullText, lines, words, engine.RecognizerLanguage?.LanguageTag ?? "unknown", captureMode, captureMs, ocrMs, null, rect, scale, offX, offY);
    }

    public static (string normalized, double confidence, bool modified) NormalizeNumericToken(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return ("", 0.0, false);
        string t = raw.Trim();
        int digitCount = 0;
        int mappableCount = 0;
        var chars = t.ToCharArray();
        for (int i = 0; i < chars.Length; i++)
        {
            char c = chars[i];
            if (char.IsDigit(c)) digitCount++;
            else if (c is 'S' or 's' or 'O' or 'o' or 'Q' or 'I' or 'l' or '|' or 'B' or 'Z' or 'z' or 'G') mappableCount++;
            else if (c is ',' or '.' or '/' or ':' or '-' or '+' or 'x' or 'X') continue;
            else return (t, 0.3, false);
        }
        if (digitCount == 0 && mappableCount == 0) return (t, 0.2, false);
        // Only normalize when token is mostly numeric (prevents corrupting regular words like "SO" or "IS")
        if (digitCount == 0 && t.Length > 2) return (t, 0.25, false);
        if (digitCount + mappableCount < Math.Max(1, t.Length / 2)) return (t, 0.35, false);

        bool modified = false;
        for (int i = 0; i < chars.Length; i++)
        {
            char orig = chars[i];
            char mapped = orig switch
            {
                'S' => '8',
                's' => '5',
                'O' or 'o' or 'Q' => '0',
                'I' or 'l' or '|' => '1',
                'B' => '8',
                'Z' or 'z' => '2',
                'G' => '6',
                _ => orig
            };
            if (mapped != orig) { chars[i] = mapped; modified = true; }
        }
        string norm = new string(chars);
        double conf = modified ? (digitCount > 0 ? 0.78 : 0.55) : 0.96;
        return (norm, Math.Round(conf, 2), modified);
    }

    public static async Task<object> ReadWindowTextOcrAsync(
        IntPtr hwnd,
        bool compact = false,
        bool includeWordsFlag = false,
        bool includeText = false,
        string reqCaptureMode = "auto",
        string preset = "default",
        Rectangle? cropRegion = null,
        bool numericMode = false)
    {
        var sw = Stopwatch.StartNew();
        var (ok, text, lines, words, lang, capMode, capMs, ocrMs, err, capRect, ocrScale, offX, offY) = await RecognizeWindowWithMetaAsync(hwnd, reqCaptureMode, preset, cropRegion).ConfigureAwait(false);
        if (!ok)
        {
            return new
            {
                ok = false,
                hwnd = (long)hwnd,
                error_code = capMode == "capture_black" ? "CAPTURE_BLACK" : capMode == "privacy_excluded" ? "PRIVACY_EXCLUDED" : "OCR_ERROR",
                error = err,
                capture_mode_used = capMode,
                capture_ms = capMs,
                ocr_ms = ocrMs
            };
        }

        if (compact)
        {
            var primC = SWF.Screen.PrimaryScreen;
            int cOx = primC?.Bounds.Left ?? 0;
            int cOy = primC?.Bounds.Top ?? 0;
            int cW = Math.Max(1, primC?.Bounds.Width ?? 1920);
            int cH = Math.Max(1, primC?.Bounds.Height ?? 1080);
            int capBoxes = Math.Min(lines.Count, 120);
            var compactLines = new List<object>(capBoxes);
            var compactBoxes = new List<object>(capBoxes);
            for (int i = 0; i < capBoxes; i++)
            {
                var l = lines[i];
                int nx = Math.Clamp((int)Math.Round((l.CenterX - cOx) * 1000.0 / cW), 0, 1000);
                int ny = Math.Clamp((int)Math.Round((l.CenterY - cOy) * 1000.0 / cH), 0, 1000);
                if (numericMode)
                {
                    var (normText, normConf, _) = NormalizeNumericToken(l.Text);
                    compactLines.Add(new { text = normText, raw_text = l.Text, normalized_text = normText, confidence = normConf, x = l.X, y = l.Y, w = l.Width, h = l.Height, cx = l.CenterX, cy = l.CenterY, screen_x = l.CenterX, screen_y = l.CenterY, nx, ny });
                    compactBoxes.Add(new { text = normText, raw_text = l.Text, normalized_text = normText, confidence = normConf, x = l.X, y = l.Y, w = l.Width, h = l.Height, cx = l.CenterX, cy = l.CenterY, screen_x = l.CenterX, screen_y = l.CenterY, nx, ny });
                }
                else
                {
                    compactLines.Add(new { text = l.Text, x = l.X, y = l.Y, w = l.Width, h = l.Height, cx = l.CenterX, cy = l.CenterY, screen_x = l.CenterX, screen_y = l.CenterY, nx, ny });
                    compactBoxes.Add(new { text = l.Text, x = l.X, y = l.Y, w = l.Width, h = l.Height, cx = l.CenterX, cy = l.CenterY, screen_x = l.CenterX, screen_y = l.CenterY, nx, ny });
                }
            }
            float dpiC = 1.0f;
            if (hwnd != IntPtr.Zero) { try { uint dpi = Win32.GetDpiForWindow(hwnd); if (dpi >= 96) dpiC = dpi / 96.0f; } catch { } }
            return new
            {
                ok = true,
                hwnd = (long)hwnd,
                backend_used = "windows_media_ocr",
                space = "screen",
                origin_x = capRect.left + offX,
                origin_y = capRect.top + offY,
                scale_x = Math.Round(1.0 / Math.Max(1, ocrScale), 4),
                scale_y = Math.Round(1.0 / Math.Max(1, ocrScale), 4),
                dpi_scale = Math.Round(dpiC, 2),
                window_rect = new { x = capRect.left, y = capRect.top, width = capRect.Width, height = capRect.Height },
                space_rect = new { x = cOx, y = cOy, w = cW, h = cH },
                capture_mode = capMode,
                capture_mode_used = capMode,
                preset,
                numeric_mode = numericMode,
                ocr_preprocessing = (preset == "pixel_hud" || preset == "minecraft_f3") ? "upscale_2x_3x_adaptive_threshold" : "native",
                ocr_language = lang,
                capture_ms = capMs,
                ocr_ms = ocrMs,
                read_ms = sw.ElapsedMilliseconds,
                line_count = lines.Count,
                word_count = words.Count,
                lines = compactLines,
                boxes = compactBoxes,
                text
            };
        }

        bool includeWords = includeWordsFlag;
        var lineDtos = new List<object>(lines.Count);
        foreach (var l in lines)
        {
            lineDtos.Add(new { text = l.Text, cx = l.CenterX, cy = l.CenterY, x = l.X, y = l.Y, width = l.Width, height = l.Height });
        }

        List<object> wordDtos = null;
        if (includeWords)
        {
            wordDtos = new List<object>(words.Count);
            foreach (var w in words)
                wordDtos.Add(new { text = w.Text, cx = w.CenterX, cy = w.CenterY, x = w.X, y = w.Y, width = w.Width, height = w.Height });
        }

        object windowRect = null;
        int normOrigX = 0, normOrigY = 0, normW = 1920, normH = 1080;
        float dpiScale = 1.0f;
        if (hwnd != IntPtr.Zero && capRect.Width > 0 && capRect.Height > 0)
        {
            windowRect = new { x = capRect.left, y = capRect.top, width = capRect.Width, height = capRect.Height };
            normOrigX = capRect.left;
            normOrigY = capRect.top;
            normW = Math.Max(1, capRect.Width);
            normH = Math.Max(1, capRect.Height);
            try { uint dpi = Win32.GetDpiForWindow(hwnd); if (dpi >= 96) dpiScale = dpi / 96.0f; } catch { }
        }
        else
        {
            var prim = SWF.Screen.PrimaryScreen;
            if (prim != null)
            {
                normOrigX = prim.Bounds.Left;
                normOrigY = prim.Bounds.Top;
                normW = Math.Max(1, prim.Bounds.Width);
                normH = Math.Max(1, prim.Bounds.Height);
            }
        }

        // Normalized boxes (0..1000) for direct click/move correlation across DPI/monitors
        var boxDtos = new List<object>(lines.Count);
        foreach (var l in lines)
        {
            int nx = Math.Clamp((int)Math.Round((l.CenterX - normOrigX) * 1000.0 / normW), 0, 1000);
            int ny = Math.Clamp((int)Math.Round((l.CenterY - normOrigY) * 1000.0 / normH), 0, 1000);
            boxDtos.Add(new { text = l.Text, x = l.X, y = l.Y, w = l.Width, h = l.Height, cx = l.CenterX, cy = l.CenterY, screen_x = l.CenterX, screen_y = l.CenterY, nx, ny });
        }

        // Por defecto: líneas livianas (sin 'text' duplicado ni 'words'). include_text/include_words amplían la salida.
        var result = new Dictionary<string, object>
        {
            ["ok"] = true,
            ["hwnd"] = (long)hwnd,
            ["backend_used"] = "windows_media_ocr",
            ["space"] = "screen",
            ["coord_space"] = "screen",
            ["origin_x"] = capRect.left + offX,
            ["origin_y"] = capRect.top + offY,
            ["scale_x"] = Math.Round(1.0 / Math.Max(1, ocrScale), 4),
            ["scale_y"] = Math.Round(1.0 / Math.Max(1, ocrScale), 4),
            ["dpi_scale"] = Math.Round(dpiScale, 2),
            ["space_rect"] = new { x = normOrigX, y = normOrigY, w = normW, h = normH },
            ["window_rect"] = windowRect,
            ["capture_mode"] = capMode,
            ["capture_mode_used"] = capMode,
            ["preset"] = preset,
            ["ocr_language"] = lang,
            ["capture_ms"] = capMs,
            ["ocr_ms"] = ocrMs,
            ["read_ms"] = sw.ElapsedMilliseconds,
            ["line_count"] = lines.Count,
            ["word_count"] = words.Count,
            ["lines"] = lineDtos,
            ["boxes"] = boxDtos
        };
        if (includeText) result["text"] = text;
        if (wordDtos != null) result["words"] = wordDtos;
        return result;
    }

    private static int Levenshtein(string a, string b)
    {
        if (a.Length == 0) return b.Length;
        if (b.Length == 0) return a.Length;
        var d = new int[a.Length + 1, b.Length + 1];
        for (int i = 0; i <= a.Length; i++) d[i, 0] = i;
        for (int j = 0; j <= b.Length; j++) d[0, j] = j;
        for (int i = 1; i <= a.Length; i++)
        {
            for (int j = 1; j <= b.Length; j++)
            {
                int cost = a[i - 1] == b[j - 1] ? 0 : 1;
                d[i, j] = Math.Min(Math.Min(d[i - 1, j] + 1, d[i, j - 1] + 1), d[i - 1, j - 1] + cost);
            }
        }
        return d[a.Length, b.Length];
    }

    public static string NormalizeForMatch(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        string d = SanitizeUnicode(s).Normalize(System.Text.NormalizationForm.FormD);
        var sb = new System.Text.StringBuilder(d.Length);
        foreach (char c in d)
        {
            var cat = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c);
            if (cat == System.Globalization.UnicodeCategory.NonSpacingMark) continue;
            if (char.IsLetterOrDigit(c)) sb.Append(char.ToLowerInvariant(c));
            else if (char.IsWhiteSpace(c)) sb.Append(' ');
        }
        return sb.ToString().Trim();
    }

    private static OcrWordBox FromLine(OcrLineBox l) =>
        new OcrWordBox { Text = l.Text, X = l.X, Y = l.Y, Width = l.Width, Height = l.Height, CenterX = l.CenterX, CenterY = l.CenterY };

    private static OcrWordBox Union(List<OcrWordBox> ws)
    {
        int minX = int.MaxValue, minY = int.MaxValue, maxX = int.MinValue, maxY = int.MinValue;
        foreach (var w in ws)
        {
            minX = Math.Min(minX, w.X); minY = Math.Min(minY, w.Y);
            maxX = Math.Max(maxX, w.X + w.Width); maxY = Math.Max(maxY, w.Y + w.Height);
        }
        int width = Math.Max(1, maxX - minX), height = Math.Max(1, maxY - minY);
        return new OcrWordBox
        {
            Text = string.Join(" ", ws.ConvertAll(w => w.Text)),
            X = minX, Y = minY, Width = width, Height = height,
            CenterX = minX + width / 2, CenterY = minY + height / 2
        };
    }

    private static int FuzzyBudget(int len) => len >= 9 ? 2 : len >= 5 ? 1 : 0;

    public static OcrWordBox MatchQuery(List<OcrLineBox> lines, List<OcrWordBox> words, string query)
    {
        string qn = NormalizeForMatch(query);
        if (qn.Length == 0) return null;
        var qTokens = qn.Split(' ', StringSplitOptions.RemoveEmptyEntries);

        // 1. Frase exacta (normalizada) como span de palabras consecutivas dentro de una línea.
        foreach (var l in lines)
        {
            var nw = l.Words.ConvertAll(w => NormalizeForMatch(w.Text));
            for (int i = 0; i + qTokens.Length <= nw.Count; i++)
            {
                bool all = true;
                for (int k = 0; k < qTokens.Length && all; k++) all = nw[i + k] == qTokens[k];
                if (all) return Union(l.Words.GetRange(i, qTokens.Length));
            }
        }
        // 2. Línea completa igual / contiene la consulta (normalizada).
        foreach (var l in lines) if (NormalizeForMatch(l.Text) == qn) return FromLine(l);
        foreach (var l in lines)
        {
            if (qTokens.Length > 1 && NormalizeForMatch(l.Text).Contains(qn)) return FromLine(l);
        }
        // 3. Palabra que contiene / empieza por la consulta (consulta de 1 token, ≥3 letras).
        if (qTokens.Length == 1 && qn.Length >= 3)
        {
            foreach (var w in words) if (NormalizeForMatch(w.Text).StartsWith(qn)) return w;
            foreach (var w in words) if (NormalizeForMatch(w.Text).Contains(qn)) return w;
        }
        // 4. Fuzzy tolerante a ruido OCR (presupuesto proporcional a la longitud).
        if (qTokens.Length == 1)
        {
            int budget = FuzzyBudget(qn.Length);
            if (budget > 0)
            {
                OcrWordBox best = null; int bestDist = budget + 1;
                foreach (var w in words)
                {
                    string wn = NormalizeForMatch(w.Text);
                    if (Math.Abs(wn.Length - qn.Length) > budget) continue;
                    int dist = Levenshtein(wn, qn);
                    if (dist < bestDist) { bestDist = dist; best = w; }
                }
                if (best != null) return best;
            }
        }
        else
        {
            int budget = FuzzyBudget(qn.Length);
            if (budget > 0)
            {
                OcrWordBox best = null; int bestDist = budget + 1;
                foreach (var l in lines)
                {
                    var nw = l.Words.ConvertAll(w => NormalizeForMatch(w.Text));
                    for (int i = 0; i + qTokens.Length <= nw.Count; i++)
                    {
                        string span = string.Join(" ", nw.GetRange(i, qTokens.Length));
                        int dist = Levenshtein(span, qn);
                        if (dist < bestDist) { bestDist = dist; best = Union(l.Words.GetRange(i, qTokens.Length)); }
                    }
                }
                if (best != null) return best;
            }
        }
        return null;
    }

    public static async Task<OcrWordBox> FindTextBoxAsync(IntPtr hwnd, string query)
    {
        if (string.IsNullOrWhiteSpace(query)) return null;
        var (ok, _, lines, words, _, _, _, _, _) = await RecognizeWindowAsync(hwnd).ConfigureAwait(false);
        if (!ok || (words.Count == 0 && lines.Count == 0)) return null;
        return MatchQuery(lines, words, query);
    }

    public static OcrWordBox FindContrastCloseOrButtonFallback(IntPtr hwnd, string query)
    {
        using var bmp = CaptureWindowBitmap(hwnd, out var rect, out var mode);
        if (bmp == null || mode == "capture_black") return null;

        string q = (query ?? "").Trim().ToLowerInvariant();
        bool isCloseHint = q == "x" || q == "close" || q == "cerrar" || q == "top_right_close";
        if (!isCloseHint) return null;

        // Scan top-right 140x56 region for a high-contrast button/X glyph
        int scanW = Math.Min(140, bmp.Width);
        int scanH = Math.Min(56, bmp.Height);
        int startX = Math.Max(0, bmp.Width - scanW);
        int startY = 0;

        // Compute background luminance from top-center sample
        var bgSample = bmp.GetPixel(Math.Max(0, bmp.Width / 2), Math.Min(12, bmp.Height - 1));
        int bgLum = (bgSample.R + bgSample.G + bgSample.B) / 3;

        int sumX = 0, sumY = 0, count = 0;
        for (int y = startY + 6; y < scanH - 4; y += 2)
        {
            for (int x = startX + 4; x < bmp.Width - 6; x += 2)
            {
                var px = bmp.GetPixel(x, y);
                int lum = (px.R + px.G + px.B) / 3;
                bool isRedAccent = px.R > 180 && px.G < 95 && px.B < 95;
                if (isRedAccent || Math.Abs(lum - bgLum) > 70)
                {
                    sumX += x;
                    sumY += y;
                    count++;
                }
            }
        }
        if (count < 4) return null;

        int cx = rect.left + (sumX / count);
        int cy = rect.top + (sumY / count);
        return new OcrWordBox
        {
            Text = query,
            X = cx - 12,
            Y = cy - 12,
            Width = 24,
            Height = 24,
            CenterX = cx,
            CenterY = cy
        };
    }

    private static string SanitizeUnicode(string input)
    {
        if (string.IsNullOrEmpty(input)) return string.Empty;
        var sb = new System.Text.StringBuilder(input.Length);
        for (int i = 0; i < input.Length; i++)
        {
            char c = input[i];
            if (char.IsHighSurrogate(c))
            {
                if (i + 1 < input.Length && char.IsLowSurrogate(input[i + 1])) { sb.Append(c); sb.Append(input[++i]); }
            }
            else if (!char.IsLowSurrogate(c)) { sb.Append(c); }
        }
        return sb.ToString();
    }
}
