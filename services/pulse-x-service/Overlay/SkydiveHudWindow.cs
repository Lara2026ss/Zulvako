using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using SWF = System.Windows.Forms;
using ZalvryxPulseX.Native;

namespace ZalvryxPulseX.Overlay;

/// <summary>
/// Pulse X 3D Gemini Agent HUD (Win32 layered window, WS_EX_NOACTIVATE + WDA_EXCLUDEFROMCAPTURE).
/// Modularized in v9.9.1: delegates layout to HudLayoutEngine, 3D star/icon morphing to
/// Hud3DIconRenderer, modern pill/drawer to HudPillRenderer, and polyphonic audio to HudAudioMixer.
/// Uses 0% CPU when hidden (timer stopped cleanly).
/// </summary>
internal sealed partial class SkydiveHudWindow : IDisposable
{
    private const uint WM_RUN_UI = Win32.WM_APP + 1;
    private const double SpawnDurationMs = 520.0;
    private const double MorphDurationMs = 620.0;
    private const double DetransformDurationMs = 680.0;
    private const double FadeoutDurationMs = 360.0;

    private IntPtr _hwnd = IntPtr.Zero;
    private Thread _uiThread;
    private SWF.Timer _animTimer;
    private readonly ManualResetEventSlim _ready = new(false);
    private readonly ConcurrentQueue<Action> _uiQueue = new();
    private Win32.WndProcDelegate _wndProcDelegate;
    private readonly object _stateLock = new();
    private volatile bool _disposed;

    // Lifecycle & state
    private HudLifecycleState _lifecycle = HudLifecycleState.Hidden;
    private string _phase = "idle"; // idle | enter | thinking | acting | live | rec | hold_expanded | detransform | fadeout
    private string _hudState = "idle";
    private string _iconKind = "gemini_star";
    private string _prevIconKind = "gemini_star";
    private string _agentSource = "unknown";
    private string _taskLabel = "Pulse X";
    private string _finishBadge = "Listo";
    private bool _finishOk = true;
    private bool _isRemote;
    private bool _liveActive;
    private bool _recordingActive;
    private bool _pillHidden;
    private float _pillAlpha = 1f;
    private bool _stayStandbyAfterDone;
    private int _standbyTtlMs = 120000;
    private int _holdMs = 1400;
    private int _stateTtlMs = 0;
    private bool _drawerOpen;
    private bool _wasLmbDown;
    private bool _isHovered;
    private bool _detransformSoundPlayed;
    private bool _despawnSoundPlayed;

    private List<HudStepEntry> _steps = new();
    private readonly List<HudStepEntry> _remoteActivityLog = new();
    private DateTime _taskStartUtc;
    private DateTime _phaseStartUtc;
    private DateTime _animOriginUtc;
    private DateTime _morphStartUtc;
    private DateTime _lastIconClickUtc = DateTime.MinValue;
    private DateTime _lastMorphSfxUtc = DateTime.MinValue;
    private RectangleF _lastIconHitRect;

    private float _curW = HudLayoutEngine.BaseCompactW;
    private float _curH = HudLayoutEngine.BaseCompactH;
    private float _curAlpha = 0f;
    private float _dpiScale = 1.0f;
    private int _originX;
    private int _originY;
    private bool _displayAffinityApplied;

    public bool DisplayAffinityApplied => _displayAffinityApplied;
    public bool IsRecording { get { lock (_stateLock) return _recordingActive; } }
    public bool IsBusyWithRemote { get { lock (_stateLock) return _isRemote && _phase != "idle"; } }

    public void EnsureStarted()
    {
        if (_disposed || _hwnd != IntPtr.Zero) return;
        HudAssets.EnsureAudioInit();
        _uiThread = new Thread(RunMessageLoop)
        {
            IsBackground = true,
            Name = "ZalvryxHud3DSTA"
        };
        _uiThread.SetApartmentState(ApartmentState.STA);
        _uiThread.Start();
        _ready.Wait(3000);
    }

