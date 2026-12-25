using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using SWF = System.Windows.Forms;

namespace SakiroShunX.Overlay;

internal sealed class SkydiveHudWindow : IDisposable
{
    private const int WsPopup = unchecked((int)0x80000000);
    private const int WsExLayered = 0x00080000, WsExTopmost = 0x00000008, WsExNoActivate = 0x08000000, WsExToolWindow = 0x00000080;
    private const uint WdaExcludeFromCapture = 0x00000011;
    private const int SwShowNoActivate = 4, SwHide = 0;
    private const int WmLButtonDown = 0x0201, WmNcHitTest = 0x0084, WmHotKey = 0x0312, WmDpiChanged = 0x02E0, WmExecuteUi = 0x804C;
    private const int HtTransparent = -1, HtClient = 1, HotkeyId = 0x5358;

    private readonly object _sync = new();
    private readonly ManualResetEventSlim _ready = new(false);
    private readonly FramePacer75Hz _pacer = new();
    private readonly DIBSectionSurface _surface = new();
    private readonly BurstSuppressor _burst = new();
    private readonly GeminiHudController _gemini = new();
    private readonly AgyHudController _agy = new();
    private readonly CompactHudRenderer _renderer = new();
    private readonly Queue<Action> _uiQueue = new();

    private Thread _uiThread;
    private HudNativeWindow _window;
    private float _dpiScale = 1f;
    private int _winX, _winY;
    private bool _hudEnabled = true, _isVisible, _drawerOpen, _isBusyRemote, _disposed;

    public bool DisplayAffinityApplied { get; private set; }
    public bool IsBusyWithRemote { get { lock (_sync) return _isBusyRemote; } }
    public bool IsRecording { get { lock (_sync) return _gemini.IsRecording; } }

    [DllImport("user32.dll", SetLastError = true)] private static extern bool SetWindowDisplayAffinity(IntPtr hWnd, uint dwAffinity);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool UnregisterHotKey(IntPtr hWnd, int id);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern short GetAsyncKeyState(int vKey);

    private sealed class HudNativeWindow : SWF.NativeWindow
    {
        private readonly SkydiveHudWindow _owner;
        public HudNativeWindow(SkydiveHudWindow owner) => _owner = owner;
        protected override void WndProc(ref SWF.Message m)
        {
            if (_owner.HandleWndProc(ref m)) return;
            base.WndProc(ref m);
        }
    }

    public void EnsureStarted()
    {
        if (_disposed) return;
        lock (_sync)
        {
            if (_uiThread != null && _uiThread.IsAlive) return;
            _hudEnabled = PulseConfigManager.Load().HudEnabled;
            HudAssets.EnsureAudioInit();
            TrayKillSwitch.RegisterConfigApplier((c, fb) => ApplyConfig(c, fb));
            _ready.Reset();
            _uiThread = new Thread(RunUiLoop) { IsBackground = true, Name = "SkydiveHud75Hz" };
            _uiThread.SetApartmentState(ApartmentState.STA);
            _uiThread.Start();
        }
        _ready.Wait(1500);
    }

    public void BeginTask(string taskLabel, bool isRemote = false, IntPtr targetHwnd = default)
        => SetHudState("active", taskLabel, isRemote, targetHwnd, ttlMs: 20000, iconKind: isRemote ? "gemini" : "tool");

    public void StartTask(string taskLabel) => BeginTask(taskLabel, isRemote: false);

    public void UpdateSteps(List<HudStepEntry> steps)
    {
        EnsureStarted();
        EnqueueUi(() => { lock (_sync) { _burst.RecordEvent(false); _agy.UpdateSteps(steps); WakeRendererIfNeeded(); } });
    }

    public void FinishTask(bool ok, bool abortedByEsc, int? hudHoldMs = null)
    {
        string state = abortedByEsc ? "cancelled" : (ok ? "done" : "error");
        string label = abortedByEsc ? "Cancelado" : (ok ? "Completado" : "Error");
        SetHudState(state, label, isRemote: _isBusyRemote, ttlMs: hudHoldMs ?? 1800, iconKind: ok ? "done" : "gemini");
    }

