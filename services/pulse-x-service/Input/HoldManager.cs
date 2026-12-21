using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using ZulvakoPulseX.Native;
using ZulvakoPulseX.Safety;

namespace ZulvakoPulseX.Input;

internal static class HoldManager
{
    private sealed class HoldEntry
    {
        public string Id;
        public string Kind; // "mouse" | "key"
        public string Target;
        public long DurationMs;
        public DateTime StartedAtUtc;
        public CancellationTokenSource Cts;
    }

    private static readonly ConcurrentDictionary<string, HoldEntry> ActiveHolds = new();

    private static bool IsExtendedVk(ushort vk) =>
        vk is 0x21 or 0x22 or 0x23 or 0x24 or 0x25 or 0x26 or 0x27 or 0x28 or 0x2D or 0x2E or 0x5B or 0x5C or 0xA3 or 0xA5;

    public static void SendScanKey(ushort vk, bool keyUp)
    {
        uint scan = Win32.MapVirtualKey(vk, Win32.MAPVK_VK_TO_VSC);
        uint flags = Win32.KEYEVENTF_SCANCODE;
        if (IsExtendedVk(vk)) flags |= Win32.KEYEVENTF_EXTENDEDKEY;
        if (keyUp) flags |= Win32.KEYEVENTF_KEYUP;

        var inp = new Win32.INPUT { type = Win32.INPUT_KEYBOARD };
        inp.u.ki.wVk = scan == 0 ? vk : (ushort)0;
        inp.u.ki.wScan = (ushort)scan;
        inp.u.ki.dwFlags = scan == 0 ? (keyUp ? Win32.KEYEVENTF_KEYUP : 0u) : flags;
        Win32.SendInput(1, new[] { inp }, Marshal.SizeOf<Win32.INPUT>());
    }

    public static void SendMouseButton(string button, bool isDown)
    {
        uint flag = isDown
            ? (button == "right" ? Win32.MOUSEEVENTF_RIGHTDOWN : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEDOWN : Win32.MOUSEEVENTF_LEFTDOWN)
            : (button == "right" ? Win32.MOUSEEVENTF_RIGHTUP : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEUP : Win32.MOUSEEVENTF_LEFTUP);
        var inp = new Win32.INPUT { type = Win32.INPUT_MOUSE };
        inp.u.mi.dwFlags = flag;
        Win32.SendInput(1, new[] { inp }, Marshal.SizeOf<Win32.INPUT>());
    }

