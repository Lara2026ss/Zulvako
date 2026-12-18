using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Threading;
using SWF = System.Windows.Forms;
using ZalvryxPulseX.Native;

namespace ZalvryxPulseX.Overlay;

internal sealed class HudStepEntry
{
    public string Label;
    public string State; // "done" | "active" | "error"
    public long ElapsedMs;
}

internal sealed class SkydiveHudWindow : IDisposable
{
    private const int BaseCanvasW = 460;
    private const int BaseCanvasH = 336;
    private const float BaseCompactW = 252f;
    private const float BaseCompactH = 40f;
    private const float BaseExpandedW = 400f;
    private const float BarTopY = 62f;
    private const uint WM_RUN_UI = Win32.WM_APP + 1;

    private IntPtr _hwnd = IntPtr.Zero;
    private Thread _uiThread;
    private SWF.Timer _animTimer;
    private readonly ManualResetEventSlim _ready = new(false);
    private readonly ConcurrentQueue<Action> _uiQueue = new();
    private Win32.WndProcDelegate _wndProcDelegate;
    private readonly object _stateLock = new();
    private volatile bool _disposed;

    // Animation state: idle | enter | thinking | acting | live | rec | hold_expanded | collapse | fadeout
    private string _phase = "idle";
    private string _hudState = "idle";
    private string _taskLabel = "Pulse X";
    private string _finishBadge = "Listo";
    private bool _finishOk = true;
    private bool _isRemote;
    private bool _liveActive;
    private bool _recordingActive;
    private int _holdMs = 1600;
    private int _stateTtlMs = 0;
    private List<HudStepEntry> _steps = new();
    private DateTime _taskStartUtc;
    private DateTime _phaseStartUtc;
    private DateTime _animOriginUtc;
    private DateTime _springUtc;
    private float _springImpulse = 0.24f;
    private float _curW = BaseCompactW;
    private float _curH = BaseCompactH;
    private float _curAlpha = 0f;
    private float _dpiScale = 1.0f;
    private int _originX;
    private int _originY;

    public bool DisplayAffinityApplied { get; private set; }

    public void EnsureStarted()
    {
        if (_disposed || _hwnd != IntPtr.Zero) return;
        _uiThread = new Thread(RunMessageLoop) { IsBackground = true };
        _uiThread.SetApartmentState(ApartmentState.STA);
        _uiThread.Start();
        _ready.Wait(1500);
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
            return Win32.DefWindowProc(hWnd, msg, wParam, lParam);
        };
        string cls = "ZalvryxPulseXIsland_" + Environment.ProcessId;
        var wcx = new Win32.WNDCLASSEX
        {
            cbSize = (uint)Marshal.SizeOf<Win32.WNDCLASSEX>(),
            lpfnWndProc = Marshal.GetFunctionPointerForDelegate(_wndProcDelegate),
            hInstance = Win32.GetModuleHandle(null),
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

        _animTimer = new SWF.Timer { Interval = 16 }; // ~60 FPS only while visible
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
        string raw = (Environment.GetEnvironmentVariable("ZALVRYX_PULSE_HUD_HOLD_MS") ?? "").Trim();
        if (int.TryParse(raw, out int envVal)) return Math.Clamp(envVal, 200, 15000);
        return 1600;
    }

    private static string TruncateLabel(string label, int max = 26)
    {
        string clean = string.IsNullOrWhiteSpace(label) ? "Pulse X" : label.Trim();
        return clean.Length > max ? clean[..(max - 1)] + "…" : clean;
    }

    public void StartTask(string taskLabel) => BeginTask(taskLabel, false, IntPtr.Zero);

