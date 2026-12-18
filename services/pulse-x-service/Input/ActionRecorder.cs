using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using SWA = System.Windows.Automation;
using ZalvryxPulseX.Native;
using ZalvryxPulseX.Overlay;

namespace ZalvryxPulseX.Input;

internal static class ActionRecorder
{
    private sealed class RawEvent
    {
        public string Kind; // "lclick" | "rclick" | "key"
        public int X;
        public int Y;
        public uint VkCode;
        public uint ScanCode;
        public bool Ctrl;
        public bool Alt;
        public bool Shift;
        public long AtMs;
    }

    private sealed class RecordedStep
    {
        public string Op;
        public string Target;
        public int? X;
        public int? Y;
        public string Text;
        public List<string> Keys;
        public bool Redacted;
    }

    private static readonly object Sync = new();
    private static readonly ConcurrentQueue<RawEvent> Queue = new();
    private static readonly List<RecordedStep> Steps = new();

    private static volatile bool _recording;
    private static volatile bool _abortedByEsc;
    private static bool _includeHotkeys = true;
    private static bool _redactPasswords = true;
    private static int _redactedFields;
    private static Stopwatch _sw;
    private static CancellationTokenSource _workerCts;
    private static Thread _hookThread;
    private static uint _hookThreadId;
    private static IntPtr _kbHook = IntPtr.Zero;
    private static IntPtr _msHook = IntPtr.Zero;
    private static Win32.HookProc _kbProc;
    private static Win32.HookProc _msProc;
    private static SkydiveHudWindow _activeHud;

    private static IntPtr _cachedPwdHwnd = IntPtr.Zero;
    private static long _cachedPwdAtMs = -1000;
    private static bool _cachedIsPassword;

    public static object Start(JsonObject b, SkydiveHudWindow hud)
    {
        lock (Sync)
        {
            if (_recording)
                return new { ok = false, error_code = "RECORDING_ALREADY_ACTIVE", error = "Ya hay una grabación en curso." };

            while (Queue.TryDequeue(out _)) { }
            Steps.Clear();
            _recording = true;
            _abortedByEsc = false;
            _redactedFields = 0;
            _includeHotkeys = b["include_hotkeys"]?.GetValue<bool>() ?? true;
            _redactPasswords = b["redact_passwords"]?.GetValue<bool>() ?? true;
            int maxSec = Math.Clamp(b["max_duration_sec"]?.GetValue<int>() ?? 120, 5, 600);
            _activeHud = hud;
            _sw = Stopwatch.StartNew();
            _workerCts = new CancellationTokenSource();

            var ready = new ManualResetEventSlim(false);
            _hookThread = new Thread(() => RunHookLoop(ready)) { IsBackground = true };
            _hookThread.SetApartmentState(ApartmentState.STA);
            _hookThread.Start();
            ready.Wait(1500);

            var ct = _workerCts.Token;
            _ = Task.Run(() => WorkerLoopAsync(ct), ct);
            _ = Task.Run(async () =>
            {
                try
                {
                    await Task.Delay(maxSec * 1000, ct).ConfigureAwait(false);
                    if (_recording) Stop(hud);
                }
                catch { }
            }, ct);
        }

        hud?.SetRecordingState(true, "Grabando acciones...");
        return new { ok = true, recording = true, redact_passwords = _redactPasswords, include_hotkeys = _includeHotkeys };
    }

    public static object Status()
    {
        lock (Sync)
        {
            return new
            {
                ok = true,
                recording = _recording,
                elapsed_ms = _sw?.ElapsedMilliseconds ?? 0,
                steps_count = Steps.Count,
                queued_events = Queue.Count,
                redacted_fields = _redactedFields
            };
        }
    }

    public static object Stop(SkydiveHudWindow hud = null) => StopInternal(abortedByEsc: false, hud ?? _activeHud);

    public static void DisposeGlobal()
    {
        if (_recording) StopInternal(abortedByEsc: true, _activeHud);
    }

    private static object StopInternal(bool abortedByEsc, SkydiveHudWindow hud)
    {
        Thread hookThread;
        CancellationTokenSource cts;
        long elapsedMs;
        bool wasRecording;

        lock (Sync)
        {
            wasRecording = _recording;
            _recording = false;
            _abortedByEsc = abortedByEsc;
            elapsedMs = _sw?.ElapsedMilliseconds ?? 0;
            cts = _workerCts;
            _workerCts = null;
            hookThread = _hookThread;
            _hookThread = null;

            if (_hookThreadId != 0)
            {
                Win32.PostThreadMessage(_hookThreadId, Win32.WM_QUIT, IntPtr.Zero, IntPtr.Zero);
                _hookThreadId = 0;
            }
        }

