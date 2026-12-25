using System;
using System.IO;
using System.Text;
using System.Text.Json.Nodes;

namespace SakiroShunX.Overlay;

internal class PulseConfig
{
    public bool PulseXEnabled { get; set; } = true;
    public bool HudEnabled { get; set; } = true;
    public bool HudSoundEnabled { get; set; } = true;
    public string HudAnimationQuality { get; set; } = "ultra";
    public string HudHotkey { get; set; } = "Ctrl+Alt+Shift+P";
    public string UpdatedAt { get; set; } = DateTime.UtcNow.ToString("O");
}

internal sealed class PulseConfigSnapshot : PulseConfig { }

/// <summary>
/// Manages persistent user preferences in %LOCALAPPDATA%\SakiroHost\shunx-config.json
/// with fallback to %LOCALAPPDATA%\SakiroHost\pulse-config.json or %LOCALAPPDATA%\ZulvakoHost\pulse-config.json.
/// </summary>
internal static class PulseConfigManager
{
    private static readonly object Sync = new();
    private static PulseConfigSnapshot _cached;
    private static DateTime _lastReadUtc = DateTime.MinValue;

    public static string GetConfigPath()
    {
        string envOverride = Environment.GetEnvironmentVariable("SAKIRO_SHUNX_CONFIG_PATH")
            ?? Environment.GetEnvironmentVariable("ZULVAKO_PULSE_CONFIG_PATH");
        if (!string.IsNullOrWhiteSpace(envOverride))
            return Path.GetFullPath(envOverride.Trim());

        string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (string.IsNullOrWhiteSpace(localApp))
            localApp = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "AppData", "Local");

        string primary = Path.Combine(localApp, "SakiroHost", "shunx-config.json");
        if (File.Exists(primary)) return primary;

        string sakiroFallback = Path.Combine(localApp, "SakiroHost", "pulse-config.json");
        if (File.Exists(sakiroFallback)) return sakiroFallback;

        string zulvakoFallback = Path.Combine(localApp, "ZulvakoHost", "pulse-config.json");
        if (File.Exists(zulvakoFallback)) return zulvakoFallback;