    public void BeginTask(string taskLabel, bool isRemote = false, IntPtr targetHwnd = default)
    {
        EnsureStarted();
        InvokeUi(() =>
        {
            ResolveTargetMonitor(targetHwnd);
            _taskLabel = TruncateLabel(taskLabel, 24);
            _isRemote = isRemote;
            _hudState = "acting";
            _stateTtlMs = 0;
            _steps = new List<HudStepEntry>();
            bool alreadyVisible = _phase is "hold_expanded" or "collapse" or "fadeout" or "acting" or "thinking" or "live";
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
                _animOriginUtc = now;
                _curW = BaseCompactW * 0.88f;
                _curH = BaseCompactH * 0.88f;
                _curAlpha = 0f;
            }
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
            _animTimer?.Start();
        });
    }

    public object SetHudState(string state, string label, bool isRemote = false, IntPtr targetHwnd = default, int ttlMs = 15000)
    {
        string norm = (state ?? "idle").Trim().ToLowerInvariant();
        if (norm is "idle" or "off" or "hide")
        {
            Clear();
            return new { ok = true, state = "idle" };
        }
        EnsureStarted();
        InvokeUi(() =>
        {
            ResolveTargetMonitor(targetHwnd);
            var now = DateTime.UtcNow;
            _isRemote = isRemote;
            _stateTtlMs = Math.Clamp(ttlMs, 1000, 120000);
            _phaseStartUtc = now;

            if (norm is "done" or "error")
            {
                _finishOk = norm == "done";
                _finishBadge = string.IsNullOrWhiteSpace(label) ? (_finishOk ? "Listo" : "Error") : TruncateLabel(label, 22);
                _hudState = norm;
                _phase = "collapse";
                _holdMs = ResolveHoldMs(null);
                _springUtc = now;
                _springImpulse = 0.20f;
                _animTimer?.Start();
                return;
            }

            _taskLabel = TruncateLabel(label, 26);
            _hudState = norm is "live" or "rec" or "thinking" or "acting" ? norm : "thinking";
            if (_hudState != "acting") _steps = new List<HudStepEntry>();
            bool alreadyVisible = _phase != "idle" && _curAlpha > 0.2f;
            _taskStartUtc = now;
            _springUtc = now;
            _springImpulse = 0.22f;
            if (alreadyVisible)
            {
                _phase = _hudState;
                _curAlpha = 1f;
            }
            else
            {
                _phase = "enter";
                _animOriginUtc = now;
                _curW = BaseCompactW * 0.88f;
                _curH = BaseCompactH * 0.88f;
                _curAlpha = 0f;
            }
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
                    _taskLabel = "Antigravity Live";
                    _hudState = "live";
                    _stateTtlMs = 0;
                    _steps = new List<HudStepEntry>();
                    _phase = _curAlpha > 0.2f ? "live" : "enter";
                    _phaseStartUtc = now;
                    _animOriginUtc = now;
                    _springUtc = now;
                    _springImpulse = 0.18f;
                    _animTimer?.Start();
                }
            }
            else if (_phase == "live")
            {
                _phase = "fadeout";
                _phaseStartUtc = DateTime.UtcNow;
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
                _animOriginUtc = now;
                _springUtc = now;
                _springImpulse = 0.22f;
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
                _animTimer?.Start();
            }
        });
    }

    public void Clear()
    {
        InvokeUi(() =>
        {
            _phase = "idle";
            _hudState = "idle";
            _curAlpha = 0f;
            _animTimer?.Stop();
            ClearImmediate();
        });
    }

    private void OnTick()
    {
        string phase, hudState, taskLabel, finishBadge;
        bool finishOk, isRemote;
        List<HudStepEntry> stepsCopy;
        double phaseMs, animSec, springAge;

        lock (_stateLock)
        {
            if (_phase == "idle")
            {
                _animTimer.Stop();
                return;
            }
            var now = DateTime.UtcNow;
            phaseMs = (now - _phaseStartUtc).TotalMilliseconds;
            animSec = (now - _animOriginUtc).TotalSeconds;
            springAge = Math.Max(0.0, (now - _springUtc).TotalSeconds);

            if (_stateTtlMs > 0 && _phase is "thinking" or "acting" && phaseMs > _stateTtlMs)
            {
                _phase = _liveActive ? "live" : "fadeout";
                _hudState = _liveActive ? "live" : "idle";
                _stateTtlMs = 0;
                _phaseStartUtc = now;
                phaseMs = 0;
            }

            if (_phase == "enter")
            {
                float t = Math.Clamp((float)(phaseMs / 140.0), 0f, 1f);
                float ease = 1f - MathF.Pow(1f - t, 3f);
                _curW = BaseCompactW * (0.88f + 0.12f * ease);
                _curH = BaseCompactH * (0.88f + 0.12f * ease);
                _curAlpha = ease;
                if (t >= 1f) _phase = _hudState == "idle" ? "thinking" : _hudState;
            }
            else if (_phase is "thinking" or "acting" or "live" or "rec" or "hold_expanded")
            {
                int visibleCount = Math.Min(4, _steps.Count);
                float targetW = visibleCount > 0 ? BaseExpandedW : BaseCompactW;
                float targetH = visibleCount > 0 ? (46 + visibleCount * 24 + 10) : BaseCompactH;
                _curW += (targetW - _curW) * 0.24f;
                _curH += (targetH - _curH) * 0.24f;
                _curAlpha += (1f - _curAlpha) * 0.30f;
                if (_phase == "hold_expanded" && (now - _taskStartUtc).TotalMilliseconds >= 900.0)
                {
                    _phase = "collapse";
                    _phaseStartUtc = now;
                }
            }
            else if (_phase == "collapse")
            {
                _curW += (BaseCompactW - _curW) * 0.26f;
                _curH += (BaseCompactH - _curH) * 0.26f;
                _curAlpha = 1f;
                if (phaseMs >= _holdMs)
                {
                    if (_liveActive)
                    {
                        _phase = "live";
                        _hudState = "live";
                        _taskLabel = "Antigravity Live";
                        _phaseStartUtc = now;
                    }
                    else
                    {
                        _phase = "fadeout";
                        _phaseStartUtc = now;
                    }
                }
            }
            else if (_phase == "fadeout")
            {
                float t = Math.Clamp((float)(phaseMs / 240.0), 0f, 1f);
                _curAlpha = 1f - t;
                _curW += (BaseCompactW * 0.90f - _curW) * 0.25f;
                if (t >= 1f)
                {
                    _phase = "idle";
                    _hudState = "idle";
                    _curAlpha = 0f;
                    _animTimer.Stop();
                    ClearImmediate();
                    return;
                }
            }

            phase = _phase;
            hudState = _hudState;
            taskLabel = _taskLabel;
            finishBadge = _finishBadge;
            finishOk = _finishOk;
            isRemote = _isRemote;
            stepsCopy = new List<HudStepEntry>(_steps);
        }

        RenderFrame(phase, hudState, taskLabel, finishBadge, finishOk, isRemote, stepsCopy, _curW, _curH, _curAlpha, animSec, springAge);
    }

    private void RenderFrame(
        string phase, string hudState, string taskLabel, string finishBadge, bool finishOk,
        bool isRemote, List<HudStepEntry> steps, float w, float h, float alpha, double animSec, double springAge)
    {
        if (_hwnd == IntPtr.Zero) return;
        int physW = (int)Math.Ceiling(BaseCanvasW * _dpiScale);
        int physH = (int)Math.Ceiling(BaseCanvasH * _dpiScale);
        using var bmp = new Bitmap(physW, physH, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.Clear(Color.Transparent);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            if (Math.Abs(_dpiScale - 1.0f) > 0.01f) g.ScaleTransform(_dpiScale, _dpiScale);

            // 1. TOP BLOCK: Free-floating 3D Gemini Jelly Logo (no circular glow behind it)
            float floatY = hudState == "live"
                ? 2.2f * MathF.Sin((float)(animSec * 3.0))
                : 1.5f * MathF.Sin((float)(animSec * 2.6));
            float bounceOffset = -5.5f * _springImpulse * MathF.Exp(-5.2f * (float)springAge) * MathF.Cos(18f * (float)springAge);
            float logoCx = BaseCanvasW / 2f;
            float logoCy = 29f + floatY + bounceOffset;
            float logoR = 21f;
            DrawGeminiJelly3D(g, logoCx, logoCy, logoR, alpha, animSec, phase, hudState, (float)springAge, _springImpulse);

            // 2. BOTTOM BLOCK: Dynamic Bar (~8px below logo)
            float x = (BaseCanvasW - w) / 2f;
            float y = BarTopY;
            float radius = h <= 46f ? h / 2f : 20f;

            using (var shadowPath = RoundedRect(x - 2, y + 3, w + 4, h + 4, radius + 2))
            using (var shadowBrush = new SolidBrush(Color.FromArgb((int)(95 * alpha), 0, 0, 0)))
                g.FillPath(shadowBrush, shadowPath);

            using (var path = RoundedRect(x, y, w, h, radius))
            {
                using (var bgBrush = new SolidBrush(Color.FromArgb((int)(236 * alpha), 9, 14, 26)))
                    g.FillPath(bgBrush, path);

                Color c1 = hudState == "rec" ? Color.FromArgb((int)(165 * alpha), 244, 63, 94)
                    : hudState == "live" ? Color.FromArgb((int)(165 * alpha), 45, 212, 191)
                    : Color.FromArgb((int)(150 * alpha), 56, 189, 248);
                Color c2 = Color.FromArgb((int)(100 * alpha), 129, 140, 248);
                using var borderBrush = new LinearGradientBrush(new PointF(x, y), new PointF(x + w, y + h), c1, c2);
                using var borderPen = new Pen(borderBrush, 1.25f);
                g.DrawPath(borderPen, path);
            }

            // Crisp vector glyph inside left of bar
            DrawBarStateGlyph(g, x + 20f, y + 20f, hudState, phase, finishOk, alpha, animSec);

            // Header title
            using var titleFont = new Font("Segoe UI", 9.6f, FontStyle.Bold);
            using var titleBrush = new SolidBrush(Color.FromArgb((int)(248 * alpha), 241, 245, 249));
            string headerText = phase is "collapse" or "fadeout" ? finishBadge : taskLabel;
            g.DrawString(headerText, titleFont, titleBrush, x + 35f, y + 11f);

            // Right-side pill badges (ESC / REMOTE / LIVE / REC)
            if (phase is "enter" or "thinking" or "acting" or "live" or "rec" or "hold_expanded")
            {
                float rightCursor = x + w - 12f;
                using var badgeFont = new Font("Segoe UI", 7.0f, FontStyle.Bold);

                if (hudState != "live")
                {
                    float bw = 34f;
                    rightCursor -= bw;
                    DrawPillBadge(g, rightCursor, y + 10f, bw, 20f, "ESC",
                        Color.FromArgb((int)(42 * alpha), 148, 163, 184),
                        Color.FromArgb((int)(190 * alpha), 148, 163, 184), badgeFont);
                    rightCursor -= 5f;
                }
                if (isRemote)
                {
                    float bw = 50f;
                    rightCursor -= bw;
                    DrawPillBadge(g, rightCursor, y + 10f, bw, 20f, "REMOTE",
                        Color.FromArgb((int)(55 * alpha), 56, 189, 248),
                        Color.FromArgb((int)(235 * alpha), 125, 211, 252), badgeFont);
                    rightCursor -= 5f;
                }
                if (hudState == "live")
                {
                    float bw = 38f;
                    rightCursor -= bw;
                    DrawPillBadge(g, rightCursor, y + 10f, bw, 20f, "LIVE",
                        Color.FromArgb((int)(55 * alpha), 20, 184, 166),
                        Color.FromArgb((int)(240 * alpha), 94, 234, 212), badgeFont);
                }
                else if (hudState == "rec")
                {
                    float bw = 36f;
                    rightCursor -= bw;
                    DrawPillBadge(g, rightCursor, y + 10f, bw, 20f, "REC",
                        Color.FromArgb((int)(65 * alpha), 244, 63, 94),
                        Color.FromArgb((int)(245 * alpha), 253, 164, 175), badgeFont);
                }
            }

            // Expanded step rows with vector icons
            if (phase is "acting" or "hold_expanded" && steps.Count > 0 && h > 56f)
            {
                using var divPen = new Pen(Color.FromArgb((int)(35 * alpha), 148, 163, 184), 1f);
                g.DrawLine(divPen, x + 14f, y + 40f, x + w - 14f, y + 40f);

                int start = Math.Max(0, steps.Count - 4);
                using var stepFont = new Font("Segoe UI", 8.6f, FontStyle.Regular);
                using var msFont = new Font("Segoe UI", 7.8f, FontStyle.Regular);

                for (int idx = start; idx < steps.Count; idx++)
                {
                    var st = steps[idx];
                    float rowY = y + 47f + (idx - start) * 24f;
                    if (rowY + 18f > y + h) break;

                    DrawStepVectorIcon(g, x + 21f, rowY + 8.5f, st.State, alpha, animSec);

                    using var lblBrush = new SolidBrush(Color.FromArgb((int)((st.State == "active" ? 250 : 205) * alpha), 226, 232, 240));
                    string lbl = st.Label ?? "";
                    if (lbl.Length > 36) lbl = lbl[..35] + "…";
                    g.DrawString(lbl, stepFont, lblBrush, x + 34f, rowY);

                    if (st.State == "done" && st.ElapsedMs > 0)
                    {
                        string msText = $"{st.ElapsedMs}ms";
                        using var msBrush = new SolidBrush(Color.FromArgb((int)(155 * alpha), 148, 163, 184));
                        var sz = g.MeasureString(msText, msFont);
                        g.DrawString(msText, msFont, msBrush, x + w - sz.Width - 14f, rowY + 1f);
                    }
                }
            }
        }

        ApplyLayeredBitmap(bmp, _originX, _originY);
    }

    private static void DrawPillBadge(Graphics g, float x, float y, float w, float h, string text, Color bg, Color fg, Font font)
    {
        using var p = RoundedRect(x, y, w, h, h / 2f);
        using var bgB = new SolidBrush(bg);
        using var fgB = new SolidBrush(fg);
        g.FillPath(bgB, p);
        var sz = g.MeasureString(text, font);
        g.DrawString(text, font, fgB, x + (w - sz.Width) / 2f, y + (h - sz.Height) / 2f);
    }

    private static void DrawBarStateGlyph(Graphics g, float cx, float cy, string hudState, string phase, bool finishOk, float alpha, double animSec)
    {
        if (phase is "collapse" or "fadeout")
        {
            DrawStepVectorIcon(g, cx, cy, finishOk ? "done" : "error", alpha, animSec);
            return;
        }
        if (hudState == "rec")
        {
            float p = 0.55f + 0.45f * MathF.Sin((float)(animSec * 6.0));
            using var outer = new SolidBrush(Color.FromArgb((int)(55 * alpha * p), 244, 63, 94));
            using var core = new SolidBrush(Color.FromArgb((int)(245 * alpha), 244, 63, 94));
            g.FillEllipse(outer, cx - 7.5f, cy - 7.5f, 15f, 15f);
            g.FillEllipse(core, cx - 4.2f, cy - 4.2f, 8.4f, 8.4f);
            return;
        }
        if (hudState == "live")
        {
            using var pen = new Pen(Color.FromArgb((int)(240 * alpha), 45, 212, 191), 2.1f)
            { StartCap = LineCap.Round, EndCap = LineCap.Round };
            for (int i = -1; i <= 1; i++)
            {
                float h = 3.5f + 3.5f * MathF.Abs(MathF.Sin((float)(animSec * 5.2 + i * 1.1)));
                g.DrawLine(pen, cx + i * 4.2f, cy - h, cx + i * 4.2f, cy + h);
            }
            return;
        }
        DrawStepVectorIcon(g, cx, cy, "active", alpha, animSec);
    }

    private static void DrawStepVectorIcon(Graphics g, float cx, float cy, string state, float alpha, double animSec)
    {
        if (state == "done")
        {
            using var fill = new SolidBrush(Color.FromArgb((int)(45 * alpha), 16, 185, 129));
            using var pen = new Pen(Color.FromArgb((int)(245 * alpha), 16, 185, 129), 1.8f)
            { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round };
            g.FillEllipse(fill, cx - 6.5f, cy - 6.5f, 13f, 13f);
            g.DrawLines(pen, new[]
            {
                new PointF(cx - 3.3f, cy + 0.2f),
                new PointF(cx - 0.8f, cy + 2.8f),
                new PointF(cx + 3.6f, cy - 2.6f)
            });
        }
        else if (state == "error")
        {
            using var fill = new SolidBrush(Color.FromArgb((int)(48 * alpha), 244, 63, 94));
            using var pen = new Pen(Color.FromArgb((int)(245 * alpha), 244, 63, 94), 1.8f)
            { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.FillEllipse(fill, cx - 6.5f, cy - 6.5f, 13f, 13f);
            g.DrawLine(pen, cx - 2.7f, cy - 2.7f, cx + 2.7f, cy + 2.7f);
            g.DrawLine(pen, cx + 2.7f, cy - 2.7f, cx - 2.7f, cy + 2.7f);
        }
        else
        {
            float startDeg = (float)((animSec * 290.0) % 360.0);
            using var ringPen = new Pen(Color.FromArgb((int)(55 * alpha), 56, 189, 248), 1.6f);
            using var arcPen = new Pen(Color.FromArgb((int)(245 * alpha), 56, 189, 248), 1.9f)
            { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.DrawEllipse(ringPen, cx - 5.5f, cy - 5.5f, 11f, 11f);
            g.DrawArc(arcPen, cx - 5.5f, cy - 5.5f, 11f, 11f, startDeg, 135f);
        }
    }

    private static void DrawGeminiJelly3D(
        Graphics g, float cx, float cy, float r, float alpha, double animSec,
        string phase, string hudState, float springAge, float springImpulse)
    {
        // Pure transparent background: NO circular glow or disc behind the logo.
        // Official @GeminiApp 3D animation: 3D fold/twist on enter & finish + elastic squash & stretch + subtle 3D flex
        float enterT = phase == "enter" ? Math.Clamp((float)(animSec / 0.38), 0f, 1f) : 1f;
        float finishFold = (phase == "collapse" && springAge < 0.42f)
            ? MathF.Sin(MathF.PI * (springAge / 0.42f))
            : 0f;
        float enterFold = phase == "enter" ? (1f - enterT) : 0f;

        float foldFactor = Math.Max(enterFold, finishFold);
        float perspectiveX = 1.0f - 0.46f * foldFactor + 0.06f * MathF.Cos((float)(animSec * 2.6));
        float shearX = 0.22f * enterFold - 0.16f * finishFold + 0.045f * MathF.Sin((float)(animSec * 2.1));
        float rotDeg = -22f * enterFold + 14f * finishFold + (hudState == "live" ? 6f : 8f) * MathF.Sin((float)(animSec * 2.3));

        float liveBreath = hudState == "live"
            ? 0.055f * MathF.Sin((float)(animSec * 4.2))
            : 0.022f * MathF.Sin((float)(animSec * 3.0));
        float sy = Math.Clamp(1f + springImpulse * MathF.Exp(-5.2f * springAge) * MathF.Cos(22f * springAge) + liveBreath, 0.78f, 1.28f);
        float sx = (1f / sy) * perspectiveX;

        var savedState = g.Save();
        g.TranslateTransform(cx, cy);
        g.RotateTransform(rotDeg);
        using (var flexMatrix = new Matrix(sx, 0f, shearX, sy, 0f, 0f))
            g.MultiplyTransform(flexMatrix);

        using var starPath = BuildGeminiStarPath(0f, 0f, r);

        // 1. Official 4-color Google Gemini 3D gradient (vibrant Blue core-right, Red top, Yellow left, Green bottom)
        Color baseBlue = hudState == "rec"
            ? Color.FromArgb((int)(255 * alpha), 244, 63, 94)
            : Color.FromArgb((int)(255 * alpha), 37, 99, 235);
        using (var baseBrush = new SolidBrush(baseBlue))
            g.FillPath(baseBrush, starPath);

        g.SetClip(starPath);

        if (hudState != "rec")
        {
            // Vibrant saturated lobes matching @GeminiApp reference frames
            DrawArmLobe(g, r * 0.25f, r * 0.05f, r * 1.15f, Color.FromArgb((int)(255 * alpha), 59, 130, 246));   // Center-right: Bright Blue
            DrawArmLobe(g, r * 0.80f, 0f, r * 0.90f, Color.FromArgb((int)(230 * alpha), 96, 165, 250));           // Right tip: Luminous Blue
            DrawArmLobe(g, 0f, -r * 0.74f, r * 1.05f, Color.FromArgb((int)(255 * alpha), 239, 68, 68));           // Top: Red
            DrawArmLobe(g, -r * 0.74f, 0f, r * 1.05f, Color.FromArgb((int)(255 * alpha), 250, 204, 21));          // Left: Yellow
            DrawArmLobe(g, 0f, r * 0.74f, r * 1.05f, Color.FromArgb((int)(255 * alpha), 34, 197, 94));            // Bottom: Green
            DrawArmLobe(g, -r * 0.35f, r * 0.35f, r * 0.70f, Color.FromArgb((int)(145 * alpha), 74, 222, 128));   // Bottom-left teal-green blend
        }
        else
        {
            DrawArmLobe(g, 0f, -r * 0.65f, r * 1.10f, Color.FromArgb((int)(250 * alpha), 251, 113, 133));
            DrawArmLobe(g, 0f, r * 0.65f, r * 1.10f, Color.FromArgb((int)(240 * alpha), 225, 29, 72));
        }

        // 2. 3D volume shading: subtle deep shadow on far right/bottom-right + glossy core sheen
        using (var depthBrush = new LinearGradientBrush(
            new RectangleF(-r, -r, r * 2f, r * 2f),
            Color.FromArgb((int)(45 * alpha), 255, 255, 255),
            Color.FromArgb((int)(75 * alpha), 15, 23, 42),
            35f))
        {
            g.FillPath(depthBrush, starPath);
        }

        // 3. Signature @GeminiApp glossy curved specular ribbons along top-left & bottom-left concave curves
        float sheenShift = 0.08f * MathF.Sin((float)(animSec * 2.5));
        using (var specPen1 = new Pen(Color.FromArgb((int)(210 * alpha), 255, 255, 255), 2.1f)
        { StartCap = LineCap.Round, EndCap = LineCap.Round })
        {
            // Top-left glossy highlight curve (from top tip down-left to left tip)
            g.DrawBezier(specPen1,
                -r * 0.04f, -r * 0.88f,
                -r * (0.24f + sheenShift), -r * 0.34f,
                -r * 0.34f, -r * (0.24f + sheenShift),
                -r * 0.86f, -r * 0.04f);

            // Bottom-left glossy highlight curve
            using var specPen2 = new Pen(Color.FromArgb((int)(165 * alpha), 255, 255, 255), 1.6f)
            { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.DrawBezier(specPen2,
                -r * 0.82f, r * 0.06f,
                -r * 0.32f, r * 0.24f,
                -r * 0.24f, r * 0.34f,
                -r * 0.03f, r * 0.84f);
        }

        // Soft glossy highlight bubble on upper-left face
        using (var glossPath = new GraphicsPath())
        {
            glossPath.AddEllipse(-r * 0.58f, -r * 0.62f, r * 0.72f, r * 0.52f);
            using var glossBrush = new PathGradientBrush(glossPath)
            {
                CenterColor = Color.FromArgb((int)(95 * alpha), 255, 255, 255),
                SurroundColors = new[] { Color.FromArgb(0, 255, 255, 255) }
            };
            g.FillPath(glossBrush, glossPath);
        }

        g.ResetClip();

        // 4. Subtle crisp 3D edge bevel
        using (var rimPen = new Pen(Color.FromArgb((int)(115 * alpha), 255, 255, 255), 0.95f))
            g.DrawPath(rimPen, starPath);

        g.Restore(savedState);
    }

    private static void DrawArmLobe(Graphics g, float lx, float ly, float rad, Color c)
    {
        using var p = new GraphicsPath();
        p.AddEllipse(lx - rad, ly - rad, rad * 2f, rad * 2f);
        using var pgb = new PathGradientBrush(p)
        {
            CenterPoint = new PointF(lx, ly),
            CenterColor = c,
            SurroundColors = new[] { Color.FromArgb(0, c.R, c.G, c.B) }
        };
        g.FillPath(pgb, p);
    }

    private static GraphicsPath BuildGeminiStarPath(float cx, float cy, float r)
    {
        // Rounded bulbous tips + deep concave jelly curves matching official @GeminiApp 3D star
        float t = r * 0.095f; // rounded tip half-width
        float c = r * 0.27f;  // concave waist control factor
        var p = new GraphicsPath();

        // Top rounded tip -> right concave -> right rounded tip
        p.AddBezier(cx - t, cy - r * 0.93f, cx, cy - r * 1.03f, cx, cy - r * 1.03f, cx + t, cy - r * 0.93f);
        p.AddBezier(cx + t, cy - r * 0.93f, cx + c, cy - c, cx + c, cy - c, cx + r * 0.93f, cy - t);

        // Right rounded tip -> bottom concave -> bottom rounded tip
        p.AddBezier(cx + r * 0.93f, cy - t, cx + r * 1.03f, cy, cx + r * 1.03f, cy, cx + r * 0.93f, cy + t);
        p.AddBezier(cx + r * 0.93f, cy + t, cx + c, cy + c, cx + c, cy + c, cx + t, cy + r * 0.93f);

        // Bottom rounded tip -> left concave -> left rounded tip
        p.AddBezier(cx + t, cy + r * 0.93f, cx, cy + r * 1.03f, cx, cy + r * 1.03f, cx - t, cy + r * 0.93f);
        p.AddBezier(cx - t, cy + r * 0.93f, cx - c, cy + c, cx - c, cy + c, cx - r * 0.93f, cy + t);

        // Left rounded tip -> top concave -> top rounded tip
        p.AddBezier(cx - r * 0.93f, cy + t, cx - r * 1.03f, cy, cx - r * 1.03f, cy, cx - r * 0.93f, cy - t);
        p.AddBezier(cx - r * 0.93f, cy - t, cx - c, cy - c, cx - c, cy - c, cx - t, cy - r * 0.93f);

        p.CloseFigure();
        return p;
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
                try { _animTimer?.Stop(); _animTimer?.Dispose(); } catch { }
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