    public object SetHudState(
        string state, string label, bool isRemote = false, IntPtr targetHwnd = default,
        int ttlMs = 15000, string iconKind = "", int agents = 1, bool? pillHidden = null,
        bool? stayStandby = null, int? standbyMs = null, string source = null,
        List<HudStepEntry> externalSteps = null, string agentId = null, string role = null,
        string parentSessionId = null, bool burstHint = false)
    {
        EnsureStarted();
        bool isAgySource = string.Equals(source, "agy", StringComparison.OrdinalIgnoreCase) ||
                           string.Equals(source, "antigravity", StringComparison.OrdinalIgnoreCase) ||
                           (string.Equals(agentId, "antigravity", StringComparison.OrdinalIgnoreCase) && !isRemote);
        EnqueueUi(() =>
        {
            lock (_sync)
            {
                bool suppressed = _burst.RecordEvent(burstHint);
                if (isAgySource) _agy.ApplyState(state, label, agents, externalSteps, agentId);
                else
                {
                    string norm = (state ?? "idle").Trim().ToLowerInvariant();
                    _isBusyRemote = isRemote && norm is not ("idle" or "hidden" or "off" or "done" or "cancelled" or "error");
                    bool wasActive = _gemini.IsActive;
                    _gemini.ApplyState(state, label, iconKind, ttlMs, agentId, role, stayStandby, standbyMs, suppressed);
                    if (!suppressed && _hudEnabled && !wasActive && _gemini.IsActive) HudAssets.PlaySfx("spawn", 0.55f);
                }
                WakeRendererIfNeeded();
            }
        });
        return GetStatusSnapshot();
    }

    public object GetStatusSnapshot()
    {
        lock (_sync)
        {
            return new
            {
                ok = true,
                service = "SakiroShunX",
                fps_target = 75,
                canvas_w = CompactHudRenderer.LogicalWidth,
                canvas_h = CompactHudRenderer.LogicalHeight,
                burst_suppressed = _burst.IsSuppressed,
                gemini_active = _gemini.IsActive,
                gemini_slots = _gemini.SlotCount,
                agy_visible = _agy.ShouldShow,
                agy_steps_count = _agy.TotalCount,
                agy_subagents_count = _agy.ActiveSubagentsCount,
                sound_muted = HudAudioMixer.IsMuted,
                drawer_open = _drawerOpen,
                display_affinity_applied = DisplayAffinityApplied,
                hud_enabled = _hudEnabled,
                visible = _isVisible,
            };
        }
    }

    public void SetLiveState(bool live)
    {
        EnsureStarted();
        EnqueueUi(() => { lock (_sync) { _gemini.SetLiveState(live); WakeRendererIfNeeded(); } });
    }

    public void SetRecordingState(bool recording, string label = "Grabando...")
    {
        EnsureStarted();
        EnqueueUi(() => { lock (_sync) { _gemini.SetRecordingState(recording, label); WakeRendererIfNeeded(); } });
    }

    public object ApplyConfig(PulseConfig cfg, bool showFeedback = false)
    {
        if (cfg == null) return PulseConfigManager.ToJsonDto(PulseConfigManager.Load());
        EnsureStarted();
        EnqueueUi(() =>
        {
            lock (_sync)
            {
                _hudEnabled = cfg.HudEnabled;
                HudAudioMixer.SetMuted(!cfg.HudSoundEnabled);
                if (!_hudEnabled) HideWindow();
                else
                {
                    if (showFeedback) _gemini.ApplyState("active", "ShunX HUD activo", "gemini", 1600, "main", "main", false, null, false);
                    WakeRendererIfNeeded();
                }
            }
        });
        return PulseConfigManager.ToJsonDto(cfg);
    }

    public void Clear()
    {
        EnqueueUi(() => { lock (_sync) { _gemini.Clear(); _agy.Clear(); _burst.Reset(); _isBusyRemote = false; _drawerOpen = false; HideWindow(); } });
    }

    private void RunUiLoop()
    {
        try
        {
            _window = new HudNativeWindow(this);
            _window.CreateHandle(new SWF.CreateParams
            {
                Caption = "SakiroShunXHUD",
                Style = WsPopup,
                ExStyle = WsExLayered | WsExTopmost | WsExNoActivate | WsExToolWindow,
                X = 0, Y = 0, Width = CompactHudRenderer.LogicalWidth, Height = CompactHudRenderer.LogicalHeight,
            });
            uint dpi = GetDpiForWindow(_window.Handle);
            _dpiScale = dpi > 0 ? dpi / 96f : 1f;
            RepositionTopCenter();
            DisplayAffinityApplied = SetWindowDisplayAffinity(_window.Handle, WdaExcludeFromCapture);
            RegisterHotKey(_window.Handle, HotkeyId, 0x0001 | 0x0002 | 0x0004 | 0x4000, 0x50);
            _ready.Set();
            SWF.Application.Run();
        }
        catch { _ready.Set(); }
        finally
        {
            _pacer.Stop();
            if (_window != null && _window.Handle != IntPtr.Zero)
            {
                try { UnregisterHotKey(_window.Handle, HotkeyId); } catch { }
                try { _window.DestroyHandle(); } catch { }
            }
            _surface.Dispose();
        }
    }

