using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using SWA = System.Windows.Automation;
using SakiroShunX.Capture;
using SakiroShunX.Native;
using SakiroShunX.Ocr;
using SakiroShunX.Overlay;
using SakiroShunX.Safety;
using SakiroShunX.Uia;

namespace SakiroShunX.Input;

internal static partial class BackgroundDispatcher
{
    private static bool TryUiaInvokeAt(IntPtr hwnd, int x, int y)
    {
        object comPattern = null;
        try
        {
            var el = UiaIndexerCache.FindUiaElementInWindowAt(hwnd, x, y);
            if (el == null) return false;
            if (el.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv) { comPattern = invObj; inv.Invoke(); return true; }
            if (el.TryGetCurrentPattern(SWA.TogglePattern.Pattern, out object togObj) && togObj is SWA.TogglePattern tog) { comPattern = togObj; tog.Toggle(); return true; }
            if (el.TryGetCurrentPattern(SWA.SelectionItemPattern.Pattern, out object selObj) && selObj is SWA.SelectionItemPattern sel) { comPattern = selObj; sel.Select(); return true; }
        }
        catch { }
        finally
        {
            if (comPattern != null && Marshal.IsComObject(comPattern))
            {
                try { Marshal.FinalReleaseComObject(comPattern); } catch { }
            }
        }
        return false;
    }

    public static object ClickBackground(JsonObject b)
    {
        var inputSw = Stopwatch.StartNew();
        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();

        string button = (b["button"]?.GetValue<string>() ?? "left").ToLowerInvariant();
        string mode = (b["mode"]?.GetValue<string>() ?? "ui").Trim().ToLowerInvariant();
        bool isGameMode = mode == "game" || (b["raw_input"]?.GetValue<bool>() ?? false);
        int clicks = Math.Clamp(b["clicks"]?.GetValue<int>() ?? 1, 1, 5);
        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        bool allowForeground = (b["foreground"]?.GetValue<bool>() ?? false)
            || (b["physical"]?.GetValue<bool>() ?? false)
            || isGameMode
            || !HasWindowSelector(b)
            || rootHwnd == IntPtr.Zero;
        bool shouldFocus = b["focus"]?.GetValue<bool>() ?? true;
        int settleMs = Math.Clamp(b["settle_ms"]?.GetValue<int>() ?? (isGameMode ? 28 : 12), 0, 500);
        int holdMs = Math.Clamp(b["hold_ms"]?.GetValue<int>() ?? (isGameMode ? 120 : 18), 8, 1000);
        int intervalMs = Math.Clamp(b["interval_ms"]?.GetValue<int>() ?? (isGameMode ? 35 : 22), 5, 500);
        string backend = (b["backend"]?.GetValue<string>() ?? "auto").ToLowerInvariant();

        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        bool hasX = b["x"] != null, hasY = b["y"] != null;
        if (hasX != hasY)
            return new { ok = false, error_code = "INVALID_ARGUMENT", error = "Indica 'x' e 'y' juntos, o ninguno para usar la posición actual del cursor (o usa 'target'/'query'/'ref')." };

        var (screenX, screenY) = ResolveScreenCoords(b, rootHwnd);

        string backendUsed = "none";
        lock (InputLock)
        {
            if (allowForeground)
            {
                if (shouldFocus && rootHwnd != IntPtr.Zero && Win32.GetForegroundWindow() != rootHwnd)
                {
                    Win32.EnsureForegroundWindow(rootHwnd);
                    Thread.Sleep(25);
                }
                MovePhysicalCursor(screenX, screenY, emitMicroDelta: isGameMode);
                if (settleMs > 0) Thread.Sleep(settleMs);

                uint down = button == "right" ? Win32.MOUSEEVENTF_RIGHTDOWN : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEDOWN : Win32.MOUSEEVENTF_LEFTDOWN;
                uint up = button == "right" ? Win32.MOUSEEVENTF_RIGHTUP : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEUP : Win32.MOUSEEVENTF_LEFTUP;
                int sz = Marshal.SizeOf<Win32.INPUT>();
                for (int i = 0; i < clicks; i++)
                {
                    var d = new Win32.INPUT { type = Win32.INPUT_MOUSE }; d.u.mi.dwFlags = down;
                    var u = new Win32.INPUT { type = Win32.INPUT_MOUSE }; u.u.mi.dwFlags = up;
                    Win32.SendInput(1, new[] { d }, sz);
                    Thread.Sleep(holdMs);
                    Win32.SendInput(1, new[] { u }, sz);
                    if (i < clicks - 1) Thread.Sleep(intervalMs);
                }
                backendUsed = isGameMode ? "foreground_sendinput_game" : "foreground_sendinput";
            }
            else
            {
                bool uiaFired = false;
                if ((backend == "auto" || backend == "uia") && button == "left" && clicks == 1)
                {
                    uiaFired = TryUiaInvokeAt(rootHwnd, screenX, screenY);
                    if (uiaFired) backendUsed = "background_uia";
                }

                if (!uiaFired)
                {
                    Win32.POINT clientPt = default;
                    IntPtr targetHwnd = rootHwnd != IntPtr.Zero ? ResolveDeepChild(rootHwnd, screenX, screenY, out clientPt) : IntPtr.Zero;
                    if (targetHwnd != IntPtr.Zero)
                    {
                        IntPtr lParam = (IntPtr)(((clientPt.Y & 0xFFFF) << 16) | (clientPt.X & 0xFFFF));
                        uint downMsg = button == "right" ? Win32.WM_RBUTTONDOWN : button == "middle" ? Win32.WM_MBUTTONDOWN : Win32.WM_LBUTTONDOWN;
                        uint upMsg = button == "right" ? Win32.WM_RBUTTONUP : button == "middle" ? Win32.WM_MBUTTONUP : Win32.WM_LBUTTONUP;
                        IntPtr wParam = (IntPtr)(button == "right" ? 0x0002 : button == "middle" ? 0x0010 : 0x0001);

                        Win32.PostMessage(targetHwnd, Win32.WM_MOUSEMOVE, IntPtr.Zero, lParam);
                        for (int i = 0; i < clicks; i++)
                        {
                            Win32.PostMessage(targetHwnd, (i == 1 && button == "left") ? Win32.WM_LBUTTONDBLCLK : downMsg, wParam, lParam);
                            Thread.Sleep(14);
                            Win32.PostMessage(targetHwnd, upMsg, IntPtr.Zero, lParam);
                            if (button == "right")
                            {
                                IntPtr scrLParam = (IntPtr)(((screenY & 0xFFFF) << 16) | (screenX & 0xFFFF));
                                Win32.PostMessage(targetHwnd, Win32.WM_CONTEXTMENU, targetHwnd, scrLParam);
                            }
                            if (i < clicks - 1) Thread.Sleep(30);
                        }
                        backendUsed = "background_win32_postmessage";
                    }
                }
            }
        }

        UiaIndexerCache.Invalidate((long)rootHwnd);
        Win32.GetCursorPos(out var physAfter);
        IntPtr fgAfter = Win32.GetForegroundWindow();

