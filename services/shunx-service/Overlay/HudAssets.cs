using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Reflection;

namespace SakiroShunX.Overlay;

/// <summary>
/// Loads embedded audio & icon resources, picks the preferred system HUD font,
/// and dispatches sound effects through HudAudioMixer.
/// </summary>
internal static class HudAssets
{
    private static readonly Random Rng = new();
    private static readonly object IconSync = new();
    private static readonly Dictionary<string, Bitmap> IconCache = new(StringComparer.OrdinalIgnoreCase);
    private static bool _audioInitialized;
    private static bool _iconsLoaded;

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

    public static Bitmap GetIcon(string kind)
    {
        if (string.IsNullOrWhiteSpace(kind)) kind = "gemini";
        lock (IconSync)
        {
            EnsureIconsLoaded();
            if (IconCache.TryGetValue(kind.Trim(), out var bmp)) return bmp;
            if (IconCache.TryGetValue("gemini", out var fallback)) return fallback;
            return null;
        }
    }

    public static void DisposeIconCache()
    {
        lock (IconSync)
        {
            foreach (var kv in IconCache)
            {
                try { kv.Value?.Dispose(); } catch { }
            }
            IconCache.Clear();
            _iconsLoaded = false;
        }
    }

    private static void EnsureIconsLoaded()
    {
        if (_iconsLoaded) return;
        _iconsLoaded = true;
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            foreach (string resName in asm.GetManifestResourceNames())
            {
                if (!resName.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) continue;
                bool is3d = resName.Contains("icons3d.", StringComparison.OrdinalIgnoreCase);
                if (!is3d && !resName.Contains("icons.", StringComparison.OrdinalIgnoreCase)) continue;
                if (resName.EndsWith("_strip.png", StringComparison.OrdinalIgnoreCase)) continue;

                string key = Path.GetFileNameWithoutExtension(resName);
                int lastDot = key.LastIndexOf('.');
                if (lastDot >= 0) key = key[(lastDot + 1)..];

                using var stream = asm.GetManifestResourceStream(resName);
                if (stream == null) continue;
                var bmp = new Bitmap(stream);
                if (is3d || !IconCache.ContainsKey(key))
                {
                    if (IconCache.TryGetValue(key, out var prev)) prev.Dispose();
                    IconCache[key] = bmp;
                }
                else
                {
                    bmp.Dispose();
                }
            }
        }
        catch { }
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
        if (inverse) { PlaySfx("detransform", 0.58f, 180); return; }
        PlaySfx($"morph_{1 + Rng.Next(4)}", 0.52f, 180);
    }
}
