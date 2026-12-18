using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices.WindowsRuntime;
using System.Threading.Tasks;
using Windows.Globalization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using SD = System.Drawing;
using SDI = System.Drawing.Imaging;
using ZalvryxPulseX.Native;

namespace ZalvryxPulseX.Ocr;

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

internal static class WindowsOcrEngine
{
    private static OcrEngine CreateEngine()
    {
        var engine = OcrEngine.TryCreateFromUserProfileLanguages();
        if (engine != null) return engine;
        try { return OcrEngine.TryCreateFromLanguage(new Language("en-US")); } catch { return null; }
    }

    private static SD.Bitmap CaptureWindowBitmap(IntPtr hwnd, out Win32.RECT rect)
    {
        if (hwnd == IntPtr.Zero || !Win32.GetWindowRect(hwnd, out rect) || rect.Width <= 0 || rect.Height <= 0)
        {
            rect = default;
            return null;
        }
        var bmp = new SD.Bitmap(rect.Width, rect.Height, SDI.PixelFormat.Format32bppArgb);
        using (var g = SD.Graphics.FromImage(bmp))
        {
            IntPtr hdc = g.GetHdc();
            bool printed = Win32.PrintWindow(hwnd, hdc, Win32.PW_RENDERFULLCONTENT);
            if (!printed) Win32.PrintWindow(hwnd, hdc, 0);
            g.ReleaseHdc(hdc);
        }
        return bmp;
    }

    public static async Task<(bool ok, string text, List<OcrWordBox> words, string language, string error)> RecognizeWindowAsync(IntPtr hwnd)
    {
        var engine = CreateEngine();
        if (engine == null)
            return (false, "", new List<OcrWordBox>(), "", "Windows.Media.Ocr no disponible en este sistema.");

        using var bmp = CaptureWindowBitmap(hwnd, out var rect);
        if (bmp == null)
            return (false, "", new List<OcrWordBox>(), "", "Ventana no válida para OCR.");

        using var ms = new MemoryStream();
        bmp.Save(ms, SDI.ImageFormat.Png);
        ms.Position = 0;

        var decoder = await BitmapDecoder.CreateAsync(ms.AsRandomAccessStream());
        using var softBmp = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
        var result = await engine.RecognizeAsync(softBmp);

        var words = new List<OcrWordBox>();
        var lineTexts = new List<string>();
        foreach (var line in result.Lines)
        {
            if (!string.IsNullOrWhiteSpace(line.Text)) lineTexts.Add(line.Text);
            foreach (var w in line.Words)
            {
                var r = w.BoundingRect;
                int sx = rect.left + (int)Math.Round(r.X);
                int sy = rect.top + (int)Math.Round(r.Y);
                int sw = Math.Max(1, (int)Math.Round(r.Width));
                int sh = Math.Max(1, (int)Math.Round(r.Height));
                words.Add(new OcrWordBox
                {
                    Text = w.Text,
                    X = sx,
                    Y = sy,
                    Width = sw,
                    Height = sh,
                    CenterX = sx + sw / 2,
                    CenterY = sy + sh / 2
                });
            }
        }

        string fullText = lineTexts.Count > 0 ? string.Join("\n", lineTexts) : (result.Text ?? "");
        return (true, fullText, words, engine.RecognizerLanguage?.LanguageTag ?? "unknown", null);
    }

    public static async Task<object> ReadWindowTextOcrAsync(IntPtr hwnd)
    {
        var sw = Stopwatch.StartNew();
        var (ok, text, words, lang, err) = await RecognizeWindowAsync(hwnd).ConfigureAwait(false);
        if (!ok) return new { ok = false, hwnd = (long)hwnd, error = err };
        return new
        {
            ok = true,
            hwnd = (long)hwnd,
            backend_used = "windows_media_ocr",
            ocr_language = lang,
            read_ms = sw.ElapsedMilliseconds,
            word_count = words.Count,
            text
        };
    }

    public static async Task<OcrWordBox> FindTextBoxAsync(IntPtr hwnd, string query)
    {
        if (string.IsNullOrWhiteSpace(query)) return null;
        var (ok, _, words, _, _) = await RecognizeWindowAsync(hwnd).ConfigureAwait(false);
        if (!ok || words.Count == 0) return null;
        string q = query.Trim();
        foreach (var w in words)
        {
            if (string.Equals(w.Text, q, StringComparison.OrdinalIgnoreCase)) return w;
        }
        foreach (var w in words)
        {
            if (w.Text.Contains(q, StringComparison.OrdinalIgnoreCase)) return w;
        }
        return null;
    }
}
