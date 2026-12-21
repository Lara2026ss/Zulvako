using System;
using ZulvakoPulseX.Native;

namespace ZulvakoPulseX.Overlay;

internal sealed partial class SkydiveHudWindow
{
    private const int HOTKEY_ID_HUD_TOGGLE = 0x5A50;
    private bool _hotkeyRegistered;
    private string _registeredHotkeySpec = "Ctrl+Alt+Shift+P";

    private void RegisterConfiguredHotkey(string spec)
    {
        if (_hwnd == IntPtr.Zero) return;
        string clean = string.IsNullOrWhiteSpace(spec) ? "Ctrl+Alt+Shift+P" : spec.Trim();
        if (_hotkeyRegistered && string.Equals(_registeredHotkeySpec, clean, StringComparison.OrdinalIgnoreCase))
            return;
        if (_hotkeyRegistered)
        {
            try { Win32.UnregisterHotKey(_hwnd, HOTKEY_ID_HUD_TOGGLE); } catch { }
            _hotkeyRegistered = false;
        }
        uint mods = Win32.MOD_NOREPEAT;
        uint vk = 'P';
        foreach (string part in clean.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            string p = part.ToUpperInvariant();
            if (p is "CTRL" or "CONTROL") mods |= Win32.MOD_CONTROL;
            else if (p == "ALT") mods |= Win32.MOD_ALT;
            else if (p == "SHIFT") mods |= Win32.MOD_SHIFT;
            else if (p == "WIN") mods |= Win32.MOD_WIN;
            else if (p.Length == 1 && ((p[0] >= 'A' && p[0] <= 'Z') || (p[0] >= '0' && p[0] <= '9'))) vk = p[0];
        }
        _hotkeyRegistered = Win32.RegisterHotKey(_hwnd, HOTKEY_ID_HUD_TOGGLE, mods, vk);
        _registeredHotkeySpec = clean;
    }

    public object ApplyConfig(PulseConfigSnapshot cfg, bool showFeedback = false)
    {
        EnsureStarted();
        bool envMute = string.Equals(Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD_MUTE"), "1", StringComparison.OrdinalIgnoreCase);
        HudAudioMixer.SetMuted(envMute || !cfg.HudSoundEnabled);
        InvokeUi(() =>
        {
            RegisterConfiguredHotkey(cfg.HudHotkey);
            if (!cfg.HudEnabled || !cfg.PulseXEnabled)
            {
                lock (_stateLock)
                {
                    _liveActive = false;
                    _recordingActive = false;
                    _drawerOpen = false;
                    _phase = "idle";
                    _lifecycle = HudLifecycleState.Hidden;
                    _curAlpha = 0f;
                    _animTimer?.Stop();
                    Win32.ShowWindow(_hwnd, 0);
                    HudAudioMixer.StopLoop();
                }
            }
            else if (showFeedback)
            {
                SetHudState("acting", "Pulse X HUD: Activado", isRemote: false, ttlMs: 1400, iconKind: "gemini", source: "antigravity");
            }
        });
        TrayKillSwitch.RefreshMenuFromConfig();
        return PulseConfigManager.ToJsonDto(cfg);
    }

    private bool IsHudAllowedNow()
    {
        if (_permanentlyDismissed) return false;
        var cfg = PulseConfigManager.Load();
        return cfg.PulseXEnabled && cfg.HudEnabled;
    }
}
