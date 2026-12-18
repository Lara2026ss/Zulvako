using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using SWA = System.Windows.Automation;
using ZalvryxPulseX.Capture;
using ZalvryxPulseX.Native;
using ZalvryxPulseX.Ocr;
using ZalvryxPulseX.Overlay;
using ZalvryxPulseX.Safety;
using ZalvryxPulseX.Uia;

namespace ZalvryxPulseX.Input;

internal static class BackgroundDispatcher
{
    private static readonly SkydiveHudWindow Hud = new();
    public static SkydiveHudWindow GetHud() => Hud;
    public static void DisposeHud() => Hud.Dispose();
    public static object SetHudState(JsonObject b)
    {
        string state = b["state"]?.GetValue<string>() ?? "idle";
        string label = b["label"]?.GetValue<string>() ?? "Zalvryx Plus";
        bool isRemote = (b["is_remote"]?.GetValue<bool>() ?? false)
            || string.Equals(b["source"]?.GetValue<string>(), "remote", StringComparison.OrdinalIgnoreCase);
        long hwndVal = b["hwnd"]?.GetValue<long>() ?? 0;
        int ttlMs = b["ttl_ms"]?.GetValue<int>() ?? 15000;
        return Hud.SetHudState(state, label, isRemote, new IntPtr(hwndVal), ttlMs);
    }

    private static readonly Dictionary<string, ushort> VkMap = new(StringComparer.OrdinalIgnoreCase)
    {
        ["CTRL"] = 0x11, ["CONTROL"] = 0x11, ["ALT"] = 0x12, ["SHIFT"] = 0x10, ["WIN"] = 0x5B,
        ["ENTER"] = 0x0D, ["RETURN"] = 0x0D, ["TAB"] = 0x09, ["ESC"] = 0x1B, ["ESCAPE"] = 0x1B,
        ["SPACE"] = 0x20, ["BACKSPACE"] = 0x08, ["BS"] = 0x08, ["DELETE"] = 0x2E, ["DEL"] = 0x2E,
        ["UP"] = 0x26, ["DOWN"] = 0x28, ["LEFT"] = 0x25, ["RIGHT"] = 0x27,
        ["HOME"] = 0x24, ["END"] = 0x23, ["PGUP"] = 0x21, ["PGDN"] = 0x22,
        ["F1"] = 0x70, ["F2"] = 0x71, ["F3"] = 0x72, ["F4"] = 0x73, ["F5"] = 0x74, ["F6"] = 0x75,
        ["F7"] = 0x76, ["F8"] = 0x77, ["F9"] = 0x78, ["F10"] = 0x79, ["F11"] = 0x7A, ["F12"] = 0x7B
    };

    public static ushort? ResolveVk(string key)
    {
        if (string.IsNullOrWhiteSpace(key)) return null;
        string k = key.Trim();
        if (VkMap.TryGetValue(k, out ushort vk)) return vk;
        if (k.Length == 1)
        {
            char c = char.ToUpperInvariant(k[0]);
            if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z')) return (ushort)c;
        }
        return null;
    }

    private static IntPtr ResolveDeepChild(IntPtr parentHwnd, int screenX, int screenY, out Win32.POINT clientPt)
    {
        IntPtr cur = parentHwnd;
        clientPt = new Win32.POINT(screenX, screenY);
        Win32.ScreenToClient(cur, ref clientPt);
        for (int depth = 0; depth < 10; depth++)
        {
            IntPtr child = Win32.ChildWindowFromPointEx(cur, clientPt, 0x0001 | 0x0002);
            if (child == IntPtr.Zero || child == cur) break;
            cur = child;
            clientPt = new Win32.POINT(screenX, screenY);
            Win32.ScreenToClient(cur, ref clientPt);
        }
        return cur;
    }

