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
    private const int CanvasW = 440;
    private const int CanvasH = 260;
    private const int CompactW = 236;
    private const int CompactH = 40;
    private const int ExpandedW = 368;
    private const uint WM_RUN_UI = Win32.WM_APP + 1;

    private IntPtr _hwnd = IntPtr.Zero;
    private Thread _uiThread;
    private SWF.Timer _animTimer;
    private readonly ManualResetEventSlim _ready = new(false);
    private readonly ConcurrentQueue<Action> _uiQueue = new();
    private Win32.WndProcDelegate _wndProcDelegate;
    private readonly object _stateLock = new();
    private volatile bool _disposed;

    // Animation state
    private string _phase = "idle"; // idle | enter | active | hold_expanded | collapse | fadeout
    private string _taskLabel = "Pulse X";
    private string _finishBadge = "Listo";
    private bool _finishOk = true;
    private bool _isRemote;
    private int _holdMs = 1600;
    private List<HudStepEntry> _steps = new();
    private DateTime _taskStartUtc;
    private DateTime _phaseStartUtc;
    private DateTime _animOriginUtc;
    private float _curW = CompactW;
    private float _curH = CompactH;
    private float _curAlpha = 0f;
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

        var wa = SWF.Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1920, 1080);
        _originX = wa.Left + (wa.Width - CanvasW) / 2;
        _originY = wa.Top + 8;

        uint exStyle = Win32.WS_EX_LAYERED | Win32.WS_EX_TRANSPARENT | Win32.WS_EX_TOPMOST | Win32.WS_EX_NOACTIVATE | Win32.WS_EX_TOOLWINDOW;
        _hwnd = Win32.CreateWindowEx(
            exStyle, cls, "Pulse X Dynamic Island",
            Win32.WS_POPUP | Win32.WS_VISIBLE,
            _originX, _originY, CanvasW, CanvasH,
            IntPtr.Zero, IntPtr.Zero, wcx.hInstance, IntPtr.Zero);

        if (_hwnd != IntPtr.Zero)
        {
            DisplayAffinityApplied = Win32.SetWindowDisplayAffinity(_hwnd, Win32.WDA_EXCLUDEFROMCAPTURE);
            Win32.ShowWindow(_hwnd, Win32.SW_SHOWNOACTIVATE);
        }

        _animTimer = new SWF.Timer { Interval = 18 }; // ~55 FPS only while visible
        _animTimer.Tick += (_, _) => OnTick();

        _ready.Set();
        DrainUiQueue();
        SWF.Application.Run();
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

    public void StartTask(string taskLabel) => BeginTask(taskLabel, false);

    public void BeginTask(string taskLabel, bool isRemote = false)
    {
        EnsureStarted();
        InvokeUi(() =>
        {
            _taskLabel = string.IsNullOrWhiteSpace(taskLabel) ? "Pulse X" : taskLabel.Trim();
            if (_taskLabel.Length > 22) _taskLabel = _taskLabel[..21] + "…";
            _isRemote = isRemote;
            _steps = new List<HudStepEntry>();
            bool alreadyVisible = _phase == "hold_expanded" || _phase == "collapse" || _phase == "fadeout" || _phase == "active";
            _taskStartUtc = DateTime.UtcNow;
            _phaseStartUtc = DateTime.UtcNow;
            if (alreadyVisible && _curAlpha > 0.25f)
            {
                _phase = "active";
                _curAlpha = 1f;
            }
            else
            {
                _phase = "enter";
                _animOriginUtc = DateTime.UtcNow;
                _curW = CompactW * 0.88f;
                _curH = CompactH * 0.88f;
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
            if (_phase == "enter" || _phase == "idle") _phase = "active";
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
                _curAlpha = 0f;
                ClearImmediate();
                _animTimer?.Stop();
                return;
            }
            _finishOk = ok;
            _finishBadge = ok ? "Listo" : "Error";
            _holdMs = ResolveHoldMs(hudHoldMs);
            var now = DateTime.UtcNow;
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

    public void Clear()
    {
        InvokeUi(() =>
        {
            _phase = "idle";
            _curAlpha = 0f;
            _animTimer?.Stop();
            ClearImmediate();
        });
    }

    private void OnTick()
    {
        string phase;
        string taskLabel;
        string finishBadge;
        bool finishOk;
        bool isRemote;
        List<HudStepEntry> stepsCopy;
        double phaseMs;
        double animSec;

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

            if (_phase == "enter")
            {
                float t = Math.Clamp((float)(phaseMs / 140.0), 0f, 1f);
                float ease = 1f - MathF.Pow(1f - t, 3f);
                _curW = CompactW * (0.88f + 0.12f * ease);
                _curH = CompactH * (0.88f + 0.12f * ease);
                _curAlpha = ease;
                if (t >= 1f) _phase = _steps.Count > 0 ? "active" : "enter";
            }
            else if (_phase == "active" || _phase == "hold_expanded")
            {
                int visibleCount = Math.Min(4, _steps.Count);
                float targetW = visibleCount > 0 ? ExpandedW : CompactW;
                float targetH = visibleCount > 0 ? (48 + visibleCount * 24 + 10) : CompactH;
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
                _curW += (CompactW - _curW) * 0.26f;
                _curH += (CompactH - _curH) * 0.26f;
                _curAlpha = 1f;
                if (phaseMs >= _holdMs)
                {
                    _phase = "fadeout";
                    _phaseStartUtc = now;
                }
            }
            else if (_phase == "fadeout")
            {
                float t = Math.Clamp((float)(phaseMs / 240.0), 0f, 1f);
                _curAlpha = 1f - t;
                _curW += (CompactW * 0.90f - _curW) * 0.25f;
                if (t >= 1f)
                {
                    _phase = "idle";
                    _curAlpha = 0f;
                    _animTimer.Stop();
                    ClearImmediate();
                    return;
                }
            }

            phase = _phase;
            taskLabel = _taskLabel;
            finishBadge = _finishBadge;
            finishOk = _finishOk;
            isRemote = _isRemote;
            stepsCopy = new List<HudStepEntry>(_steps);
        }

        RenderFrame(phase, taskLabel, finishBadge, finishOk, isRemote, stepsCopy, _curW, _curH, _curAlpha, animSec);
    }

    private void RenderFrame(string phase, string taskLabel, string finishBadge, bool finishOk, bool isRemote, List<HudStepEntry> steps, float w, float h, float alpha, double animSec)
    {
        if (_hwnd == IntPtr.Zero) return;
        using var bmp = new Bitmap(CanvasW, CanvasH, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(bmp))
        {
            g.Clear(Color.Transparent);
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            float x = (CanvasW - w) / 2f;
            float y = 4f;
            float radius = h <= 46f ? h / 2f : 22f;

            // Subtle outer shadow
            using (var shadowPath = RoundedRect(x - 2, y + 3, w + 4, h + 4, radius + 2))
            using (var shadowBrush = new SolidBrush(Color.FromArgb((int)(95 * alpha), 0, 0, 0)))
                g.FillPath(shadowBrush, shadowPath);

            // Deep translucent navy/black capsule (#EB090E1A)
            using (var path = RoundedRect(x, y, w, h, radius))
            {
                using (var bgBrush = new SolidBrush(Color.FromArgb((int)(235 * alpha), 9, 14, 26)))
                    g.FillPath(bgBrush, path);

                using var borderBrush = new LinearGradientBrush(
                    new PointF(x, y), new PointF(x + w, y + h),
                    Color.FromArgb((int)(145 * alpha), 56, 189, 248),
                    Color.FromArgb((int)(95 * alpha), 129, 140, 248));
                using var borderPen = new Pen(borderBrush, 1.25f);
                g.DrawPath(borderPen, path);
            }

            // Animated Gemini-style 4-point Bézier star with breathing glow
            float starCx = x + 22f;
            float starCy = y + 20f;
            float pulse = 1f + 0.10f * MathF.Sin((float)(animSec * 4.2));
            DrawGeminiStar(g, starCx, starCy, 9.5f * pulse, alpha, animSec);

            // Header title
            using var titleFont = new Font("Segoe UI", 9.8f, FontStyle.Bold);
            using var titleBrush = new SolidBrush(Color.FromArgb((int)(248 * alpha), 241, 245, 249));
            string headerText = phase == "collapse" || phase == "fadeout"
                ? (finishOk ? $"✓ {finishBadge}" : $"✕ {finishBadge}")
                : taskLabel;
            g.DrawString(headerText, titleFont, titleBrush, x + 38f, y + 11f);

            // Discrete ESC badge (during active/enter) + optional REMOTE badge
            if (phase == "enter" || phase == "active" || phase == "hold_expanded")
            {
                float bx = x + w - 46f;
                float by = y + 10f;
                using var badgePath = RoundedRect(bx, by, 34f, 20f, 10f);
                using var badgeBg = new SolidBrush(Color.FromArgb((int)(40 * alpha), 148, 163, 184));
                using var badgeFont = new Font("Segoe UI", 7.2f, FontStyle.Bold);
                using var badgeTxt = new SolidBrush(Color.FromArgb((int)(185 * alpha), 148, 163, 184));
                g.FillPath(badgeBg, badgePath);
                g.DrawString("ESC", badgeFont, badgeTxt, bx + 6f, by + 3.5f);

                if (isRemote)
                {
                    float rx = bx - 56f;
                    using var remPath = RoundedRect(rx, by, 50f, 20f, 10f);
                    using var remBg = new SolidBrush(Color.FromArgb((int)(55 * alpha), 56, 189, 248));
                    using var remTxt = new SolidBrush(Color.FromArgb((int)(235 * alpha), 125, 211, 252));
                    g.FillPath(remBg, remPath);
                    g.DrawString("REMOTE", badgeFont, remTxt, rx + 5f, by + 3.5f);
                }
            }

            // Live expanded steps (last 4)
            if ((phase == "active" || phase == "hold_expanded") && steps.Count > 0 && h > 56f)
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

                    if (st.State == "done")
                    {
                        using var okBrush = new SolidBrush(Color.FromArgb((int)(245 * alpha), 16, 185, 129));
                        g.DrawString("✓", stepFont, okBrush, x + 16f, rowY);
                    }
                    else if (st.State == "error")
                    {
                        using var errBrush = new SolidBrush(Color.FromArgb((int)(245 * alpha), 244, 63, 94));
                        g.DrawString("!", stepFont, errBrush, x + 19f, rowY);
                    }
                    else
                    {
                        float dotPulse = 0.65f + 0.35f * MathF.Sin((float)(animSec * 7.5));
                        using var actBrush = new SolidBrush(Color.FromArgb((int)(245 * alpha * dotPulse), 56, 189, 248));
                        g.FillEllipse(actBrush, x + 18f, rowY + 5f, 7f, 7f);
                    }

                    using var lblBrush = new SolidBrush(Color.FromArgb((int)((st.State == "active" ? 250 : 200) * alpha), 226, 232, 240));
                    string lbl = st.Label ?? "";
                    if (lbl.Length > 34) lbl = lbl[..33] + "…";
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

    private static void DrawGeminiStar(Graphics g, float cx, float cy, float r, float alpha, double animSec)
    {
        // Soft radial glow behind star
        float glowR = r * 1.55f;
        using (var glowPath = new GraphicsPath())
        {
            glowPath.AddEllipse(cx - glowR, cy - glowR, glowR * 2, glowR * 2);
            using var pgb = new PathGradientBrush(glowPath)
            {
                CenterColor = Color.FromArgb((int)(105 * alpha), 56, 189, 248),
                SurroundColors = new[] { Color.FromArgb(0, 56, 189, 248) }
            };
            g.FillPath(pgb, glowPath);
        }

        // Smooth 4-point curved Gemini Bézier star
        float k = r * 0.22f;
        using var starPath = new GraphicsPath();
        starPath.AddBezier(cx, cy - r, cx + k, cy - k, cx + k, cy - k, cx + r, cy);
        starPath.AddBezier(cx + r, cy, cx + k, cy + k, cx + k, cy + k, cx, cy + r);
        starPath.AddBezier(cx, cy + r, cx - k, cy + k, cx - k, cy + k, cx - r, cy);
        starPath.AddBezier(cx - r, cy, cx - k, cy - k, cx - k, cy - k, cx, cy - r);
        starPath.CloseFigure();

        float angle = (float)((animSec * 65.0) % 360.0);
        using var grad = new LinearGradientBrush(
            new RectangleF(cx - r, cy - r, r * 2, r * 2),
            Color.FromArgb((int)(255 * alpha), 56, 189, 248),
            Color.FromArgb((int)(255 * alpha), 168, 85, 247),
            angle);
        g.FillPath(grad, starPath);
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
        using var bmp = new Bitmap(CanvasW, CanvasH, PixelFormat.Format32bppPArgb);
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