        return new
        {
            ok = backendUsed != "none",
            x = screenX,
            y = screenY,
            hwnd = (long)rootHwnd,
            button,
            clicks,
            mode,
            input_ms = inputSw.ElapsedMilliseconds,
            backend_used = backendUsed,
            cursor = GetCursorState(rootHwnd),
            physical_cursor_moved = physBefore.X != physAfter.X || physBefore.Y != physAfter.Y,
            foreground_window_changed = fgBefore != fgAfter
        };
    }

    public static object TypeBackground(JsonObject b, bool clearFirst = false)
    {
        string text = b["text"]?.GetValue<string>() ?? "";
        if (string.IsNullOrEmpty(text) && !clearFirst) return new { ok = false, error = "Falta 'text'." };

        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();
        bool allowForeground = (b["foreground"]?.GetValue<bool>() ?? false) || (b["physical"]?.GetValue<bool>() ?? false);
        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        string backendUsed = "none";
        if (allowForeground)
        {
            if (rootHwnd != IntPtr.Zero) { Win32.SetForegroundWindow(rootHwnd); Thread.Sleep(25); }
            int sz = Marshal.SizeOf<Win32.INPUT>();
            foreach (char ch in text)
            {
                if (ch == '\r') continue;
                var d = new Win32.INPUT { type = Win32.INPUT_KEYBOARD }; d.u.ki.wScan = ch; d.u.ki.dwFlags = Win32.KEYEVENTF_UNICODE;
                var u = new Win32.INPUT { type = Win32.INPUT_KEYBOARD }; u.u.ki.wScan = ch; u.u.ki.dwFlags = Win32.KEYEVENTF_UNICODE | Win32.KEYEVENTF_KEYUP;
                Win32.SendInput(2, new[] { d, u }, sz);
            }
            backendUsed = "foreground_sendinput";
        }
        else
        {
            bool uiaDone = false;
            object rootCom = null;
            object vpCom = null;
            try
            {
                SWA.AutomationElement el;
                if (b["x"] != null && b["y"] != null && rootHwnd != IntPtr.Zero)
                    el = UiaIndexerCache.FindUiaElementInWindowAt(rootHwnd, b["x"].GetValue<int>(), b["y"].GetValue<int>());
                else
                {
                    el = rootHwnd != IntPtr.Zero ? SWA.AutomationElement.FromHandle(rootHwnd) : null;
                    rootCom = el;
                }

                if (el != null && el.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp && !vp.Current.IsReadOnly)
                {
                    vpCom = vpObj;
                    vp.SetValue(text);
                    uiaDone = true;
                    backendUsed = "background_uia_value";
                }
            }
            catch { }
            finally
            {
                if (vpCom != null && Marshal.IsComObject(vpCom)) { try { Marshal.FinalReleaseComObject(vpCom); } catch { } }
                if (rootCom != null && Marshal.IsComObject(rootCom)) { try { Marshal.FinalReleaseComObject(rootCom); } catch { } }
            }

            if (!uiaDone && rootHwnd != IntPtr.Zero)
            {
                IntPtr targetHwnd = rootHwnd;
                if (b["x"] != null && b["y"] != null)
                {
                    int sx = b["x"].GetValue<int>(), sy = b["y"].GetValue<int>();
                    if (b["relative"]?.GetValue<bool>() == true && Win32.GetWindowRect(rootHwnd, out var wr)) { sx += wr.left; sy += wr.top; }
                    targetHwnd = ResolveDeepChild(rootHwnd, sx, sy, out var cpt);
                    IntPtr lParam = (IntPtr)(((cpt.Y & 0xFFFF) << 16) | (cpt.X & 0xFFFF));
                    Win32.PostMessage(targetHwnd, Win32.WM_LBUTTONDOWN, (IntPtr)0x0001, lParam);
                    Thread.Sleep(10);
                    Win32.PostMessage(targetHwnd, Win32.WM_LBUTTONUP, IntPtr.Zero, lParam);
                    Thread.Sleep(12);
                }

                if (clearFirst)
                {
                    Win32.PostMessage(targetHwnd, Win32.WM_KEYDOWN, (IntPtr)0x11, IntPtr.Zero);
                    Win32.PostMessage(targetHwnd, Win32.WM_KEYDOWN, (IntPtr)'A', IntPtr.Zero);
                    Win32.PostMessage(targetHwnd, Win32.WM_KEYUP, (IntPtr)'A', IntPtr.Zero);
                    Win32.PostMessage(targetHwnd, Win32.WM_KEYUP, (IntPtr)0x11, IntPtr.Zero);
                    Win32.PostMessage(targetHwnd, Win32.WM_KEYDOWN, (IntPtr)0x08, IntPtr.Zero);
                    Win32.PostMessage(targetHwnd, Win32.WM_KEYUP, (IntPtr)0x08, IntPtr.Zero);
                    Thread.Sleep(10);
                }

                foreach (char ch in text)
                {
                    if (ch == '\r') continue;
                    if (ch == '\n') { Win32.PostMessage(targetHwnd, Win32.WM_KEYDOWN, (IntPtr)0x0D, IntPtr.Zero); Win32.PostMessage(targetHwnd, Win32.WM_KEYUP, (IntPtr)0x0D, IntPtr.Zero); }
                    else Win32.PostMessage(targetHwnd, Win32.WM_CHAR, (IntPtr)ch, IntPtr.Zero);
                    Thread.Sleep(2);
                }
                backendUsed = clearFirst ? "background_win32_fill" : "background_win32_wm_char";
            }
        }

        UiaIndexerCache.Invalidate((long)rootHwnd);
        Win32.GetCursorPos(out var physAfter);
        IntPtr fgAfter = Win32.GetForegroundWindow();

        return new
        {
            ok = backendUsed != "none",
            length = text.Length,
            hwnd = (long)rootHwnd,
            backend_used = backendUsed,
            physical_cursor_moved = physBefore.X != physAfter.X || physBefore.Y != physAfter.Y,
            foreground_window_changed = fgBefore != fgAfter
        };
    }

    private static List<string> ExpandKeyToken(string raw)
    {
        var outKeys = new List<string>();
        if (string.IsNullOrWhiteSpace(raw)) return outKeys;
        string s = raw.Trim();

        // Normalize SendKeys modifier prefixes: ^ = CTRL, + = SHIFT, % = ALT
        if (!s.Contains('+') || s.StartsWith("+", StringComparison.Ordinal))
        {
            int idx = 0;
            var mods = new List<string>();
            while (idx < s.Length)
            {
                char ch = s[idx];
                if (ch == '^' && idx + 1 < s.Length) { mods.Add("CTRL"); idx++; }
                else if (ch == '+' && idx + 1 < s.Length) { mods.Add("SHIFT"); idx++; }
                else if (ch == '%' && idx + 1 < s.Length) { mods.Add("ALT"); idx++; }
                else break;
            }
            if (mods.Count > 0)
            {
                string rest = s[idx..].Trim();
                if (rest.StartsWith("{", StringComparison.Ordinal) && rest.EndsWith("}", StringComparison.Ordinal) && rest.Length > 2)
                    rest = rest[1..^1].Trim();
                if (rest.Length > 0)
                {
                    outKeys.AddRange(mods);
                    outKeys.Add(rest);
                    return outKeys;
                }
            }
        }

        // Split standard "ctrl+a" combos and unwrap "{F3}", "{BACKSPACE}", etc.
        foreach (var part in s.Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            string p = part;
            if (p.StartsWith("{", StringComparison.Ordinal) && p.EndsWith("}", StringComparison.Ordinal) && p.Length > 2)
                p = p[1..^1].Trim();
            if (p.Length > 0) outKeys.Add(p);
        }
        return outKeys;
    }