    public static async Task<object> StartMouseHoldAsync(string button, int? x, int? y, int durationMs, int keepaliveTickMs, bool runAsync, Action<int, int> moveCursor)
    {
        string id = "hold_m_" + Guid.NewGuid().ToString("N")[..8];
        var cts = new CancellationTokenSource();
        var entry = new HoldEntry
        {
            Id = id,
            Kind = "mouse",
            Target = button,
            DurationMs = durationMs,
            StartedAtUtc = DateTime.UtcNow,
            Cts = cts
        };
        ActiveHolds[id] = entry;

        if (x.HasValue && y.HasValue) moveCursor(x.Value, y.Value);
        SendMouseButton(button, isDown: true);

        async Task<(bool aborted, long heldMs)> HoldLoopAsync()
        {
            var sw = Stopwatch.StartNew();
            bool aborted = false;
            try
            {
                while (sw.ElapsedMilliseconds < durationMs)
                {
                    if (cts.IsCancellationRequested || EscKillSwitch.IsEscapePressed())
                    {
                        aborted = true;
                        break;
                    }
                    if (keepaliveTickMs > 0 && sw.ElapsedMilliseconds > 0 && (sw.ElapsedMilliseconds % keepaliveTickMs) < 30)
                    {
                        var mv = new Win32.INPUT { type = Win32.INPUT_MOUSE };
                        mv.u.mi.dwFlags = Win32.MOUSEEVENTF_MOVE;
                        Win32.SendInput(1, new[] { mv }, Marshal.SizeOf<Win32.INPUT>());
                    }
                    int rem = (int)Math.Min(40, Math.Max(5, durationMs - sw.ElapsedMilliseconds));
                    await Task.Delay(rem, cts.Token).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) { aborted = true; }
            finally
            {
                try { SendMouseButton(button, isDown: false); } catch { }
                ActiveHolds.TryRemove(id, out _);
                cts.Dispose();
            }
            return (aborted, sw.ElapsedMilliseconds);
        }

        if (runAsync)
        {
            _ = Task.Run(HoldLoopAsync);
            return new { ok = true, hold_id = id, started = true, async = true, kind = "mouse", button, duration_ms = durationMs };
        }

        var (abortedSync, heldMsSync) = await HoldLoopAsync().ConfigureAwait(false);
        return new
        {
            ok = !abortedSync,
            hold_id = id,
            aborted_by_esc = abortedSync && EscKillSwitch.IsEscapePressed(),
            error_code = abortedSync ? "CANCELLED_BY_ESC" : null,
            kind = "mouse",
            button,
            held_ms = heldMsSync
        };
    }

    public static async Task<object> StartKeyHoldAsync(List<(string Name, ushort Vk)> keys, int durationMs, int repeatIntervalMs, bool runAsync)
    {
        string id = "hold_k_" + Guid.NewGuid().ToString("N")[..8];
        var cts = new CancellationTokenSource();
        var names = string.Join("+", keys.ConvertAll(k => k.Name));
        var entry = new HoldEntry
        {
            Id = id,
            Kind = "key",
            Target = names,
            DurationMs = durationMs,
            StartedAtUtc = DateTime.UtcNow,
            Cts = cts
        };
        ActiveHolds[id] = entry;

        foreach (var k in keys) SendScanKey(k.Vk, keyUp: false);

        async Task<(bool aborted, long heldMs)> HoldLoopAsync()
        {
            var sw = Stopwatch.StartNew();
            bool aborted = false;
            long nextRepeat = repeatIntervalMs > 0 ? repeatIntervalMs : long.MaxValue;
            try
            {
                while (sw.ElapsedMilliseconds < durationMs)
                {
                    if (cts.IsCancellationRequested || EscKillSwitch.IsEscapePressed())
                    {
                        aborted = true;
                        break;
                    }
                    if (repeatIntervalMs > 0 && sw.ElapsedMilliseconds >= nextRepeat)
                    {
                        foreach (var k in keys) SendScanKey(k.Vk, keyUp: false);
                        nextRepeat += repeatIntervalMs;
                    }
                    int rem = (int)Math.Min(35, Math.Max(5, durationMs - sw.ElapsedMilliseconds));
                    await Task.Delay(rem, cts.Token).ConfigureAwait(false);
                }
            }
            catch (OperationCanceledException) { aborted = true; }
            finally
            {
                for (int i = keys.Count - 1; i >= 0; i--)
                {
                    try { SendScanKey(keys[i].Vk, keyUp: true); } catch { }
                }
                ActiveHolds.TryRemove(id, out _);
                cts.Dispose();
            }
            return (aborted, sw.ElapsedMilliseconds);
        }

        if (runAsync)
        {
            _ = Task.Run(HoldLoopAsync);
            return new { ok = true, hold_id = id, started = true, async = true, kind = "key", keys = names, duration_ms = durationMs };
        }

        var (abortedSync, heldMsSync) = await HoldLoopAsync().ConfigureAwait(false);
        return new
        {
            ok = !abortedSync,
            hold_id = id,
            aborted_by_esc = abortedSync && EscKillSwitch.IsEscapePressed(),
            error_code = abortedSync ? "CANCELLED_BY_ESC" : null,
            kind = "key",
            keys = names,
            held_ms = heldMsSync
        };
    }

    public static object CancelHold(string holdId = null)
    {
        if (!string.IsNullOrWhiteSpace(holdId))
        {
            if (ActiveHolds.TryGetValue(holdId.Trim(), out var entry))
            {
                try { entry.Cts.Cancel(); } catch { }
                return new { ok = true, cancelled = 1, hold_id = holdId.Trim() };
            }
            return new { ok = false, cancelled = 0, error = $"Hold '{holdId}' no encontrado." };
        }

        int count = 0;
        foreach (var kv in ActiveHolds)
        {
            try { kv.Value.Cts.Cancel(); count++; } catch { }
        }
        return new { ok = true, cancelled = count };
    }

    public static object GetStatus()
    {
        var list = new List<object>();
        foreach (var kv in ActiveHolds)
        {
            var e = kv.Value;
            list.Add(new
            {
                hold_id = e.Id,
                kind = e.Kind,
                target = e.Target,
                duration_ms = e.DurationMs,
                elapsed_ms = (long)(DateTime.UtcNow - e.StartedAtUtc).TotalMilliseconds
            });
        }
        return new { ok = true, active_count = list.Count, holds = list };
    }
}