        if (hookThread != null && hookThread.IsAlive) hookThread.Join(600);
        try { cts?.Cancel(); cts?.Dispose(); } catch { }

        DrainQueueSync();

        if (abortedByEsc) hud?.Clear();
        else if (wasRecording) hud?.SetRecordingState(false);

        var compiled = CompileSteps();
        string codeSnippet = $"await pulse({{ task_label: 'Recorded flow', steps: {JsonSerializer.Serialize(compiled)} }});";

        return new
        {
            ok = true,
            recording = false,
            aborted_by_esc = abortedByEsc,
            recording_ms = elapsedMs,
            redacted_fields = _redactedFields,
            steps = compiled,
            code_snippet = codeSnippet
        };
    }

    private static void RunHookLoop(ManualResetEventSlim ready)
    {
        _hookThreadId = Win32.GetCurrentThreadId();
        _kbProc = KeyboardHookProc;
        _msProc = MouseHookProc;
        IntPtr hMod = Win32.GetModuleHandle(null);
        _kbHook = Win32.SetWindowsHookEx(Win32.WH_KEYBOARD_LL, _kbProc, hMod, 0);
        _msHook = Win32.SetWindowsHookEx(Win32.WH_MOUSE_LL, _msProc, hMod, 0);
        ready.Set();

        while (Win32.GetMessage(out var msg, IntPtr.Zero, 0, 0) > 0)
        {
            Win32.TranslateMessage(ref msg);
            Win32.DispatchMessage(ref msg);
        }

        if (_kbHook != IntPtr.Zero) { Win32.UnhookWindowsHookEx(_kbHook); _kbHook = IntPtr.Zero; }
        if (_msHook != IntPtr.Zero) { Win32.UnhookWindowsHookEx(_msHook); _msHook = IntPtr.Zero; }
    }

