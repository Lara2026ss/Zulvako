using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using SWF = System.Windows.Forms;

namespace SakiroShunX.Overlay;

/// <summary>
/// High-precision 75 Hz (13.333 ms) frame pacer using Win32 high-resolution waitable timers
/// with automatic fallback to timeBeginPeriod(1) + WinForms Timer. Runs only when active/dirty (0% idle CPU).
/// </summary>
internal sealed class FramePacer75Hz : IDisposable
{
    public const int WmTick75Hz = 0x804B; // WM_APP + 75
    private const uint CreateWaitableTimerHighResolution = 0x00000002;
    private const uint TimerAllAccess = 0x001F0003;
    private const long Period100Ns = -133_333; // 13.3333 ms relative

    private readonly object _sync = new();
    private IntPtr _targetHwnd;
    private Thread _waitThread;
    private AutoResetEvent _wakeEvent;
    private SWF.Timer _fallbackTimer;
    private volatile bool _running;
    private volatile bool _disposed;
    private int _tickPending;
    private long _lastFrameTimestamp;
    private bool _timePeriodActive;

    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr CreateWaitableTimerEx(IntPtr lpTimerAttributes, string lpTimerName, uint dwFlags, uint dwDesiredAccess);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetWaitableTimer(IntPtr hTimer, [In] ref long pDueTime, int lPeriod, IntPtr pfnCompletionRoutine, IntPtr lpArgToCompletionRoutine, bool fResume);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern uint WaitForSingleObject(IntPtr hHandle, uint dwMilliseconds);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CloseHandle(IntPtr hObject);

    [DllImport("user32.dll")]
    private static extern bool PostMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    [DllImport("winmm.dll")]
    private static extern uint timeBeginPeriod(uint uPeriod);

    [DllImport("winmm.dll")]
    private static extern uint timeEndPeriod(uint uPeriod);

    public bool IsRunning => _running;

    public void Start(IntPtr targetHwnd)
    {
        if (_disposed || targetHwnd == IntPtr.Zero) return;
        lock (_sync)
        {
            _targetHwnd = targetHwnd;
            if (_running) return;
            _running = true;
            _lastFrameTimestamp = Stopwatch.GetTimestamp();
            Interlocked.Exchange(ref _tickPending, 0);

            IntPtr testTimer = CreateWaitableTimerEx(IntPtr.Zero, null, CreateWaitableTimerHighResolution, TimerAllAccess);
            if (testTimer != IntPtr.Zero)
            {
                CloseHandle(testTimer);
                _wakeEvent ??= new AutoResetEvent(false);
                if (_waitThread == null || !_waitThread.IsAlive)
                {
                    _waitThread = new Thread(WaitableTimerLoop) { IsBackground = true, Name = "FramePacer75Hz", Priority = ThreadPriority.AboveNormal };
                    _waitThread.Start();
                }
                _wakeEvent.Set();
            }
            else
            {
                if (!_timePeriodActive)
                {
                    timeBeginPeriod(1);
                    _timePeriodActive = true;
                }
                _fallbackTimer ??= new SWF.Timer { Interval = 13 };
                _fallbackTimer.Tick -= OnFallbackTimerTick;
                _fallbackTimer.Tick += OnFallbackTimerTick;
                _fallbackTimer.Start();
            }
        }
    }

    public void Stop()
    {
        lock (_sync)
        {
            _running = false;
            _fallbackTimer?.Stop();
            if (_timePeriodActive)
            {
                try { timeEndPeriod(1); } catch { }
                _timePeriodActive = false;
            }
        }
    }

    public float ConsumeDeltaSeconds()
    {
        Interlocked.Exchange(ref _tickPending, 0);
        long now = Stopwatch.GetTimestamp();
        long prev = _lastFrameTimestamp;
        _lastFrameTimestamp = now;
        if (prev <= 0) return 1f / 75f;
        float elapsedSec = (float)((now - prev) / (double)Stopwatch.Frequency);
        return Math.Clamp(elapsedSec, 0.004f, 0.025f);
    }

    private void OnFallbackTimerTick(object sender, EventArgs e)
    {
        if (!_running || _targetHwnd == IntPtr.Zero) return;
        if (Interlocked.CompareExchange(ref _tickPending, 1, 0) == 0)
            PostMessage(_targetHwnd, WmTick75Hz, IntPtr.Zero, IntPtr.Zero);
    }

    private void WaitableTimerLoop()
    {
        IntPtr timer = CreateWaitableTimerEx(IntPtr.Zero, null, CreateWaitableTimerHighResolution, TimerAllAccess);
        if (timer == IntPtr.Zero) return;

        try
        {
            while (!_disposed)
            {
                if (!_running)
                {
                    _wakeEvent?.WaitOne(120);
                    continue;
                }

                long due = Period100Ns;
                if (SetWaitableTimer(timer, ref due, 0, IntPtr.Zero, IntPtr.Zero, false))
                {
                    WaitForSingleObject(timer, 40);
                }
                else
                {
                    Thread.Sleep(13);
                }

                if (!_running || _disposed) continue;
                IntPtr hwnd = _targetHwnd;
                if (hwnd != IntPtr.Zero && Interlocked.CompareExchange(ref _tickPending, 1, 0) == 0)
                {
                    PostMessage(hwnd, WmTick75Hz, IntPtr.Zero, IntPtr.Zero);
                }
            }
        }
        catch { }
        finally
        {
            CloseHandle(timer);
        }
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        Stop();
        _wakeEvent?.Set();
        try { _fallbackTimer?.Dispose(); } catch { }
        _fallbackTimer = null;
        if (_waitThread != null && _waitThread.IsAlive)
            _waitThread.Join(150);
        try { _wakeEvent?.Dispose(); } catch { }
        _wakeEvent = null;
    }
}