    public static object HotkeyBackground(JsonObject b)
    {
        // Formatos: "ctrl+a" | "^a" | "{F3}" | "+{TAB}" | ["ctrl","a"] (un combo) | ["ctrl+a","backspace"] (secuencia de combos).
        var combos = new List<List<string>>();
        bool forceSequence = b["sequence"]?.GetValue<bool>() ?? false;
        if (b["keys"] is JsonArray arr)
        {
            var items = new List<string>();
            foreach (var n in arr) if (n != null) items.Add(n.GetValue<string>());
            bool anyCompound = items.Exists(s => s.Contains('+') || s.StartsWith('^') || s.StartsWith('%') || s.StartsWith('{'));
            if (anyCompound || forceSequence)
            {
                foreach (var it in items)
                {
                    var expanded = ExpandKeyToken(it);
                    if (expanded.Count > 0) combos.Add(expanded);
                }
            }
            else combos.Add(items);
        }
        else if (b["keys"] != null)
        {
            var expanded = ExpandKeyToken(b["keys"].GetValue<string>());
            if (expanded.Count > 0) combos.Add(expanded);
        }
        combos.RemoveAll(c => c.Count == 0);
        if (combos.Count == 0) return new { ok = false, error_code = "INVALID_ARGUMENT", error = "Falta 'keys'." };

        var vkCombos = new List<List<ushort>>();
        var rawKeys = new List<string>();
        foreach (var combo in combos)
        {
            var vks = new List<ushort>();
            foreach (var k in combo)
            {
                var vk = ResolveVk(k);
                if (vk == null) return new { ok = false, error_code = "INVALID_ARGUMENT", error = $"Tecla no reconocida: {k}" };
                vks.Add(vk.Value);
                rawKeys.Add(k);
            }
            vkCombos.Add(vks);
        }

