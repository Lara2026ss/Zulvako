using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using ZulvakoPulseX.Native;

namespace ZulvakoPulseX.Overlay;

/// <summary>
/// Loads embedded audio resources, picks the preferred system HUD font,
/// and dispatches task-adaptive / morph sound effects through HudAudioMixer.
/// </summary>
internal static class HudAssets
{
    private static readonly Random Rng = new();
    private static bool _audioInitialized;
    public static readonly string HudFontFamily = PickHudFont();

    public static void EnsureAudioInit()
    {
        var cfg = PulseConfigManager.Load();
        bool envMute = string.Equals(Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD_MUTE"), "1", StringComparison.OrdinalIgnoreCase);
        if (!_audioInitialized)
        {
            _audioInitialized = true;
            HudAudioMixer.Initialize(LoadEmbeddedSounds(), disabled: false);
        }
        HudAudioMixer.SetMuted(envMute || !cfg.HudSoundEnabled);
    }

    private static Dictionary<string, byte[]> LoadEmbeddedSounds()
    {
        var map = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            foreach (string resName in asm.GetManifestResourceNames())
            {
                if (!resName.EndsWith(".wav", StringComparison.OrdinalIgnoreCase)) continue;
                string key = Path.GetFileNameWithoutExtension(resName);
                int lastDot = key.LastIndexOf('.');
                if (lastDot >= 0) key = key[(lastDot + 1)..];
                using var stream = asm.GetManifestResourceStream(resName);
                if (stream == null) continue;
                using var ms = new MemoryStream();
                stream.CopyTo(ms);
                map[key] = ms.ToArray();
            }
        }
        catch { }
        return map;
    }

    private static string PickHudFont()
    {
        foreach (string name in new[] { "Segoe UI Variable Display", "Segoe UI Variable Text", "Segoe UI" })
        {
            try
            {
                using var ff = new FontFamily(name);
                if (ff.IsStyleAvailable(FontStyle.Regular)) return name;
            }
            catch { }
        }
        return "Segoe UI";
    }

    public static void PlaySfx(string key, float volume = 0.65f, int cooldownMs = 140)
    {
        string resolved = HudAudioMixer.ResolveEventKey(key);
        if (!string.IsNullOrEmpty(resolved))
            HudAudioMixer.PlayOneShot(resolved, volume, 0, cooldownMs);
    }

    public static void PlayMorphSfx(bool inverse)
    {
        if (inverse)
        {
            PlaySfx("detransform", 0.58f, 180);
            return;
        }
        PlaySfx($"morph_{1 + Rng.Next(4)}", 0.52f, 180);
    }

    public static void DumpFrameIfRequested(Bitmap bmp)
    {
        string dir = Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD_DUMP_DIR");
        if (string.IsNullOrEmpty(dir)) return;
        try
        {
            Directory.CreateDirectory(dir);
            bmp.Save(Path.Combine(dir, $"hud_{DateTime.UtcNow.Ticks}.png"), ImageFormat.Png);
        }
        catch { }
    }

    public static void PresentLayeredBitmap(IntPtr hwnd, Bitmap bmp, int x, int y)
    {
        IntPtr screenDc = Win32.GetDC(IntPtr.Zero);
        IntPtr memDc = Win32.CreateCompatibleDC(screenDc);
        IntPtr hBitmap = IntPtr.Zero;
        IntPtr oldBitmap = IntPtr.Zero;
        try
        {
            hBitmap = bmp.GetHbitmap(Color.FromArgb(0));
            oldBitmap = Win32.SelectObject(memDc, hBitmap);
            var size = new Win32.SIZE { cx = bmp.Width, cy = bmp.Height };
            var ptSrc = new Win32.POINT { X = 0, Y = 0 };
            var ptDst = new Win32.POINT { X = x, Y = y };
            var blend = new Win32.BLENDFUNCTION
            {
                BlendOp = Win32.AC_SRC_OVER,
                BlendFlags = 0,
                SourceConstantAlpha = 255,
                AlphaFormat = Win32.AC_SRC_ALPHA,
            };
            Win32.UpdateLayeredWindow(hwnd, screenDc, ref ptDst, ref size, memDc, ref ptSrc, 0, ref blend, Win32.ULW_ALPHA);
        }
        catch { }
        finally
        {
            if (oldBitmap != IntPtr.Zero) Win32.SelectObject(memDc, oldBitmap);
            if (hBitmap != IntPtr.Zero) Win32.DeleteObject(hBitmap);
            Win32.DeleteDC(memDc);
            Win32.ReleaseDC(IntPtr.Zero, screenDc);
        }
    }
}
