using System;
using SWF = System.Windows.Forms;
using ZalvryxPulseX.Native;

namespace ZalvryxPulseX.Overlay;

internal sealed partial class SkydiveHudWindow
{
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
        bool envMute = string.Equals(Environment.GetEnvironmentVariable("ZALVRYX_PULSE_HUD_MUTE"), "1", StringComparison.OrdinalIgnoreCase);
        HudAudioMixer.SetMuted(envMute || !cfg.HudSoundEnabled);
        InvokeUi(() =>
        {
            RegisterConfiguredHotkey(cfg.HudHotkey);
            if (_animTimer != null)
                _animTimer.Interval = cfg.HudAnimationQuality == "balanced" ? 24 : 16;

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
                SetHudState("acting", "Pulse X HUD: Activado", isRemote: false, ttlMs: 1400, iconKind: "gemini_star", source: "antigravity");
            }
        });
        TrayKillSwitch.RefreshMenuFromConfig();
        return PulseConfigManager.ToJsonDto(cfg);
    }

    private static bool IsHudAllowedNow()
    {
        var cfg = PulseConfigManager.Load();
        return cfg.PulseXEnabled && cfg.HudEnabled;
    }

    private void ResolveTargetMonitor(IntPtr targetHwnd)
    {
        try
        {
            var screen = targetHwnd != IntPtr.Zero ? SWF.Screen.FromHandle(targetHwnd) : SWF.Screen.PrimaryScreen;
            var wa = screen.WorkingArea;
            _dpiScale = 1.0f;
            try
            {
                uint dpi = Win32.GetDpiForWindow(targetHwnd != IntPtr.Zero ? targetHwnd : _hwnd);
                if (dpi >= 96) _dpiScale = Math.Clamp(dpi / 96f, 1.0f, 2.0f);
            }
            catch { }
            int cw = (int)(HudLayoutEngine.BaseCanvasW * _dpiScale);
            var pos = HudLayoutEngine.ClampTopCenterToWorkArea(wa, cw, (int)(8 * _dpiScale));
            _originX = pos.X;
            _originY = pos.Y;
        }
        catch { }
    }

    public void Clear()
    {
        InvokeUi(() =>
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
        });
    }

    public object GetStatusSnapshot()
    {
        var cfg = PulseConfigManager.Load();
        lock (_stateLock)
        {
            return new
            {
                ok = true,
                visible = _phase != "idle",
                hud_enabled = cfg.HudEnabled,
                pulse_x_enabled = cfg.PulseXEnabled,
                hud_sound_enabled = cfg.HudSoundEnabled,
                hud_animation_quality = cfg.HudAnimationQuality,
                hud_hotkey = cfg.HudHotkey,
                hotkey_registered = _hotkeyRegistered,
                phase = _phase,
                lifecycle = _lifecycle.ToString(),
                state = _hudState,
                icon = _iconKind,
                icons_3d_loaded = Hud3DIconRenderer.Loaded3DIconCount,
                strips_3d_loaded = Hud3DIconRenderer.Loaded3DStripCount,
                source = _agentSource,
                is_remote = _isRemote,
                drawer_open = _drawerOpen,
                label = _taskLabel,
                wda_exclude_capture = true,
            };
        }
    }

    private static string TruncateLabel(string label, int max = 36)
    {
        string s = (label ?? "Pulse X").Trim();
        return s.Length <= max ? s : s[..(max - 3)] + "...";
    }
}