    private static void PlaySfx(string key, float volume = 0.65f, int cooldownMs = 140) => HudAssets.PlaySfx(key, volume, cooldownMs);
    private static void PlayMorphSfx(bool inverse) => HudAssets.PlayMorphSfx(inverse);

    private void RunMessageLoop()
    {
        try
        {
            _wndProcDelegate = WndProc;
            var wc = new Win32.WNDCLASSEX
            {
                cbSize = (uint)Marshal.SizeOf<Win32.WNDCLASSEX>(),
                lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_wndProcDelegate),
                hInstance = Win32.GetModuleHandle(null),
                lpszClassName = $"ZalvryxHud3D_{Guid.NewGuid():N}",
            };
            Win32.RegisterClassEx(ref wc);

            uint exStyle = Win32.WS_EX_LAYERED | Win32.WS_EX_TOPMOST | Win32.WS_EX_TOOLWINDOW | Win32.WS_EX_NOACTIVATE | Win32.WS_EX_TRANSPARENT;
            _hwnd = Win32.CreateWindowEx(exStyle, wc.lpszClassName, "Zalvryx Pulse X HUD",
                Win32.WS_POPUP, 0, 0, HudLayoutEngine.BaseCanvasW, HudLayoutEngine.BaseCanvasH,
                IntPtr.Zero, IntPtr.Zero, wc.hInstance, IntPtr.Zero);

            if (_hwnd != IntPtr.Zero)
            {
                // Keep HUD completely invisible to screenshots/screen capture (anti-feedback)
                _displayAffinityApplied = Win32.SetWindowDisplayAffinity(_hwnd, Win32.WDA_EXCLUDEFROMCAPTURE);
                ResolveTargetMonitor(IntPtr.Zero);
            }

            _animTimer = new SWF.Timer { Interval = 18 }; // ~55 FPS only while visible
            _animTimer.Tick += (_, _) => OnTick();
        }
        catch { }
        finally
        {
            _ready.Set();
        }