    private bool HandleWndProc(ref SWF.Message m)
    {
        switch (m.Msg)
        {
            case FramePacer75Hz.WmTick75Hz: OnTick75Hz(); return true;
            case WmExecuteUi: DrainUiQueue(); return true;
            case WmHotKey:
                var next = PulseConfigManager.Update(new System.Text.Json.Nodes.JsonObject { ["toggle"] = true });
                ApplyConfig(next, showFeedback: next.HudEnabled);
                TrayKillSwitch.RefreshMenuFromConfig();
                return true;
            case WmDpiChanged:
                int newDpi = (int)(m.WParam.ToInt64() & 0xFFFF);
                if (newDpi > 0) _dpiScale = newDpi / 96f;
                RepositionTopCenter();
                RenderAndPresent();
                return true;
            case WmNcHitTest:
                m.Result = IsInteractiveAtScreenPoint(m.LParam) ? (IntPtr)HtClient : (IntPtr)HtTransparent;
                return true;
            case WmLButtonDown:
                lock (_sync) { _drawerOpen = !_drawerOpen; if (!_burst.IsSuppressed) HudAssets.PlaySfx("click", 0.5f); RenderAndPresent(); }
                return true;
        }
        return false;
    }

    private void OnTick75Hz()
    {
        float dt = _pacer.ConsumeDeltaSeconds();
        lock (_sync)
        {
            if ((GetAsyncKeyState(0x1B) & 0x8000) != 0 && _isBusyRemote)
                FinishTask(ok: false, abortedByEsc: true);
            _burst.Update();
            bool gemDirty = _gemini.Tick(dt);
            bool agyDirty = _agy.Tick(dt);
            if (!_hudEnabled || (!_gemini.IsActive && !_agy.ShouldShow)) { HideWindow(); return; }
            if (gemDirty || agyDirty || _isVisible) RenderAndPresent();
        }
    }

    private void WakeRendererIfNeeded()
    {
        if (_window == null || _window.Handle == IntPtr.Zero) return;
        if (!_hudEnabled || (!_gemini.IsActive && !_agy.ShouldShow)) { HideWindow(); return; }
        if (!_isVisible)
        {
            RepositionTopCenter();
            _isVisible = true;
            ShowWindow(_window.Handle, SwShowNoActivate);
        }
        RenderAndPresent();
        _pacer.Start(_window.Handle);
    }

    private void HideWindow()
    {
        _pacer.Stop();
        if (_isVisible && _window != null && _window.Handle != IntPtr.Zero)
        {
            _isVisible = false;
            _drawerOpen = false;
            ShowWindow(_window.Handle, SwHide);
        }
    }

    private void RenderAndPresent()
    {
        if (_window == null || _window.Handle == IntPtr.Zero || !_isVisible) return;
        int pxW = (int)Math.Ceiling(CompactHudRenderer.LogicalWidth * _dpiScale);
        int pxH = (int)Math.Ceiling(CompactHudRenderer.LogicalHeight * _dpiScale);
        Graphics g = _surface.BeginFrame(pxW, pxH);
        _renderer.Render(g, _dpiScale, _gemini, _agy, _drawerOpen, _burst.IsSuppressed);
        _surface.Present(_window.Handle, _winX, _winY);
    }

    private void RepositionTopCenter()
    {
        var bounds = SWF.Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
        int pxW = (int)Math.Ceiling(CompactHudRenderer.LogicalWidth * _dpiScale);
        _winX = bounds.X + (bounds.Width - pxW) / 2;
        _winY = bounds.Y;
    }

    private bool IsInteractiveAtScreenPoint(IntPtr lParam)
    {
        int sx = (short)(lParam.ToInt64() & 0xFFFF);
        int sy = (short)((lParam.ToInt64() >> 16) & 0xFFFF);
        int lx = (int)((sx - _winX) / _dpiScale);
        int ly = (int)((sy - _winY) / _dpiScale);
        lock (_sync) return _isVisible && _renderer.HitTestInteractive(new Point(lx, ly));
    }

    private void EnqueueUi(Action action)
    {
        if (_disposed || action == null) return;
        lock (_uiQueue) _uiQueue.Enqueue(action);
        var h = _window?.Handle ?? IntPtr.Zero;
        if (h != IntPtr.Zero) PostMessage(h, WmExecuteUi, IntPtr.Zero, IntPtr.Zero);
    }

    private void DrainUiQueue()
    {
        while (true)
        {
            Action next;
            lock (_uiQueue) { if (_uiQueue.Count == 0) break; next = _uiQueue.Dequeue(); }
            try { next(); } catch { }
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _pacer.Dispose();
        if (_window != null && _window.Handle != IntPtr.Zero) EnqueueUi(() => SWF.Application.ExitThread());
        if (_uiThread != null && _uiThread.IsAlive) _uiThread.Join(500);
        _renderer.Dispose();
        _surface.Dispose();
        HudAssets.DisposeIconCache();
        _ready.Dispose();
    }
}