        var inputSw = Stopwatch.StartNew();
        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();
        string mode = (b["mode"]?.GetValue<string>() ?? "ui").Trim().ToLowerInvariant();
        bool isGameMode = mode == "game" || (b["raw_input"]?.GetValue<bool>() ?? false);
        IntPtr targetHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        bool allowForeground = (b["foreground"]?.GetValue<bool>() ?? false)
            || (b["physical"]?.GetValue<bool>() ?? false)
            || isGameMode
            || !HasWindowSelector(b)
            || targetHwnd == IntPtr.Zero;
        if (Win32.IsTargetWindowElevated(targetHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        int holdMs = Math.Clamp(b["hold_ms"]?.GetValue<int>() ?? (isGameMode ? 45 : 30), 5, 1000);
        int modPauseMs = Math.Clamp(b["modifier_pause_ms"]?.GetValue<int>() ?? 30, 0, 500);
        int intervalMs = Math.Clamp(b["interval_ms"]?.GetValue<int>() ?? 45, 0, 2000);

        string backendUsed;
        if (allowForeground)
        {
            lock (InputLock)
            {
                if (targetHwnd != IntPtr.Zero && Win32.GetForegroundWindow() != targetHwnd)
                {
                    Win32.EnsureForegroundWindow(targetHwnd);
                    Thread.Sleep(30);
                }
                for (int ci = 0; ci < vkCombos.Count; ci++)
                {
                    var vks = vkCombos[ci];
                    var pressed = new List<ushort>();
                    try
                    {
                        foreach (ushort v in vks)
                        {
                            if (targetHwnd != IntPtr.Zero && !Win32.IsWindow(targetHwnd)) break;
                            HoldManager.SendScanKey(v, keyUp: false);
                            pressed.Add(v);
                            Thread.Sleep(IsModifierVk(v) ? modPauseMs : 8);
                        }
                        if (targetHwnd == IntPtr.Zero || Win32.IsWindow(targetHwnd))
                            Thread.Sleep(holdMs);
                    }
                    finally
                    {
                        for (int i = pressed.Count - 1; i >= 0; i--)
                        {
                            try { HoldManager.SendScanKey(pressed[i], keyUp: true); } catch { }
                            Thread.Sleep(8);
                        }
                    }
                    if (ci < vkCombos.Count - 1) Thread.Sleep(intervalMs);
                }
            }
            backendUsed = "foreground_sendinput_scancode";
        }
        else
        {
            for (int ci = 0; ci < vkCombos.Count; ci++)
            {
                var vks = vkCombos[ci];
                var postedDown = new List<ushort>(vks.Count);
                try
                {
                    foreach (ushort v in vks)
                    {
                        if (!Win32.IsWindow(targetHwnd)) break;
                        Win32.PostMessage(targetHwnd, Win32.WM_KEYDOWN, (IntPtr)v, IntPtr.Zero);
                        postedDown.Add(v);
                    }
                    if (Win32.IsWindow(targetHwnd)) Thread.Sleep(14);
                }
                finally
                {
                    for (int i = postedDown.Count - 1; i >= 0; i--)
                    {
                        try { Win32.PostMessage(targetHwnd, Win32.WM_KEYUP, (IntPtr)postedDown[i], IntPtr.Zero); } catch { }
                    }
                }
                if (ci < vkCombos.Count - 1) Thread.Sleep(Math.Min(intervalMs, 30));
            }
            backendUsed = "background_win32_wm_key";
        }

        UiaIndexerCache.Invalidate((long)targetHwnd);
        Win32.GetCursorPos(out var physAfter);
        IntPtr fgAfter = Win32.GetForegroundWindow();
        return new
        {
            ok = true,
            keys = rawKeys,
            combos = vkCombos.Count,
            hwnd = (long)targetHwnd,
            backend_used = backendUsed,
            input_ms = inputSw.ElapsedMilliseconds,
            physical_cursor_moved = physBefore.X != physAfter.X || physBefore.Y != physAfter.Y,
            foreground_window_changed = fgBefore != fgAfter
        };
    }

    public static object ScrollBackground(JsonObject b)
    {
        var inputSw = Stopwatch.StartNew();
        int rawDelta = b["delta"]?.GetValue<int>() ?? -360;
        bool horizontal = b["horizontal"]?.GetValue<bool>() ?? false;
        string mode = (b["mode"]?.GetValue<string>() ?? "ui").Trim().ToLowerInvariant();
        bool isGameMode = mode == "game" || (b["raw_input"]?.GetValue<bool>() ?? false);
        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();
        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        bool physical = (b["physical"]?.GetValue<bool>() ?? false) || (b["foreground"]?.GetValue<bool>() ?? false)
            || isGameMode || !HasWindowSelector(b) || rootHwnd == IntPtr.Zero;
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        // WHEEL_DELTA = 120: |delta| < 120 se interpreta como 'muescas' (-6 => 6 muescas hacia abajo); si no, se redondea al múltiplo.
        int totalDelta;
        if (rawDelta == 0) totalDelta = 0;
        else if (Math.Abs(rawDelta) < 120) totalDelta = rawDelta * 120;
        else totalDelta = (int)Math.Round(rawDelta / 120.0) * 120;
        int notches = Math.Clamp(Math.Abs(totalDelta) / 120, 0, 100);
        int notchSign = totalDelta < 0 ? -1 : 1;
        if (notches == 0) return new { ok = false, error_code = "INVALID_ARGUMENT", error = "'delta' debe ser distinto de 0." };

        int sx, sy;
        if (b["x"] != null && b["y"] != null)
        {
            (sx, sy) = ResolveScreenCoords(b, rootHwnd);
        }
        else if (rootHwnd != IntPtr.Zero && HasWindowSelector(b) && Win32.GetWindowRect(rootHwnd, out var wr))
        {
            sx = wr.left + wr.Width / 2;
            sy = wr.top + wr.Height / 2;
        }
        else
        {
            sx = physBefore.X;
            sy = physBefore.Y;
        }

        int settleMs = Math.Clamp(b["settle_ms"]?.GetValue<int>() ?? (isGameMode ? 35 : 15), 0, 500);
        int stepDelayMs = Math.Clamp(b["step_delay_ms"]?.GetValue<int>() ?? (isGameMode ? 14 : 6), 0, 250);
        bool shouldFocus = b["focus"]?.GetValue<bool>() ?? true;

        string backendUsed = "none";
        IntPtr targetHwnd = IntPtr.Zero;
        lock (InputLock)
        {
            if (physical)
            {
                if (shouldFocus && rootHwnd != IntPtr.Zero && HasWindowSelector(b) && Win32.GetForegroundWindow() != rootHwnd)
                {
                    Win32.EnsureForegroundWindow(rootHwnd);
                    Thread.Sleep(25);
                }
                MovePhysicalCursor(sx, sy, emitMicroDelta: isGameMode);
                if (settleMs > 0) Thread.Sleep(settleMs);
                int sz = Marshal.SizeOf<Win32.INPUT>();
                for (int i = 0; i < notches; i++)
                {
                    if (EscKillSwitch.IsEscapePressed())
                        return new { ok = false, aborted = true, error_code = "CANCELLED_BY_ESC", error = "Scroll abortado por Esc." };
                    var inp = new Win32.INPUT { type = Win32.INPUT_MOUSE };
                    inp.u.mi.dwFlags = horizontal ? Win32.MOUSEEVENTF_HWHEEL : Win32.MOUSEEVENTF_WHEEL;
                    inp.u.mi.mouseData = 120 * notchSign;
                    Win32.SendInput(1, new[] { inp }, sz);
                    if (i < notches - 1 && stepDelayMs > 0) Thread.Sleep(stepDelayMs);
                }
                backendUsed = isGameMode ? "physical_sendinput_wheel_game" : "physical_sendinput_wheel";
            }
            else
            {
                targetHwnd = ResolveDeepChild(rootHwnd, sx, sy, out _);
                if (targetHwnd != IntPtr.Zero)
                {
                    for (int i = 0; i < notches; i++)
                    {
                        IntPtr wParam = (IntPtr)(((120 * notchSign) << 16) & 0xFFFF0000);
                        IntPtr lParam = (IntPtr)(((sy & 0xFFFF) << 16) | (sx & 0xFFFF));
                        Win32.PostMessage(targetHwnd, horizontal ? Win32.WM_MOUSEHWHEEL : Win32.WM_MOUSEWHEEL, wParam, lParam);
                        if (i < notches - 1 && stepDelayMs > 0) Thread.Sleep(Math.Min(stepDelayMs, 6));
                    }
                    backendUsed = "background_wm_mousewheel";
                }
            }
        }

        Win32.GetCursorPos(out var physAfter);
        IntPtr fgAfter = Win32.GetForegroundWindow();
        return new
        {
            ok = backendUsed != "none",
            delta = rawDelta,
            normalized_delta = totalDelta,
            notches,
            horizontal,
            x = sx,
            y = sy,
            hwnd = (long)targetHwnd,
            backend_used = backendUsed,
            input_ms = inputSw.ElapsedMilliseconds,
            physical_cursor_moved = physBefore.X != physAfter.X || physBefore.Y != physAfter.Y,
            foreground_window_changed = fgBefore != fgAfter
        };
    }

    private static (int X, int Y) ResolveScreenCoords(JsonObject b, IntPtr rootHwnd, string xKey = "x", string yKey = "y")
    {
        Win32.GetCursorPos(out var cur);
        if (b[xKey] == null || b[yKey] == null) return (cur.X, cur.Y);

        double rawX = b[xKey].GetValue<double>();
        double rawY = b[yKey].GetValue<double>();
        if (b["normalized"]?.GetValue<bool>() == true)
        {
            string normSpace = (b["space"]?.GetValue<string>() ?? b["coord_space"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
            bool hasExplicitWindow = b["hwnd"] != null || b["window_title"] != null || b["window"] != null;
            if (normSpace.Length == 0)
                normSpace = hasExplicitWindow ? "window" : "screen";

            int nOrigX = 0, nOrigY = 0, nW = 1920, nH = 1080;
            if (normSpace == "window" && rootHwnd != IntPtr.Zero && Win32.GetWindowRect(rootHwnd, out var nwr) && nwr.Width > 0 && nwr.Height > 0)
            {
                nOrigX = nwr.left;
                nOrigY = nwr.top;
                nW = nwr.Width;
                nH = nwr.Height;
            }
            else if (normSpace == "working_area")
            {
                var prim = System.Windows.Forms.Screen.PrimaryScreen;
                if (prim != null) { nOrigX = prim.WorkingArea.Left; nOrigY = prim.WorkingArea.Top; nW = Math.Max(1, prim.WorkingArea.Width); nH = Math.Max(1, prim.WorkingArea.Height); }
            }
            else
            {
                // Default "screen": full primary monitor bounds (e.g. 1920x1080, never truncated by taskbar/-24px)
                var prim = System.Windows.Forms.Screen.PrimaryScreen;
                if (prim != null) { nOrigX = prim.Bounds.Left; nOrigY = prim.Bounds.Top; nW = Math.Max(1, prim.Bounds.Width); nH = Math.Max(1, prim.Bounds.Height); }
            }
            return (
                nOrigX + (int)Math.Round(Math.Clamp(rawX, 0, 1000) * nW / 1000.0),
                nOrigY + (int)Math.Round(Math.Clamp(rawY, 0, 1000) * nH / 1000.0)
            );
        }

        double scaleX = b["scale_x"]?.GetValue<double>() ?? 1.0;
        double scaleY = b["scale_y"]?.GetValue<double>() ?? 1.0;
        int sx = (int)Math.Round(rawX * scaleX);
        int sy = (int)Math.Round(rawY * scaleY);

        // coord_space: 'screen' (default) | 'window' (relativo a GetWindowRect) | 'client' (relativo al área cliente).
        string space = (b["coord_space"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        if (space.Length == 0)
        {
            if (b["client"]?.GetValue<bool>() == true) space = "client";
            else if (b["relative"]?.GetValue<bool>() == true) space = "window";
        }

        if (space == "client" && rootHwnd != IntPtr.Zero)
        {
            var pt = new Win32.POINT(sx, sy);
            Win32.ClientToScreen(rootHwnd, ref pt);
            return (pt.X, pt.Y);
        }
        if (space == "window" && rootHwnd != IntPtr.Zero && Win32.GetWindowRect(rootHwnd, out var wr))
        {
            sx += wr.left;
            sy += wr.top;
        }
        return (sx, sy);
    }

    public static object MouseMove(JsonObject b)
    {
        if (b["x"] == null || b["y"] == null)
            return new { ok = false, error = "Faltan coordenadas 'x' e 'y'." };
        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        var (tx, ty) = ResolveScreenCoords(b, rootHwnd);
        bool smooth = b["smooth"]?.GetValue<bool>() ?? false;
        int durationMs = Math.Clamp(b["duration_ms"]?.GetValue<int>() ?? 180, 20, 2500);
        int settleMs = Math.Clamp(b["settle_ms"]?.GetValue<int>() ?? 8, 0, 250);
        bool physical = (b["physical"]?.GetValue<bool>() ?? true);
        bool microDelta = b["raw_input"]?.GetValue<bool>() ?? string.Equals(b["mode"]?.GetValue<string>(), "game", StringComparison.OrdinalIgnoreCase);

        lock (InputLock)
        {
            if (physical || rootHwnd == IntPtr.Zero)
            {
                if (smooth)
                {
                    Win32.GetCursorPos(out var start);
                    int steps = Math.Clamp(durationMs / 12, 3, 80);
                    int delay = Math.Max(4, durationMs / steps);
                    for (int i = 1; i <= steps; i++)
                    {
                        if (EscKillSwitch.IsEscapePressed()) return new { ok = false, aborted = true, error_code = "CANCELLED_BY_ESC", error = "Abortado por Esc." };
                        int nx = start.X + (tx - start.X) * i / steps;
                        int ny = start.Y + (ty - start.Y) * i / steps;
                        MovePhysicalCursor(nx, ny);
                        Thread.Sleep(delay);
                    }
                    if (microDelta) MovePhysicalCursor(tx, ty, emitMicroDelta: true);
                }
                else
                {
                    MovePhysicalCursor(tx, ty, emitMicroDelta: microDelta);
                    if (settleMs > 0) Thread.Sleep(settleMs);
                }
                return new { ok = true, x = tx, y = ty, smooth, backend_used = "physical_sendinput_move", cursor = GetCursorState(rootHwnd) };
            }

            Win32.POINT clientPt = default;
            IntPtr targetHwnd = ResolveDeepChild(rootHwnd, tx, ty, out clientPt);
            if (targetHwnd == IntPtr.Zero) return new { ok = false, error = "No se encontró ventana destino." };
            IntPtr lParam = (IntPtr)(((clientPt.Y & 0xFFFF) << 16) | (clientPt.X & 0xFFFF));
            Win32.PostMessage(targetHwnd, Win32.WM_MOUSEMOVE, IntPtr.Zero, lParam);
            return new { ok = true, x = tx, y = ty, hwnd = (long)targetHwnd, backend_used = "background_wm_mousemove", cursor = GetCursorState(rootHwnd) };
        }
    }

    public static object MouseMoveRelative(JsonObject b)
    {
        int dx = b["dx"]?.GetValue<int>() ?? 0;
        int dy = b["dy"]?.GetValue<int>() ?? 0;
        if (dx == 0 && dy == 0)
            return new { ok = false, error_code = "INVALID_ARGUMENT", error = "Falta 'dx' o 'dy' distinto de 0." };

        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        int steps = Math.Clamp(b["steps"]?.GetValue<int>() ?? Math.Max(1, Math.Min(40, Math.Max(Math.Abs(dx), Math.Abs(dy)) / 8)), 1, 120);
        int durationMs = Math.Clamp(b["duration_ms"]?.GetValue<int>() ?? 80, 10, 4000);
        bool rightHold = b["right_hold"]?.GetValue<bool>() ?? false;
        int delay = Math.Max(2, durationMs / steps);
        int sz = Marshal.SizeOf<Win32.INPUT>();
        var sw = Stopwatch.StartNew();

        lock (InputLock)
        {
            if (rootHwnd != IntPtr.Zero && Win32.GetForegroundWindow() != rootHwnd)
            {
                Win32.EnsureForegroundWindow(rootHwnd);
                Thread.Sleep(25);
            }
            if (rightHold)
            {
                HoldManager.SendMouseButton("right", isDown: true);
                Thread.Sleep(16);
            }
            try
            {
                int sentX = 0, sentY = 0;
                for (int i = 1; i <= steps; i++)
                {
                    if (EscKillSwitch.IsEscapePressed())
                        return new { ok = false, aborted = true, error_code = "CANCELLED_BY_ESC", error = "Rotación abortada por Esc." };
                    int targetX = (int)Math.Round(dx * (i / (double)steps));
                    int targetY = (int)Math.Round(dy * (i / (double)steps));
                    int stepDx = targetX - sentX;
                    int stepDy = targetY - sentY;
                    sentX = targetX;
                    sentY = targetY;
                    if (stepDx != 0 || stepDy != 0)
                    {
                        var mv = new Win32.INPUT { type = Win32.INPUT_MOUSE };
                        mv.u.mi.dx = stepDx;
                        mv.u.mi.dy = stepDy;
                        mv.u.mi.dwFlags = Win32.MOUSEEVENTF_MOVE;
                        Win32.SendInput(1, new[] { mv }, sz);
                    }
                    if (i < steps) Thread.Sleep(delay);
                }
            }
            finally
            {
                if (rightHold)
                {
                    Thread.Sleep(12);
                    HoldManager.SendMouseButton("right", isDown: false);
                }
            }
            return new { ok = true, dx, dy, steps, right_hold = rightHold, input_ms = sw.ElapsedMilliseconds, backend_used = "relative_rawinput_move", cursor = GetCursorState(rootHwnd) };
        }
    }

    public static Task<object> MouseHoldAsync(JsonObject b)
    {
        string button = (b["button"]?.GetValue<string>() ?? "left").ToLowerInvariant();
        int durationMs = Math.Clamp(b["duration_ms"]?.GetValue<int>() ?? 1000, 20, 600_000);
        int keepaliveTickMs = Math.Clamp(b["keepalive_tick_ms"]?.GetValue<int>() ?? 0, 0, 60_000);
        bool runAsync = b["async"]?.GetValue<bool>() ?? (durationMs > 500);
        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return Task.FromResult<object>(new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." });

        int? x = null, y = null;
        if (b["x"] != null && b["y"] != null)
        {
            var pt = ResolveScreenCoords(b, rootHwnd);
            x = pt.X;
            y = pt.Y;
        }
        return HoldManager.StartMouseHoldAsync(button, x, y, durationMs, keepaliveTickMs, runAsync, (mx, my) => MovePhysicalCursor(mx, my, emitMicroDelta: true));
    }

    public static Task<object> KeyHoldAsync(JsonObject b)
    {
        var rawKeys = new List<string>();
        if (b["keys"] is JsonArray arr) { foreach (var n in arr) if (n != null) rawKeys.Add(n.GetValue<string>()); }
        else if (b["key"] != null) rawKeys.Add(b["key"].GetValue<string>());
        else if (b["keys"] != null) { foreach (var part in b["keys"].GetValue<string>().Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)) rawKeys.Add(part); }
        if (rawKeys.Count == 0) return Task.FromResult<object>(new { ok = false, error_code = "INVALID_ARGUMENT", error = "Falta 'key' o 'keys'." });

        var resolved = new List<(string Name, ushort Vk)>();
        foreach (var k in rawKeys)
        {
            var vk = ResolveVk(k);
            if (vk == null) return Task.FromResult<object>(new { ok = false, error_code = "INVALID_ARGUMENT", error = $"Tecla no reconocida: {k}" });
            resolved.Add((k, vk.Value));
        }

        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return Task.FromResult<object>(new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." });
        if (rootHwnd != IntPtr.Zero && Win32.GetForegroundWindow() != rootHwnd && (b["focus"]?.GetValue<bool>() ?? true))
        {
            Win32.EnsureForegroundWindow(rootHwnd);
            Thread.Sleep(25);
        }

        int durationMs = Math.Clamp(b["duration_ms"]?.GetValue<int>() ?? 1000, 20, 600_000);
        int repeatMs = Math.Clamp(b["repeat_interval_ms"]?.GetValue<int>() ?? 0, 0, 10_000);
        bool runAsync = b["async"]?.GetValue<bool>() ?? (durationMs > 500);
        return HoldManager.StartKeyHoldAsync(resolved, durationMs, repeatMs, runAsync);
    }


    public static object MouseButtonAction(JsonObject b, bool isDown)
    {
        string button = (b["button"]?.GetValue<string>() ?? "left").ToLowerInvariant();
        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        var (sx, sy) = ResolveScreenCoords(b, rootHwnd);
        bool physical = (b["physical"]?.GetValue<bool>() ?? (rootHwnd == IntPtr.Zero)) || (b["foreground"]?.GetValue<bool>() ?? false);

        lock (InputLock)
        {
            if (physical || rootHwnd == IntPtr.Zero)
            {
                if (b["x"] != null && b["y"] != null)
                {
                    MovePhysicalCursor(sx, sy);
                    Thread.Sleep(12);
                }
                uint flag = isDown
                    ? (button == "right" ? Win32.MOUSEEVENTF_RIGHTDOWN : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEDOWN : Win32.MOUSEEVENTF_LEFTDOWN)
                    : (button == "right" ? Win32.MOUSEEVENTF_RIGHTUP : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEUP : Win32.MOUSEEVENTF_LEFTUP);
                var inp = new Win32.INPUT { type = Win32.INPUT_MOUSE };
                inp.u.mi.dwFlags = flag;
                Win32.SendInput(1, new[] { inp }, Marshal.SizeOf<Win32.INPUT>());
                return new { ok = true, action = isDown ? "mouse_down" : "mouse_up", button, x = sx, y = sy, backend_used = "physical_sendinput" };
            }

            Win32.POINT clientPt = default;
            IntPtr targetHwnd = ResolveDeepChild(rootHwnd, sx, sy, out clientPt);
            if (targetHwnd == IntPtr.Zero) return new { ok = false, error = "No se encontró ventana destino." };
            IntPtr lParam = (IntPtr)(((clientPt.Y & 0xFFFF) << 16) | (clientPt.X & 0xFFFF));
            uint msg = isDown
                ? (button == "right" ? Win32.WM_RBUTTONDOWN : button == "middle" ? Win32.WM_MBUTTONDOWN : Win32.WM_LBUTTONDOWN)
                : (button == "right" ? Win32.WM_RBUTTONUP : button == "middle" ? Win32.WM_MBUTTONUP : Win32.WM_LBUTTONUP);
            IntPtr wParam = isDown ? (IntPtr)(button == "right" ? 0x0002 : button == "middle" ? 0x0010 : 0x0001) : IntPtr.Zero;
            Win32.PostMessage(targetHwnd, msg, wParam, lParam);
            return new { ok = true, action = isDown ? "mouse_down" : "mouse_up", button, x = sx, y = sy, hwnd = (long)targetHwnd, backend_used = "background_postmessage" };
        }
    }

    public static object MouseDrag(JsonObject b)
    {
        if (b["from_x"] == null || b["from_y"] == null || b["to_x"] == null || b["to_y"] == null)
            return new { ok = false, error = "Faltan coordenadas 'from_x', 'from_y', 'to_x', 'to_y'." };
        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        var (fx, fy) = ResolveScreenCoords(b, rootHwnd, "from_x", "from_y");
        var (tx, ty) = ResolveScreenCoords(b, rootHwnd, "to_x", "to_y");
        string button = (b["button"]?.GetValue<string>() ?? "left").ToLowerInvariant();
        int steps = Math.Clamp(b["steps"]?.GetValue<int>() ?? 16, 2, 100);
        int durationMs = Math.Clamp(b["duration_ms"]?.GetValue<int>() ?? 220, 20, 4000);
        int delay = Math.Max(4, durationMs / steps);

        uint downFlag = button == "right" ? Win32.MOUSEEVENTF_RIGHTDOWN : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEDOWN : Win32.MOUSEEVENTF_LEFTDOWN;
        uint upFlag = button == "right" ? Win32.MOUSEEVENTF_RIGHTUP : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEUP : Win32.MOUSEEVENTF_LEFTUP;
        int sz = Marshal.SizeOf<Win32.INPUT>();

        lock (InputLock)
        {
            if (rootHwnd != IntPtr.Zero && Win32.GetForegroundWindow() != rootHwnd)
            {
                Win32.EnsureForegroundWindow(rootHwnd);
                Thread.Sleep(25);
            }
            MovePhysicalCursor(fx, fy);
            Thread.Sleep(18);
            var d = new Win32.INPUT { type = Win32.INPUT_MOUSE }; d.u.mi.dwFlags = downFlag;
            Win32.SendInput(1, new[] { d }, sz);
            Thread.Sleep(20);

            for (int i = 1; i <= steps; i++)
            {
                if (EscKillSwitch.IsEscapePressed())
                {
                    var uEsc = new Win32.INPUT { type = Win32.INPUT_MOUSE }; uEsc.u.mi.dwFlags = upFlag;
                    Win32.SendInput(1, new[] { uEsc }, sz);
                    return new { ok = false, aborted = true, error = "Drag abortado por Esc." };
                }
                int nx = fx + (tx - fx) * i / steps;
                int ny = fy + (ty - fy) * i / steps;
                MovePhysicalCursor(nx, ny);
                Thread.Sleep(delay);
            }

            MovePhysicalCursor(tx, ty);
            Thread.Sleep(16);
            var u = new Win32.INPUT { type = Win32.INPUT_MOUSE }; u.u.mi.dwFlags = upFlag;
            Win32.SendInput(1, new[] { u }, sz);
            return new { ok = true, from_x = fx, from_y = fy, to_x = tx, to_y = ty, steps, button, backend_used = "physical_sendinput_drag" };
        }
    }

    public static object TypeInstant(JsonObject b)
    {
        string text = b["text"]?.GetValue<string>() ?? "";
        if (string.IsNullOrEmpty(text)) return new { ok = false, error = "Falta 'text' para type_instant." };

        bool hasTarget = b["hwnd"] != null || b["window_title"] != null || b["window"] != null;
        IntPtr targetHwnd = hasTarget ? UiaIndexerCache.ResolveTargetHwnd(b) : Win32.GetForegroundWindow();
        if (targetHwnd != IntPtr.Zero && Win32.IsTargetWindowElevated(targetHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        lock (InputLock)
        {
            if (hasTarget && targetHwnd != IntPtr.Zero && Win32.GetForegroundWindow() != targetHwnd)
            {
                Win32.EnsureForegroundWindow(targetHwnd);
                Thread.Sleep(45);
            }

            if (b["clear_first"]?.GetValue<bool>() == true)
            {
                SendKeyCombo(0x11, (ushort)'A');
                Thread.Sleep(15);
                SendKeyCombo(0x08);
                Thread.Sleep(15);
            }

            bool useClipboardMode = (b["mode"]?.GetValue<string>() == "clipboard") || text.Contains('\n') || text.Contains('\r') || text.Length > 24;
            if (useClipboardMode)
            {
                string staError = null;
                bool clipboardRestored = false;
                var sta = new Thread(() =>
                {
                    string prevText = null;
                    bool hadPrevText = false;
                    try
                    {
                        if (System.Windows.Forms.Clipboard.ContainsText())
                        {
                            prevText = System.Windows.Forms.Clipboard.GetText(System.Windows.Forms.TextDataFormat.UnicodeText);
                            hadPrevText = true;
                        }
                        string normalized = text.Replace("\r\n", "\n").Replace("\n", "\r\n");
                        System.Windows.Forms.Clipboard.SetText(normalized, System.Windows.Forms.TextDataFormat.UnicodeText);
                        Thread.Sleep(25);
                        SendKeyCombo(0x11, (ushort)'V');
                        Thread.Sleep(110);
                        if (b["submit"]?.GetValue<bool>() == true)
                        {
                            Thread.Sleep(25);
                            SendKeyCombo(0x0D);
                            Thread.Sleep(40);
                        }
                    }
                    catch (Exception ex)
                    {
                        staError = ex.Message;
                    }
                    finally
                    {
                        if (hadPrevText && prevText != null)
                        {
                            try
                            {
                                System.Windows.Forms.Clipboard.SetText(prevText, System.Windows.Forms.TextDataFormat.UnicodeText);
                                clipboardRestored = true;
                            }
                            catch { }
                        }
                    }
                });
                sta.SetApartmentState(ApartmentState.STA);
                sta.IsBackground = true;
                sta.Start();
                bool joined = sta.Join(4000);
                if (joined && staError == null)
                {
                    return new { ok = true, chars = text.Length, hwnd = (long)targetHwnd, backend_used = "hybrid_clipboard_unicode_paste", clipboard_restored = clipboardRestored };
                }
            }

            int sz = Marshal.SizeOf<Win32.INPUT>();
            foreach (char ch in text)
            {
                if (EscKillSwitch.IsEscapePressed()) { return new { ok = false, aborted = true, error = "Abortado por Esc." }; }
                if (ch == '\r') continue;
                Win32.INPUT[] pair;
                if (ch == '\n' || ch == '\t')
                {
                    ushort vk = ch == '\n' ? (ushort)0x0D : (ushort)0x09;
                    pair = new[]
                    {
                        new Win32.INPUT { type = Win32.INPUT_KEYBOARD, u = new Win32.INPUT_UNION { ki = new Win32.KEYBDINPUT { wVk = vk } } },
                        new Win32.INPUT { type = Win32.INPUT_KEYBOARD, u = new Win32.INPUT_UNION { ki = new Win32.KEYBDINPUT { wVk = vk, dwFlags = Win32.KEYEVENTF_KEYUP } } }
                    };
                }
                else
                {
                    pair = new[]
                    {
                        new Win32.INPUT { type = Win32.INPUT_KEYBOARD, u = new Win32.INPUT_UNION { ki = new Win32.KEYBDINPUT { wScan = ch, dwFlags = Win32.KEYEVENTF_UNICODE } } },
                        new Win32.INPUT { type = Win32.INPUT_KEYBOARD, u = new Win32.INPUT_UNION { ki = new Win32.KEYBDINPUT { wScan = ch, dwFlags = Win32.KEYEVENTF_UNICODE | Win32.KEYEVENTF_KEYUP } } }
                    };
                }
                Win32.SendInput((uint)pair.Length, pair, sz);
                Thread.Sleep(2);
            }

            if (b["submit"]?.GetValue<bool>() == true)
            {
                Thread.Sleep(20);
                SendKeyCombo(0x0D);
            }

            return new { ok = true, chars = text.Length, hwnd = (long)targetHwnd, backend_used = "instant_sendinput_unicode_paced" };
        }
    }


    private static void SendKeyCombo(params ushort[] vks)
    {
        int sz = Marshal.SizeOf<Win32.INPUT>();
        var pressed = new List<ushort>(vks.Length);
        try
        {
            foreach (ushort v in vks)
            {
                var d = new Win32.INPUT { type = Win32.INPUT_KEYBOARD };
                d.u.ki.wVk = v;
                Win32.SendInput(1, new[] { d }, sz);
                pressed.Add(v);
                Thread.Sleep(8);
            }
        }
        finally
        {
            for (int i = pressed.Count - 1; i >= 0; i--)
            {
                var u = new Win32.INPUT { type = Win32.INPUT_KEYBOARD };
                u.u.ki.wVk = pressed[i];
                u.u.ki.dwFlags = Win32.KEYEVENTF_KEYUP;
                try { Win32.SendInput(1, new[] { u }, sz); } catch { }
                Thread.Sleep(8);
            }
        }
    }

    public static object PastePrompt(JsonObject b)
    {
        string text = b["text"]?.GetValue<string>() ?? "";
        if (string.IsNullOrEmpty(text))
            return new { ok = false, error_code = "INVALID_ARGUMENT", error = "Falta 'text' para paste_prompt." };
        if (text.Length > 100 * 1024)
            return new { ok = false, error_code = "PAYLOAD_TOO_LARGE", error = "El texto de paste_prompt excede el límite de 100 KB." };

        var sw = Stopwatch.StartNew();
        bool hasTargetWindow = b["hwnd"] != null || b["window_title"] != null || b["window"] != null;
        IntPtr targetHwnd = hasTargetWindow ? UiaIndexerCache.ResolveTargetHwnd(b) : Win32.GetForegroundWindow();
        if (targetHwnd == IntPtr.Zero)
            return new { ok = false, error_code = "WINDOW_NOT_FOUND", error = "No se encontró ventana destino para paste_prompt." };
        if (Win32.IsTargetWindowElevated(targetHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "La ventana objetivo corre con privilegios elevados (UIPI)." };

        string targetControl = (b["target_control"]?.GetValue<string>() ?? b["target"]?.GetValue<string>() ?? "").Trim();
        bool clearFirst = b["clear_first"]?.GetValue<bool>() ?? false;
        bool submit = b["submit"]?.GetValue<bool>() ?? false;
        string submitKey = (b["submit_key"]?.GetValue<string>() ?? "enter").Trim().ToLowerInvariant();
        bool restoreClipboard = b["restore_clipboard"]?.GetValue<bool>() ?? true;

        if (!string.IsNullOrEmpty(targetControl))
        {
            var candidates = UiaIndexerCache.FindCandidates(targetHwnd, targetControl, "", 1, forceRefresh: true);
            if (candidates.Count > 0)
            {
                ClickBackground(new JsonObject { ["hwnd"] = (long)targetHwnd, ["x"] = candidates[0].CenterX, ["y"] = candidates[0].CenterY });
                Thread.Sleep(40);
            }
        }

        int tLen = Win32.GetWindowTextLength(targetHwnd);
        var titleSb = new System.Text.StringBuilder(tLen + 1);
        if (tLen > 0) Win32.GetWindowText(targetHwnd, titleSb, titleSb.Capacity);
        string winTitle = titleSb.ToString();
        bool clipboardRestored = false;
        bool focusConfirmed = false;
        string submitStatus = submit ? "unverified" : "false";
        bool submitVerified = false;
        string submitReason = "";
        string staError = null;
        string preValue = null;

        try
        {
            if (Win32.GetForegroundWindow() == targetHwnd) focusConfirmed = true;
            else
            {
                Win32.EnsureForegroundWindow(targetHwnd);
                Thread.Sleep(60);
                focusConfirmed = Win32.GetForegroundWindow() == targetHwnd;
            }
        }
        catch { }

        if (!focusConfirmed)
        {
            return new
            {
                ok = false,
                error_code = "FOCUS_FAILED",
                error = "No se pudo confirmar el foco real en la ventana destino antes de pegar.",
                hwnd = (long)targetHwnd,
                window_title = winTitle,
                submitted = false,
                submit_verified = false
            };
        }

        if (submit && !string.IsNullOrEmpty(targetControl))
        {
            try
            {
                var preCands = UiaIndexerCache.FindCandidates(targetHwnd, targetControl, "", 1, forceRefresh: true);
                if (preCands.Count > 0 && preCands[0].Element != null &&
                    preCands[0].Element.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object preVpObj) && preVpObj is SWA.ValuePattern preVp)
                {
                    preValue = preVp.Current.Value ?? "";
                }
            }
            catch { }
        }

        var staThread = new Thread(() =>
        {
            string prevText = null;
            bool hadPrevText = false;
            try
            {
                if (restoreClipboard && System.Windows.Forms.Clipboard.ContainsText())
                {
                    prevText = System.Windows.Forms.Clipboard.GetText(System.Windows.Forms.TextDataFormat.UnicodeText);
                    hadPrevText = true;
                }

                System.Windows.Forms.Clipboard.SetText(text, System.Windows.Forms.TextDataFormat.UnicodeText);

                if (Win32.GetForegroundWindow() != targetHwnd)
                {
                    Win32.EnsureForegroundWindow(targetHwnd);
                    Thread.Sleep(60);
                }

                if (clearFirst)
                {
                    SendKeyCombo(0x11, (ushort)'A'); // Ctrl+A
                    Thread.Sleep(20);
                    SendKeyCombo(0x08); // Backspace
                    Thread.Sleep(20);
                }

                SendKeyCombo(0x11, (ushort)'V'); // Ctrl+V
                Thread.Sleep(180);

                if (submit)
                {
                    Thread.Sleep(60);
                    if (submitKey == "ctrl_enter") SendKeyCombo(0x11, 0x0D);
                    else SendKeyCombo(0x0D);
                    Thread.Sleep(140);
                }

                if (restoreClipboard && hadPrevText && prevText != null)
                {
                    System.Windows.Forms.Clipboard.SetText(prevText, System.Windows.Forms.TextDataFormat.UnicodeText);
                    clipboardRestored = true;
                }
            }
            catch (Exception ex)
            {
                staError = ex.Message;
            }
        });
        staThread.SetApartmentState(ApartmentState.STA);
        staThread.IsBackground = true;
        staThread.Start();
        if (!staThread.Join(10_000))
            return new { ok = false, error_code = "PASTE_TIMEOUT", error = "El hilo STA del portapapeles agotó el tiempo de espera.", submitted = false, submit_verified = false };

        if (!string.IsNullOrEmpty(staError))
            return new { ok = false, error_code = "PASTE_FAILED", error = staError, submitted = false, submit_verified = false };

        if (submit)
        {
            if (preValue != null && !string.IsNullOrEmpty(targetControl))
            {
                try
                {
                    var postCands = UiaIndexerCache.FindCandidates(targetHwnd, targetControl, "", 1, forceRefresh: true);
                    if (postCands.Count > 0 && postCands[0].Element != null &&
                        postCands[0].Element.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object postVpObj) && postVpObj is SWA.ValuePattern postVp)
                    {
                        string postVal = postVp.Current.Value ?? "";
                        if (postVal.Length == 0 || postVal != preValue)
                        {
                            submitVerified = true;
                            submitStatus = "true";
                        }
                        else
                        {
                            submitStatus = "false";
                            submitReason = "composer_value_unchanged";
                        }
                    }
                    else
                    {
                        submitReason = "uia_text_unavailable_post_submit";
                    }
                }
                catch
                {
                    submitReason = "uia_read_error_post_submit";
                }
            }
            else
            {
                submitReason = "uia_text_unavailable";
            }
        }

        UiaIndexerCache.Invalidate((long)targetHwnd);
        object submittedOut = !submit ? false : submitVerified ? true : submitStatus == "false" ? false : "unverified";
        return new
        {
            ok = true,
            hwnd = (long)targetHwnd,
            window_title = winTitle,
            focus_confirmed = focusConfirmed,
            chars_pasted = text.Length,
            submitted = submittedOut,
            submit_verified = submitVerified,
            submit_reason = submitReason,
            clipboard_restored = clipboardRestored,
            elapsed_ms = sw.ElapsedMilliseconds
        };
    }
}