    public static async Task<object> LaunchAppAsync(JsonObject b)
    {
        string exe = (b["exe"]?.GetValue<string>() ?? b["app"]?.GetValue<string>() ?? b["path"]?.GetValue<string>() ?? "").Trim();
        if (string.IsNullOrEmpty(exe)) return new { ok = false, error = "Falta 'exe' (ej. 'calc.exe' o 'notepad.exe')." };
        string args = b["args"]?.GetValue<string>() ?? "";
        string waitTitle = (b["wait_title"]?.GetValue<string>() ?? b["window_title"]?.GetValue<string>() ?? "").Trim();
        int timeoutMs = Math.Clamp(b["timeout_ms"]?.GetValue<int>() ?? 7000, 200, 30000);
        bool background = b["background"]?.GetValue<bool>() ?? true;

        var sw = Stopwatch.StartNew();
        IntPtr fgBefore = Win32.GetForegroundWindow();
        var beforeHwnds = new HashSet<long>();
        foreach (var w in UiaIndexerCache.ListWindows("")) beforeHwnds.Add((long)w["hwnd"]);

        try
        {
            var psi = new ProcessStartInfo { FileName = exe, Arguments = args, UseShellExecute = true };
            var proc = Process.Start(psi);
            int pid = proc?.Id ?? 0;

            long foundHwnd = 0;
            string foundTitle = "";
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (EscKillSwitch.IsEscapePressed()) return new { ok = false, aborted_by_user_esc = true };
                var wins = !string.IsNullOrEmpty(waitTitle) ? UiaIndexerCache.ListWindows(waitTitle) : UiaIndexerCache.ListWindows("");
                foreach (var w in wins)
                {
                    long hw = (long)w["hwnd"];
                    int wPid = Convert.ToInt32(w["pid"]);
                    string wProc = (string)w["process"];
                    if (!string.IsNullOrEmpty(waitTitle))
                    {
                        foundHwnd = hw;
                        foundTitle = (string)w["title"];
                        break;
                    }
                    if ((pid > 0 && wPid == pid) || (!beforeHwnds.Contains(hw) && (wProc.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase) || wProc.Contains("Calculator", StringComparison.OrdinalIgnoreCase))))
                    {
                        foundHwnd = hw;
                        foundTitle = (string)w["title"];
                        break;
                    }
                }
                if (foundHwnd != 0) break;
                await Task.Delay(50).ConfigureAwait(false);
            }

            if (background && fgBefore != IntPtr.Zero && Win32.GetForegroundWindow() != fgBefore)
                Win32.SetForegroundWindow(fgBefore);

