using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Media;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using SWF = System.Windows.Forms;
using ZulvakoPulseX.Native;

namespace ZulvakoPulseX.Overlay;

internal sealed partial class SkydiveHudWindow : IDisposable
{
    private const int BaseCanvasW = 540;
    private const int BaseCanvasH = 360;
    private const float BaseCompactW = 252f;
    private const float BaseCompactH = 40f;
    private const float BarTopY = 90f;
    private const uint WM_RUN_UI = Win32.WM_APP + 1;

    private IntPtr _hwnd = IntPtr.Zero;
    private Thread _uiThread;
    private SWF.Timer _animTimer;
    private readonly ManualResetEventSlim _ready = new(false);
    private readonly ConcurrentQueue<Action> _uiQueue = new();
    private Win32.WndProcDelegate _wndProcDelegate;
    private readonly object _stateLock = new();
    private volatile bool _disposed;

    // Explicit lifecycle state machine:
    // Hidden -> Spawning -> Active -> MorphingToTarget -> MorphingToGemini -> Collapsing -> Hidden (+ Cancelled / Faulted)
    private HudLifecycleState _lifecycle = HudLifecycleState.Hidden;
    // Animation phase: idle | enter | thinking | acting | live | rec | hold_expanded | collapse | detransform | fadeout
    private string _phase = "idle";
    private string _hudState = "idle";
    private string _iconKind = "gemini";
    private string _agentSource = "unknown"; // "gemini_app" | "antigravity" | "unknown"
    private string _taskLabel = "Pulse X";
    private string _finishBadge = "Listo";
    private bool _finishOk = true;
    private bool _isRemote;
    private bool _liveActive;
    private bool _recordingActive;
    private bool _pillHidden;
    private float _pillAlpha = 1f;
    private bool _stayStandbyAfterDone = true;
    private int _standbyTtlMs = 40000;
    private bool _detransformSoundPlayed;
    private bool _despawnSoundPlayed;
    private int _holdMs = 750;
    private int _stateTtlMs = 0;
    private const double DetransformDurationMs = 500.0;
    private const double FadeoutDurationMs = 420.0;
    private List<HudStepEntry> _steps = new();
    private readonly List<HudStepEntry> _remoteActivityLog = new();
    private readonly List<HudStepEntry> _localThoughtLog = new();
    private string _currentThought = "";
    private volatile bool _permanentlyDismissed;
    private bool _drawerOpen;
    private float _drawerAnim = 0f; // 0 = closed, 1 = open (smooth open/close animation)
    private bool _clickThrough = true;
    private DateTime _lastIconClickUtc = DateTime.MinValue;
    private RectangleF _lastPillBounds;
    private RectangleF _lastCloseBtnBounds;
    private DateTime _taskStartUtc;
    private DateTime _phaseStartUtc;
    private DateTime _animOriginUtc;
    private DateTime _springUtc;
    private DateTime _iconFlipUtc;
    private float _springImpulse = 0.24f;
    private float _curW = BaseCompactW;
    private float _curH = BaseCompactH;
    private float _curAlpha = 0f;
    private float _dpiScale = 1.0f;
    private int _originX;
    private int _originY;

    private static readonly Dictionary<string, Bitmap> EmbeddedIcons = LoadEmbeddedIcons();