        if (_hwnd != IntPtr.Zero)
        {
            SWF.Application.Run();
        }
    }

    private IntPtr WndProc(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam)
    {
        if (msg == WM_RUN_UI)
        {
            DrainUiQueue();
            return IntPtr.Zero;
        }
        return Win32.DefWindowProc(hWnd, msg, wParam, lParam);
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

    private void DrainUiQueue()
    {
        while (_uiQueue.TryDequeue(out var a))
        {
            try { a(); } catch { }
        }
    }

    private void InvokeUi(Action a)
    {
        if (_disposed || _hwnd == IntPtr.Zero) return;
        _uiQueue.Enqueue(a);
        Win32.PostMessage(_hwnd, WM_RUN_UI, IntPtr.Zero, IntPtr.Zero);
    }

    private string BaseAgentKey(bool isRemote) =>
        isRemote ? "gemini_star" : (string.Equals(_agentSource, "antigravity", StringComparison.OrdinalIgnoreCase) ? "antigravity" : "gemini_star");

    private void StartIconMorph(string nextKey, DateTime now, bool playIconSound = true)
    {
        string target = string.IsNullOrWhiteSpace(nextKey) ? BaseAgentKey(_isRemote) : Hud3DIconRenderer.Resolve3DKey(nextKey);
        if (string.Equals(_iconKind, target, StringComparison.OrdinalIgnoreCase)) return;

        bool returningToGemini = Hud3DIconRenderer.IsGeminiStarKey(target);
        _prevIconKind = _iconKind;
        _iconKind = target;
        _morphStartUtc = now;
        _lifecycle = returningToGemini ? HudLifecycleState.MorphingToGemini : HudLifecycleState.MorphingToTarget;

        if ((now - _lastMorphSfxUtc).TotalMilliseconds >= 160)
        {
            _lastMorphSfxUtc = now;
            PlayMorphSfx(returningToGemini);
            if (playIconSound && !returningToGemini)
            {
                PlaySfx(HudLayoutEngine.MapIconToSoundKey(target), 0.56f, 160);
            }
        }
    }

    public void StartTask(string taskLabel) => BeginTask(taskLabel, false, IntPtr.Zero);

    public void BeginTask(string taskLabel, bool isRemote = false, IntPtr targetHwnd = default)
    {
        EnsureStarted();
        InvokeUi(() =>
        {
            lock (_stateLock)
            {
                var now = DateTime.UtcNow;
                bool wasHidden = _phase == "idle";
                _isRemote = isRemote;
                _taskLabel = TruncateLabel(taskLabel);
                _phase = wasHidden ? "enter" : "acting";
                _hudState = "acting";
                _lifecycle = wasHidden ? HudLifecycleState.Spawning : HudLifecycleState.Active;
                _phaseStartUtc = now;
                if (wasHidden)
                {
                    _taskStartUtc = now;
                    _animOriginUtc = now;
                    _curAlpha = 0.05f;
                    _prevIconKind = "gemini_star";
                    _iconKind = BaseAgentKey(isRemote);
                    PlaySfx("spawn", 0.58f, 200);
                }
                _pillHidden = false;
                _detransformSoundPlayed = false;
                _despawnSoundPlayed = false;
                _stateTtlMs = 180_000;
                ResolveTargetMonitor(targetHwnd);
                _animTimer?.Start();
                Win32.ShowWindow(_hwnd, Win32.SW_SHOWNOACTIVATE);
            }
        });
    }

    public void UpdateSteps(List<HudStepEntry> steps)
    {
        InvokeUi(() =>
        {
            lock (_stateLock)
            {
                _steps = steps ?? new List<HudStepEntry>();
            }
        });
    }

    public void FinishTask(bool ok, bool abortedByEsc, int? hudHoldMs = null)
    {
        InvokeUi(() =>
        {
            lock (_stateLock)
            {
                var now = DateTime.UtcNow;
                _finishOk = ok && !abortedByEsc;
                _finishBadge = abortedByEsc ? "Esc" : (ok ? "Listo" : "Error");
                _holdMs = hudHoldMs ?? (abortedByEsc ? 900 : 1200);
                _phase = "hold_expanded";
                _phaseStartUtc = now;
                _lifecycle = abortedByEsc ? HudLifecycleState.Cancelled : HudLifecycleState.Active;
                if (abortedByEsc)
                    PlaySfx("sfx_settings", 0.45f, 150);
                else if (ok)
                    PlaySfx("done", 0.52f, 220);
            }
        });
    }

    public void SetLiveState(bool live)
    {
        EnsureStarted();
        InvokeUi(() =>
        {
            lock (_stateLock)
            {
                _liveActive = live;
                if (live)
                {
                    var now = DateTime.UtcNow;
                    bool wasHidden = _phase == "idle";
                    _phase = "live";
                    _hudState = "live";
                    _taskLabel = "Live activo";
                    _phaseStartUtc = now;
                    _lifecycle = HudLifecycleState.Active;
                    if (wasHidden) { _animOriginUtc = now; _curAlpha = 0.05f; PlaySfx("spawn", 0.55f, 200); }
                    StartIconMorph("antigravity", now, true);
                    _animTimer?.Start();
                    Win32.ShowWindow(_hwnd, Win32.SW_SHOWNOACTIVATE);
                }
                else if (_phase == "live")
                {
                    BeginDetransform(DateTime.UtcNow);
                }
            }
        });
    }

    public void SetRecordingState(bool recording, string label = "Grabando...")
    {
        EnsureStarted();
        InvokeUi(() =>
        {
            lock (_stateLock)
            {
                _recordingActive = recording;
                if (recording)
                {
                    var now = DateTime.UtcNow;
                    bool wasHidden = _phase == "idle";
                    _phase = "rec";
                    _hudState = "rec";
                    _taskLabel = TruncateLabel(label);
                    _phaseStartUtc = now;
                    _lifecycle = HudLifecycleState.Active;
                    if (wasHidden) { _animOriginUtc = now; _curAlpha = 0.05f; PlaySfx("spawn", 0.55f, 200); }
                    StartIconMorph("vision_camera", now, true);
                    _animTimer?.Start();
                    Win32.ShowWindow(_hwnd, Win32.SW_SHOWNOACTIVATE);
                }
                else if (_phase == "rec")
                {
                    BeginDetransform(DateTime.UtcNow);
                }
            }
        });
    }

    public object SetHudState(
        string state,
        string label,
        bool isRemote = false,
        IntPtr targetHwnd = default,
        int ttlMs = 15000,
        string iconKind = "",
        int agents = 1,
        bool? pillHidden = null,
        bool? stayStandby = null,
        int? standbyMs = null,
        string source = "",
        List<HudStepEntry> externalSteps = null)
    {
        EnsureStarted();
        string st = (state ?? "idle").Trim().ToLowerInvariant();
        if (st is "idle" or "off" or "hide")
        {
            InvokeUi(() =>
            {
                lock (_stateLock)
                {
                    if (_phase != "idle") BeginDetransform(DateTime.UtcNow);
                }
            });
            return new { ok = true, state = "idle", icons_3d = Hud3DIconRenderer.Loaded3DIconCount };
        }

        InvokeUi(() =>
        {
            lock (_stateLock)
            {
                var now = DateTime.UtcNow;
                bool wasHidden = _phase == "idle";
                _isRemote = isRemote;
                if (!string.IsNullOrWhiteSpace(source)) _agentSource = source.Trim().ToLowerInvariant();
                _hudState = st;
                _taskLabel = TruncateLabel(label);
                _phaseStartUtc = now;
                _stateTtlMs = Math.Max(4000, ttlMs > 0 ? ttlMs : 120000);
                if (pillHidden.HasValue) _pillHidden = pillHidden.Value;
                if (stayStandby.HasValue) _stayStandbyAfterDone = stayStandby.Value;
                if (standbyMs.HasValue) _standbyTtlMs = Math.Max(5000, standbyMs.Value);
                if (externalSteps != null) _steps = externalSteps;
                if (isRemote && !string.IsNullOrWhiteSpace(label))
                {
                    _remoteActivityLog.Insert(0, new HudStepEntry { Label = _taskLabel, State = "done", ElapsedMs = 0 });
                    if (_remoteActivityLog.Count > 6) _remoteActivityLog.RemoveAt(6);
                }

                _detransformSoundPlayed = false;
                _despawnSoundPlayed = false;
                if (wasHidden)
                {
                    _taskStartUtc = now;
                    _animOriginUtc = now;
                    _curAlpha = 0.05f;
                    _phase = "enter";
                    _lifecycle = HudLifecycleState.Spawning;
                    PlaySfx("spawn", 0.58f, 200);
                }
                else
                {
                    _phase = st == "standby" ? "standby" : "acting";
                    _lifecycle = HudLifecycleState.Active;
                }

                string nextIcon = string.IsNullOrWhiteSpace(iconKind) ? BaseAgentKey(isRemote) : iconKind;
                StartIconMorph(nextIcon, now, true);
                ResolveTargetMonitor(targetHwnd);
                _animTimer?.Start();
                Win32.ShowWindow(_hwnd, Win32.SW_SHOWNOACTIVATE);
            }
        });

        return new
        {
            ok = true,
            state = st,
            icon = string.IsNullOrWhiteSpace(iconKind) ? BaseAgentKey(isRemote) : Hud3DIconRenderer.Resolve3DKey(iconKind),
            icons_3d = Hud3DIconRenderer.Loaded3DIconCount,
            wda_exclude_capture = _displayAffinityApplied,
        };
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
        lock (_stateLock)
        {
            return new
            {
                ok = true,
                visible = _phase != "idle",
                phase = _phase,
                lifecycle = _lifecycle.ToString(),
                state = _hudState,
                icon = _iconKind,
                icons_3d_loaded = Hud3DIconRenderer.Loaded3DIconCount,
                source = _agentSource,
                is_remote = _isRemote,
                drawer_open = _drawerOpen,
                label = _taskLabel,
                wda_exclude_capture = true,
            };
        }
    }

    private void BeginDetransform(DateTime now)
    {
        if (!Hud3DIconRenderer.IsGeminiStarKey(_iconKind))
        {
            StartIconMorph("gemini_star", now, false);
        }
        _phase = "detransform";
        _phaseStartUtc = now;
        _lifecycle = HudLifecycleState.MorphingToGemini;
        if (!_detransformSoundPlayed)
        {
            _detransformSoundPlayed = true;
            PlayMorphSfx(true);
        }
    }

    private void OnTick()
    {
        if (_disposed || _hwnd == IntPtr.Zero) return;

        lock (_stateLock)
        {
            if (_phase == "idle")
            {
                _animTimer?.Stop();
                Win32.ShowWindow(_hwnd, 0);
                return;
            }

            var now = DateTime.UtcNow;
            double animSec = (now - _animOriginUtc).TotalSeconds;
            double phaseMs = (now - _phaseStartUtc).TotalMilliseconds;
            double morphT = (now - _morphStartUtc).TotalMilliseconds / MorphDurationMs;

            // Mouse hover & click-to-toggle drawer (no focus steal)
            if (Win32.GetCursorPos(out var pt))
            {
                float lx = (pt.X - _originX) / _dpiScale;
                float ly = (pt.Y - _originY) / _dpiScale;
                _isHovered = _lastIconHitRect.Contains(lx, ly);
                bool lmbDown = (Win32.GetAsyncKeyState(0x01) & 0x8000) != 0;
                if (lmbDown && !_wasLmbDown && _isHovered && (now - _lastIconClickUtc).TotalMilliseconds > 240)
                {
                    _drawerOpen = !_drawerOpen;
                    _lastIconClickUtc = now;
                    PlaySfx("click", 0.44f, 120);
                }
                _wasLmbDown = lmbDown;
            }

            bool isSpawning = _phase == "enter";
            float spawnT = (float)Math.Clamp(phaseMs / SpawnDurationMs, 0.0, 1.0);

            if (_phase == "enter")
            {
                _curAlpha = Math.Clamp((float)(phaseMs / 240.0), 0f, 1f);
                if (phaseMs >= SpawnDurationMs)
                {
                    _phase = _hudState == "standby" ? "standby" : "acting";
                    _lifecycle = HudLifecycleState.Active;
                    _phaseStartUtc = now;
                }
            }
            else if (_phase == "hold_expanded")
            {
                _curAlpha = 1f;
                if (phaseMs >= _holdMs)
                {
                    if (_stayStandbyAfterDone)
                    {
                        _phase = "standby";
                        _phaseStartUtc = now;
                        _stateTtlMs = _standbyTtlMs;
                    }
                    else
                    {
                        BeginDetransform(now);
                    }
                }
            }
            else if (_phase == "acting" || _phase == "thinking" || _phase == "standby")
            {
                _curAlpha = 1f;
                if (_stateTtlMs > 0 && phaseMs >= _stateTtlMs)
                {
                    BeginDetransform(now);
                }
            }
            else if (_phase == "detransform")
            {
                _curAlpha = 1f;
                if (phaseMs >= DetransformDurationMs)
                {
                    _phase = "fadeout";
                    _phaseStartUtc = now;
                    _lifecycle = HudLifecycleState.Collapsing;
                    if (!_despawnSoundPlayed)
                    {
                        _despawnSoundPlayed = true;
                        PlaySfx("despawn", 0.48f, 200);
                    }
                }
            }
            else if (_phase == "fadeout")
            {
                _curAlpha = Math.Clamp(1f - (float)(phaseMs / FadeoutDurationMs), 0f, 1f);
                if (phaseMs >= FadeoutDurationMs)
                {
                    _phase = "idle";
                    _lifecycle = HudLifecycleState.Hidden;
                    _drawerOpen = false;
                    _curAlpha = 0f;
                    _animTimer?.Stop();
                    Win32.ShowWindow(_hwnd, 0);
                    HudAudioMixer.StopLoop();
                    return;
                }
            }

            float targetPillAlpha = (_pillHidden || _phase == "standby" || _phase == "fadeout") ? 0f : 1f;
            _pillAlpha += (targetPillAlpha - _pillAlpha) * 0.22f;

            RenderFrame(animSec, (float)Math.Clamp(morphT, 0.0, 1.0), isSpawning, spawnT);
        }
    }

    private void RenderFrame(double animSec, float morphT, bool isSpawning, float spawnT)
    {
        int w = (int)(HudLayoutEngine.BaseCanvasW * _dpiScale);
        int h = (int)(HudLayoutEngine.BaseCanvasH * _dpiScale);
        using var bmp = new Bitmap(w, h, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.Clear(Color.Transparent);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            g.ScaleTransform(_dpiScale, _dpiScale);

            float cx = HudLayoutEngine.BaseCanvasW * 0.5f;
            float cy = HudLayoutEngine.IconCenterY;
            _lastIconHitRect = HudLayoutEngine.ComputeIconHitRect(cx, cy, 62f);

            using var labelFont = new Font(HudAssets.HudFontFamily, 9.5f, FontStyle.Bold);
            using var badgeFont = new Font(HudAssets.HudFontFamily, 7.0f, FontStyle.Bold);
            using var stepFont = new Font(HudAssets.HudFontFamily, 8.2f, FontStyle.Regular);

            var activeList = _isRemote ? _remoteActivityLog : (_steps.Count > 0 ? _steps : _remoteActivityLog);
            var (targetW, targetH) = HudLayoutEngine.ComputeTargetPillSize(g, labelFont, _taskLabel, _drawerOpen, activeList.Count);
            // Spring lerp for organic width/height expansion
            _curW += (targetW - _curW) * 0.24f;
            _curH += (targetH - _curH) * 0.24f;

            Hud3DIconRenderer.DrawIconWithMorph(
                g, cx, cy, 56f, _curAlpha, animSec,
                _iconKind, _prevIconKind, morphT,
                _isHovered, isSpawning, spawnT);

            if (_pillAlpha > 0.02f)
            {
                var pillRect = new RectangleF(cx - _curW * 0.5f, HudLayoutEngine.BarTopY, _curW, _curH);
                HudPillRenderer.DrawModernPill(
                    g, pillRect, _curAlpha, _pillAlpha, animSec,
                    _iconKind, _taskLabel, _agentSource, _isRemote,
                    _drawerOpen, _steps, _remoteActivityLog,
                    labelFont, badgeFont, stepFont);
            }
        }

        HudAssets.DumpFrameIfRequested(bmp);
        HudAssets.PresentLayeredBitmap(_hwnd, bmp, _originX, _originY);
    }

    private static string TruncateLabel(string label, int max = 36)
    {
        string s = (label ?? "Pulse X").Trim();
        return s.Length <= max ? s : s[..(max - 3)] + "...";
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        try
        {
            _animTimer?.Stop();
            _animTimer?.Dispose();
            HudAudioMixer.Shutdown();
            if (_hwnd != IntPtr.Zero) Win32.DestroyWindow(_hwnd);
        }
        catch { }
        _ready.Dispose();
    }
}