        return primary;
    }

    public static PulseConfigSnapshot Load(bool forceDisk = false)
    {
        lock (Sync)
        {
            if (!forceDisk && _cached != null && (DateTime.UtcNow - _lastReadUtc).TotalMilliseconds < 750)
                return Clone(_cached);

            var snap = new PulseConfigSnapshot();
            string hudEnv = (Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD") ?? "").Trim().ToLowerInvariant();
            if (hudEnv is "off" or "0" or "false") snap.HudEnabled = false;
            if (string.Equals(Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD_MUTE"), "1", StringComparison.OrdinalIgnoreCase))
                snap.HudSoundEnabled = false;

            string path = GetConfigPath();
            try
            {
                if (File.Exists(path))
                {
                    string raw = File.ReadAllText(path, Encoding.UTF8);
                    if (JsonNode.Parse(raw) is JsonObject obj)
                    {
                        if (obj["pulse_x_enabled"] != null) snap.PulseXEnabled = obj["pulse_x_enabled"].GetValue<bool>();
                        if (obj["hud_enabled"] != null) snap.HudEnabled = obj["hud_enabled"].GetValue<bool>();
                        if (obj["hud_sound_enabled"] != null) snap.HudSoundEnabled = obj["hud_sound_enabled"].GetValue<bool>();
                        string q = (obj["hud_animation_quality"]?.GetValue<string>() ?? "ultra").Trim().ToLowerInvariant();
                        snap.HudAnimationQuality = q == "balanced" ? "balanced" : "ultra";
                        string hk = (obj["hud_hotkey"]?.GetValue<string>() ?? "").Trim();
                        if (!string.IsNullOrEmpty(hk)) snap.HudHotkey = hk;
                        string ua = obj["updated_at"]?.GetValue<string>();
                        if (!string.IsNullOrEmpty(ua)) snap.UpdatedAt = ua;
                    }
                }
            }
            catch { }

            _cached = snap;
            _lastReadUtc = DateTime.UtcNow;
            return Clone(snap);
        }
    }

    public static PulseConfigSnapshot Update(JsonObject patch)
    {
        lock (Sync)
        {
            var cur = Load(forceDisk: true);
            if (patch != null)
            {
                if (patch["toggle"]?.GetValue<bool>() == true) cur.HudEnabled = !cur.HudEnabled;
                if (patch["toggle_pulse"]?.GetValue<bool>() == true) cur.PulseXEnabled = !cur.PulseXEnabled;
                if (patch["toggle_sound"]?.GetValue<bool>() == true) cur.HudSoundEnabled = !cur.HudSoundEnabled;

                string mode = (patch["mode"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
                if (mode == "on") { cur.PulseXEnabled = true; cur.HudEnabled = true; }
                else if (mode == "off") { cur.HudEnabled = false; }
                else if (mode == "toggle") { cur.HudEnabled = !cur.HudEnabled; }

                if (patch["pulse_x_enabled"] != null) cur.PulseXEnabled = patch["pulse_x_enabled"].GetValue<bool>();
                if (patch["enabled"] != null && patch["hud_enabled"] == null) cur.HudEnabled = patch["enabled"].GetValue<bool>();
                if (patch["hud_enabled"] != null) cur.HudEnabled = patch["hud_enabled"].GetValue<bool>();
                if (patch["hud_sound_enabled"] != null) cur.HudSoundEnabled = patch["hud_sound_enabled"].GetValue<bool>();
                if (patch["sound"] != null) cur.HudSoundEnabled = patch["sound"].GetValue<bool>();

                string q = (patch["hud_animation_quality"]?.GetValue<string>() ?? patch["quality"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
                if (q is "ultra" or "balanced") cur.HudAnimationQuality = q;

                string hk = (patch["hud_hotkey"]?.GetValue<string>() ?? patch["hotkey"]?.GetValue<string>() ?? "").Trim();
                if (!string.IsNullOrEmpty(hk)) cur.HudHotkey = hk;
            }

            cur.UpdatedAt = DateTime.UtcNow.ToString("O");
            SaveInternal(cur);
            _cached = cur;
            _lastReadUtc = DateTime.UtcNow;
            return Clone(cur);
        }
    }

    private static void SaveInternal(PulseConfigSnapshot snap)
    {
        try
        {
            string path = GetConfigPath();
            string dir = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

            var doc = new JsonObject
            {
                ["pulse_x_enabled"] = snap.PulseXEnabled,
                ["hud_enabled"] = snap.HudEnabled,
                ["hud_sound_enabled"] = snap.HudSoundEnabled,
                ["hud_animation_quality"] = snap.HudAnimationQuality,
                ["hud_hotkey"] = snap.HudHotkey,
                ["updated_at"] = snap.UpdatedAt
            };
            string tmp = path + ".tmp";
            File.WriteAllText(tmp, doc.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = true }), Encoding.UTF8);
            File.Move(tmp, path, overwrite: true);
        }
        catch { }
    }

    public static object ToJsonDto(PulseConfig s) => new
    {
        pulse_x_enabled = s.PulseXEnabled,
        hud_enabled = s.HudEnabled,
        hud_sound_enabled = s.HudSoundEnabled,
        hud_animation_quality = s.HudAnimationQuality,
        hud_hotkey = s.HudHotkey,
        config_path = GetConfigPath(),
        updated_at = s.UpdatedAt
    };

    private static PulseConfigSnapshot Clone(PulseConfigSnapshot s) => new()
    {
        PulseXEnabled = s.PulseXEnabled,
        HudEnabled = s.HudEnabled,
        HudSoundEnabled = s.HudSoundEnabled,
        HudAnimationQuality = s.HudAnimationQuality,
        HudHotkey = s.HudHotkey,
        UpdatedAt = s.UpdatedAt
    };
}