    private static Dictionary<string, Bitmap> LoadEmbeddedIcons()
    {
        var map = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            foreach (string resName in asm.GetManifestResourceNames())
            {
                if (!resName.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) continue;
                if (!resName.Contains(".icons.", StringComparison.OrdinalIgnoreCase)) continue;
                string key = Path.GetFileNameWithoutExtension(resName);
                int lastDot = key.LastIndexOf('.');
                if (lastDot >= 0) key = key[(lastDot + 1)..];
                using var stream = asm.GetManifestResourceStream(resName);
                if (stream != null)
                {
                    using var raw = new Bitmap(stream);
                    map[key] = NormalizeSpriteCanvas(raw);
                }
            }
        }
        catch { }
        return map;
    }

    private static Bitmap NormalizeSpriteCanvas(Bitmap src)
    {
        int w = src.Width;
        int h = src.Height;
        int minX = w, minY = h, maxX = -1, maxY = -1;
        var data = src.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            int stride = Math.Abs(data.Stride);
            byte[] buf = new byte[stride * h];
            Marshal.Copy(data.Scan0, buf, 0, buf.Length);
            for (int y = 0; y < h; y++)
            {
                int row = y * stride;
                for (int x = 0; x < w; x++)
                {
                    if (buf[row + x * 4 + 3] > 8)
                    {
                        if (x < minX) minX = x;
                        if (y < minY) minY = y;
                        if (x > maxX) maxX = x;
                        if (y > maxY) maxY = y;
                    }
                }
            }
        }
        finally
        {
            src.UnlockBits(data);
        }
        if (maxX < minX || maxY < minY) return new Bitmap(src);

        int bw = maxX - minX + 1;
        int bh = maxY - minY + 1;
        int targetSize = Math.Max(w, h);
        float pad = targetSize * 0.08f; // 8% safe margin on every side so glow/edges never clip
        float maxDraw = targetSize - pad * 2f;
        float scale = Math.Min(maxDraw / bw, maxDraw / bh);
        int dw = Math.Max(1, (int)Math.Round(bw * scale));
        int dh = Math.Max(1, (int)Math.Round(bh * scale));

        var norm = new Bitmap(targetSize, targetSize, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(norm))
        {
            g.Clear(Color.Transparent);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.SmoothingMode = SmoothingMode.HighQuality;
            g.DrawImage(src, new Rectangle((targetSize - dw) / 2, (targetSize - dh) / 2, dw, dh),
                new Rectangle(minX, minY, bw, bh), GraphicsUnit.Pixel);
        }
        return norm;
    }

    public bool DisplayAffinityApplied { get; private set; }
    // Standby/idle/fadeout from remote Gemini App MUST NOT block Antigravity local activity!
    public bool IsBusyWithRemote => _isRemote && _phase is "enter" or "thinking" or "acting" or "rec" or "hold_expanded" or "collapse";
    public bool IsRecording => _recordingActive;

    public void EnsureStarted()
    {
        if (_disposed || _hwnd != IntPtr.Zero) return;
        _uiThread = new Thread(RunMessageLoop) { IsBackground = true };
        _uiThread.SetApartmentState(ApartmentState.STA);
        _uiThread.Start();
        _ready.Wait(1500);
    }

    private void SetClickThrough(bool clickThrough)
    {
        if (_hwnd == IntPtr.Zero || _clickThrough == clickThrough) return;
        _clickThrough = clickThrough;
        try
        {
            int cur = Win32.GetWindowLong(_hwnd, Win32.GWL_EXSTYLE);
            int next = clickThrough
                ? (cur | (int)Win32.WS_EX_TRANSPARENT)
                : (cur & ~(int)Win32.WS_EX_TRANSPARENT);
            if (next != cur) Win32.SetWindowLong(_hwnd, Win32.GWL_EXSTYLE, next);
        }
        catch { }
    }

    private void RunMessageLoop()
    {
        _wndProcDelegate = (hWnd, msg, wParam, lParam) =>
        {
            if (msg == WM_RUN_UI)
            {
                DrainUiQueue();
                return IntPtr.Zero;
            }
            if (msg == Win32.WM_MOUSEACTIVATE)
            {
                return (IntPtr)Win32.MA_NOACTIVATE;
            }
            if (msg == Win32.WM_SETCURSOR)
            {
                Win32.SetCursor(Win32.LoadCursor(IntPtr.Zero, (IntPtr)Win32.IDC_HAND));
                return (IntPtr)1;
            }
            if (msg == Win32.WM_HOTKEY && wParam.ToInt32() == HOTKEY_ID_HUD_TOGGLE)
            {
                var updated = PulseConfigManager.Update(new System.Text.Json.Nodes.JsonObject { ["toggle"] = true });
                ApplyConfig(updated, showFeedback: true);
                return IntPtr.Zero;
            }
            if (msg == Win32.WM_LBUTTONDOWN)
            {
                var now = DateTime.UtcNow;
                if ((now - _lastIconClickUtc).TotalMilliseconds > 200.0)
                {
                    int raw = lParam.ToInt32();
                    float physX = (short)(raw & 0xFFFF);
                    float physY = (short)((raw >> 16) & 0xFFFF);
                    float localX = physX / Math.Max(0.5f, _dpiScale);
                    float localY = physY / Math.Max(0.5f, _dpiScale);
                    float dx = localX - (BaseCanvasW * 0.5f);
                    float dy = localY - 54f;
                    float dist = MathF.Sqrt(dx * dx + dy * dy);
                    bool inCloseBtn = _drawerOpen && _lastCloseBtnBounds.Width > 1f && _lastCloseBtnBounds.Contains(localX, localY);
                    bool inHeader = _lastPillBounds.Width > 1f && localX >= _lastPillBounds.X && localX <= _lastPillBounds.Right && localY >= _lastPillBounds.Y && localY <= _lastPillBounds.Y + 40f;
                    int clickedTab = -1;
                    if (_drawerOpen && _lastTabBounds.Count >= 2)
                    {
                        for (int ti = 0; ti < _lastTabBounds.Count; ti++)
                            if (_lastTabBounds[ti].Contains(localX, localY)) { clickedTab = ti; break; }
                    }

                    int hitSlot = HitTestSlotIndex(localX, localY, 54f);
                    if (clickedTab >= 0)
                    {
                        _lastIconClickUtc = now;
                        _selectedTabIdx = clickedTab;
                        PlayHudSound("click", 0.44f);
                    }
                    else if (inCloseBtn)
                    {
                        _lastIconClickUtc = now;
                        DismissPermanentlyUntilRestart();
                    }
                    else if (hitSlot >= 0)
                    {
                        _lastIconClickUtc = now;
                        if (!_drawerOpen)
                        {
                            _selectedTabIdx = hitSlot;
                            _drawerOpen = true;
                            _pillHidden = false;
                            _phaseStartUtc = now;
                            PlayHudSound("click", 0.48f);
                            _jellyScaleV += 2.4f;
                        }
                        else if (hitSlot != _selectedTabIdx && CountLiveSlots() >= 2)
                        {
                            _selectedTabIdx = hitSlot;
                            PlayHudSound("click", 0.44f);
                            _jellyScaleV += 1.4f;
                        }
                        else
                        {
                            _drawerOpen = false;
                            PlayHudSound("drawer_close", 0.48f);
                            _jellyScaleV -= 1.8f;
                        }
                        _springUtc = now;
                        _springImpulse = 0.20f;
                    }
                    else if (IsPointOverAnySlotIcon(localX, localY, 54f) || inHeader)
                    {
                        _lastIconClickUtc = now;
                        _drawerOpen = !_drawerOpen;
                        if (_drawerOpen)
                        {
                            _pillHidden = false;
                            _phaseStartUtc = now;
                            PlayHudSound("click", 0.48f);
                        }
                        else
                        {
                            PlayHudSound("drawer_close", 0.48f);
                        }
                        _jellyScaleV += _drawerOpen ? 2.4f : -1.8f;
                        _springUtc = now;
                        _springImpulse = 0.20f;
                    }
                }
                // Consume click completely so it never passes through to the window behind
                return IntPtr.Zero;
            }
            if (msg == Win32.WM_LBUTTONUP || msg == Win32.WM_RBUTTONDOWN || msg == Win32.WM_RBUTTONUP)
            {
                return IntPtr.Zero;
            }
            return Win32.DefWindowProc(hWnd, msg, wParam, lParam);
        };
        string cls = "ZulvakoPulseXIsland_" + Environment.ProcessId;
        var wcx = new Win32.WNDCLASSEX
        {
            cbSize = (uint)Marshal.SizeOf<Win32.WNDCLASSEX>(),
            lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_wndProcDelegate),
            hInstance = Win32.GetModuleHandle(null),
            hCursor = Win32.LoadCursor(IntPtr.Zero, (IntPtr)Win32.IDC_ARROW),
            lpszClassName = cls
        };
        Win32.RegisterClassEx(ref wcx);

        ResolveTargetMonitor(IntPtr.Zero);
        int physW = (int)Math.Ceiling(BaseCanvasW * _dpiScale);
        int physH = (int)Math.Ceiling(BaseCanvasH * _dpiScale);

        uint exStyle = Win32.WS_EX_LAYERED | Win32.WS_EX_TRANSPARENT | Win32.WS_EX_TOPMOST | Win32.WS_EX_NOACTIVATE | Win32.WS_EX_TOOLWINDOW;
        _hwnd = Win32.CreateWindowEx(
            exStyle, cls, "Pulse X Dynamic Island",
            Win32.WS_POPUP | Win32.WS_VISIBLE,
            _originX, _originY, physW, physH,
            IntPtr.Zero, IntPtr.Zero, wcx.hInstance, IntPtr.Zero);

        if (_hwnd != IntPtr.Zero)
        {
            DisplayAffinityApplied = Win32.SetWindowDisplayAffinity(_hwnd, Win32.WDA_EXCLUDEFROMCAPTURE);
            Win32.ShowWindow(_hwnd, Win32.SW_SHOWNOACTIVATE);
        }

        _animTimer = new SWF.Timer { Interval = 8 }; // Solid ~120 FPS while visible (0% CPU when hidden)
        _animTimer.Tick += (_, _) => OnTick();

        _ready.Set();
        DrainUiQueue();
        SWF.Application.Run();
    }

    private void ResolveTargetMonitor(IntPtr targetHwnd)
    {
        try
        {
            IntPtr hwnd = targetHwnd != IntPtr.Zero ? targetHwnd : Win32.GetForegroundWindow();
            IntPtr hMon = hwnd != IntPtr.Zero
                ? Win32.MonitorFromWindow(hwnd, Win32.MONITOR_DEFAULTTONEAREST)
                : Win32.MonitorFromWindow(IntPtr.Zero, Win32.MONITOR_DEFAULTTOPRIMARY);

            var mi = new Win32.MONITORINFOEX { cbSize = (uint)Marshal.SizeOf<Win32.MONITORINFOEX>() };
            if (hMon != IntPtr.Zero && Win32.GetMonitorInfo(hMon, ref mi))
            {
                float scale = 1.0f;
                try
                {
                    if (Win32.GetDpiForMonitor(hMon, Win32.MDT_EFFECTIVE_DPI, out uint dpiX, out _) == 0 && dpiX >= 96)
                        scale = Math.Clamp(dpiX / 96.0f, 1.0f, 3.0f);
                }
                catch { }
                _dpiScale = scale;
                int physW = (int)Math.Ceiling(BaseCanvasW * scale);
                _originX = mi.rcWork.left + (mi.rcWork.Width - physW) / 2;
                _originY = mi.rcWork.top + (int)Math.Round(6 * scale);
                return;
            }
        }
        catch { }

        var wa = SWF.Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1920, 1080);
        _dpiScale = 1.0f;
        _originX = wa.Left + (wa.Width - BaseCanvasW) / 2;
        _originY = wa.Top + 6;
    }

    private void DrainUiQueue()
    {
        while (_uiQueue.TryDequeue(out var action))
        {
            try { action(); } catch { }
        }
    }

    private void InvokeUi(Action a)
    {
        if (_disposed || _hwnd == IntPtr.Zero) return;
        try
        {
            if (Thread.CurrentThread == _uiThread)
            {
                lock (_stateLock) { a(); }
                return;
            }
            _uiQueue.Enqueue(() =>
            {
                if (_disposed) return;
                lock (_stateLock) { a(); }
            });
            Win32.PostMessage(_hwnd, WM_RUN_UI, IntPtr.Zero, IntPtr.Zero);
        }
        catch { }
    }

    private static int ResolveHoldMs(int? overrideMs)
    {
        if (overrideMs.HasValue) return Math.Clamp(overrideMs.Value, 200, 15000);
        string raw = (Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD_HOLD_MS") ?? "").Trim();
        if (int.TryParse(raw, out int envVal)) return Math.Clamp(envVal, 200, 15000);
        return 750;
    }

    private static string TruncateLabel(string label, int max = 26)
    {
        string clean = string.IsNullOrWhiteSpace(label) ? "Pulse X" : label.Trim();
        return clean.Length > max ? clean[..(max - 1)] + "…" : clean;
    }

    public void StartTask(string taskLabel) => BeginTask(taskLabel, false, IntPtr.Zero);

    public void BeginTask(string taskLabel, bool isRemote = false, IntPtr targetHwnd = default)
    {
        if (!IsHudAllowedNow())
        {
            return;
        }
        EnsureStarted();
        InvokeUi(() =>
        {
            ResolveTargetMonitor(targetHwnd);
            _taskLabel = TruncateLabel(taskLabel, 24);
            _isRemote = isRemote;
            _pillHidden = false;
            _stayStandbyAfterDone = true;
            _iconKind = BaseAgentKey(isRemote);
            _hudState = "acting";
            _stateTtlMs = 0;
            _steps = new List<HudStepEntry>();
            bool alreadyVisible = _phase is "hold_expanded" or "collapse" or "fadeout" or "acting" or "thinking" or "live" or "standby";
            var now = DateTime.UtcNow;
            _taskStartUtc = now;
            _phaseStartUtc = now;
            _springUtc = now;
            _springImpulse = 0.24f;
            if (alreadyVisible && _curAlpha > 0.25f)
            {
                _phase = "acting";
                _curAlpha = 1f;
            }
            else
            {
                _phase = "enter";
                _enterProgress = 0f;
                _geminiVariant = PickGeminiVariant(isRemote);
                PlayHudSound("spawn");
                _animOriginUtc = now;
                _curW = BaseCompactW * 0.88f;
                _curH = BaseCompactH * 0.88f;
                _curAlpha = 0f;
            }
            if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
        });
    }

    public void UpdateSteps(List<HudStepEntry> steps)
    {
        InvokeUi(() =>
        {
            _steps = steps ?? new List<HudStepEntry>();
            if (_phase is "enter" or "idle" or "thinking") _phase = "acting";
            _hudState = "acting";
            _springUtc = DateTime.UtcNow;
            _springImpulse = 0.14f;
            if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
        });
    }

    public void FinishTask(bool ok, bool abortedByEsc, int? hudHoldMs = null)
    {
        InvokeUi(() =>
        {
            if (abortedByEsc)
            {
                _phase = "idle";
                _hudState = "idle";
                _curAlpha = 0f;
                ClearImmediate();
                _animTimer?.Stop();
                return;
            }
            _finishOk = ok;
            _finishBadge = ok ? "Listo" : "Error";
            if (ok) PlayHudSound("done");
            _hudState = ok ? "done" : "error";
            _holdMs = ResolveHoldMs(hudHoldMs);
            var now = DateTime.UtcNow;
            _springUtc = now;
            _springImpulse = ok ? 0.20f : 0.16f;
            if ((now - _taskStartUtc).TotalMilliseconds < 900.0 && _steps.Count > 0)
            {
                _phase = "hold_expanded";
            }
            else
            {
                _phase = "collapse";
                _phaseStartUtc = now;
            }
            if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
        });
    }

    private string BaseAgentKey(bool isRemote)
    {
        // Rainbow Normal-Gemini for primary Gemini App; blue/purple/red for subagents
        if (isRemote)
            return EmbeddedIcons.ContainsKey("gemini") ? "gemini" : "gemini_blue";
        return EmbeddedIcons.ContainsKey("antigravity") ? "antigravity" : "gemini";
    }

    private void BeginDetransformOrFade(DateTime now, bool forceImmediateFade = false)
    {
        _drawerOpen = false;
        string baseKey = BaseAgentKey(_isRemote);
        bool needsReverseMorph = !forceImmediateFade &&
            !string.IsNullOrEmpty(_renderKey) &&
            !string.Equals(_renderKey, baseKey, StringComparison.OrdinalIgnoreCase);

        if (needsReverseMorph)
        {
            _phase = "detransform";
            _lifecycle = HudLifecycleState.MorphingToGemini;
            _phaseStartUtc = now;
            _detransformSoundPlayed = false;
            _despawnSoundPlayed = false;
            _iconKind = baseKey;
            StartIconMorph(baseKey, now, playIconSound: false);
            if (!_detransformSoundPlayed)
            {
                _detransformSoundPlayed = true;
                StopLoopSound();
                PlayHudSound("detransform", 0.68f);
            }
        }
        else
        {
            _phase = "fadeout";
            _lifecycle = HudLifecycleState.Collapsing;
            _phaseStartUtc = now;
        }
    }

    public object GetStatusSnapshot()
    {
        lock (_stateLock)
        {
            return new
            {
                ok = true,
                lifecycle_state = _lifecycle.ToString(),
                phase = _phase,
                hud_state = _hudState,
                source = _agentSource,
                is_remote = _isRemote,
                icon_kind = _iconKind,
                render_key = _renderKey ?? "",
                drawer_open = _drawerOpen,
                label = _taskLabel,
                steps_count = _isRemote ? _remoteActivityLog.Count : _steps.Count,
                sound_muted = HudAudioMixer.IsMuted,
                sound_volume = HudAudioMixer.MasterVolume
            };
        }
    }

    public object SetHudState(string state, string label, bool isRemote = false, IntPtr targetHwnd = default, int ttlMs = 15000, string iconKind = "", int agents = 1, bool? pillHidden = null, bool? stayStandby = null, int? standbyMs = null, string source = null, List<HudStepEntry> externalSteps = null, string agentId = null)
    {
        string norm = (state ?? "idle").Trim().ToLowerInvariant();
        if (norm is "idle" or "off" or "hide")
        {
            InvokeUi(() =>
            {
                string srcNorm = (source ?? "").Trim().ToLowerInvariant();
                string slotSrc = srcNorm is "antigravity" or "local" ? "antigravity" : (isRemote ? "gemini_app" : "antigravity");
                UpsertAgentSlot("idle", slotSrc, agentId, isRemote, iconKind, "", "", 0, 1, null);
                // If another agent slot is still actively working, keep HUD alive for it!
                if (GetOrderedActiveSlots(DateTime.UtcNow).Count > 0)
                {
                    _animTimer?.Start();
                    return;
                }
                _stayStandbyAfterDone = false;
                if (_phase != "idle" && _curAlpha > 0.05f)
                {
                    _hudState = "idle";
                    if (_phase is not ("detransform" or "fadeout"))
                        BeginDetransformOrFade(DateTime.UtcNow);
                    if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
                }
                else
                {
                    _phase = "idle";
                    _lifecycle = HudLifecycleState.Hidden;
                    _hudState = "idle";
                    _drawerOpen = false;
            _drawerAnim = 0f;
                    _curAlpha = 0f;
                    _animTimer?.Stop();
                    ClearImmediate();
                }
            });
            return new { ok = true, state = "idle", lifecycle_state = _lifecycle.ToString() };
        }
        if (!IsHudAllowedNow())
        {
            return GetStatusSnapshot();
        }
        EnsureStarted();
        InvokeUi(() =>
        {
            ResolveTargetMonitor(targetHwnd);
            var now = DateTime.UtcNow;
            string normSource = (source ?? "").Trim().ToLowerInvariant();
            if (normSource is "gemini_app" or "gemini" or "remote")
            {
                _agentSource = "gemini_app";
                _isRemote = true;
            }
            else if (normSource is "antigravity" or "local")
            {
                _agentSource = "antigravity";
                _isRemote = false;
            }
            else
            {
                _isRemote = isRemote;
                _agentSource = isRemote ? "gemini_app" : "antigravity";
            }
            if (externalSteps != null && externalSteps.Count > 0)
            {
                if (_isRemote)
                {
                    foreach (var es in externalSteps)
                    {
                        if (!string.IsNullOrWhiteSpace(es.Label))
                            _remoteActivityLog.Add(es);
                    }
                    while (_remoteActivityLog.Count > 8) _remoteActivityLog.RemoveAt(0);
                }
                else
                {
                    _steps = externalSteps;
                }
            }
            _agentCount = Math.Clamp(agents, 1, 6);
            _stateTtlMs = Math.Clamp(Math.Max(40000, ttlMs), 40000, 600000);
            UpsertAgentSlot(norm, _agentSource, agentId, _isRemote, iconKind, label, (label ?? "").Trim(), _stateTtlMs, _agentCount, externalSteps);
            _stayStandbyAfterDone = stayStandby ?? true;
            _standbyTtlMs = Math.Clamp(Math.Max(40000, standbyMs ?? _standbyTtlMs), 40000, 600000);
            _phaseStartUtc = now;
            string nextIcon = string.IsNullOrWhiteSpace(iconKind) ? BaseAgentKey(isRemote) : iconKind.Trim().ToLowerInvariant();
            bool iconChanged = nextIcon != _iconKind;
            if (iconChanged)
            {
                _iconKind = nextIcon;
                _iconFlipUtc = now;
                _springUtc = now;
                _springImpulse = 0.28f;
            }

            if (norm == "standby")
            {
                _pillHidden = true;
                _hudState = "standby";
                _steps = new List<HudStepEntry>();
                bool alreadyVis = _phase != "idle" && _curAlpha > 0.2f;
                _taskStartUtc = now;
                if (alreadyVis)
                {
                    _phase = "standby";
                    string baseKey = BaseAgentKey(isRemote);
                    _iconKind = baseKey;
                    if (!string.Equals(_renderKey, baseKey, StringComparison.OrdinalIgnoreCase))
                    {
                        StartIconMorph(baseKey, now);
                    }
                    _curAlpha = 1f;
                }
                else
                {
                    _phase = "enter";
                    _enterProgress = 0f;
                    _geminiVariant = PickGeminiVariant(isRemote);
                    PlayHudSound("spawn");
                    _animOriginUtc = now;
                    _springUtc = now;
                    _springImpulse = 0.16f;
                    _curW = BaseCompactW * 0.88f;
                    _curH = BaseCompactH * 0.88f;
                    _curAlpha = 0f;
                    _pillAlpha = 0f;
                }
                if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
                return;
            }

            if (norm is "done" or "error")
            {
                _finishOk = norm == "done";
                if (_finishOk) PlayHudSound("done");
                // Mark active thoughts/steps as completed so they switch to green dot + past-tense verb
                string finalSt = _finishOk ? "done" : "error";
                if (_remoteActivityLog.Count > 0 && _remoteActivityLog[^1].State == "active")
                    _remoteActivityLog[^1].State = finalSt;
                if (_localThoughtLog.Count > 0 && _localThoughtLog[^1].State == "active")
                    _localThoughtLog[^1].State = finalSt;
                if (_steps.Count > 0 && _steps[^1].State == "active")
                    _steps[^1].State = finalSt;
                _finishBadge = string.IsNullOrWhiteSpace(label) ? (_finishOk ? "Listo" : "Error") : TruncateLabel(label, 22);
                _pillHidden = false;
                _hudState = norm;
                _phase = "collapse";
                string doneBaseKey = BaseAgentKey(isRemote);
                _iconKind = doneBaseKey;
                if (!string.Equals(_renderKey, doneBaseKey, StringComparison.OrdinalIgnoreCase))
                {
                    StartIconMorph(doneBaseKey, now);
                }
                _holdMs = ResolveHoldMs(null);
                _springUtc = now;
                _springImpulse = 0.16f;
                if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
                return;
            }

            string fullThought = string.IsNullOrWhiteSpace(label) ? "" : label.Trim();
            if (fullThought.Length > 140) fullThought = fullThought[..137] + "...";
            string nextLabel = TruncateLabel(label, 34);
            string nextState = norm is "live" or "rec" or "thinking" or "acting" ? norm : "thinking";
            bool startingFreshTask = _phase == "idle"
                || (!string.IsNullOrWhiteSpace(fullThought) && fullThought.Contains("iniciando", StringComparison.OrdinalIgnoreCase));
            if (startingFreshTask)
            {
                _remoteActivityLog.Clear();
                _localThoughtLog.Clear();
                if (externalSteps == null || externalSteps.Count == 0) _steps = new List<HudStepEntry>();
            }
            bool stateChanged = nextState != _hudState || nextLabel != _taskLabel;
            _pillHidden = _drawerOpen ? false : (pillHidden ?? false);
            _taskLabel = nextLabel;
            if (!string.IsNullOrWhiteSpace(fullThought) && fullThought != "Listo" && fullThought != "Pulse X")
                _currentThought = fullThought;
            _hudState = nextState;
            if (_hudState != "rec") _recordingActive = false;
            // Record full (untruncated) thought/activity entry for the current task
            if (!string.IsNullOrWhiteSpace(fullThought) && fullThought != "Listo" && fullThought != "Pulse X")
            {
                if (_isRemote)
                {
                    if (_remoteActivityLog.Count == 0 || !string.Equals(_remoteActivityLog[^1].Label, fullThought, StringComparison.Ordinal))
                    {
                        if (_remoteActivityLog.Count > 0 && _remoteActivityLog[^1].State == "active")
                            _remoteActivityLog[^1].State = "done";
                        _remoteActivityLog.Add(new HudStepEntry { Label = fullThought, State = "active", ElapsedMs = 0 });
                        while (_remoteActivityLog.Count > 8) _remoteActivityLog.RemoveAt(0);
                    }
                }
                else
                {
                    if (_localThoughtLog.Count == 0 || !string.Equals(_localThoughtLog[^1].Label, fullThought, StringComparison.Ordinal))
                    {
                        if (_localThoughtLog.Count > 0 && _localThoughtLog[^1].State == "active")
                            _localThoughtLog[^1].State = "done";
                        _localThoughtLog.Add(new HudStepEntry { Label = fullThought, State = "active", ElapsedMs = 0 });
                        while (_localThoughtLog.Count > 8) _localThoughtLog.RemoveAt(0);
                    }
                }
            }
            bool alreadyVisible = _phase != "idle" && _curAlpha > 0.2f;
            _taskStartUtc = now;
            if (alreadyVisible)
            {
                _phase = _hudState;
                if (iconChanged || stateChanged)
                {
                    _springUtc = now;
                    _springImpulse = iconChanged ? 0.28f : 0.14f;
                }
            }
            else
            {
                _phase = "enter";
                _enterProgress = 0f;
                _geminiVariant = PickGeminiVariant(isRemote);
                PlayHudSound("spawn");
                _animOriginUtc = now;
                _springUtc = now;
                _springImpulse = 0.18f;
                _curW = BaseCompactW * 0.88f;
                _curH = BaseCompactH * 0.88f;
                _curAlpha = 0f;
                _pillAlpha = _pillHidden ? 0f : 1f;
            }
            if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
        });
        return new { ok = true, state = norm };
    }
    public void SetLiveState(bool live)
    {
        if (live) EnsureStarted();
        InvokeUi(() =>
        {
            _liveActive = live;
            if (_recordingActive) return;
            if (live)
            {
                if (_phase is "idle" or "fadeout" or "collapse")
                {
                    var now = DateTime.UtcNow;
                    ResolveTargetMonitor(IntPtr.Zero);
                    _pillHidden = false;
                    _isRemote = false;
                    _iconKind = "antigravity";
                    _taskLabel = "Antigravity Live";
                    _hudState = "live";
                    _stateTtlMs = 0;
                    _steps = new List<HudStepEntry>();
                    _phase = _curAlpha > 0.2f ? "live" : "enter";
                    _phaseStartUtc = now;
                    if (_phase == "enter") _animOriginUtc = now;
                    _springUtc = now;
                    _springImpulse = 0.14f;
                    if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
                }
            }
            else if (_phase == "live")
            {
                _phase = "fadeout";
                _phaseStartUtc = DateTime.UtcNow;
                if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
            }
        });
    }

    public void SetRecordingState(bool recording, string label = "Grabando...")
    {
        if (recording) EnsureStarted();
        InvokeUi(() =>
        {
            _recordingActive = recording;
            if (recording)
            {
                var now = DateTime.UtcNow;
                ResolveTargetMonitor(IntPtr.Zero);
                _taskLabel = TruncateLabel(label, 24);
                _hudState = "rec";
                _stateTtlMs = 0;
                _steps = new List<HudStepEntry>();
                _phase = _curAlpha > 0.2f ? "rec" : "enter";
                _phaseStartUtc = now;
                if (_phase == "enter") _animOriginUtc = now;
                _springUtc = now;
                _springImpulse = 0.18f;
                if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
            }
            else if (_phase == "rec")
            {
                _finishOk = true;
                _finishBadge = "Grabación lista";
                _hudState = "done";
                _phase = "collapse";
                _holdMs = 1100;
                _phaseStartUtc = DateTime.UtcNow;
                if (_phase == "idle")
            {
                _lastTickUtc = DateTime.UtcNow;
                _lastSwTicks = Stopwatch.GetTimestamp();
            }
            SetHighResTimer(true);
            _animTimer?.Start();
            }
        });
    }

    public void Clear()
    {
        InvokeUi(() =>
        {
            StopLoopSound();
            _lifecycle = HudLifecycleState.Cancelled;
            _phase = "idle";
            _hudState = "idle";
            _drawerOpen = false;
            _drawerAnim = 0f;
            _detransformSoundPlayed = false;
            _despawnSoundPlayed = false;
            _curAlpha = 0f;
            _pillAlpha = 0f;
            _pillHidden = true;
            ResetMultiAgentSlots();
            _animTimer?.Stop();
            ClearImmediate();
            _lifecycle = HudLifecycleState.Hidden;
        });
    }

    private void OnTick()
    {
        string phase, hudState, iconKind, taskLabel, finishBadge;
        bool finishOk, isRemote;
        List<HudStepEntry> stepsCopy;
        double phaseMs, animSec, springAge, iconFlipAge;

        lock (_stateLock)
        {
            if (_phase == "idle")
            {
                _animTimer.Stop();
                SetHighResTimer(false);
                return;
            }
            var now = DateTime.UtcNow;
            long swNow = Stopwatch.GetTimestamp();
            float dt = _lastSwTicks > 0
                ? Math.Clamp((float)((swNow - _lastSwTicks) / (double)Stopwatch.Frequency), 0.002f, 0.035f)
                : 0.0083f;
            _lastSwTicks = swNow;
            _lastFrameDt = dt;
            _lastTickUtc = now;
            phaseMs = (now - _phaseStartUtc).TotalMilliseconds;
            // Monotonic double-precision phase accumulators (wrapped cleanly mod 2*PI -> zero drift over multi-hour sessions!)
            const double TwoPi = Math.PI * 2.0;
            _bobAngle = (_bobAngle + dt * 1.50) % TwoPi;
            _bobHalfAngle = (_bobHalfAngle + dt * 0.75) % TwoPi;
            _rollAngle = (_rollAngle + dt * 1.10) % TwoPi;
            _breathAngle = (_breathAngle + dt * 1.75) % TwoPi;
            _glowAngle = (_glowAngle + dt * 1.25) % TwoPi;
            _rainbowPos = (_rainbowPos + dt * 0.42) % 5.0;
            animSec = _bobAngle;
            springAge = Math.Max(0.0, (now - _springUtc).TotalSeconds);
            iconFlipAge = Math.Max(0.0, (now - _iconFlipUtc).TotalSeconds);

            // Smoothly interpolate active glow colors to match the real PNG colors of the current icon (zero snaps!)
            var (tC1, tC2) = GetRealIconGlowColors(_renderKey ?? _iconKind);
            float cRate = 1f - MathF.Exp(-8.5f * dt);
            if (!_glowColorsInit)
            {
                _glowC1R = tC1.R; _glowC1G = tC1.G; _glowC1B = tC1.B;
                _glowC2R = tC2.R; _glowC2G = tC2.G; _glowC2B = tC2.B;
                _glowColorsInit = true;
            }
            else
            {
                _glowC1R += (tC1.R - _glowC1R) * cRate;
                _glowC1G += (tC1.G - _glowC1G) * cRate;
                _glowC1B += (tC1.B - _glowC1B) * cRate;
                _glowC2R += (tC2.R - _glowC2R) * cRate;
                _glowC2G += (tC2.G - _glowC2G) * cRate;
                _glowC2B += (tC2.B - _glowC2B) * cRate;
            }

            // Continuous harmonic vertical bounce spring (never snaps on repeated tool calls!)
            const float bOmega = 12.5f;
            const float bZeta = 0.44f;
            float bAcc = -bOmega * bOmega * _bounceY - 2f * bZeta * bOmega * _bounceYV;
            _bounceYV += bAcc * dt;
            _bounceY = Math.Clamp(_bounceY + _bounceYV * dt, -10f, 10f);

            // Continuous smooth enter progress (0 -> 1 over 0.48s, never snaps when _phase changes!)
            if (_phase == "enter")
                _enterProgress = Math.Clamp(_enterProgress + dt / 0.48f, 0f, 1f);
            else if (_phase != "idle")
                _enterProgress = Math.Clamp(_enterProgress + dt / 0.16f, 0f, 1f);

            // Velocity-damped harmonic oscillator for organic jelly scale
            const float omega = 13.5f;
            const float zeta = 0.42f;
            float accel = omega * omega * (_jellyTargetScale - _jellyScale) - 2f * zeta * omega * _jellyScaleV;
            _jellyScaleV += accel * dt;
            _jellyScale = Math.Clamp(_jellyScale + _jellyScaleV * dt, 0.72f, 1.24f);

            // Global ESC kill-switch: permanently dismisses Pulse X visual until server/Pulse X restarts
            if (_phase != "idle" && !_permanentlyDismissed && ZulvakoPulseX.Safety.EscKillSwitch.IsEscapePressed())
            {
                DismissPermanentlyUntilRestart();
                return;
            }
            if (_permanentlyDismissed)
            {
                _animTimer?.Stop();
                SetHighResTimer(false);
                if (_hwnd != IntPtr.Zero) Win32.ShowWindow(_hwnd, 0);
                return;
            }

            // Interactive cursor proximity tilt + dynamic non-passthrough hit-testing (never steals focus)
            float targetYaw = 0f, targetPitch = 0f, targetMagX = 0f, targetMagY = 0f;
            if (_phase != "idle" && _phase != "fadeout" && Win32.GetCursorPos(out var curPt))
            {
                float iconCenterScreenX = _originX + (BaseCanvasW * 0.5f) * _dpiScale;
                float iconCenterScreenY = _originY + 46f * _dpiScale;
                float dx = (curPt.X - iconCenterScreenX) / Math.Max(0.5f, _dpiScale);
                float dy = (curPt.Y - iconCenterScreenY) / Math.Max(0.5f, _dpiScale);
                float dist = MathF.Sqrt(dx * dx + dy * dy);
                float localX = (curPt.X - _originX) / Math.Max(0.5f, _dpiScale);
                float localY = (curPt.Y - _originY) / Math.Max(0.5f, _dpiScale);
                bool inPill = _lastPillBounds.Width > 1f && _lastPillBounds.Contains(localX, localY);
                _hoverSlotIdx = HitTestSlotIndex(localX, localY, 42f);
                bool overInteractive = _hoverSlotIdx >= 0 || IsPointOverAnySlotIcon(localX, localY, 42f) || inPill;
                SetClickThrough(!overInteractive);
                const float magRadius = 185f;
                if (dist < magRadius)
                {
                    float influence = 1f - Smooth(12f, magRadius, dist);
                    float nx = Math.Clamp(dx / 90f, -1f, 1f);
                    float ny = Math.Clamp(dy / 90f, -1f, 1f);
                    targetYaw = nx * 0.50f * influence;      // ~28 deg yaw max
                    targetPitch = -ny * 0.44f * influence;   // ~25 deg pitch max
                    targetMagX = nx * 7.5f * influence;
                    targetMagY = ny * 5.0f * influence;
                    _specularPhase = Math.Clamp(nx * 0.65f - ny * 0.35f, -1f, 1f);

                    if (_lastCursorX != int.MinValue && dist < 46f)
                    {
                        float speed = MathF.Sqrt(MathF.Pow(curPt.X - _lastCursorX, 2) + MathF.Pow(curPt.Y - _lastCursorY, 2));
                        if (speed > 7f && (now - _lastPokeUtc).TotalMilliseconds > 260.0)
                        {
                            _lastPokeUtc = now;
                            _jellyScaleV += 3.4f;
                            _tiltYawV += Math.Clamp((curPt.X - _lastCursorX) * 0.16f, -4.5f, 4.5f);
                            _tiltPitchV += Math.Clamp(-(curPt.Y - _lastCursorY) * 0.14f, -3.5f, 3.5f);
                            _springUtc = now;
                            _springImpulse = 0.28f;
                        }
                    }
                }
                else
                {
                    // Gentle ambient specular drift when cursor is far away
                    _specularPhase += (MathF.Sin((float)(animSec * 0.85)) * 0.35f - _specularPhase) * (1f - MathF.Exp(-4f * dt));
                }
                _lastCursorX = curPt.X;
                _lastCursorY = curPt.Y;
            }
            const float tiltOmega = 13.0f;
            const float tiltZeta = 0.50f;
            _tiltYawV += (tiltOmega * tiltOmega * (targetYaw - _tiltYaw) - 2f * tiltZeta * tiltOmega * _tiltYawV) * dt;
            _tiltYaw = Math.Clamp(_tiltYaw + _tiltYawV * dt, -0.78f, 0.78f);
            _tiltPitchV += (tiltOmega * tiltOmega * (targetPitch - _tiltPitch) - 2f * tiltZeta * tiltOmega * _tiltPitchV) * dt;
            _tiltPitch = Math.Clamp(_tiltPitch + _tiltPitchV * dt, -0.68f, 0.68f);
            _magXV += (tiltOmega * tiltOmega * (targetMagX - _magX) - 2f * 0.62f * tiltOmega * _magXV) * dt;
            _magX = Math.Clamp(_magX + _magXV * dt, -10f, 10f);
            _magYV += (tiltOmega * tiltOmega * (targetMagY - _magY) - 2f * 0.62f * tiltOmega * _magYV) * dt;
            _magY = Math.Clamp(_magY + _magYV * dt, -8f, 8f);

            float targetDrawer = _drawerOpen ? 1f : 0f;
            float drawerRate = _drawerOpen ? 13.5f : 15.5f;
            _drawerAnim += (targetDrawer - _drawerAnim) * (1f - MathF.Exp(-drawerRate * dt));
            if (_drawerAnim < 0.008f && !_drawerOpen) _drawerAnim = 0f;
            if (_drawerAnim > 0.992f && _drawerOpen) _drawerAnim = 1f;

            float targetPillAlpha = (_pillHidden || (_phase == "standby" && _drawerAnim < 0.02f)) ? 0f : 1f;
            _pillAlpha += (targetPillAlpha - _pillAlpha) * (1f - MathF.Exp(-14f * dt));
            if (_pillAlpha < 0.01f && targetPillAlpha == 0f) _pillAlpha = 0f;
            if (_pillAlpha > 0.99f && targetPillAlpha == 1f) _pillAlpha = 1f;

            // Minimum 40 seconds persistence after the last call before despawning if no more calls arrive.
            // Also pause auto-despawn while the user has the interactive drawer open.
            int effTtlMs = _phase == "standby"
                ? Math.Clamp(_stateTtlMs > 0 ? Math.Max(40000, _stateTtlMs) : Math.Max(40000, _standbyTtlMs), 40000, 600000)
                : Math.Max(40000, _stateTtlMs);
            if (!_drawerOpen && _drawerAnim < 0.05f && effTtlMs > 0 && _phase is "thinking" or "acting" or "standby" && phaseMs > effTtlMs)
            {
                _stayStandbyAfterDone = false;
                _stateTtlMs = 0;
                if (_liveActive)
                {
                    _phase = "live";
                    _hudState = "live";
                    _phaseStartUtc = now;
                }
                else
                {
                    BeginDetransformOrFade(now);
                }
                phaseMs = 0;
            }

            if (_phase == "enter")
            {
                _lifecycle = HudLifecycleState.Spawning;
                float t = _enterProgress;
                float ease = 1f - MathF.Pow(1f - t, 3.0f);
                _curW = BaseCompactW;
                _curH = BaseCompactH;
                _curAlpha = Math.Clamp(ease, 0f, 1f);
                if (_enterProgress >= 1f)
                {
                    _curAlpha = 1f;
                    _phase = _hudState == "idle" ? "thinking" : _hudState;
                    _lifecycle = HudLifecycleState.Active;
                }
            }
            else if (_phase is "thinking" or "acting" or "live" or "rec" or "hold_expanded" or "standby")
            {
                _lifecycle = (_morphFrom != null && (now - _morphUtc).TotalSeconds < MorphDurationSec)
                    ? HudLifecycleState.MorphingToTarget
                    : HudLifecycleState.Active;
                float targetW = BaseCompactW;
                float targetH = BaseCompactH;
                float lerp16 = 1f - MathF.Exp(-16f * dt);
                _curW += (targetW - _curW) * lerp16;
                _curH += (targetH - _curH) * lerp16;
                _curAlpha += (1f - _curAlpha) * (1f - MathF.Exp(-20f * dt));
                if (_phase == "hold_expanded" && (now - _taskStartUtc).TotalMilliseconds >= 900.0)
                {
                    _phase = "collapse";
                    _phaseStartUtc = now;
                }
            }
            else if (_phase == "collapse")
            {
                _lifecycle = HudLifecycleState.Collapsing;
                _curW += (BaseCompactW - _curW) * 0.26f;
                _curH += (BaseCompactH - _curH) * 0.26f;
                _curAlpha = 1f;
                if (phaseMs >= _holdMs)
                {
                    if (_liveActive)
                    {
                        _phase = "live";
                        _lifecycle = HudLifecycleState.Active;
                        _hudState = "live";
                        _pillHidden = false;
                        _taskLabel = "Antigravity Live";
                        _phaseStartUtc = now;
                    }
                    else if (_stayStandbyAfterDone && _standbyTtlMs > 0)
                    {
                        _phase = "standby";
                        _lifecycle = HudLifecycleState.MorphingToGemini;
                        _hudState = "standby";
                        if (!_drawerOpen) _pillHidden = true;
                        string baseKey = BaseAgentKey(_isRemote);
                        _iconKind = baseKey;
                        if (!string.Equals(_renderKey, baseKey, StringComparison.OrdinalIgnoreCase))
                        {
                            StartIconMorph(baseKey, now, playIconSound: false);
                            PlayHudSound("detransform", 0.62f);
                        }
                        _stateTtlMs = _standbyTtlMs;
                        _phaseStartUtc = now;
                    }
                    else if (!_drawerOpen && _drawerAnim < 0.05f)
                    {
                        BeginDetransformOrFade(now);
                    }
                }
            }
            else if (_phase == "detransform")
            {
                _lifecycle = HudLifecycleState.MorphingToGemini;
                _curAlpha = 1f;
                _curW += (BaseCompactW - _curW) * 0.20f;
                _curH += (BaseCompactH - _curH) * 0.20f;
                if (phaseMs >= DetransformDurationMs)
                {
                    _phase = "fadeout";
                    _lifecycle = HudLifecycleState.Collapsing;
                    _phaseStartUtc = now;
                    phaseMs = 0;
                }
            }
            if (_phase == "fadeout")
            {
                _lifecycle = HudLifecycleState.Collapsing;
                if (!_despawnSoundPlayed)
                {
                    _despawnSoundPlayed = true;
                    StopLoopSound();
                    PlayHudSound("despawn", 0.58f);
                }
                float t = Math.Clamp((float)(phaseMs / FadeoutDurationMs), 0f, 1f);
                float easeInOut = t < 0.5f ? 4f * t * t * t : 1f - MathF.Pow(-2f * t + 2f, 3f) / 2f;
                _curAlpha = Math.Clamp(1f - easeInOut, 0f, 1f);
                _pillAlpha = Math.Min(_pillAlpha, _curAlpha);
                _curW = BaseCompactW;
                _curH = BaseCompactH;
                if (t >= 1f)
                {
                    SetClickThrough(true);
                    _phase = "idle";
                    _lifecycle = HudLifecycleState.Hidden;
                    _hudState = "idle";
                    _drawerOpen = false;
            _drawerAnim = 0f;
                    _curAlpha = 0f;
                    _pillAlpha = 0f;
                    _pillHidden = true;
                    _detransformSoundPlayed = false;
                    _despawnSoundPlayed = false;
                    _morphFrom = null;
                    _pillW = 0f;
                    _pillWV = 0f;
                    _jellyScale = 1f;
                    _jellyScaleV = 0f;
                    _bounceY = 0f;
                    _bounceYV = 0f;
                    _enterProgress = 0f;
                    _pendingMorphKey = null;
                    _tiltYaw = 0f; _tiltYawV = 0f;
                    _tiltPitch = 0f; _tiltPitchV = 0f;
                    _magX = 0f; _magXV = 0f;
                    _magY = 0f; _magYV = 0f;
                    _lastPillBounds = RectangleF.Empty;
                    ResetMultiAgentSlots();
                    _lastCursorX = int.MinValue;
                    _lastCursorY = int.MinValue;
                    _animTimer.Stop();
                    SetHighResTimer(false);
                    ClearImmediate();
                    return;
                }
            }

            phase = _phase;
            hudState = _hudState;
            iconKind = _iconKind;
            taskLabel = _taskLabel;
            finishBadge = _finishBadge;
            finishOk = _finishOk;
            isRemote = _isRemote;
            stepsCopy = new List<HudStepEntry>(_steps);
        }

        RenderFrame(phase, hudState, iconKind, taskLabel, finishBadge, finishOk, isRemote, stepsCopy, _curW, _curH, _curAlpha, animSec, springAge, iconFlipAge);
    }

    // ───────────── Gemini-agent style HUD: floating 3D jelly icon + frosted label pill ─────────────
    private const float PillH = 44f;
    private void DismissPermanentlyUntilRestart()
    {
        _permanentlyDismissed = true;
        PlayHudSound("drawer_close", 0.44f);
        lock (_stateLock)
        {
            _liveActive = false;
            _recordingActive = false;
            _drawerOpen = false;
            _drawerAnim = 0f;
            _phase = "idle";
            _lifecycle = HudLifecycleState.Hidden;
            _curAlpha = 0f;
            _lastPillBounds = RectangleF.Empty;
            _lastCloseBtnBounds = RectangleF.Empty;
            ResetMultiAgentSlots();
        }
        HudAudioMixer.StopLoop();
        _animTimer?.Stop();
        SetHighResTimer(false);
        SetClickThrough(true);
        if (_hwnd != IntPtr.Zero) Win32.ShowWindow(_hwnd, 0);
    }

    private const float IconSize = 72f;
    private const float MorphDurationSec = 0.72f;
    private const float MinMorphDwellSec = 0.22f;

    private static readonly string HudFontFamily = PickHudFont();
    private static readonly Dictionary<string, Bitmap> IconGlows = BuildIconGlows();
    private static readonly Dictionary<string, (Color Primary, Color Secondary)> IconPalette = BuildIconPalette();
    private static readonly Dictionary<string, byte[]> EmbeddedSounds = LoadEmbeddedSounds();
    private static readonly bool SoundDisabled = string.Equals(
        Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD_SOUND"), "off", StringComparison.OrdinalIgnoreCase);

    private int _agentCount = 1;

    private string _geminiVariant = "gemini";
    private string _renderKey;
    private string _morphFrom;
    private string _pendingMorphKey;
    private DateTime _morphUtc = DateTime.MinValue;
    private string _lblCur = "";
    private string _lblPrev = "";
    private DateTime _lblUtc = DateTime.MinValue;
    private float _pillW = 0f;
    private float _pillWV = 0f;
    private float _jellyScale = 1f;
    private float _jellyScaleV = 0f;
    private float _jellyTargetScale = 1f;
    private float _bounceY = 0f;
    private float _bounceYV = 0f;
    private float _enterProgress = 0f;
    private double _bobAngle = 0.0;
    private double _bobHalfAngle = 0.0;
    private double _rollAngle = 0.0;
    private double _breathAngle = 0.0;
    private double _glowAngle = 0.0;
    private double _rainbowPos = 0.0;
    private float _glowC1R = 66f, _glowC1G = 133f, _glowC1B = 244f;
    private float _glowC2R = 139f, _glowC2G = 92f, _glowC2B = 246f;
    private bool _glowColorsInit = false;
    private DateTime _lastTickUtc = DateTime.UtcNow;
    private long _lastSwTicks = 0;
    private float _lastFrameDt = 0.0083f;
    private bool _highResTimerActive;
    private Bitmap _frameBmp;
    private Font _pillFontCache;
    private Font _stepFontCache;

    [DllImport("winmm.dll")]
    private static extern uint timeBeginPeriod(uint uPeriod);

    [DllImport("winmm.dll")]
    private static extern uint timeEndPeriod(uint uPeriod);

    private void SetHighResTimer(bool enable)
    {
        if (enable == _highResTimerActive) return;
        _highResTimerActive = enable;
        try { if (enable) timeBeginPeriod(1); else timeEndPeriod(1); } catch { }
    }

    // Interactive cursor-driven 3D tilt, magnetic pull, and poke spring state (non-activating, 0% CPU when idle)
    private float _tiltYaw = 0f;
    private float _tiltYawV = 0f;
    private float _tiltPitch = 0f;
    private float _tiltPitchV = 0f;
    private float _magX = 0f;
    private float _magY = 0f;
    private float _magXV = 0f;
    private float _magYV = 0f;
    private float _specularPhase = 0f;
    private int _lastCursorX = int.MinValue;
    private int _lastCursorY = int.MinValue;
    private DateTime _lastPokeUtc = DateTime.MinValue;
    private Bitmap _scratchSpriteBmp;
    private Bitmap _jellyOutBmp;
    private byte[] _jellyPixelScratch;
    private const int JellyOutSize = 148;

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
                if (stream != null)
                {
                    using var ms = new MemoryStream();
                    stream.CopyTo(ms);
                    map[key] = ms.ToArray();
                }
            }
        }
        catch { }
        return map;
    }

    [DllImport("winmm.dll", SetLastError = true)]
    private static extern bool PlaySound(IntPtr pszSound, IntPtr hmod, uint fdwSound);

    private const uint SND_ASYNC = 0x0001;
    private const uint SND_NODEFAULT = 0x0002;
    private const uint SND_MEMORY = 0x0004;
    private const uint SND_LOOP = 0x0008;
    private static string _activeLoopKey = null;

    private static void StopLoopSound()
    {
        if (_activeLoopKey == null) return;
        _activeLoopKey = null;
        try { HudAudioMixer.StopLoop(); } catch { }
    }

    private static void EnsureLoopForIcon(string iconKey, int agentCount)
    {
        if (SoundDisabled) return;
        EnsureMixerInit();
        string normalized = (iconKey ?? "").Trim().ToLowerInvariant();
        // Skip loop_swarm (0.42s short clip sounds repetitive) and keep loops whisper-soft (0.09f)
        string loopKey = normalized switch
        {
            "pencil" or "code" => "loop_pencil",
            "draw" or "nano_banana" or "canva" or "figma" or "photos" => "loop_draw",
            "docs" or "sheets" or "slides" or "plan" or "message" or "notebook" => "loop_docs",
            "video" or "camera_live" or "rec" or "youtube" => "loop_video",
            "terminal" => "loop_terminal",
            "game" or "roblox" => "loop_game",
            "compass" => "loop_compass",
            _ => null,
        };
        if (loopKey == null)
        {
            StopLoopSound();
            return;
        }
        if (_activeLoopKey == loopKey) return;
        if (!HudAudioMixer.HasSound(loopKey)) return;
        _activeLoopKey = loopKey;
        try
        {
            HudAudioMixer.SetLoop(loopKey, 0.065f);
        }
        catch { }
    }

    private static bool _mixerInitialized;
    private static readonly object _mixerInitLock = new();

    private static void EnsureMixerInit()
    {
        if (_mixerInitialized || SoundDisabled) return;
        lock (_mixerInitLock)
        {
            if (_mixerInitialized) return;
            _mixerInitialized = true;
            HudAudioMixer.Initialize(EmbeddedSounds, SoundDisabled);
        }
    }

    private static readonly Dictionary<string, IntPtr> PinnedSoundPtrs = new(StringComparer.OrdinalIgnoreCase);

    private static DateTime _lastMorphSoundUtc = DateTime.MinValue;
    private static string _lastSpawnPicked;
    private static string _lastMorphPicked;
    private static string _lastDespawnPicked;

    private static string PickVariant(string[] candidates, ref string lastPicked)
    {
        var avail = new List<string>(candidates.Length);
        foreach (var c in candidates)
            if (HudAudioMixer.HasSound(c)) avail.Add(c);
        if (avail.Count == 0) return null;
        if (avail.Count == 1) { lastPicked = avail[0]; return avail[0]; }
        string pick = avail[Random.Shared.Next(avail.Count)];
        if (string.Equals(pick, lastPicked, StringComparison.OrdinalIgnoreCase))
            pick = avail[(avail.IndexOf(pick) + 1) % avail.Count];
        lastPicked = pick;
        return pick;
    }

    private static string PickSpawnKey() =>
        PickVariant(new[] { "spawn", "spawn_2", "spawn_3" }, ref _lastSpawnPicked);

    private static string PickMorphKey() =>
        PickVariant(new[] { "morph_1", "morph_2", "morph_3", "morph_4", "morph_5", "morph_6" }, ref _lastMorphPicked);

    private static string PickDespawnKey() =>
        PickVariant(new[] { "sfx_despawn", "sfx_despawn_2", "sfx_despawn_3" }, ref _lastDespawnPicked);

    private static void PlayHudSound(string soundKey, float volume = 0.72f, int delayMs = 0)
    {
        if (SoundDisabled) return;
        EnsureMixerInit();
        string raw = (soundKey ?? "").Trim().ToLowerInvariant();
        if (raw == "spawn")
        {
            var sk = PickSpawnKey();
            if (sk != null) HudAudioMixer.PlayOneShot(sk, volume, delayMs);
            return;
        }
        if (raw is "despawn" or "detransform" or "morph_out")
        {
            var dk = PickDespawnKey();
            if (dk != null) HudAudioMixer.PlayOneShot(dk, volume, delayMs);
            return;
        }
        if (raw == "drawer_close")
        {
            string ck = HudAudioMixer.HasSound("sfx_drawer_close") ? "sfx_drawer_close" : (PickDespawnKey() ?? "sfx_tasks");
            HudAudioMixer.PlayOneShot(ck, volume, delayMs);
            return;
        }
        string resolvedKey = HudAudioMixer.ResolveEventKey(soundKey) ?? soundKey;
        if (string.Equals(resolvedKey, "morph", StringComparison.OrdinalIgnoreCase) || string.Equals(resolvedKey, "morph_in", StringComparison.OrdinalIgnoreCase))
        {
            var now = DateTime.UtcNow;
            if ((now - _lastMorphSoundUtc).TotalMilliseconds < 140.0) return;
            _lastMorphSoundUtc = now;
            var mk = PickMorphKey();
            if (mk == null) return;
            resolvedKey = mk;
        }
        if (!HudAudioMixer.HasSound(resolvedKey)) return;
        try
        {
            HudAudioMixer.PlayOneShot(resolvedKey, volume, delayMs);
        }
        catch { }
    }

    private static string PickGeminiVariant(bool isRemote = false)
    {
        if (!isRemote && EmbeddedIcons.ContainsKey("antigravity"))
            return "antigravity";
        if (EmbeddedIcons.ContainsKey("gemini"))
            return "gemini";
        if (EmbeddedIcons.ContainsKey("gemini_blue"))
            return "gemini_blue";
        return "gemini_purple";
    }

    private static string PickHudFont()
    {
        try
        {
            var installed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using var fc = new InstalledFontCollection();
            foreach (var f in fc.Families) installed.Add(f.Name);
            foreach (var n in new[] { "Outfit Light", "Plus Jakarta Sans Light", "Google Sans", "Outfit", "Inter Light", "Plus Jakarta Sans", "Segoe UI Light", "Segoe UI" })
                if (installed.Contains(n)) return n;
        }
        catch { }
        return "Segoe UI";
    }

    // Extract the true dominant vivid primary & secondary colors directly from each icon's real PNG pixels
    private static Dictionary<string, (Color Primary, Color Secondary)> BuildIconPalette()
    {
        var map = new Dictionary<string, (Color, Color)>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in EmbeddedIcons)
        {
            try
            {
                using var thumb = new Bitmap(32, 32, PixelFormat.Format32bppArgb);
                using (var tg = Graphics.FromImage(thumb))
                {
                    tg.Clear(Color.Transparent);
                    tg.InterpolationMode = InterpolationMode.HighQualityBilinear;
                    tg.DrawImage(kv.Value, 0, 0, 32, 32);
                }
                // 12 hue buckets (30 deg each) weighted by alpha * saturation^1.5 so true vibrant colors win over white glare
                var wSum = new double[12];
                var rSum = new double[12];
                var gSum = new double[12];
                var bSum = new double[12];
                double fallbackW = 0, fbR = 0, fbG = 0, fbB = 0;

                for (int y = 0; y < 32; y++)
                {
                    for (int x = 0; x < 32; x++)
                    {
                        var c = thumb.GetPixel(x, y);
                        if (c.A < 80) continue;
                        float a = c.A / 255f;
                        float r = c.R / 255f, gVal = c.G / 255f, b = c.B / 255f;
                        float max = MathF.Max(r, MathF.Max(gVal, b));
                        float min = MathF.Min(r, MathF.Min(gVal, b));
                        float delta = max - min;
                        float sat = max > 0.01f ? delta / max : 0f;
                        fallbackW += a; fbR += c.R * a; fbG += c.G * a; fbB += c.B * a;
                        if (sat < 0.18f || max < 0.16f) continue;

                        float hue = 0f;
                        if (delta > 0.001f)
                        {
                            if (max == r) hue = 60f * (((gVal - b) / delta) % 6f);
                            else if (max == gVal) hue = 60f * (((b - r) / delta) + 2f);
                            else hue = 60f * (((r - gVal) / delta) + 4f);
                            if (hue < 0f) hue += 360f;
                        }
                        int bucket = Math.Clamp((int)(hue / 30f) % 12, 0, 11);
                        double w = a * Math.Pow(sat, 1.45) * (0.35 + 0.65 * max);
                        wSum[bucket] += w;
                        rSum[bucket] += c.R * w;
                        gSum[bucket] += c.G * w;
                        bSum[bucket] += c.B * w;
                    }
                }

                int best1 = -1, best2 = -1;
                for (int i = 0; i < 12; i++)
                {
                    if (wSum[i] > 0.01 && (best1 < 0 || wSum[i] > wSum[best1])) best1 = i;
                }
                for (int i = 0; i < 12; i++)
                {
                    if (i == best1 || wSum[i] <= 0.01) continue;
                    int dist = Math.Min(Math.Abs(i - best1), 12 - Math.Abs(i - best1));
                    if (dist >= 2 && (best2 < 0 || wSum[i] > wSum[best2])) best2 = i;
                }

                Color c1;
                if (best1 >= 0)
                {
                    c1 = Color.FromArgb(
                        Math.Clamp((int)Math.Round(rSum[best1] / wSum[best1]), 0, 255),
                        Math.Clamp((int)Math.Round(gSum[best1] / wSum[best1]), 0, 255),
                        Math.Clamp((int)Math.Round(bSum[best1] / wSum[best1]), 0, 255));
                }
                else if (fallbackW > 0.01)
                {
                    c1 = Color.FromArgb(
                        Math.Clamp((int)Math.Round(fbR / fallbackW), 0, 255),
                        Math.Clamp((int)Math.Round(fbG / fallbackW), 0, 255),
                        Math.Clamp((int)Math.Round(fbB / fallbackW), 0, 255));
                }
                else
                {
                    c1 = Color.FromArgb(66, 133, 244);
                }

                Color c2 = best2 >= 0
                    ? Color.FromArgb(
                        Math.Clamp((int)Math.Round(rSum[best2] / wSum[best2]), 0, 255),
                        Math.Clamp((int)Math.Round(gSum[best2] / wSum[best2]), 0, 255),
                        Math.Clamp((int)Math.Round(bSum[best2] / wSum[best2]), 0, 255))
                    : Color.FromArgb(
                        Math.Min(255, c1.R + 24),
                        Math.Min(255, c1.G + 24),
                        Math.Min(255, c1.B + 28));

                map[kv.Key] = (c1, c2);
            }
            catch { }
        }
        return map;
    }

    private (Color C1, Color C2) GetRealIconGlowColors(string key)
    {
        if (string.Equals(key, "gemini", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(key, "antigravity", StringComparison.OrdinalIgnoreCase))
        {
            var pal = new[]
            {
                Color.FromArgb(66, 133, 244),
                Color.FromArgb(36, 193, 224),
                Color.FromArgb(52, 168, 83),
                Color.FromArgb(251, 188, 4),
                Color.FromArgb(234, 67, 53),
            };
            double pos = _rainbowPos;
            int i0 = (int)Math.Floor(pos) % pal.Length;
            int i1 = (i0 + 1) % pal.Length;
            int i2 = (i0 + 2) % pal.Length;
            float f = (float)(pos - Math.Floor(pos));
            var rc1 = Color.FromArgb(
                (int)(pal[i0].R + (pal[i1].R - pal[i0].R) * f),
                (int)(pal[i0].G + (pal[i1].G - pal[i0].G) * f),
                (int)(pal[i0].B + (pal[i1].B - pal[i0].B) * f));
            var rc2 = Color.FromArgb(
                (int)(pal[i1].R + (pal[i2].R - pal[i1].R) * f),
                (int)(pal[i1].G + (pal[i2].G - pal[i1].G) * f),
                (int)(pal[i1].B + (pal[i2].B - pal[i1].B) * f));
            return (rc1, rc2);
        }
        if (!string.IsNullOrEmpty(key) && IconPalette.TryGetValue(key, out var pair))
            return pair;
        return (Color.FromArgb(66, 133, 244), Color.FromArgb(139, 92, 246));
    }

    // Soft, shape-following light bleed (blurred copy of each sprite) instead of a circular halo.
    private static Dictionary<string, Bitmap> BuildIconGlows()
    {
        var map = new Dictionary<string, Bitmap>(StringComparer.OrdinalIgnoreCase);
        foreach (var kv in EmbeddedIcons)
        {
            try
            {
                using var tiny = new Bitmap(18, 18, PixelFormat.Format32bppPArgb);
                using (var tg = Graphics.FromImage(tiny))
                {
                    tg.Clear(Color.Transparent);
                    tg.InterpolationMode = InterpolationMode.HighQualityBicubic;
                    tg.DrawImage(kv.Value, 0, 0, 18, 18);
                }
                var glow = new Bitmap(96, 96, PixelFormat.Format32bppPArgb);
                using (var gg = Graphics.FromImage(glow))
                {
                    gg.Clear(Color.Transparent);
                    gg.InterpolationMode = InterpolationMode.HighQualityBilinear;
                    gg.DrawImage(tiny, 0, 0, 96, 96);
                }
                map[kv.Key] = glow;
            }
            catch { }
        }
        return map;
    }

    private string ResolveSpriteKey(string kind)
    {
        string k = kind switch
        {
            "rec" => "rec",
            "browser" => "browser",
            "terminal" => "terminal",
            "vision" => "vision",
            "files" or "desktop" => "files",
            "pencil" or "code_edit" or "script" => "pencil",
            "draw" or "nano_banana" or "banana" or "image_gen" => "draw",
            "compass" or "coords" or "coordinates" => "compass",
            "game" or "gaming" or "gamepad" or "roblox" => "game",
            "plan" or "planning" => "plan",
            "message" or "chat" => "message",
            "docs" => "docs",
            "sheets" => "sheets",
            "slides" => "slides",
            "calendar" => "calendar",
            "gmail" => "gmail",
            "drive" => "drive",
            "figma" => "figma",
            "canva" => "canva",
            "github" => "github",
            "swarm" => "swarm",
            "antigravity" => "antigravity",
            "meet" => "meet",
            "photos" => "photos",
            "camera" => "camera",
            "camera_live" => "camera_live",
            "translate" => "translate",
            "wallet" => "wallet",
            "notebook" => "notebook",
            "tasks" => "tasks",
            "youtube" => "youtube",
            "gemini_blue" => "gemini_blue",
            "gemini_purple" => "gemini_purple",
            "tool" => "tool",
            _ => _geminiVariant,
        };
        return EmbeddedIcons.ContainsKey(k) ? k : "gemini";
    }

    private static readonly (string Prefix, string Past)[] PastVerbMap =
    {
        ("Ejecutando", "Ejecutó"),
        ("Realizando", "Realizó"),
        ("Editando", "Editó"),
        ("Modificando", "Modificó"),
        ("Actualizando", "Actualizó"),
        ("Parcheando", "Parcheó"),
        ("Creando", "Creó"),
        ("Generando", "Generó"),
        ("Construyendo", "Construyó"),
        ("Verificando", "Verificó"),
        ("Validando", "Validó"),
        ("Probando", "Probó"),
        ("Auditando", "Auditó"),
        ("Comprobando", "Comprobó"),
        ("Leyendo", "Leyó"),
        ("Inspeccionando", "Inspeccionó"),
        ("Revisando", "Revisó"),
        ("Analizando", "Analizó"),
        ("Buscando", "Buscó"),
        ("Consultando", "Consultó"),
        ("Explorando", "Exploró"),
        ("Escribiendo", "Escribió"),
        ("Guardando", "Guardó"),
        ("Redactando", "Redactó"),
        ("Abriendo", "Abrió"),
        ("Navegando", "Navegó"),
        ("Iniciando", "Inició"),
        ("Lanzando", "Lanzó"),
        ("Compilando", "Compiló"),
        ("Publicando", "Publicó"),
        ("Subiendo", "Subió"),
        ("Instalando", "Instaló"),
        ("Capturando", "Capturó"),
        ("Escaneando", "Escaneó"),
        ("Observando", "Observó"),
        ("Midiendo", "Midió"),
        ("Eliminando", "Eliminó"),
        ("Borrando", "Borró"),
        ("Limpiando", "Limpió"),
        ("Viendo", "Vio"),
        ("Usando", "Usó"),
        ("Preparando", "Preparó"),
        ("Haciendo clic", "Hizo clic"),
        ("Haciendo", "Hizo"),
        ("Moviendo", "Movió"),
        ("Tecleando", "Tecleó"),
        ("Jugando", "Jugó"),
        ("Traduciendo", "Tradujo"),
        ("Gestionando", "Gestionó"),
        ("Controlando", "Controló"),
        ("Orquestando", "Orquestó"),
        ("Enviando", "Envió"),
        ("Antigravity iniciando", "Inició Antigravity"),
        ("Antigravity trabajando", "Trabajó en Antigravity"),
        ("Descargando", "Descargó"),
        ("Renderizando", "Renderizó"),
        ("Exportando", "Exportó"),
        ("Procesando", "Procesó"),
        ("Planeando", "Planeó"),
        ("Pensando", "Analizó"),
        ("Razonando", "Razonó"),
        ("Conectando", "Conectó"),
        ("Sincronizando", "Sincronizó"),
        ("Reiniciando", "Reinició"),
        ("Ejecutar", "Ejecutó"),
        ("Editar", "Editó"),
        ("Crear", "Creó"),
        ("Verificar", "Verificó"),
        ("Realizar", "Realizó"),
    };

    private static string FormatStepLabel(HudStepEntry st)
    {
        string raw = (st?.Label ?? "").Trim();
        if (string.IsNullOrEmpty(raw)) return "";
        if (st.State != "done") return raw;

        string trimmed = raw.TrimEnd('.', '…').Trim();
        foreach (var (prefix, past) in PastVerbMap)
        {
            if (trimmed.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
            {
                string rest = trimmed[prefix.Length..];
                if (rest.Length == 0 || char.IsWhiteSpace(rest[0]) || rest[0] == ':')
                    return past + rest;
            }
        }
        // Already past tense? Keep as-is
        foreach (var (_, past) in PastVerbMap)
        {
            if (trimmed.StartsWith(past, StringComparison.OrdinalIgnoreCase))
                return trimmed;
        }
        return $"Realizó: {trimmed}";
    }

    private static string ActiveLabel(string taskLabel, List<HudStepEntry> steps)
    {
        for (int i = steps.Count - 1; i >= 0; i--)
            if (steps[i].State == "active" && !string.IsNullOrWhiteSpace(steps[i].Label)) return steps[i].Label;
        return taskLabel;
    }

    private static float Smooth(float a, float b, float x)
    {
        float t = Math.Clamp((x - a) / (b - a), 0f, 1f);
        return t * t * t * (t * (t * 6f - 15f) + 10f); // C2-continuous SmootherStep for ultra-silky transitions
    }

    private void RenderFrame(
        string phase, string hudState, string iconKind, string taskLabel, string finishBadge, bool finishOk,
        bool isRemote, List<HudStepEntry> steps, float w, float h, float alpha, double animSec, double springAge, double iconFlipAge)
    {
        if (_hwnd == IntPtr.Zero) return;
        int physW = (int)Math.Ceiling(BaseCanvasW * _dpiScale);
        int physH = (int)Math.Ceiling(BaseCanvasH * _dpiScale);
        if (_frameBmp == null || _frameBmp.Width != physW || _frameBmp.Height != physH)
        {
            _frameBmp?.Dispose();
            _frameBmp = new Bitmap(physW, physH, PixelFormat.Format32bppPArgb);
        }
        var bmp = _frameBmp;
        using (var g = Graphics.FromImage(bmp))
        {
            g.CompositingMode = CompositingMode.SourceCopy;
            g.Clear(Color.Transparent);
            g.CompositingMode = CompositingMode.SourceOver;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.AntiAlias;
            if (Math.Abs(_dpiScale - 1.0f) > 0.01f) g.ScaleTransform(_dpiScale, _dpiScale);

            var now = DateTime.UtcNow;
            float sc = Math.Clamp(w / BaseCompactW, 0.8f, 1.05f);

            // Base logo is gemini_blue for remote Gemini App and antigravity for local Antigravity MCP calls.
            string wantedKey = phase is "collapse" or "detransform" or "fadeout" or "standby"
                ? BaseAgentKey(isRemote)
                : ResolveSpriteKey(hudState == "rec" ? "rec" : (hudState == "live" && !isRemote) ? "antigravity" : (string.IsNullOrWhiteSpace(iconKind) ? BaseAgentKey(isRemote) : iconKind));
            double curMorphElapsed = (now - _morphUtc).TotalSeconds;
            bool inActiveMorph = _morphFrom != null && curMorphElapsed < MorphDurationSec;
            if (_renderKey == null)
            {
                _renderKey = wantedKey;
                _pendingMorphKey = null;
            }
            else if (wantedKey != _renderKey)
            {
                // Minimum dwell time lets rapid tool bursts complete the current morph's peak instead of cutting it off
                if (inActiveMorph && curMorphElapsed < MinMorphDwellSec && phase is not ("fadeout" or "collapse"))
                {
                    _pendingMorphKey = wantedKey;
                }
                else
                {
                    StartIconMorph(wantedKey, now);
                    springAge = 0;
                }
            }
            else if (_pendingMorphKey != null && (!inActiveMorph || curMorphElapsed >= MinMorphDwellSec))
            {
                if (_pendingMorphKey != _renderKey)
                {
                    StartIconMorph(_pendingMorphKey, now);
                    springAge = 0;
                }
                _pendingMorphKey = null;
            }
            double morphT = (now - _morphUtc).TotalSeconds;
            bool morphing = _morphFrom != null && morphT < MorphDurationSec;

            // 1. Floating icon(s): silky gelatinous split & merge (up to 4 in front; >4 switches to compact mini-Gemini mode!)
            float floatY = 2.4f * MathF.Sin((float)_bobAngle);
            float floatX = 1.1f * MathF.Sin((float)_bobHalfAngle);
            float cx = BaseCanvasW / 2f + _magX + floatX;
            float cy = 48f + floatY + _bounceY + _magY;
            var activeSlots = GetOrderedActiveSlots(now);
            bool compactMiniMode = IsCompactSwarmMode();
            StepMultiAgentPhysics(activeSlots, _lastFrameDt);
            if (activeSlots.Count >= 2)
            {
                // Draw subtle viscous slime/glucose bridges between adjacent separating/merging icons
                for (int bi = 0; bi < activeSlots.Count - 1; bi++)
                {
                    var sA = activeSlots[bi];
                    var sB = activeSlots[bi + 1];
                    float yA = cy + 2.4f * MathF.Sin((float)_bobAngle + bi * 1.1f);
                    float yB = cy + 2.4f * MathF.Sin((float)_bobAngle + (bi + 1) * 1.1f);
                    DrawViscousBridge(g, cx + sA.OffsetX, yA, cx + sB.OffsetX, yB, compactMiniMode ? sA.BaseIcon : sA.IconKey, compactMiniMode ? sB.BaseIcon : sB.IconKey, alpha * Math.Min(sA.SlotAlpha, sB.SlotAlpha));
                }
                int drawLiveIdx = 0;
                for (int si = 0; si < activeSlots.Count; si++)
                {
                    var sl = activeSlots[si];
                    int myLiveIdx = sl.IsMergingOut ? -1 : drawLiveIdx++;
                    float slotAlpha = alpha * Math.Clamp(sl.SlotAlpha, 0f, 1f);
                    if (slotAlpha < 0.015f) continue;
                    float phaseShift = si * 1.1f;
                    float slotFloatY = 2.4f * MathF.Sin((float)_bobAngle + phaseShift);
                    string renderIcon = compactMiniMode ? sl.BaseIcon : sl.IconKey;
                    // Subtle velocity-coupled elastic squash/stretch while icons glide apart or fuse together
                    float velStretch = Math.Clamp(MathF.Abs(sl.OffsetXV) / 650f, 0f, 0.09f);
                    float slotSx = 1f + velStretch;
                    float slotSy = 1f / slotSx;
                    bool isSelectedSlot = !compactMiniMode && _drawerOpen && myLiveIdx == _selectedTabIdx;
                    bool isHoveredSlot = !compactMiniMode && myLiveIdx >= 0 && myLiveIdx == _hoverSlotIdx;
                    float focusScale = isSelectedSlot ? 1.08f : (isHoveredSlot ? 1.05f : 1.0f);
                    Draw3DJellySprite(g, null, renderIcon, cx + sl.OffsetX, cy + slotFloatY, sl.Scale * focusScale, slotSx, slotSy, slotAlpha, -1f, _tiltYaw, _tiltPitch, 0.03f * MathF.Sin((float)_rollAngle + phaseShift), (float)animSec, _specularPhase, _tiltPitch * 1.5f);
                    if (isSelectedSlot)
                    {
                        Color selCol = GetAgentBadgeColor(sl.BaseIcon);
                        using var sdb = new SolidBrush(Color.FromArgb((int)(235 * slotAlpha), selCol.R, selCol.G, selCol.B));
                        g.FillEllipse(sdb, cx + sl.OffsetX - 3.2f, cy + slotFloatY + 38f * sl.Scale, 6.4f, 6.4f);
                    }
                }
            }
            else
            {
                DrawJellyIcon(g, cx, cy, 1.0f, alpha, animSec, phase, hudState, morphing ? morphT : -1.0, (float)springAge);
            }

            if (phase is "collapse" or "standby" or "idle")
            {
                StopLoopSound();
            }
            else if (phase is "thinking" or "acting" or "rec" or "live")
            {
                EnsureLoopForIcon(_renderKey, _agentCount);
            }

            // 2. Smooth Google Gemini Agent charcoal glass pill + multi-bar compact mode (suppressed in >4 mini-Gemini mode!)
            float drawerEase = compactMiniMode ? 0f : Smooth(0f, 1f, _drawerAnim);
            bool drawerVisible = !compactMiniMode && drawerEase > 0.02f;
            float effPillAlpha = compactMiniMode ? 0f : (drawerVisible ? Math.Max(alpha * Math.Clamp(_pillAlpha, 0f, 1f), alpha * drawerEase) : alpha * Math.Clamp(_pillAlpha, 0f, 1f));
            if (effPillAlpha > 0.015f && !drawerVisible && activeSlots.Count >= 2 && _barSplitAnim > 0.04f)
            {
                float pillSpawnT2 = Smooth(0f, 1f, _enterProgress);
                float pillDespawnT2 = phase == "fadeout" ? Math.Clamp(1f - alpha, 0f, 1f) : 0f;
                float py2 = BarTopY - (1f - pillSpawnT2) * 12f - pillDespawnT2 * 12f;
                DrawMultiAgentCompactBars(g, activeSlots, 1.0f, effPillAlpha, py2);
            }
            else if (effPillAlpha > 0.015f)
            {
            AgentSlot tabSlot = drawerVisible ? GetSelectedLiveSlot(activeSlots) : null;
            bool effRemote = tabSlot != null ? tabSlot.IsRemote : isRemote;
            string effBaseIcon = tabSlot != null ? tabSlot.BaseIcon : BaseAgentKey(effRemote);
            string effActiveIcon = tabSlot != null ? tabSlot.IconKey : _renderKey;
            string effAgentTitle = tabSlot != null ? tabSlot.Title : GetAgentColorDisplayName(effBaseIcon);
            string effCurrentAction = tabSlot != null ? tabSlot.Label : ActiveLabel(taskLabel, steps);
            var effectiveSteps = tabSlot != null
                ? tabSlot.Log
                : isRemote
                    ? (drawerVisible ? _remoteActivityLog : null)
                    : (steps != null && steps.Count > 0 ? steps : (drawerVisible ? _localThoughtLog : null));
            string label = phase is "collapse" or "detransform" or "fadeout" ? finishBadge : ActiveLabel(taskLabel, steps);
            if (string.IsNullOrWhiteSpace(label)) label = effRemote ? "Gemini" : "Pensando...";
            if (_drawerOpen && phase is not ("collapse" or "detransform" or "fadeout"))
            {
                if (effRemote)
                {
                    int cnt = effectiveSteps?.Count ?? 0;
                    label = cnt > 0
                        ? $"{effAgentTitle} · Pensamientos ({cnt})"
                        : $"{effAgentTitle} · Actividad";
                }
                else
                {
                    int doneCnt = 0;
                    int totCnt = effectiveSteps?.Count ?? 0;
                    if (effectiveSteps != null)
                        foreach (var sItem in effectiveSteps) if (sItem.State == "done") doneCnt++;
                    label = totCnt > 0
                        ? $"{effAgentTitle} · Pasos ({doneCnt}/{totCnt})"
                        : $"{effAgentTitle} · Pensamiento";
                }
            }
            if (!string.Equals(label, _lblCur, StringComparison.Ordinal))
            {
                _lblPrev = _lblCur;
                _lblCur = label;
                _lblUtc = now;
            }
            double lblAge = (now - _lblUtc).TotalSeconds;

            // Clicking the icon smoothly toggles the drawer; bar extends progressively with actual steps/tasks
            string activityBannerText = drawerVisible && phase is not ("collapse" or "detransform" or "fadeout")
                ? FormatSlotActivityBanner(effAgentTitle, effBaseIcon, effActiveIcon, effCurrentAction)
                : "";
            bool showActivityBanner = !string.IsNullOrWhiteSpace(activityBannerText);
            bool showThoughtBanner = false; // Never duplicate active action as a second "Pensamiento:" banner!
            bool showStepsList = effectiveSteps != null && effectiveSteps.Count > 0 &&
                (drawerVisible || (!isRemote && phase is "acting" or "thinking" or "hold_expanded"));
            int maxRows = drawerVisible ? 7 : 3;
            int shownSteps = showStepsList ? Math.Min(maxRows, effectiveSteps.Count) : 0;

            _pillFontCache ??= new Font(HudFontFamily, 11.4f, FontStyle.Regular, GraphicsUnit.Point);
            _stepFontCache ??= new Font(HudFontFamily, 9.0f, FontStyle.Regular, GraphicsUnit.Point);
            var measureFont = _pillFontCache;
            var stepFont = _stepFontCache;
            float curTextW = g.MeasureString(_lblCur, measureFont).Width;
            float prevTextW = string.IsNullOrEmpty(_lblPrev) ? curTextW : g.MeasureString(_lblPrev, measureFont).Width;
            float shownTextW = lblAge < 0.28 ? Math.Max(curTextW, prevTextW) : curTextW;
            float maxStepW = 0f;
            if (showStepsList)
            {
                int off = Math.Max(0, effectiveSteps.Count - shownSteps);
                for (int i = 0; i < shownSteps; i++)
                {
                    var st = effectiveSteps[off + i];
                    string stTxt = $"{FormatStepLabel(st)} {(st.ElapsedMs > 0 ? st.ElapsedMs + "ms" : "")}";
                    maxStepW = Math.Max(maxStepW, g.MeasureString(stTxt, stepFont).Width + 28f);
                }
            }
            // Progressive width: compact when few/no steps, extends smoothly as tasks & steps grow
            float compactTargetW = Math.Clamp(Math.Max(shownTextW + 56f, shownSteps > 0 ? maxStepW + 34f : 0f), 124f, 360f);
            float drawerContentW = Math.Max(shownTextW + 84f, maxStepW + 46f);
            if (showActivityBanner)
                drawerContentW = Math.Max(drawerContentW, Math.Min(440f, g.MeasureString(activityBannerText, stepFont).Width + 56f));
            if (showThoughtBanner)
                drawerContentW = Math.Max(drawerContentW, Math.Min(440f, g.MeasureString($"Pensamiento: {(tabSlot != null ? tabSlot.Thought : _currentThought)}", stepFont).Width + 44f));
            float drawerTargetW = Math.Clamp(drawerContentW, 210f, BaseCanvasW - 20f);
            float targetW = compactTargetW + (drawerTargetW - compactTargetW) * drawerEase;
            if (_pillW <= 1f) { _pillW = targetW; _pillWV = 0f; }
            else
            {
                const float pwOmega = 14.5f;
                const float pwZeta = 0.82f;
                float pwAcc = pwOmega * pwOmega * (targetW - _pillW) - 2f * pwZeta * pwOmega * _pillWV;
                _pillWV += pwAcc * _lastFrameDt;
                _pillW = Math.Clamp(_pillW + _pillWV * _lastFrameDt, 106f, BaseCanvasW - 16f);
            }

            // Progressive height: smoothly animated by drawerEase when opening/closing and grows step-by-step
            float compactRowsH = (!drawerVisible && showStepsList && shownSteps > 0) ? (shownSteps * 18f + 10f) : 0f;
            float drawerTabsH = (drawerVisible && activeSlots.Count >= 2) ? 28f : 0f;
            float drawerActivityH = showActivityBanner ? 30f : 0f;
            float drawerThoughtH = showThoughtBanner ? 34f : 0f;
            float drawerRowsH = shownSteps > 0 ? (shownSteps * 26f + 12f) : ((showThoughtBanner || showActivityBanner) ? 8f : 0f);
            float drawerExtraH = (drawerTabsH + drawerActivityH + drawerThoughtH + drawerRowsH) * drawerEase;
            float extraH = Math.Max(compactRowsH * (1f - drawerEase), drawerExtraH);
            // Smooth spring spawn (driven by continuous _enterProgress, never snaps!) and upward despawn for the pill
            float pillSpawnT = Smooth(0f, 1f, _enterProgress);
            float pillDespawnT = phase == "fadeout" ? Math.Clamp(1f - alpha, 0f, 1f) : 0f;
            float pillScaleX = (0.48f + 0.52f * pillSpawnT) * (1f - 0.46f * pillDespawnT * pillDespawnT);
            float pillLiftY = -(1f - pillSpawnT) * 12f - pillDespawnT * 12f;

            float pw = Math.Max(42f, _pillW * sc * pillScaleX);
            float ph = Math.Min((PillH + extraH) * sc, (BaseCanvasH - BarTopY - 8f) * sc);
            float headerH = PillH * sc;
            float px = (BaseCanvasW - pw) / 2f;
            float py = BarTopY + (1f - sc) * 10f + pillLiftY;
            _lastPillBounds = new RectangleF(px, py, pw, ph);
            _lastCloseBtnBounds = _drawerOpen
                ? new RectangleF(px + pw - 30f * sc, py + 11f * sc, 22f * sc, 22f * sc)
                : RectangleF.Empty;
            float cornerR = extraH > 4f ? Math.Min(22f * sc, ph * 0.44f) : ph / 2f;
            var font = _pillFontCache;

            // Soft ambient drop shadow
            for (int i = 3; i >= 1; i--)
            {
                using var sp = RoundedRect(px - i * 1.4f, py + i * 2.4f, pw + i * 2.8f, ph + i * 1.2f, cornerR + i * 1.4f);
                using var sb = new SolidBrush(Color.FromArgb((int)(16 * effPillAlpha), 0, 0, 0));
                g.FillPath(sb, sp);
            }
            // Google Gemini Agent charcoal frosted-glass capsule (#222428 -> #16171A)
            using (var path = RoundedRect(px, py, pw, ph, cornerR))
            {
                using (var bg = new LinearGradientBrush(
                    new RectangleF(px, py, Math.Max(2f, pw), Math.Max(2f, ph)),
                    Color.FromArgb((int)(236 * effPillAlpha), 34, 36, 40),
                    Color.FromArgb((int)(242 * effPillAlpha), 21, 22, 26),
                    LinearGradientMode.Vertical))
                {
                    g.FillPath(bg, path);
                }

                // Subtle 1px translucent rim around the pill (matches Google Gemini Agent reference)
                using (var rimPen = new Pen(Color.FromArgb((int)(28 * effPillAlpha), 255, 255, 255), 1.0f * sc))
                {
                    g.DrawPath(rimPen, path);
                }

                // Gentle, soft top-edge light reflection directly beneath the floating icon (seamless continuous loop)
                var prevClip = g.Clip;
                g.SetClip(path, CombineMode.Intersect);
                float breathe = 0.84f + 0.16f * MathF.Sin((float)_breathAngle);
                float driftX = _magX * 0.85f + MathF.Sin((float)_glowAngle) * 12f * sc;
                float glowW = Math.Min(pw * 0.76f, 172f * sc);
                float glowCx = Math.Clamp(px + pw * 0.5f + driftX, px + glowW * 0.35f, px + pw - glowW * 0.35f);
                float glowX = glowCx - glowW * 0.5f;

                Color c1 = Color.FromArgb(
                    Math.Clamp((int)MathF.Round(_glowC1R), 0, 255),
                    Math.Clamp((int)MathF.Round(_glowC1G), 0, 255),
                    Math.Clamp((int)MathF.Round(_glowC1B), 0, 255));
                Color c2 = Color.FromArgb(
                    Math.Clamp((int)MathF.Round(_glowC2R), 0, 255),
                    Math.Clamp((int)MathF.Round(_glowC2G), 0, 255),
                    Math.Clamp((int)MathF.Round(_glowC2B), 0, 255));

                float glowH = 22f * sc;
                using (var glowEllipse = new GraphicsPath())
                {
                    glowEllipse.AddEllipse(glowX, py - glowH * 0.65f, Math.Max(8f, glowW), glowH * 1.65f);
                    using var topGlow = new PathGradientBrush(glowEllipse)
                    {
                        CenterPoint = new PointF(glowCx, py + 1f),
                        CenterColor = Color.FromArgb((int)(52 * breathe * effPillAlpha), c1.R, c1.G, c1.B),
                        SurroundColors = new[] { Color.FromArgb(0, c2.R, c2.G, c2.B) },
                    };
                    g.FillPath(topGlow, glowEllipse);
                }
                using (var edgeSpec = new LinearGradientBrush(
                    new RectangleF(glowX, py, Math.Max(4f, glowW), 2.0f * sc),
                    Color.Transparent, Color.Transparent, LinearGradientMode.Horizontal))
                {
                    edgeSpec.InterpolationColors = new ColorBlend
                    {
                        Positions = new[] { 0f, 0.28f, 0.5f, 0.72f, 1f },
                        Colors = new[]
                        {
                            Color.FromArgb(0, c2.R, c2.G, c2.B),
                            Color.FromArgb((int)(56 * breathe * effPillAlpha), c1.R, c1.G, c1.B),
                            Color.FromArgb((int)(92 * breathe * effPillAlpha), 240, 246, 255),
                            Color.FromArgb((int)(56 * breathe * effPillAlpha), c2.R, c2.G, c2.B),
                            Color.FromArgb(0, c1.R, c1.G, c1.B),
                        }
                    };
                    using var specPen = new Pen(edgeSpec, 1.05f * sc);
                    g.DrawLine(specPen, glowX, py + 0.6f * sc, glowX + glowW, py + 0.6f * sc);
                }
                g.Clip = prevClip;
            }

            // Clean borderless black pill without left spinning star (matches Google Gemini Agent pill)
            // 3. Label cleanly centered with vertical slide + non-overlapping fade
            float padLeft = 18f * sc;
            float padRight = _drawerOpen ? 36f * sc : 18f * sc;
            var cell = new RectangleF(px + padLeft, py, Math.Max(1f, pw - padLeft - padRight), headerH);
            using var sf = new StringFormat(StringFormatFlags.NoWrap)
            {
                Alignment = StringAlignment.Center,
                LineAlignment = StringAlignment.Center,
                Trimming = StringTrimming.EllipsisCharacter,
            };
            if (pw >= 48f)
            {
                if (lblAge < 0.14 && !string.IsNullOrEmpty(_lblPrev))
                {
                    float o = Smooth(0f, 0.14f, (float)lblAge);
                    var r = cell; r.Y -= 4f * o;
                    using var ob = new SolidBrush(Color.FromArgb((int)(236 * effPillAlpha * (1f - o)), 245, 247, 250));
                    g.DrawString(_lblPrev, font, ob, r, sf);
                }
                float inP = string.IsNullOrEmpty(_lblPrev) ? 1f : Smooth(0.10f, 0.28f, (float)lblAge);
                if (inP > 0f)
                {
                    var r = cell; r.Y += 4f * (1f - inP);
                    using var tb = new SolidBrush(Color.FromArgb((int)(248 * effPillAlpha * inP), 245, 247, 250));
                    g.DrawString(_lblCur, font, tb, r, sf);
                }
            }

            // 4. Close chip (fades smoothly with drawerEase) + Thought banner + extended step/thought list
            float drawerBodyAlpha = effPillAlpha * (drawerVisible ? drawerEase : 1f);
            if (drawerVisible && _lastCloseBtnBounds.Width > 1f)
            {
                using var cBg = new SolidBrush(Color.FromArgb((int)(42 * effPillAlpha * drawerEase), 255, 255, 255));
                g.FillEllipse(cBg, _lastCloseBtnBounds);
                using var cPen = new Pen(Color.FromArgb((int)(210 * effPillAlpha * drawerEase), 226, 232, 240), 1.4f * sc) { StartCap = LineCap.Round, EndCap = LineCap.Round };
                float cx0 = _lastCloseBtnBounds.X + 7f * sc;
                float cy0 = _lastCloseBtnBounds.Y + 7f * sc;
                float cx1 = _lastCloseBtnBounds.Right - 7f * sc;
                float cy1 = _lastCloseBtnBounds.Bottom - 7f * sc;
                g.DrawLine(cPen, cx0, cy0, cx1, cy1);
                g.DrawLine(cPen, cx1, cy0, cx0, cy1);
            }
            float listTopY = py + headerH;
            listTopY += DrawDrawerTabsIfNeeded(g, activeSlots, px, listTopY, pw, sc, drawerBodyAlpha);
            if (showActivityBanner && drawerEase > 0.12f)
            {
                Color badgeCol = GetAgentBadgeColor(effBaseIcon);
                using var actBg = new SolidBrush(Color.FromArgb((int)(36 * drawerBodyAlpha), badgeCol.R, badgeCol.G, badgeCol.B));
                using var actPath = RoundedRect(px + 10f * sc, listTopY + 1f * sc, Math.Max(20f, pw - 20f * sc), 26f * sc, 8f * sc);
                g.FillPath(actBg, actPath);
                float aDotD = 6.6f * sc;
                using (var aDot = new SolidBrush(Color.FromArgb((int)(245 * drawerBodyAlpha), badgeCol.R, badgeCol.G, badgeCol.B)))
                    g.FillEllipse(aDot, px + 18f * sc, listTopY + 1f * sc + (26f * sc - aDotD) * 0.5f, aDotD, aDotD);
                using var actBrush = new SolidBrush(Color.FromArgb((int)(246 * drawerBodyAlpha), 240, 245, 255));
                using var actSf = new StringFormat(StringFormatFlags.NoWrap)
                {
                    Alignment = StringAlignment.Near,
                    LineAlignment = StringAlignment.Center,
                    Trimming = StringTrimming.EllipsisCharacter,
                };
                var actRect = new RectangleF(px + 30f * sc, listTopY + 1f * sc, Math.Max(1f, pw - 44f * sc), 26f * sc);
                g.DrawString(activityBannerText, stepFont, actBrush, actRect, actSf);
                listTopY += 30f * sc * drawerEase;
            }
            string activeThoughtText = tabSlot != null ? tabSlot.Thought : _currentThought;
            if (showThoughtBanner && drawerEase > 0.12f && !string.IsNullOrWhiteSpace(activeThoughtText))
            {
                using var thBg = new SolidBrush(Color.FromArgb((int)(40 * drawerBodyAlpha), 99, 102, 241));
                using var thPath = RoundedRect(px + 10f * sc, listTopY + 1f * sc, Math.Max(20f, pw - 20f * sc), 30f * sc, 8f * sc);
                g.FillPath(thBg, thPath);
                using var thBrush = new SolidBrush(Color.FromArgb((int)(242 * drawerBodyAlpha), 216, 204, 255));
                using var thSf = new StringFormat
                {
                    Alignment = StringAlignment.Near,
                    LineAlignment = StringAlignment.Center,
                    Trimming = StringTrimming.EllipsisWord,
                };
                var thRect = new RectangleF(px + 16f * sc, listTopY + 2f * sc, Math.Max(1f, pw - 32f * sc), 28f * sc);
                g.DrawString($"Pensamiento: {activeThoughtText}", stepFont, thBrush, thRect, thSf);
                listTopY += 34f * sc * drawerEase;
            }
            if (showStepsList && shownSteps > 0 && (!drawerVisible || drawerEase > 0.10f))
            {
                int off = Math.Max(0, effectiveSteps.Count - shownSteps);
                using var leftSf = new StringFormat(drawerVisible ? 0 : StringFormatFlags.NoWrap)
                {
                    Alignment = StringAlignment.Near,
                    LineAlignment = StringAlignment.Center,
                    Trimming = drawerVisible ? StringTrimming.EllipsisWord : StringTrimming.EllipsisCharacter,
                };
                using var rightSf = new StringFormat(StringFormatFlags.NoWrap)
                {
                    Alignment = StringAlignment.Far,
                    LineAlignment = StringAlignment.Center,
                };
                float rowStepH = (drawerVisible ? (18f + 8f * drawerEase) : 18f) * sc;
                for (int i = 0; i < shownSteps; i++)
                {
                    float ry = listTopY + i * rowStepH;
                    if (ry + rowStepH > py + ph - 4f * sc) break;
                    var st = effectiveSteps[off + i];
                    float dotR = 2.8f * sc;
                    bool active = st.State == "active";
                    bool done = st.State == "done";
                    bool err = st.State == "error";
                    Color dotCol = err ? Color.FromArgb((int)(240 * drawerBodyAlpha), 244, 63, 94)
                        : active ? Color.FromArgb((int)(245 * drawerBodyAlpha), 66, 133, 244)
                        : done ? Color.FromArgb((int)(225 * drawerBodyAlpha), 52, 211, 153)
                        : Color.FromArgb((int)(185 * drawerBodyAlpha), 148, 163, 184);
                    using var db = new SolidBrush(dotCol);
                    g.FillEllipse(db, px + 16f * sc, ry + (rowStepH * 0.5f) - dotR, dotR * 2f, dotR * 2f);

                    var lblRect = new RectangleF(px + 28f * sc, ry, Math.Max(1f, pw - (st.ElapsedMs > 0 ? 84f : 42f) * sc), rowStepH);
                    using var lbr = new SolidBrush(Color.FromArgb((int)((active ? 248 : done ? 215 : 175) * drawerBodyAlpha), 232, 238, 246));
                    g.DrawString(FormatStepLabel(st), stepFont, lbr, lblRect, leftSf);

                    if (st.ElapsedMs > 0)
                    {
                        var msRect = new RectangleF(px + pw - 62f * sc, ry, 48f * sc, rowStepH);
                        using var mbr = new SolidBrush(Color.FromArgb((int)(145 * drawerBodyAlpha), 148, 163, 184));
                        g.DrawString($"{st.ElapsedMs}ms", stepFont, mbr, msRect, rightSf);
                    }
                }
            }
            }
        }
        ApplyLayeredBitmap(bmp, _originX, _originY);
        DumpFrameIfRequested(bmp);
    }

    // Debug aid (off by default): ZULVAKO_PULSE_HUD_DUMP_DIR=<dir> saves rendered HUD frames (the live window is excluded from screen capture).
    private static readonly string DumpDir = Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD_DUMP_DIR");
    private int _dumpIndex;

    private void DumpFrameIfRequested(Bitmap bmp)
    {
        if (string.IsNullOrWhiteSpace(DumpDir) || _dumpIndex >= 600) return;
        try
        {
            Directory.CreateDirectory(DumpDir);
            bmp.Save(Path.Combine(DumpDir, $"hud_{_dumpIndex++:D4}.png"), ImageFormat.Png);
        }
        catch { }
    }

    private static void PlayHudSoundForIcon(string iconKey)
    {
        if (SoundDisabled) return;
        EnsureMixerInit();
        var now = DateTime.UtcNow;
        if ((now - _lastMorphSoundUtc).TotalMilliseconds < 180.0) return;
        _lastMorphSoundUtc = now;

        // 1. Play snappy gelatinous ASMR morph when entering a tool, or soft downward settle when returning to Gemini/Antigravity
        bool returningToBase = !string.IsNullOrEmpty(iconKey) && (
            iconKey.StartsWith("gemini", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(iconKey, "antigravity", StringComparison.OrdinalIgnoreCase));
        if (returningToBase)
        {
            var dk = PickDespawnKey();
            if (dk != null) HudAudioMixer.PlayOneShot(dk, 0.66f, 0);
            return;
        }
        var morphKey = PickMorphKey();
        if (morphKey != null)
        {
            HudAudioMixer.PlayOneShot(morphKey, 0.72f, 0);
        }

        // 2. Layer the dedicated per-icon / object sound polyphonically (ALL 36 icons covered)
        string normalized = (iconKey ?? "").Trim().ToLowerInvariant();
        string specific = normalized switch
        {
            "antigravity" => "sfx_antigravity",
            "browser" => "sfx_browser",
            "calendar" => "sfx_calendar",
            "camera" => "sfx_camera",
            "camera_live" => "sfx_camera_live",
            "canva" => "sfx_canva",
            "compass" => "sfx_compass",
            "docs" => "sfx_docs",
            "drive" => "sfx_drive",
            "figma" => "sfx_figma",
            "files" => "sfx_files",
            "game" => "sfx_game",
            "gemini" or "gemini_alt" or "gemini_blue" => "sfx_gemini",
            "gemini_purple" => "sfx_gemini_purple",
            "gemini_red" or "rec" => "sfx_rec",
            "github" => "sfx_github",
            "gmail" => "sfx_gmail",
            "meet" => "sfx_meet",
            "message" => "sfx_message",
            "notebook" => "sfx_notebook",
            "pencil" => "sfx_pencil",
            "photos" => "sfx_photos",
            "plan" => "sfx_plan",
            "sheets" => "sfx_sheets",
            "slides" => "sfx_slides",
            "swarm" => "sfx_swarm",
            "tasks" => "sfx_tasks",
            "terminal" => "sfx_terminal",
            "tool" => "sfx_tool",
            "translate" => "sfx_translate",
            "vision" => "sfx_vision",
            "wallet" => "sfx_wallet",
            "youtube" => "sfx_youtube",
            _ => "sfx_google",
        };
        if (specific != null && HudAudioMixer.HasSound(specific))
        {
            HudAudioMixer.PlayOneShot(specific, 0.58f, 35);
        }
    }

    private void StartIconMorph(string nextKey, DateTime now, bool playIconSound = true)
    {
        _morphFrom = _renderKey;
        _morphUtc = now;
        _renderKey = nextKey;
        _pendingMorphKey = null;
        _springUtc = now;
        _springImpulse = 0.26f;
        _jellyScaleV += 2.4f;  // Snappy elastic jelly pop on morph
        _bounceYV -= 42f;      // Continuous upward spring impulse (zero jump!)
        _tiltYawV += 1.4f;
        if (playIconSound) PlayHudSoundForIcon(nextKey);
    }

    private void DrawJellyIcon(Graphics g, float cx, float cy, float sc, float alpha, double animSec,
        string phase, string hudState, double morphT, float springAge)
    {
        // Continuous _enterProgress (0 -> 1) with silky quartic ease-out + gentle lift (zero overshoot snap!)
        float enterT = _enterProgress;
        float enterEase = 1f - MathF.Pow(1f - enterT, 4f);
        float enterFold = 1f - enterEase;
        float enterScale = 0.56f + 0.44f * enterEase;
        float exitFold = phase == "fadeout" ? Math.Clamp(1f - alpha, 0f, 1f) : 0f;
        float exitEase = exitFold * exitFold * (3f - 2f * exitFold);
        float exitScale = phase == "fadeout"
            ? Math.Max(0.46f, 1f - 0.54f * exitEase)
            : 1f;
        cy += -10f * enterFold - 9f * exitEase;
        float sizeScale = sc * enterScale * exitScale;

        // 100% seamless continuous idle oscillators (double-precision monotonic angle accumulators -> zero drift!)
        float rollRad = (2.4f * MathF.Sin((float)_rollAngle) - 10f * enterFold + 10f * exitFold) * (MathF.PI / 180f);
        float breath = hudState == "rec"
            ? 0.040f * MathF.Pow(MathF.Max(0f, MathF.Sin((float)_breathAngle * 2f)), 3f)
            : 0.024f * MathF.Sin((float)_breathAngle);
        // Gentle uniform breathing & spring (zero horizontal stretching!)
        float springOffset = (_jellyScale - 1f) * 0.16f;
        float uniScale = Math.Clamp(1f + breath + springOffset, 0.92f, 1.09f);
        float sx = uniScale;
        float sy = uniScale;

        float enterYaw = enterFold * 0.45f;
        float yaw = _tiltYaw + enterYaw;
        float pitch = _tiltPitch;
        float morphNorm = -1f;
        if (morphT >= 0.0 && _morphFrom != null)
        {
            float rawMorph = Math.Clamp((float)(morphT / MorphDurationSec), 0f, 1f);
            bool returningToBase = _renderKey != null && (
                _renderKey.StartsWith("gemini", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(_renderKey, "antigravity", StringComparison.OrdinalIgnoreCase));
            // Smooth viscous morph with uniform scale (zero horizontal stretching when returning to Gemini!)
            morphNorm = returningToBase
                ? 1f - MathF.Pow(1f - rawMorph, 2.2f)
                : rawMorph;
            float mid = MathF.Sin(rawMorph * MathF.PI);
            yaw += (returningToBase ? 0.12f : 0.22f) * MathF.Sin(rawMorph * MathF.PI * 2f) * mid;
            pitch -= (returningToBase ? 0.06f : 0.10f) * mid;
            float morphPulse = 1f + (returningToBase ? 0.04f : 0.05f) * mid;
            sx *= morphPulse;
            sy *= morphPulse;
            rollRad += (returningToBase ? 0.10f : 0.08f) * MathF.Sin(rawMorph * MathF.PI * 2f) * mid;
        }

        Draw3DJellySprite(g, _morphFrom, _renderKey, cx, cy, sizeScale, sx, sy, alpha, morphNorm, yaw, pitch, rollRad, (float)animSec, _specularPhase, _tiltPitch * 1.6f);
    }

    private void Draw3DJellySprite(
        Graphics g, string fromKey, string toKey, float cx, float cy, float sizeScale,
        float sx, float sy, float alpha, float morphNorm, float yawRad, float pitchRad, float rollRad,
        float animSec, float lightOffX, float lightOffY)
    {
        if (toKey == null || !EmbeddedIcons.TryGetValue(toKey, out var toSprite))
        {
            DrawMiniGeminiStar(g, cx, cy, 16f * Math.Clamp(sizeScale, 0.4f, 1.3f), animSec * 45f, alpha, animSec, emeraldMode: false, errorMode: false);
            return;
        }

        // Soft radial colored glow directly behind the icon using true extracted icon color (per-slot accurate!)
        {
            Color glowCol = string.Equals(toKey, _renderKey, StringComparison.OrdinalIgnoreCase)
                ? Color.FromArgb(
                    Math.Clamp((int)MathF.Round(_glowC1R), 0, 255),
                    Math.Clamp((int)MathF.Round(_glowC1G), 0, 255),
                    Math.Clamp((int)MathF.Round(_glowC1B), 0, 255))
                : GetRealIconGlowColors(toKey).C1;
            float gs = IconSize * sizeScale * 1.32f;
            float ga = Math.Clamp(alpha * (0.28f + 0.05f * MathF.Sin((float)_breathAngle)), 0f, 1f);
            using var gp = new GraphicsPath();
            gp.AddEllipse(cx - gs * 0.5f, cy - gs * 0.5f, gs, gs);
            using var gb = new PathGradientBrush(gp)
            {
                CenterPoint = new PointF(cx, cy),
                CenterColor = Color.FromArgb((int)(140 * ga), glowCol.R, glowCol.G, glowCol.B),
                SurroundColors = new[] { Color.FromArgb(0, glowCol.R, glowCol.G, glowCol.B) },
            };
            g.FillPath(gb, gp);
        }

        Bitmap fromSprite = null;
        bool isMorphing = morphNorm >= 0f && morphNorm < 1f && fromKey != null && EmbeddedIcons.TryGetValue(fromKey, out fromSprite);
        // Smooth crossfade in final 18% of morph so handoff to crisp HD sprite has ZERO pop!
        float settledBlend = !isMorphing ? 1f : Smooth(0.82f, 1.0f, morphNorm);

        if (isMorphing && settledBlend < 0.99f)
        {
            if (_jellyOutBmp == null)
            {
                _jellyOutBmp = new Bitmap(JellyOutSize, JellyOutSize, PixelFormat.Format32bppPArgb);
                _jellyPixelScratch = new byte[JellyOutSize * JellyOutSize * 4];
            }
            Jelly3DRenderer.Render(
                _jellyOutBmp, _jellyPixelScratch,
                fromKey, fromSprite,
                toKey, toSprite,
                morphNorm,
                yawRad, pitchRad, rollRad,
                1f, sx, sy,
                alpha * (1f - settledBlend), animSec,
                lightOffX, lightOffY);

            // Exact 1:1 scale & center match with settled HD sprite (IconSize / 0.84f, centered at 0.50)
            float morphDrawSz = (IconSize / 0.84f) * Math.Clamp(sizeScale, 0.25f, 1.35f);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(_jellyOutBmp, new RectangleF(cx - morphDrawSz * 0.5f, cy - morphDrawSz * 0.5f, morphDrawSz, morphDrawSz));
        }

        if (settledBlend > 0.01f)
        {
            float drawSz = IconSize * Math.Clamp(sizeScale, 0.25f, 1.35f);
            var saved = g.Save();
            g.TranslateTransform(cx, cy);
            g.RotateTransform(rollRad * (180f / MathF.PI));
            float cosYaw = Math.Clamp(MathF.Cos(yawRad), 0.78f, 1f);
            float cosPitch = Math.Clamp(MathF.Cos(pitchRad), 0.80f, 1f);
            g.ScaleTransform(sx * cosYaw, sy * cosPitch);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            // True sub-pixel float rendering (PointF[3]) eliminates 1px integer jitter during smooth idle breathing!
            float half = drawSz * 0.5f;
            var destPts = new[]
            {
                new PointF(-half, -half),
                new PointF(half, -half),
                new PointF(-half, half),
            };
            using var ia = new ImageAttributes();
            ia.SetWrapMode(WrapMode.TileFlipXY);
            float drawAlpha = Math.Clamp(alpha * settledBlend, 0f, 1f);
            if (drawAlpha < 0.99f)
                ia.SetColorMatrix(new ColorMatrix { Matrix33 = drawAlpha }, ColorMatrixFlag.Default, ColorAdjustType.Bitmap);
            g.DrawImage(toSprite, destPts, new RectangleF(0, 0, toSprite.Width, toSprite.Height), GraphicsUnit.Pixel, ia);
            g.Restore(saved);
        }
    }

    private void DrawSpriteWithGlow(Graphics g, string key, float cx, float cy, float size, float alpha,
        float rotDeg, float sx, float sy, float animSec, float yawRad = 0f, float pitchRad = 0f, float specularPhase = 0f)
    {
        if (key == null || !EmbeddedIcons.TryGetValue(key, out var sprite)) return;
        float effAlpha = Math.Clamp(alpha, 0f, 1f);
        if (effAlpha < 0.01f) return;

        // 3D foreshortening + diagonal shear derived from interactive tilt angles
        float cosYaw = Math.Clamp(MathF.Cos(yawRad), 0.36f, 1f);
        float cosPitch = Math.Clamp(MathF.Cos(pitchRad), 0.42f, 1f);
        float finalSx = sx * cosYaw;
        float finalSy = sy * cosPitch;
        float shearX = Math.Clamp(MathF.Sin(yawRad) * 0.14f, -0.14f, 0.14f);
        float shearY = Math.Clamp(MathF.Sin(pitchRad) * 0.10f, -0.10f, 0.10f);

        // Soft floating contact shadow underneath (shifts slightly opposite the tilt/light vector)
        var shSaved = g.Save();
        float shX = cx - MathF.Sin(yawRad) * 5.5f;
        float shY = cy + size * 0.42f - MathF.Sin(pitchRad) * 3.0f;
        float shW = size * 0.62f * cosYaw;
        float shH = size * 0.18f;
        using (var shPath = new GraphicsPath())
        {
            shPath.AddEllipse(shX - shW * 0.5f, shY - shH * 0.5f, shW, shH);
            using var shBrush = new PathGradientBrush(shPath)
            {
                CenterColor = Color.FromArgb((int)(54 * effAlpha), 0, 0, 0),
                SurroundColors = new[] { Color.FromArgb(0, 0, 0, 0) }
            };
            g.FillPath(shBrush, shPath);
        }
        g.Restore(shSaved);

        var saved = g.Save();
        g.TranslateTransform(cx, cy);
        g.RotateTransform(rotDeg);
        if (Math.Abs(shearX) > 0.002f || Math.Abs(shearY) > 0.002f)
        {
            using var shearM = new Matrix(1f, shearY, shearX, 1f, 0f, 0f);
            g.MultiplyTransform(shearM);
        }
        g.ScaleTransform(finalSx, finalSy);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = PixelOffsetMode.HighQuality;

        if (IconGlows.TryGetValue(key, out var glow))
        {
            float gs = size * 1.18f;
            float ga = Math.Clamp(effAlpha * (0.09f + 0.03f * MathF.Sin(animSec * 1.8f)), 0f, 1f);
            using var ia = new ImageAttributes();
            ia.SetColorMatrix(new ColorMatrix { Matrix33 = ga }, ColorMatrixFlag.Default, ColorAdjustType.Bitmap);
            g.DrawImage(glow, new Rectangle((int)MathF.Round(-gs / 2f), (int)MathF.Round(-gs / 2f), (int)MathF.Round(gs), (int)MathF.Round(gs)),
                0, 0, glow.Width, glow.Height, GraphicsUnit.Pixel, ia);
        }

        // Reuse offscreen scratch canvas to apply alpha-masked dynamic specular glass sheen (zero boxy artifacts)
        const int scratchSz = 128;
        if (_scratchSpriteBmp == null)
            _scratchSpriteBmp = new Bitmap(scratchSz, scratchSz, PixelFormat.Format32bppPArgb);
        using (var sg = Graphics.FromImage(_scratchSpriteBmp))
        {
            sg.Clear(Color.Transparent);
            sg.InterpolationMode = InterpolationMode.HighQualityBicubic;
            sg.SmoothingMode = SmoothingMode.HighQuality;
            sg.CompositingMode = CompositingMode.SourceOver;
            sg.DrawImage(sprite, 0, 0, scratchSz, scratchSz);
        }

        // Keep natural HD icon brightness (ultra-subtle tilt sheen only, no over-exposure)
        float sheenPos = 0.5f + specularPhase * 0.42f;
        float tiltBoost = MathF.Min(1f, (MathF.Abs(yawRad) + MathF.Abs(pitchRad)) * 1.4f);
        float sheenStrength = Math.Clamp(0.03f + 0.05f * tiltBoost, 0.02f, 0.09f);
        var bmpData = _scratchSpriteBmp.LockBits(new Rectangle(0, 0, scratchSz, scratchSz), ImageLockMode.ReadWrite, PixelFormat.Format32bppPArgb);
        try
        {
            int stride = bmpData.Stride;
            int totalBytes = Math.Abs(stride) * scratchSz;
            byte[] pxBuf = new byte[totalBytes];
            Marshal.Copy(bmpData.Scan0, pxBuf, 0, totalBytes);
            const float invSz = 1f / scratchSz;
            for (int y = 0; y < scratchSz; y++)
            {
                int row = y * stride;
                float yn = y * invSz * 0.62f;
                for (int x = 0; x < scratchSz; x++)
                {
                    int idx = row + x * 4;
                    byte a = pxBuf[idx + 3];
                    if (a == 0) continue;
                    float diag = (x * invSz * 0.78f + yn) - sheenPos;
                    // Gaussian softbox ribbon + subtle top-left Fresnel lift
                    float band = MathF.Exp(-(diag * diag) * 26f) * sheenStrength;
                    float fresnel = 0f;
                    float add = (band + fresnel) * a;
                    if (add < 0.5f) continue;
                    int b = pxBuf[idx] + (int)(add * 1.00f);
                    int gVal = pxBuf[idx + 1] + (int)(add * 0.98f);
                    int rVal = pxBuf[idx + 2] + (int)(add * 0.96f);
                    pxBuf[idx] = (byte)(b > a ? a : b);
                    pxBuf[idx + 1] = (byte)(gVal > a ? a : gVal);
                    pxBuf[idx + 2] = (byte)(rVal > a ? a : rVal);
                }
            }
            Marshal.Copy(pxBuf, 0, bmpData.Scan0, totalBytes);
        }
        finally
        {
            _scratchSpriteBmp.UnlockBits(bmpData);
        }

        var dst = new Rectangle((int)MathF.Round(-size / 2f), (int)MathF.Round(-size / 2f), (int)MathF.Round(size), (int)MathF.Round(size));
        if (effAlpha < 0.99f)
        {
            using var ia = new ImageAttributes();
            ia.SetColorMatrix(new ColorMatrix { Matrix33 = effAlpha }, ColorMatrixFlag.Default, ColorAdjustType.Bitmap);
            g.DrawImage(_scratchSpriteBmp, dst, 0, 0, scratchSz, scratchSz, GraphicsUnit.Pixel, ia);
        }
        else
        {
            g.DrawImage(_scratchSpriteBmp, dst);
        }
        g.Restore(saved);
    }

    // Wobbling iridescent 3D glass cushion blob used between two icons (Blender-style subsurface & softbox gloss).
    private static void DrawJellyBlob(Graphics g, float size, float alpha, float t)
    {
        float r = size * 0.5f;
        const int n = 48;
        var pts = new PointF[n];
        for (int i = 0; i < n; i++)
        {
            float a = i * MathF.PI * 2f / n;
            float rr = r * (1f + 0.11f * MathF.Sin(3f * a + t * 11f) + 0.06f * MathF.Sin(5f * a - t * 15f) + 0.03f * MathF.Cos(2f * a + t * 7f));
            pts[i] = new PointF(MathF.Cos(a) * rr, MathF.Sin(a) * rr * 0.92f);
        }
        using var path = new GraphicsPath();
        path.AddClosedCurve(pts, 0.5f);
        int A(int v) => Math.Clamp((int)(v * alpha), 0, 255);

        // Soft outer subsurface aura
        using (var aura = new PathGradientBrush(path)
        {
            CenterColor = Color.FromArgb(A(60), 139, 92, 246),
            SurroundColors = new[] { Color.FromArgb(0, 247, 168, 184) }
        })
        {
            var auraState = g.Save();
            g.ScaleTransform(1.26f, 1.26f);
            g.FillPath(aura, path);
            g.Restore(auraState);
        }

        // Core iridescent multi-stop glass fill
        using (var br = new LinearGradientBrush(new RectangleF(-r, -r, r * 2f, r * 2f), Color.White, Color.White, 35f + t * 120f))
        {
            br.InterpolationColors = new ColorBlend(5)
            {
                Positions = new[] { 0f, 0.26f, 0.50f, 0.74f, 1f },
                Colors = new[]
                {
                    Color.FromArgb(A(250), 59, 130, 246),
                    Color.FromArgb(A(250), 139, 92, 246),
                    Color.FromArgb(A(250), 236, 72, 153),
                    Color.FromArgb(A(250), 251, 146, 60),
                    Color.FromArgb(A(250), 34, 211, 238),
                },
            };
            g.FillPath(br, path);
        }

        // Primary curved studio softbox highlight (upper-left)
        using (var gloss = new GraphicsPath())
        {
            gloss.AddEllipse(-r * 0.64f, -r * 0.72f, r * 0.86f, r * 0.44f);
            using var gb = new SolidBrush(Color.FromArgb(A(170), 255, 255, 255));
            g.FillPath(gb, gloss);
        }
        // Secondary bottom-right bounce specular
        using (var bounceGloss = new GraphicsPath())
        {
            bounceGloss.AddEllipse(r * 0.08f, r * 0.30f, r * 0.46f, r * 0.22f);
            using var bb = new SolidBrush(Color.FromArgb(A(92), 210, 240, 255));
            g.FillPath(bb, bounceGloss);
        }
        using var rim = new Pen(Color.FromArgb(A(125), 255, 255, 255), 1.35f);
        g.DrawPath(rim, path);
    }

    private static void DrawMiniGeminiStar(Graphics g, float cx, float cy, float r, float rotDeg, float alpha, float animSec, bool emeraldMode, bool errorMode)
    {
        var saved = g.Save();
        g.TranslateTransform(cx, cy);
        g.RotateTransform(rotDeg);
        g.SmoothingMode = SmoothingMode.AntiAlias;

        // Smooth 4-point Gemini sparkle path
        using var starPath = new GraphicsPath();
        const float k = 0.24f;
        var pts = new[]
        {
            new PointF(0f, -r),
            new PointF(r * k, -r * k),
            new PointF(r, 0f),
            new PointF(r * k, r * k),
            new PointF(0f, r),
            new PointF(-r * k, r * k),
            new PointF(-r, 0f),
            new PointF(-r * k, -r * k),
        };
        starPath.AddClosedCurve(pts, 0.22f);

        int A(int v) => Math.Clamp((int)(v * alpha), 0, 255);
        if (emeraldMode)
        {
            using var br = new LinearGradientBrush(new RectangleF(-r, -r, r * 2f, r * 2f),
                Color.FromArgb(A(255), 52, 211, 153), Color.FromArgb(A(255), 16, 185, 129), 45f);
            g.FillPath(br, starPath);
        }
        else if (errorMode)
        {
            using var br = new LinearGradientBrush(new RectangleF(-r, -r, r * 2f, r * 2f),
                Color.FromArgb(A(255), 251, 113, 133), Color.FromArgb(A(255), 244, 63, 94), 45f);
            g.FillPath(br, starPath);
        }
        else
        {
            // Slowly cycling smooth rainbow Gemini gradient
            float hShift = animSec * 0.9f;
            static Color HsvColor(float hDeg, float s, float v, int a)
            {
                float h = ((hDeg % 360f) + 360f) % 360f;
                float c = v * s;
                float x = c * (1f - MathF.Abs(((h / 60f) % 2f) - 1f));
                float m = v - c;
                float rr = 0f, gg = 0f, bb = 0f;
                if (h < 60f) { rr = c; gg = x; }
                else if (h < 120f) { rr = x; gg = c; }
                else if (h < 180f) { gg = c; bb = x; }
                else if (h < 240f) { gg = x; bb = c; }
                else if (h < 300f) { rr = x; bb = c; }
                else { rr = c; bb = x; }
                return Color.FromArgb(a, (int)((rr + m) * 255f), (int)((gg + m) * 255f), (int)((bb + m) * 255f));
            }
            float baseHue = (hShift * 55f) % 360f;
            using var glowB = new SolidBrush(HsvColor(baseHue + 40f, 0.78f, 1.0f, A(58)));
            g.FillEllipse(glowB, -r * 1.4f, -r * 1.4f, r * 2.8f, r * 2.8f);
            using var br = new LinearGradientBrush(new RectangleF(-r, -r, r * 2f, r * 2f), Color.White, Color.White, (hShift * 70f) % 360f);
            br.InterpolationColors = new ColorBlend(4)
            {
                Positions = new[] { 0f, 0.33f, 0.66f, 1f },
                Colors = new[]
                {
                    HsvColor(baseHue, 0.80f, 1.0f, A(255)),
                    HsvColor(baseHue + 65f, 0.82f, 1.0f, A(255)),
                    HsvColor(baseHue + 145f, 0.78f, 1.0f, A(255)),
                    HsvColor(baseHue + 230f, 0.80f, 1.0f, A(255)),
                },
            };
            g.FillPath(br, starPath);
        }
        g.Restore(saved);
    }

    private static GraphicsPath RoundedRect(float x, float y, float w, float h, float r)
    {
        float d = Math.Min(r * 2f, Math.Min(w, h));
        var path = new GraphicsPath();
        path.AddArc(x, y, d, d, 180, 90);
        path.AddArc(x + w - d, y, d, d, 270, 90);
        path.AddArc(x + w - d, y + h - d, d, d, 0, 90);
        path.AddArc(x, y + h - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    private void ClearImmediate()
    {
        if (_hwnd == IntPtr.Zero) return;
        int physW = (int)Math.Ceiling(BaseCanvasW * _dpiScale);
        int physH = (int)Math.Ceiling(BaseCanvasH * _dpiScale);
        using var bmp = new Bitmap(physW, physH, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(bmp)) g.Clear(Color.Transparent);
        ApplyLayeredBitmap(bmp, _originX, _originY);
    }

    private void ApplyLayeredBitmap(Bitmap bmp, int x, int y)
    {
        IntPtr screenDc = Win32.GetDC(IntPtr.Zero);
        IntPtr memDc = Win32.CreateCompatibleDC(screenDc);
        IntPtr hBmp = IntPtr.Zero;
        IntPtr oldBmp = IntPtr.Zero;
        try
        {
            hBmp = bmp.GetHbitmap(Color.FromArgb(0));
            oldBmp = Win32.SelectObject(memDc, hBmp);
            var ptDst = new Win32.POINT(x, y);
            var size = new Win32.SIZE(bmp.Width, bmp.Height);
            var ptSrc = new Win32.POINT(0, 0);
            var blend = new Win32.BLENDFUNCTION { BlendOp = Win32.AC_SRC_OVER, BlendFlags = 0, SourceConstantAlpha = 255, AlphaFormat = Win32.AC_SRC_ALPHA };
            Win32.UpdateLayeredWindow(_hwnd, screenDc, ref ptDst, ref size, memDc, ref ptSrc, 0, ref blend, Win32.ULW_ALPHA);
        }
        finally
        {
            if (oldBmp != IntPtr.Zero) Win32.SelectObject(memDc, oldBmp);
            if (hBmp != IntPtr.Zero) Win32.DeleteObject(hBmp);
            Win32.DeleteDC(memDc);
            Win32.ReleaseDC(IntPtr.Zero, screenDc);
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        if (_hwnd != IntPtr.Zero)
        {
            void CleanupOnUi()
            {
                try { StopLoopSound(); HudAudioMixer.Shutdown(); } catch { }
                try { _animTimer?.Stop(); _animTimer?.Dispose(); } catch { }
                try { SetHighResTimer(false); } catch { }
                try { _frameBmp?.Dispose(); _frameBmp = null; } catch { }
                try { _pillFontCache?.Dispose(); _pillFontCache = null; } catch { }
                try { _stepFontCache?.Dispose(); _stepFontCache = null; } catch { }
                try { _scratchSpriteBmp?.Dispose(); _scratchSpriteBmp = null; } catch { }
                try { _jellyOutBmp?.Dispose(); _jellyOutBmp = null; } catch { }
                try { ClearImmediate(); } catch { }
                if (_hwnd != IntPtr.Zero) { Win32.DestroyWindow(_hwnd); _hwnd = IntPtr.Zero; }
                try { SWF.Application.ExitThread(); } catch { }
            }
            if (Thread.CurrentThread == _uiThread)
            {
                CleanupOnUi();
            }
            else
            {
                _uiQueue.Enqueue(CleanupOnUi);
                Win32.PostMessage(_hwnd, WM_RUN_UI, IntPtr.Zero, IntPtr.Zero);
            }
        }
    }
}