            return new { ok = foundHwnd != 0 || pid > 0, exe, pid, hwnd = foundHwnd, title = foundTitle, waited_ms = sw.ElapsedMilliseconds };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public static object AttachWindow(JsonObject b)
    {
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (hwnd == IntPtr.Zero || !Win32.GetWindowRect(hwnd, out var r))
            return new { ok = false, error_code = "WINDOW_NOT_FOUND", error = "No se encontró ventana objetivo para attach." };
        if (Win32.IsTargetWindowElevated(hwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "La ventana objetivo corre con privilegios elevados (UIPI)." };

        var (winTitle, items, _) = UiaIndexerCache.GetIndexedItems(hwnd, 90, forceRefresh: true);
        return new { ok = true, hwnd = (long)hwnd, title = winTitle, rect = new { x = r.left, y = r.top, width = r.Width, height = r.Height }, control_count = items.Count };
    }

    public static object CloseWindow(JsonObject b)
    {
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        bool force = b["force"]?.GetValue<bool>() ?? false;
        if (hwnd == IntPtr.Zero) return new { ok = false, error = "Ventana objetivo no encontrada para cerrar." };
        if (Win32.IsTargetWindowElevated(hwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "No se puede cerrar una ventana elevada desde un proceso estándar (UIPI)." };

        UiaIndexerCache.Invalidate((long)hwnd, removeSnapshot: true);
        Win32.GetWindowThreadProcessId(hwnd, out uint pid);
        if (force && pid > 0)
        {
            try { Process.GetProcessById((int)pid).Kill(true); return new { ok = true, hwnd = (long)hwnd, pid, method = "process_kill" }; }
            catch (Exception ex) { return new { ok = false, error = ex.Message }; }
        }
        bool posted = Win32.PostMessage(hwnd, Win32.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        return new { ok = posted, hwnd = (long)hwnd, pid, method = "wm_close" };
    }

    private static bool TryUiaInvokeAt(IntPtr hwnd, int x, int y)
    {
        try
        {
            var el = UiaIndexerCache.FindUiaElementInWindowAt(hwnd, x, y);
            if (el == null) return false;
            if (el.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv) { inv.Invoke(); return true; }
            if (el.TryGetCurrentPattern(SWA.TogglePattern.Pattern, out object togObj) && togObj is SWA.TogglePattern tog) { tog.Toggle(); return true; }
            if (el.TryGetCurrentPattern(SWA.SelectionItemPattern.Pattern, out object selObj) && selObj is SWA.SelectionItemPattern sel) { sel.Select(); return true; }
        }
        catch { }
        return false;
    }

    public static object ClickBackground(JsonObject b)
    {
        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();

        string button = (b["button"]?.GetValue<string>() ?? "left").ToLowerInvariant();
        int clicks = Math.Clamp(b["clicks"]?.GetValue<int>() ?? 1, 1, 3);
        bool allowForeground = b["foreground"]?.GetValue<bool>() ?? false;
        string backend = (b["backend"]?.GetValue<string>() ?? "auto").ToLowerInvariant();

        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        if (b["x"] == null || b["y"] == null)
            return new { ok = false, error = "Faltan coordenadas 'x' e 'y' (o usa 'target'/'query'/'ref')." };

        int screenX = b["x"].GetValue<int>();
        int screenY = b["y"].GetValue<int>();
        if (b["relative"]?.GetValue<bool>() == true && rootHwnd != IntPtr.Zero && Win32.GetWindowRect(rootHwnd, out var wr))
        {
            screenX += wr.left;
            screenY += wr.top;
        }

        string backendUsed = "none";
        if (allowForeground)
        {
            Win32.SetCursorPos(screenX, screenY);
            uint down = button == "right" ? Win32.MOUSEEVENTF_RIGHTDOWN : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEDOWN : Win32.MOUSEEVENTF_LEFTDOWN;
            uint up = button == "right" ? Win32.MOUSEEVENTF_RIGHTUP : button == "middle" ? Win32.MOUSEEVENTF_MIDDLEUP : Win32.MOUSEEVENTF_LEFTUP;
            int sz = Marshal.SizeOf<Win32.INPUT>();
            for (int i = 0; i < clicks; i++)
            {
                var d = new Win32.INPUT { type = Win32.INPUT_MOUSE }; d.u.mi.dwFlags = down;
                var u = new Win32.INPUT { type = Win32.INPUT_MOUSE }; u.u.mi.dwFlags = up;
                Win32.SendInput(1, new[] { d }, sz); Thread.Sleep(14); Win32.SendInput(1, new[] { u }, sz);
            }
            backendUsed = "foreground_sendinput";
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
                        Thread.Sleep(12);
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
            backend_used = backendUsed,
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
        bool allowForeground = b["foreground"]?.GetValue<bool>() ?? false;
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
            try
            {
                SWA.AutomationElement el = (b["x"] != null && b["y"] != null && rootHwnd != IntPtr.Zero)
                    ? UiaIndexerCache.FindUiaElementInWindowAt(rootHwnd, b["x"].GetValue<int>(), b["y"].GetValue<int>())
                    : (rootHwnd != IntPtr.Zero ? SWA.AutomationElement.FromHandle(rootHwnd) : null);

                if (el != null && el.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp && !vp.Current.IsReadOnly)
                {
                    vp.SetValue(text);
                    uiaDone = true;
                    backendUsed = "background_uia_value";
                }
            }
            catch { }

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

    public static object HotkeyBackground(JsonObject b)
    {
        var rawKeys = new List<string>();
        if (b["keys"] is JsonArray arr) { foreach (var n in arr) if (n != null) rawKeys.Add(n.GetValue<string>()); }
        else if (b["keys"] != null) { foreach (var part in b["keys"].GetValue<string>().Split('+', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)) rawKeys.Add(part); }
        if (rawKeys.Count == 0) return new { ok = false, error = "Falta 'keys'." };

        var vks = new List<ushort>();
        foreach (var k in rawKeys) { var vk = ResolveVk(k); if (vk == null) return new { ok = false, error = $"Tecla no reconocida: {k}" }; vks.Add(vk.Value); }

        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();
        bool allowForeground = b["foreground"]?.GetValue<bool>() ?? false;
        IntPtr targetHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(targetHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        string backendUsed;
        if (allowForeground)
        {
            if (targetHwnd != IntPtr.Zero) { Win32.SetForegroundWindow(targetHwnd); Thread.Sleep(20); }
            int sz = Marshal.SizeOf<Win32.INPUT>();
            foreach (ushort v in vks) { var d = new Win32.INPUT { type = Win32.INPUT_KEYBOARD }; d.u.ki.wVk = v; Win32.SendInput(1, new[] { d }, sz); Thread.Sleep(8); }
            for (int i = vks.Count - 1; i >= 0; i--) { var u = new Win32.INPUT { type = Win32.INPUT_KEYBOARD }; u.u.ki.wVk = vks[i]; u.u.ki.dwFlags = Win32.KEYEVENTF_KEYUP; Win32.SendInput(1, new[] { u }, sz); Thread.Sleep(8); }
            backendUsed = "foreground_sendinput";
        }
        else
        {
            foreach (ushort v in vks) Win32.PostMessage(targetHwnd, Win32.WM_KEYDOWN, (IntPtr)v, IntPtr.Zero);
            Thread.Sleep(14);
            for (int i = vks.Count - 1; i >= 0; i--) Win32.PostMessage(targetHwnd, Win32.WM_KEYUP, (IntPtr)vks[i], IntPtr.Zero);
            backendUsed = "background_win32_wm_key";
        }

        UiaIndexerCache.Invalidate((long)targetHwnd);
        Win32.GetCursorPos(out var physAfter);
        IntPtr fgAfter = Win32.GetForegroundWindow();
        return new
        {
            ok = true,
            keys = rawKeys,
            hwnd = (long)targetHwnd,
            backend_used = backendUsed,
            physical_cursor_moved = physBefore.X != physAfter.X || physBefore.Y != physAfter.Y,
            foreground_window_changed = fgBefore != fgAfter
        };
    }

    public static object ScrollBackground(JsonObject b)
    {
        int delta = b["delta"]?.GetValue<int>() ?? -360;
        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();
        IntPtr rootHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(rootHwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        int sx = b["x"]?.GetValue<int>() ?? 0, sy = b["y"]?.GetValue<int>() ?? 0;
        if ((b["x"] == null || b["y"] == null) && rootHwnd != IntPtr.Zero && Win32.GetWindowRect(rootHwnd, out var wr))
        {
            sx = wr.left + wr.Width / 2;
            sy = wr.top + wr.Height / 2;
        }
        IntPtr targetHwnd = rootHwnd != IntPtr.Zero ? ResolveDeepChild(rootHwnd, sx, sy, out _) : IntPtr.Zero;
        if (targetHwnd != IntPtr.Zero)
        {
            IntPtr wParam = (IntPtr)((delta << 16) & 0xFFFF0000);
            IntPtr lParam = (IntPtr)(((sy & 0xFFFF) << 16) | (sx & 0xFFFF));
            Win32.PostMessage(targetHwnd, Win32.WM_MOUSEWHEEL, wParam, lParam);
        }

        Win32.GetCursorPos(out var physAfter);
        IntPtr fgAfter = Win32.GetForegroundWindow();
        return new
        {
            ok = targetHwnd != IntPtr.Zero,
            delta,
            hwnd = (long)targetHwnd,
            backend_used = "background_wm_mousewheel",
            physical_cursor_moved = physBefore.X != physAfter.X || physBefore.Y != physAfter.Y,
            foreground_window_changed = fgBefore != fgAfter
        };
    }

    public static object FindTopCandidates(JsonObject b)
    {
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        string query = b["query"]?.GetValue<string>() ?? b["target"]?.GetValue<string>() ?? b["name"]?.GetValue<string>() ?? "";
        string typeFilter = b["control_type"]?.GetValue<string>() ?? "";
        int topN = Math.Clamp(b["limit"]?.GetValue<int>() ?? 3, 1, 15);
        var list = UiaIndexerCache.FindCandidates(hwnd, query, typeFilter, topN, forceRefresh: true);
        var candidates = new List<object>();
        foreach (var it in list)
        {
            candidates.Add(new
            {
                @ref = "@" + it.RefId,
                type = it.Type,
                name = it.Name,
                id = it.Id,
                value = it.Value,
                bbox = new { x = it.X, y = it.Y, width = it.Width, height = it.Height },
                center = new { x = it.CenterX, y = it.CenterY }
            });
        }
        return new { ok = candidates.Count > 0, hwnd = (long)hwnd, query, count = candidates.Count, candidates };
    }

    public static object ActOnRef(JsonObject b, out Rectangle? targetBox)
    {
        targetBox = null;
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        long hwndKey = (long)hwnd;
        string rawRef = b["ref"]?.ToString()?.Trim().TrimStart('@') ?? "";
        if (!int.TryParse(rawRef, out int refId)) return new { ok = false, error = "Falta 'ref' numérico (ej. '@0' o 0)." };
        string act = (b["act"]?.GetValue<string>() ?? b["do"]?.GetValue<string>() ?? "click").ToLowerInvariant();

        var item = UiaIndexerCache.GetRef(hwndKey, refId);
        if (item == null) return new { ok = false, error = $"Ref @{refId} no encontrada en snapshot de hwnd {hwndKey}. Ejecuta pulse_see(what='snapshot') primero." };
        targetBox = new Rectangle(item.X, item.Y, item.Width, item.Height);

        try
        {
            if (act == "type" || act == "fill")
            {
                string text = b["text"]?.GetValue<string>() ?? "";
                if (item.Element != null && item.Element.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp && !vp.Current.IsReadOnly)
                {
                    vp.SetValue(text);
                    UiaIndexerCache.Invalidate(hwndKey);
                    return new { ok = true, @ref = "@" + refId, act, backend_used = "ref_uia_value_direct" };
                }
                return TypeBackground(new JsonObject { ["hwnd"] = hwndKey, ["x"] = item.CenterX, ["y"] = item.CenterY, ["text"] = text }, clearFirst: act == "fill");
            }
            if (act == "click")
            {
                if (item.Element != null && item.Element.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv)
                {
                    inv.Invoke();
                    UiaIndexerCache.Invalidate(hwndKey);
                    return new { ok = true, @ref = "@" + refId, act, backend_used = "ref_uia_invoke_direct" };
                }
                return ClickBackground(new JsonObject { ["hwnd"] = hwndKey, ["x"] = item.CenterX, ["y"] = item.CenterY });
            }
        }
        catch { }
        return ClickBackground(new JsonObject { ["hwnd"] = hwndKey, ["x"] = item.CenterX, ["y"] = item.CenterY, ["button"] = act == "right_click" ? "right" : "left", ["clicks"] = act == "double_click" ? 2 : 1 });
    }

    public static object FindAndActBackground(JsonObject b, out Rectangle? targetBox)
    {
        targetBox = null;
        string act = (b["act"]?.GetValue<string>() ?? b["do"]?.GetValue<string>() ?? "click").ToLowerInvariant();
        string query = b["query"]?.GetValue<string>() ?? b["target"]?.GetValue<string>() ?? b["name"]?.GetValue<string>() ?? "";
        string typeFilter = b["control_type"]?.GetValue<string>() ?? "";
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(hwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        var candidates = UiaIndexerCache.FindCandidates(hwnd, query, typeFilter, 1, forceRefresh: true);
        if (candidates.Count == 0)
            return new { ok = false, error_code = "ELEMENT_NOT_FOUND", error = $"No se encontró elemento UI para '{query}' en hwnd {(long)hwnd}." };

        var elItem = candidates[0];
        targetBox = new Rectangle(elItem.X, elItem.Y, elItem.Width, elItem.Height);

        try
        {
            Win32.GetCursorPos(out var pb);
            IntPtr fb = Win32.GetForegroundWindow();
            if ((act == "type" || act == "fill") && elItem.Element != null &&
                elItem.Element.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp && !vp.Current.IsReadOnly)
            {
                vp.SetValue(b["text"]?.GetValue<string>() ?? "");
                UiaIndexerCache.Invalidate((long)hwnd, removeSnapshot: true);
                Win32.GetCursorPos(out var pa);
                return new { ok = true, act, hwnd = (long)hwnd, matched = elItem.Name, backend_used = "background_uia_value_direct", physical_cursor_moved = pb.X != pa.X || pb.Y != pa.Y, foreground_window_changed = fb != Win32.GetForegroundWindow() };
            }
            if (act == "click" && elItem.Element != null &&
                elItem.Element.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv)
            {
                inv.Invoke();
                UiaIndexerCache.Invalidate((long)hwnd, removeSnapshot: true);
                Win32.GetCursorPos(out var pa);
                return new { ok = true, act, hwnd = (long)hwnd, matched = elItem.Name, backend_used = "background_uia_invoke_direct", physical_cursor_moved = pb.X != pa.X || pb.Y != pa.Y, foreground_window_changed = fb != Win32.GetForegroundWindow() };
            }
        }
        catch { }

        var payload = new JsonObject
        {
            ["hwnd"] = (long)hwnd,
            ["x"] = elItem.CenterX,
            ["y"] = elItem.CenterY,
            ["relative"] = false,
            ["text"] = b["text"]?.DeepClone(),
            ["foreground"] = b["foreground"]?.DeepClone()
        };

        return act switch
        {
            "double_click" => ClickBackground(new JsonObject { ["hwnd"] = (long)hwnd, ["x"] = elItem.CenterX, ["y"] = elItem.CenterY, ["clicks"] = 2 }),
            "right_click" => ClickBackground(new JsonObject { ["hwnd"] = (long)hwnd, ["x"] = elItem.CenterX, ["y"] = elItem.CenterY, ["button"] = "right" }),
            "fill" => TypeBackground(payload, clearFirst: true),
            "type" => TypeBackground(payload, clearFirst: false),
            "scroll" => ScrollBackground(payload),
            _ => ClickBackground(payload)
        };
    }

    public static async Task<object> WaitForConditionAsync(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        int timeoutMs = Math.Clamp(b["timeout_ms"]?.GetValue<int>() ?? 5000, 100, 30000);
        int pollMs = Math.Clamp(b["poll_ms"]?.GetValue<int>() ?? 60, 25, 500);
        string query = (b["query"]?.GetValue<string>() ?? b["target"]?.GetValue<string>() ?? b["name"]?.GetValue<string>() ?? "").Trim();
        string textContains = (b["text_contains"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        bool gone = b["gone"]?.GetValue<bool>() ?? false;
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);

        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            if (EscKillSwitch.IsEscapePressed())
                return new { ok = false, aborted_by_user_esc = true, waited_ms = sw.ElapsedMilliseconds };

            if (!string.IsNullOrEmpty(textContains))
            {
                dynamic rd = UiaIndexerCache.ReadWindowText(b);
                string txt = ((string)rd.text).ToLowerInvariant();
                bool has = txt.Contains(textContains);
                if ((!gone && has) || (gone && !has))
                    return new { ok = true, matched = true, waited_ms = sw.ElapsedMilliseconds, text_contains = textContains, gone };
            }
            else if (!string.IsNullOrEmpty(query))
            {
                var els = UiaIndexerCache.FindCandidates(hwnd, query, "", 1, forceRefresh: true);
                bool found = els.Count > 0;
                if ((!gone && found) || (gone && !found))
                    return new { ok = true, matched = true, waited_ms = sw.ElapsedMilliseconds, query, gone };
            }
            await Task.Delay(pollMs).ConfigureAwait(false);
        }
        return new { ok = false, matched = false, timeout = true, error_code = "WAIT_TIMEOUT", error = $"Timeout esperando condición tras {timeoutMs}ms.", waited_ms = sw.ElapsedMilliseconds };
    }

    private static bool IsResultOk(object res)
    {
        if (res == null) return false;
        var prop = res.GetType().GetProperty("ok");
        if (prop != null && prop.GetValue(res) is bool bVal) return bVal;
        return true;
    }

    private static string HumanStepLabel(string op, JsonObject s)
    {
        string custom = s["label"]?.GetValue<string>();
        if (!string.IsNullOrWhiteSpace(custom)) return custom.Trim();
        string tgt = s["target"]?.GetValue<string>() ?? s["query"]?.GetValue<string>() ?? s["ref"]?.ToString() ?? "";
        return op switch
        {
            "launch" => $"Abriendo {s["exe"]?.GetValue<string>() ?? "app"}",
            "attach" => $"Conectando {s["window_title"]?.GetValue<string>() ?? "ventana"}",
            "wait_until" or "wait" => string.IsNullOrEmpty(tgt) ? "Esperando..." : $"Esperando '{tgt}'",
            "click" => string.IsNullOrEmpty(tgt) ? "Clic" : $"Clic en '{tgt}'",
            "double_click" => string.IsNullOrEmpty(tgt) ? "Doble clic" : $"Doble clic en '{tgt}'",
            "right_click" => string.IsNullOrEmpty(tgt) ? "Clic derecho" : $"Clic derecho '{tgt}'",
            "fill" or "type" => string.IsNullOrEmpty(tgt) ? "Escribiendo texto" : $"Escribiendo en '{tgt}'",
            "hotkey" => $"Atajo {s["keys"]}",
            "scroll" => "Desplazando",
            "read" => "Leyendo contenido",
            "assert" => $"Verificando '{s["text_contains"]?.GetValue<string>() ?? ""}'",
            "close" => "Cerrando ventana",
            _ => op
        };
    }

    public static async Task<object> ExecutePipelineAsync(JsonObject b)
    {
        var totalSw = Stopwatch.StartNew();
        if (b["steps"] is not JsonArray steps || steps.Count == 0)
            return new { ok = false, error = "Falta array 'steps'." };

        string hudEnv = (Environment.GetEnvironmentVariable("ZALVRYX_PULSE_HUD") ?? "").Trim().ToLowerInvariant();
        bool useHud = b["hud"] != null ? b["hud"].GetValue<bool>() : (hudEnv != "off");
        int? hudHoldMs = b["hud_hold_ms"]?.GetValue<int>();
        string taskLabel = (b["task_label"]?.GetValue<string>() ?? "").Trim();
        if (string.IsNullOrEmpty(taskLabel)) taskLabel = "Pulse X";

        bool screenshotOnFail = b["screenshot_on_fail"]?.GetValue<bool>() ?? false;
        long activeHwnd = b["hwnd"]?.GetValue<long>() ?? 0;
        string activeTitle = b["window_title"]?.GetValue<string>() ?? "";

        var perStepMs = new List<long>();
        var results = new List<object>();
        var reads = new Dictionary<string, string>();
        var hudSteps = new List<HudStepEntry>();
        object failedStep = null;
        bool abortedByEsc = false;

        bool isRemote = (b["is_remote"]?.GetValue<bool>() ?? false)
            || string.Equals(b["source"]?.GetValue<string>(), "remote", StringComparison.OrdinalIgnoreCase);

        if (useHud) Hud.BeginTask(taskLabel, isRemote);

        try
        {
            for (int i = 0; i < steps.Count; i++)
            {
                if (EscKillSwitch.IsEscapePressed())
                {
                    abortedByEsc = true;
                    break;
                }

                var stepSw = Stopwatch.StartNew();
                var s = steps[i]?.AsObject()?.DeepClone()?.AsObject() ?? new JsonObject();
                if (activeHwnd != 0 && s["hwnd"] == null) s["hwnd"] = activeHwnd;
                if (!string.IsNullOrEmpty(activeTitle) && s["window_title"] == null) s["window_title"] = activeTitle;

                string op = (s["op"]?.GetValue<string>() ?? s["verb"]?.GetValue<string>() ?? s["action"]?.GetValue<string>() ?? s["act"]?.GetValue<string>() ?? "").ToLowerInvariant();
                string stepLabel = HumanStepLabel(op, s);
                HudStepEntry activeHudEntry = null;
                if (useHud)
                {
                    activeHudEntry = new HudStepEntry { Label = stepLabel, State = "active", ElapsedMs = 0 };
                    hudSteps.Add(activeHudEntry);
                    Hud.UpdateSteps(hudSteps);
                }

                object r;
                Rectangle? stepBox = null;

                if (op == "launch")
                {
                    r = await LaunchAppAsync(s).ConfigureAwait(false);
                    var hwProp = r.GetType().GetProperty("hwnd");
                    if (hwProp?.GetValue(r) is long lhw && lhw != 0) activeHwnd = lhw;
                    var ttProp = r.GetType().GetProperty("title");
                    if (ttProp?.GetValue(r) is string ts && !string.IsNullOrEmpty(ts)) activeTitle = ts;
                }
                else if (op == "attach")
                {
                    r = AttachWindow(s);
                    var hwProp = r.GetType().GetProperty("hwnd");
                    if (hwProp?.GetValue(r) is long lhw && lhw != 0) activeHwnd = lhw;
                }
                else if (op == "find")
                {
                    r = FindTopCandidates(s);
                }
                else if (op == "read")
                {
                    dynamic rd = UiaIndexerCache.ReadWindowText(s);
                    string key = s["save_as"]?.GetValue<string>() ?? $"step_{i + 1}";
                    reads[key] = (string)rd.text;
                    r = rd;
                }
                else if (op == "assert")
                {
                    string expected = (s["text_contains"]?.GetValue<string>() ?? s["contains"]?.GetValue<string>() ?? "").Trim();
                    dynamic rd = UiaIndexerCache.ReadWindowText(s);
                    string txt = (string)rd.text;
                    bool matched = !string.IsNullOrEmpty(expected) && txt.Contains(expected, StringComparison.OrdinalIgnoreCase);
                    r = matched
                        ? new { ok = true, asserted = expected }
                        : new { ok = false, error_code = "ASSERT_FAILED", error = $"Assert falló: no se encontró '{expected}'." };
                }
                else if (op == "wait_until" || op == "wait" || op == "sleep")
                {
                    if (s["ms"] != null && s["query"] == null && s["text_contains"] == null)
                    {
                        int ms = Math.Clamp(s["ms"].GetValue<int>(), 10, 10000);
                        await Task.Delay(ms).ConfigureAwait(false);
                        r = new { ok = true, waited_ms = ms };
                    }
                    else
                    {
                        r = await WaitForConditionAsync(s).ConfigureAwait(false);
                    }
                }
                else if (op == "paste_prompt")
                {
                    r = PastePrompt(s);
                }
                else if (op == "hotkey" || op == "keyboard_hotkey")
                {
                    r = HotkeyBackground(s);
                }
                else if (op == "scroll" || op == "mouse_scroll")
                {
                    r = ScrollBackground(s);
                }
                else if (op == "click_text")
                {
                    string q = (s["text"]?.GetValue<string>() ?? s["query"]?.GetValue<string>() ?? s["target"]?.GetValue<string>() ?? "").Trim();
                    IntPtr targetHwnd = UiaIndexerCache.ResolveTargetHwnd(s);
                    var box = await WindowsOcrEngine.FindTextBoxAsync(targetHwnd, q).ConfigureAwait(false);
                    if (box == null)
                    {
                        r = new { ok = false, error_code = "OCR_TEXT_NOT_FOUND", error = $"OCR no encontró texto '{q}'." };
                    }
                    else
                    {
                        stepBox = new Rectangle(box.X, box.Y, box.Width, box.Height);
                        var clickObj = new JsonObject
                        {
                            ["hwnd"] = (long)targetHwnd,
                            ["x"] = box.CenterX,
                            ["y"] = box.CenterY,
                            ["button"] = s["button"]?.DeepClone(),
                            ["clicks"] = s["clicks"]?.DeepClone()
                        };
                        r = ClickBackground(clickObj);
                    }
                }
                else if (op == "close")
                {
                    r = CloseWindow(s);
                }
                else if (s["ref"] != null)
                {
                    s["act"] = op;
                    r = ActOnRef(s, out stepBox);
                }
                else if (s["target"] != null || s["query"] != null || s["name"] != null)
                {
                    s["act"] = op;
                    r = FindAndActBackground(s, out stepBox);
                }
                else if (op == "fill")
                {
                    r = TypeBackground(s, clearFirst: true);
                }
                else if (op == "type" || op == "keyboard_type")
                {
                    r = TypeBackground(s, clearFirst: false);
                }
                else if (op == "click" || op == "double_click" || op == "right_click")
                {
                    if (op == "double_click") s["clicks"] = 2;
                    if (op == "right_click") s["button"] = "right";
                    r = ClickBackground(s);
                }
                else
                {
                    r = new { ok = false, error_code = "UNKNOWN_OP", error = $"Verbo desconocido en ráfaga: '{op}'." };
                }

                perStepMs.Add(stepSw.ElapsedMilliseconds);
                object bboxObj = stepBox.HasValue
                    ? new { x = stepBox.Value.X, y = stepBox.Value.Y, width = stepBox.Value.Width, height = stepBox.Value.Height }
                    : null;
                results.Add(new { step = i + 1, op, label = stepLabel, elapsed_ms = stepSw.ElapsedMilliseconds, bbox = bboxObj, result = r });

                bool stepOk = IsResultOk(r);
                if (useHud && activeHudEntry != null)
                {
                    activeHudEntry.State = stepOk ? "done" : "error";
                    activeHudEntry.ElapsedMs = stepSw.ElapsedMilliseconds;
                    Hud.UpdateSteps(hudSteps);
                }

                if (!stepOk)
                {
                    var errProp = r.GetType().GetProperty("error");
                    var codeProp = r.GetType().GetProperty("error_code");
                    failedStep = new
                    {
                        index = i + 1,
                        op,
                        label = stepLabel,
                        error_code = codeProp?.GetValue(r)?.ToString() ?? "STEP_FAILED",
                        error = errProp?.GetValue(r)?.ToString() ?? "Paso fallido en ráfaga."
                    };
                    break; // Short-circuit!
                }
            }
        }
        finally
        {
            if (useHud) Hud.FinishTask(failedStep == null && !abortedByEsc, abortedByEsc, hudHoldMs);
        }

        object snapDiff = null;
        if (activeHwnd != 0 && failedStep == null && !abortedByEsc)
        {
            if (Win32.IsWindowVisible(new IntPtr(activeHwnd)))
                snapDiff = UiaIndexerCache.BuildSnapshotWithDiff(new JsonObject { ["hwnd"] = activeHwnd, ["compact"] = true }, forceRefresh: true);
        }

        object failCap = null;
        if ((failedStep != null || abortedByEsc) && screenshotOnFail)
        {
            failCap = activeHwnd != 0
                ? ScreenCaptureEngine.Capture(new JsonObject { ["hwnd"] = activeHwnd })
                : ScreenCaptureEngine.Capture(new JsonObject());
        }

        object postCap = b["capture_at_end"]?.GetValue<bool>() == true && activeHwnd != 0 && Win32.IsWindowVisible(new IntPtr(activeHwnd))
            ? ScreenCaptureEngine.Capture(new JsonObject { ["hwnd"] = activeHwnd })
            : null;

        bool allOk = failedStep == null && !abortedByEsc;
        string liveSummary = abortedByEsc
            ? $"Cancelé '{taskLabel}' porque presionaste Escape."
            : allOk
            ? $"Completé '{taskLabel}' en {results.Count} pasos ({totalSw.ElapsedMilliseconds} ms)."
            : $"La tarea '{taskLabel}' se detuvo en el paso {results.Count}.";

        object winRectObj = null;
        if (activeHwnd != 0 && Win32.GetWindowRect(new IntPtr(activeHwnd), out var finalWr) && finalWr.Width > 0 && finalWr.Height > 0)
        {
            winRectObj = new { x = finalWr.left, y = finalWr.top, width = finalWr.Width, height = finalWr.Height };
        }

        return new
        {
            ok = allOk,
            aborted_by_esc = abortedByEsc,
            steps_executed = results.Count,
            failed_step = failedStep,
            live_summary = liveSummary,
            hud_active = useHud,
            wda_exclude_from_capture = useHud ? Hud.DisplayAffinityApplied : (bool?)null,
            window_rect = winRectObj,
            latencies_ms = new { total = totalSw.ElapsedMilliseconds, per_step = perStepMs },
            snapshot_diff = snapDiff,
            reads,
            screenshot_on_fail = failCap,
            capture_at_end = postCap,
            results
        };
    }

    private static void SendKeyCombo(params ushort[] vks)
    {
        int sz = Marshal.SizeOf<Win32.INPUT>();
        foreach (ushort v in vks)
        {
            var d = new Win32.INPUT { type = Win32.INPUT_KEYBOARD };
            d.u.ki.wVk = v;
            Win32.SendInput(1, new[] { d }, sz);
            Thread.Sleep(8);
        }
        for (int i = vks.Length - 1; i >= 0; i--)
        {
            var u = new Win32.INPUT { type = Win32.INPUT_KEYBOARD };
            u.u.ki.wVk = vks[i];
            u.u.ki.dwFlags = Win32.KEYEVENTF_KEYUP;
            Win32.SendInput(1, new[] { u }, sz);
            Thread.Sleep(8);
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
        string staError = null;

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
                    Win32.ShowWindow(targetHwnd, 9);
                    Win32.SetForegroundWindow(targetHwnd);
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
        staThread.Join(10_000);

        if (!string.IsNullOrEmpty(staError))
            return new { ok = false, error_code = "PASTE_FAILED", error = staError };

        UiaIndexerCache.Invalidate((long)targetHwnd);
        return new
        {
            ok = true,
            hwnd = (long)targetHwnd,
            window_title = winTitle,
            chars_pasted = text.Length,
            submitted = submit,
            clipboard_restored = clipboardRestored,
            elapsed_ms = sw.ElapsedMilliseconds
        };
    }
}