    private static IntPtr KeyboardHookProc(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && _recording && (wParam == (IntPtr)Win32.WM_KEYDOWN || wParam == (IntPtr)Win32.WM_SYSKEYDOWN))
        {
            var kb = Marshal.PtrToStructure<Win32.KBDLLHOOKSTRUCT>(lParam);
            if (kb.vkCode == 0x1B) // ESC stops recording immediately
            {
                _ = Task.Run(() => StopInternal(abortedByEsc: true, _activeHud));
                return Win32.CallNextHookEx(_kbHook, nCode, wParam, lParam);
            }
            Queue.Enqueue(new RawEvent
            {
                Kind = "key",
                VkCode = kb.vkCode,
                ScanCode = kb.scanCode,
                Ctrl = (Win32.GetAsyncKeyState(0x11) & 0x8000) != 0,
                Alt = (Win32.GetAsyncKeyState(0x12) & 0x8000) != 0,
                Shift = (Win32.GetAsyncKeyState(0x10) & 0x8000) != 0,
                AtMs = _sw?.ElapsedMilliseconds ?? 0
            });
        }
        return Win32.CallNextHookEx(_kbHook, nCode, wParam, lParam);
    }

    private static IntPtr MouseHookProc(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && _recording && (wParam == (IntPtr)Win32.WM_LBUTTONDOWN || wParam == (IntPtr)Win32.WM_RBUTTONDOWN))
        {
            var ms = Marshal.PtrToStructure<Win32.MSLLHOOKSTRUCT>(lParam);
            Queue.Enqueue(new RawEvent
            {
                Kind = wParam == (IntPtr)Win32.WM_RBUTTONDOWN ? "rclick" : "lclick",
                X = ms.pt.X,
                Y = ms.pt.Y,
                AtMs = _sw?.ElapsedMilliseconds ?? 0
            });
        }
        return Win32.CallNextHookEx(_msHook, nCode, wParam, lParam);
    }

    private static async Task WorkerLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            DrainQueueSync();
            try { await Task.Delay(35, ct).ConfigureAwait(false); }
            catch { return; }
        }
    }

    private static void DrainQueueSync()
    {
        while (Queue.TryDequeue(out var ev))
        {
            try { ProcessEvent(ev); } catch { }
        }
    }

    private static void ProcessEvent(RawEvent ev)
    {
        if (ev.Kind is "lclick" or "rclick")
        {
            string targetName = ResolveElementNameAt(ev.X, ev.Y);
            lock (Sync)
            {
                Steps.Add(new RecordedStep
                {
                    Op = ev.Kind == "rclick" ? "right_click" : "click",
                    Target = targetName,
                    X = ev.X,
                    Y = ev.Y
                });
            }
            return;
        }

        if (ev.Kind == "key")
        {
            if (IsModifierOnly(ev.VkCode)) return;

            if (_redactPasswords && IsFocusedControlPassword(ev.AtMs))
            {
                lock (Sync)
                {
                    if (Steps.Count == 0 || !Steps[^1].Redacted)
                    {
                        _redactedFields++;
                        Steps.Add(new RecordedStep { Op = "type", Text = "[REDACTED_PASSWORD]", Redacted = true });
                    }
                }
                return;
            }

            if ((ev.Ctrl || ev.Alt) && _includeHotkeys)
            {
                var keys = new List<string>();
                if (ev.Ctrl) keys.Add("CTRL");
                if (ev.Alt) keys.Add("ALT");
                if (ev.Shift) keys.Add("SHIFT");
                keys.Add(VkToName(ev.VkCode));
                lock (Sync) { Steps.Add(new RecordedStep { Op = "hotkey", Keys = keys }); }
                return;
            }

            string special = VkToSpecialHotkey(ev.VkCode);
            if (special != null)
            {
                if (_includeHotkeys)
                {
                    lock (Sync) { Steps.Add(new RecordedStep { Op = "hotkey", Keys = new List<string> { special } }); }
                }
                return;
            }

            string ch = VkToUnicodeChar(ev.VkCode, ev.ScanCode, ev.Shift);
            if (!string.IsNullOrEmpty(ch) && !char.IsControl(ch[0]))
            {
                lock (Sync)
                {
                    if (Steps.Count > 0 && Steps[^1].Op == "type" && !Steps[^1].Redacted)
                        Steps[^1].Text += ch;
                    else
                        Steps.Add(new RecordedStep { Op = "type", Text = ch });
                }
            }
        }
    }

    private static bool IsFocusedControlPassword(long nowMs)
    {
        IntPtr fg = Win32.GetForegroundWindow();
        if (fg == _cachedPwdHwnd && nowMs - _cachedPwdAtMs < 120) return _cachedIsPassword;
        bool isPwd = false;
        try
        {
            var focused = SWA.AutomationElement.FocusedElement;
            if (focused != null) isPwd = focused.Current.IsPassword;
        }
        catch { }
        _cachedPwdHwnd = fg;
        _cachedPwdAtMs = nowMs;
        _cachedIsPassword = isPwd;
        return isPwd;
    }

    private static string ResolveElementNameAt(int x, int y)
    {
        try
        {
            var el = SWA.AutomationElement.FromPoint(new System.Windows.Point(x, y));
            if (el == null) return "";
            string name = (el.Current.Name ?? "").Trim();
            if (string.IsNullOrEmpty(name)) name = (el.Current.AutomationId ?? "").Trim();
            return name.Length > 80 ? name[..80] : name;
        }
        catch
        {
            return "";
        }
    }

    private static List<object> CompileSteps()
    {
        var result = new List<object>();
        lock (Sync)
        {
            foreach (var st in Steps)
            {
                if (st.Op is "click" or "right_click")
                {
                    if (!string.IsNullOrEmpty(st.Target))
                        result.Add(new { op = st.Op, target = st.Target, fallback_xy = new { x = st.X, y = st.Y } });
                    else
                        result.Add(new { op = st.Op, x = st.X, y = st.Y });
                }
                else if (st.Op == "type")
                {
                    result.Add(new { op = "type", text = st.Text, redacted = st.Redacted });
                }
                else if (st.Op == "hotkey")
                {
                    result.Add(new { op = "hotkey", keys = st.Keys });
                }
            }
        }
        return result;
    }

    private static bool IsModifierOnly(uint vk) => vk is 0x10 or 0x11 or 0x12 or 0xA0 or 0xA1 or 0xA2 or 0xA3 or 0xA4 or 0xA5 or 0x5B or 0x5C;

    private static string VkToSpecialHotkey(uint vk) => vk switch
    {
        0x0D => "ENTER",
        0x09 => "TAB",
        0x08 => "BACKSPACE",
        0x2E => "DELETE",
        0x26 => "UP",
        0x28 => "DOWN",
        0x25 => "LEFT",
        0x27 => "RIGHT",
        _ => null
    };

    private static string VkToName(uint vk) => vk switch
    {
        >= 0x41 and <= 0x5A => ((char)vk).ToString(),
        >= 0x30 and <= 0x39 => ((char)vk).ToString(),
        0x20 => "SPACE",
        _ => VkToSpecialHotkey(vk) ?? $"VK_{vk:X2}"
    };

    private static string VkToUnicodeChar(uint vk, uint scanCode, bool shift)
    {
        var state = new byte[256];
        if (shift) state[0x10] = 0x80;
        var sb = new StringBuilder(4);
        int rc = Win32.ToUnicode(vk, scanCode, state, sb, sb.Capacity, 0);
        return rc > 0 ? sb.ToString(0, rc) : "";
    }
}
