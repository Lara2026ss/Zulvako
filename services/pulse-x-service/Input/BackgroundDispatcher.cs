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
    private static readonly object InputLock = new();
    private static readonly SkydiveHudWindow Hud = new();

    private static bool HasWindowSelector(JsonObject b) =>
        b["hwnd"] != null || b["window_title"] != null || b["window"] != null;

    private static bool IsModifierVk(ushort vk) => vk == 0x10 || vk == 0x11 || vk == 0x12 || vk == 0x5B;

    private static void MovePhysicalCursor(int screenX, int screenY, bool emitMicroDelta = false)
    {
        Win32.SetCursorPos(screenX, screenY);
        int vx = Win32.GetSystemMetrics(Win32.SM_XVIRTUALSCREEN);
        int vy = Win32.GetSystemMetrics(Win32.SM_YVIRTUALSCREEN);
        int vw = Math.Max(1, Win32.GetSystemMetrics(Win32.SM_CXVIRTUALSCREEN));
        int vh = Math.Max(1, Win32.GetSystemMetrics(Win32.SM_CYVIRTUALSCREEN));
        int normX = Math.Clamp((int)Math.Round(((screenX - vx) * 65535.0) / Math.Max(1, vw - 1)), 0, 65535);
        int normY = Math.Clamp((int)Math.Round(((screenY - vy) * 65535.0) / Math.Max(1, vh - 1)), 0, 65535);
        int sz = Marshal.SizeOf<Win32.INPUT>();
        var mv = new Win32.INPUT { type = Win32.INPUT_MOUSE };
        mv.u.mi.dx = normX;
        mv.u.mi.dy = normY;
        mv.u.mi.dwFlags = Win32.MOUSEEVENTF_MOVE | Win32.MOUSEEVENTF_ABSOLUTE | Win32.MOUSEEVENTF_VIRTUALDESK;
        Win32.SendInput(1, new[] { mv }, sz);

        if (emitMicroDelta)
        {
            var m1 = new Win32.INPUT { type = Win32.INPUT_MOUSE };
            m1.u.mi.dx = 1; m1.u.mi.dy = 0; m1.u.mi.dwFlags = Win32.MOUSEEVENTF_MOVE;
            var m2 = new Win32.INPUT { type = Win32.INPUT_MOUSE };
            m2.u.mi.dx = -1; m2.u.mi.dy = 0; m2.u.mi.dwFlags = Win32.MOUSEEVENTF_MOVE;
            Win32.SendInput(1, new[] { m1 }, sz);
            Thread.Sleep(4);
            Win32.SendInput(1, new[] { m2 }, sz);
        }
    }

    public static object GetCursorState(IntPtr targetHwnd = default, string space = null)
    {
        Win32.GetCursorPos(out var cur);
        IntPtr fg = Win32.GetForegroundWindow();
        IntPtr refHwnd = targetHwnd != IntPtr.Zero ? targetHwnd : fg;

        int winRelX = cur.X;
        int winRelY = cur.Y;
        int winW = 1920, winH = 1080;
        bool hasWinRect = false;
        string refTitle = "";
        if (refHwnd != IntPtr.Zero)
        {
            if (Win32.GetWindowRect(refHwnd, out var wr) && wr.Width > 0 && wr.Height > 0)
            {
                winRelX = cur.X - wr.left;
                winRelY = cur.Y - wr.top;
                winW = wr.Width;
                winH = wr.Height;
                hasWinRect = true;
            }
            var tsb = new System.Text.StringBuilder(256);
            if (Win32.GetWindowText(refHwnd, tsb, tsb.Capacity) > 0) refTitle = tsb.ToString();
        }
        int windowNx = Math.Clamp((int)Math.Round(winRelX * 1000.0 / Math.Max(1, winW)), 0, 1000);
        int windowNy = Math.Clamp((int)Math.Round(winRelY * 1000.0 / Math.Max(1, winH)), 0, 1000);

        var clientPt = new Win32.POINT(cur.X, cur.Y);
        if (refHwnd != IntPtr.Zero) Win32.ScreenToClient(refHwnd, ref clientPt);

        float dpiScale = 1.0f;
        int monitorIndex = 0;
        var prim = System.Windows.Forms.Screen.PrimaryScreen;
        int spaceX = prim?.Bounds.Left ?? 0;
        int spaceY = prim?.Bounds.Top ?? 0;
        int spaceW = Math.Max(1, prim?.Bounds.Width ?? 1920);
        int spaceH = Math.Max(1, prim?.Bounds.Height ?? 1080);

        try
        {
            IntPtr hMon = Win32.MonitorFromPoint(cur, Win32.MONITOR_DEFAULTTONEAREST);
            if (hMon != IntPtr.Zero && Win32.GetDpiForMonitor(hMon, Win32.MDT_EFFECTIVE_DPI, out uint dpiX, out _) == 0 && dpiX >= 96)
                dpiScale = dpiX / 96.0f;
            var screens = System.Windows.Forms.Screen.AllScreens;
            for (int i = 0; i < screens.Length; i++)
            {
                if (screens[i].Bounds.Contains(cur.X, cur.Y)) { monitorIndex = i; break; }
            }
        }
        catch { }

        // Unified space contract: default "screen" unless caller explicitly asks for "window" / "working_area"
        // or passes an explicit targetHwnd with no space override.
        string effSpace = string.IsNullOrWhiteSpace(space)
            ? (targetHwnd != IntPtr.Zero ? "window" : "screen")
            : space.Trim().ToLowerInvariant();

        if (effSpace == "window" && hasWinRect && refHwnd != IntPtr.Zero && Win32.GetWindowRect(refHwnd, out var nwr))
        {
            spaceX = nwr.left;
            spaceY = nwr.top;
            spaceW = Math.Max(1, nwr.Width);
            spaceH = Math.Max(1, nwr.Height);
        }
        else if (effSpace == "working_area" && prim != null)
        {
            spaceX = prim.WorkingArea.Left;
            spaceY = prim.WorkingArea.Top;
            spaceW = Math.Max(1, prim.WorkingArea.Width);
            spaceH = Math.Max(1, prim.WorkingArea.Height);
        }
        else
        {
            effSpace = "screen";
        }

        int nx = Math.Clamp((int)Math.Round((cur.X - spaceX) * 1000.0 / spaceW), 0, 1000);
        int ny = Math.Clamp((int)Math.Round((cur.Y - spaceY) * 1000.0 / spaceH), 0, 1000);

        return new
        {
            ok = true,
            x = cur.X,
            y = cur.Y,
            nx,
            ny,
            space = effSpace,
            space_rect = new { x = spaceX, y = spaceY, w = spaceW, h = spaceH },
            window_rel_x = winRelX,
            window_rel_y = winRelY,
            window_nx = windowNx,
            window_ny = windowNy,
            client_rel_x = clientPt.X,
            client_rel_y = clientPt.Y,
            hwnd = (long)refHwnd,
            window_title = refTitle,
            foreground_hwnd = (long)fg,
            target_hwnd = (long)refHwnd,
            monitor_index = monitorIndex,
            dpi_scale = Math.Round(dpiScale, 2),
            virtual_screen = new
            {
                x = Win32.GetSystemMetrics(Win32.SM_XVIRTUALSCREEN),
                y = Win32.GetSystemMetrics(Win32.SM_YVIRTUALSCREEN),
                width = Win32.GetSystemMetrics(Win32.SM_CXVIRTUALSCREEN),
                height = Win32.GetSystemMetrics(Win32.SM_CYVIRTUALSCREEN)
            }
        };
    }

    public static object FocusWindow(JsonObject b)
    {
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (hwnd == IntPtr.Zero)
            return new { ok = false, error_code = "WINDOW_NOT_FOUND", error = "No se encontró ventana objetivo para enfocar." };
        bool ok;
        lock (InputLock)
        {
            ok = Win32.EnsureForegroundWindow(hwnd);
            if (ok) Thread.Sleep(30);
        }
        return new { ok, hwnd = (long)hwnd, foreground_hwnd = (long)Win32.GetForegroundWindow() };
    }
    public static SkydiveHudWindow GetHud() => Hud;
    public static void DisposeHud() => Hud.Dispose();
    public static object SetHudState(JsonObject b)
    {
        string state = b["state"]?.GetValue<string>() ?? "idle";
        string label = b["label"]?.GetValue<string>() ?? "Zalvryx Plus";
        string icon = b["icon"]?.GetValue<string>() ?? "";
        bool isRemote = (b["is_remote"]?.GetValue<bool>() ?? false)
            || string.Equals(b["source"]?.GetValue<string>(), "remote", StringComparison.OrdinalIgnoreCase);
        long hwndVal = b["hwnd"]?.GetValue<long>() ?? 0;
        int ttlMs = b["ttl_ms"]?.GetValue<int>() ?? 15000;
        int agents = b["agents"]?.GetValue<int>() ?? 1;
        bool? pillHidden = b["pill_hidden"] != null ? b["pill_hidden"].GetValue<bool>() : null;
        bool? stayStandby = b["stay_standby"] != null ? b["stay_standby"].GetValue<bool>() : null;
        int? standbyMs = b["standby_ms"] != null ? b["standby_ms"].GetValue<int>() : null;
        return Hud.SetHudState(state, label, isRemote, new IntPtr(hwndVal), ttlMs, icon, agents, pillHidden, stayStandby, standbyMs);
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
                            HoldManager.SendScanKey(v, keyUp: false);
                            pressed.Add(v);
                            Thread.Sleep(IsModifierVk(v) ? modPauseMs : 8);
                        }
                        Thread.Sleep(holdMs);
                    }
                    finally
                    {
                        for (int i = pressed.Count - 1; i >= 0; i--)
                        {
                            HoldManager.SendScanKey(pressed[i], keyUp: true);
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
                foreach (ushort v in vks) Win32.PostMessage(targetHwnd, Win32.WM_KEYDOWN, (IntPtr)v, IntPtr.Zero);
                Thread.Sleep(14);
                for (int i = vks.Count - 1; i >= 0; i--) Win32.PostMessage(targetHwnd, Win32.WM_KEYUP, (IntPtr)vks[i], IntPtr.Zero);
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

    public static async Task<object> FindTargetUnifiedAsync(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        string query = (b["query"]?.GetValue<string>() ?? b["target"]?.GetValue<string>() ?? b["text"]?.GetValue<string>() ?? b["name"]?.GetValue<string>() ?? "").Trim();
        if (string.IsNullOrEmpty(query))
            return new { ok = false, error_code = "INVALID_ARGUMENT", error = "Falta 'query' o 'target'." };

        string typeFilter = b["control_type"]?.GetValue<string>() ?? "";
        IntPtr hwnd = UiaIndexerCache.ResolveTargetHwnd(b);
        if (Win32.IsTargetWindowElevated(hwnd))
            return new { ok = false, error_code = "UIPI_ELEVATED", error = "Ventana objetivo elevada (UIPI_ELEVATED)." };

        // 1. UIA short-TTL cache, then live UIA refresh
        var uia = UiaIndexerCache.FindCandidates(hwnd, query, typeFilter, 1, forceRefresh: false);
        string uiaSource = "uia_cache";
        if (uia.Count == 0)
        {
            uia = UiaIndexerCache.FindCandidates(hwnd, query, typeFilter, 1, forceRefresh: true);
            uiaSource = "uia_live";
        }
        if (uia.Count > 0)
        {
            var c = uia[0];
            return new
            {
                ok = true,
                backend_used = uiaSource,
                hwnd = (long)hwnd,
                query,
                matched = c.Name,
                @ref = "@" + c.RefId,
                bbox = new { x = c.X, y = c.Y, width = c.Width, height = c.Height },
                center = new { x = c.CenterX, y = c.CenterY },
                elapsed_ms = sw.ElapsedMilliseconds
            };
        }

        // 2. Fast in-memory Windows.Media.Ocr
        var ocrBox = await WindowsOcrEngine.FindTextBoxAsync(hwnd, query).ConfigureAwait(false);
        if (ocrBox != null)
        {
            return new
            {
                ok = true,
                backend_used = "windows_media_ocr_inmem",
                hwnd = (long)hwnd,
                query,
                matched = ocrBox.Text,
                bbox = new { x = ocrBox.X, y = ocrBox.Y, width = ocrBox.Width, height = ocrBox.Height },
                center = new { x = ocrBox.CenterX, y = ocrBox.CenterY },
                elapsed_ms = sw.ElapsedMilliseconds
            };
        }

        // 3. Contrast / region fallback for icon buttons (e.g. close 'X')
        var contrastBox = WindowsOcrEngine.FindContrastCloseOrButtonFallback(hwnd, query);
        if (contrastBox != null)
        {
            return new
            {
                ok = true,
                backend_used = "contrast_region_fallback",
                hwnd = (long)hwnd,
                query,
                matched = contrastBox.Text,
                bbox = new { x = contrastBox.X, y = contrastBox.Y, width = contrastBox.Width, height = contrastBox.Height },
                center = new { x = contrastBox.CenterX, y = contrastBox.CenterY },
                elapsed_ms = sw.ElapsedMilliseconds
            };
        }

        return new
        {
            ok = false,
            error_code = "ELEMENT_NOT_FOUND",
            error = $"No se encontró '{query}' vía UIA, OCR ni contraste visual.",
            hwnd = (long)hwnd,
            query,
            elapsed_ms = sw.ElapsedMilliseconds
        };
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

            int sz = Marshal.SizeOf<Win32.INPUT>();
            var batch = new List<Win32.INPUT>(128);
            void Flush()
            {
                if (batch.Count == 0) return;
                Win32.SendInput((uint)batch.Count, batch.ToArray(), sz);
                batch.Clear();
            }

            foreach (char ch in text)
            {
                if (EscKillSwitch.IsEscapePressed()) { Flush(); return new { ok = false, aborted = true, error = "Abortado por Esc." }; }
                if (ch == '\r') continue;
                if (ch == '\n' || ch == '\t')
                {
                    ushort vk = ch == '\n' ? (ushort)0x0D : (ushort)0x09;
                    batch.Add(new Win32.INPUT { type = Win32.INPUT_KEYBOARD, u = new Win32.INPUT_UNION { ki = new Win32.KEYBDINPUT { wVk = vk } } });
                    batch.Add(new Win32.INPUT { type = Win32.INPUT_KEYBOARD, u = new Win32.INPUT_UNION { ki = new Win32.KEYBDINPUT { wVk = vk, dwFlags = Win32.KEYEVENTF_KEYUP } } });
                }
                else
                {
                    batch.Add(new Win32.INPUT { type = Win32.INPUT_KEYBOARD, u = new Win32.INPUT_UNION { ki = new Win32.KEYBDINPUT { wScan = ch, dwFlags = Win32.KEYEVENTF_UNICODE } } });
                    batch.Add(new Win32.INPUT { type = Win32.INPUT_KEYBOARD, u = new Win32.INPUT_UNION { ki = new Win32.KEYBDINPUT { wScan = ch, dwFlags = Win32.KEYEVENTF_UNICODE | Win32.KEYEVENTF_KEYUP } } });
                }
                if (batch.Count >= 120) Flush();
            }
            Flush();

            if (b["submit"]?.GetValue<bool>() == true)
            {
                Thread.Sleep(20);
                SendKeyCombo(0x0D);
            }

            return new { ok = true, chars = text.Length, hwnd = (long)targetHwnd, backend_used = "instant_sendinput_unicode_batch" };
        }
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
        return ClickBackground(new JsonObject
        {
            ["hwnd"] = hwndKey,
            ["x"] = item.CenterX,
            ["y"] = item.CenterY,
            ["button"] = act == "right_click" ? "right" : act == "middle_click" ? "middle" : "left",
            ["clicks"] = act == "double_click" ? 2 : 1,
            ["physical"] = b["physical"]?.DeepClone(),
            ["foreground"] = b["foreground"]?.DeepClone(),
            ["focus"] = b["focus"]?.DeepClone(),
            ["hold_ms"] = b["hold_ms"]?.DeepClone(),
            ["settle_ms"] = b["settle_ms"]?.DeepClone()
        });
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
            ["foreground"] = b["foreground"]?.DeepClone(),
            ["physical"] = b["physical"]?.DeepClone(),
            ["focus"] = b["focus"]?.DeepClone(),
            ["hold_ms"] = b["hold_ms"]?.DeepClone(),
            ["settle_ms"] = b["settle_ms"]?.DeepClone()
        };

        return act switch
        {
            "double_click" => ClickBackground(new JsonObject { ["hwnd"] = (long)hwnd, ["x"] = elItem.CenterX, ["y"] = elItem.CenterY, ["clicks"] = 2, ["foreground"] = b["foreground"]?.DeepClone(), ["physical"] = b["physical"]?.DeepClone(), ["focus"] = b["focus"]?.DeepClone() }),
            "right_click" => ClickBackground(new JsonObject { ["hwnd"] = (long)hwnd, ["x"] = elItem.CenterX, ["y"] = elItem.CenterY, ["button"] = "right", ["foreground"] = b["foreground"]?.DeepClone(), ["physical"] = b["physical"]?.DeepClone(), ["focus"] = b["focus"]?.DeepClone() }),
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
                else if (op == "focus")
                {
                    r = FocusWindow(s);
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
                else if (op == "hotkey" || op == "keyboard_hotkey" || op == "send_keys")
                {
                    r = HotkeyBackground(s);
                }
                else if (op == "type_instant")
                {
                    r = TypeInstant(s);
                }
                else if (op == "mouse_move")
                {
                    r = MouseMove(s);
                }
                else if (op == "mouse_move_relative" || op == "camera_rotate")
                {
                    r = MouseMoveRelative(s);
                }
                else if (op == "mouse_hold")
                {
                    r = await MouseHoldAsync(s).ConfigureAwait(false);
                }
                else if (op == "key_hold")
                {
                    r = await KeyHoldAsync(s).ConfigureAwait(false);
                }
                else if (op == "hold_cancel")
                {
                    r = HoldManager.CancelHold(s["hold_id"]?.GetValue<string>());
                }
                else if (op == "find_target")
                {
                    r = await FindTargetUnifiedAsync(s).ConfigureAwait(false);
                }
                else if (op == "mouse_down")
                {
                    r = MouseButtonAction(s, isDown: true);
                }
                else if (op == "mouse_up")
                {
                    r = MouseButtonAction(s, isDown: false);
                }
                else if (op == "mouse_drag")
                {
                    r = MouseDrag(s);
                }
                else if (op == "scroll" || op == "mouse_scroll" || op == "mouse_wheel")
                {
                    r = ScrollBackground(s);
                }
                else if (op == "click_text")
                {
                    string q = (s["text"]?.GetValue<string>() ?? s["query"]?.GetValue<string>() ?? s["target"]?.GetValue<string>() ?? "").Trim();
                    IntPtr targetHwnd = UiaIndexerCache.ResolveTargetHwnd(s);
                    var box = await WindowsOcrEngine.FindTextBoxAsync(targetHwnd, q).ConfigureAwait(false)
                        ?? WindowsOcrEngine.FindContrastCloseOrButtonFallback(targetHwnd, q);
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
                            ["clicks"] = s["clicks"]?.DeepClone(),
                            ["mode"] = s["mode"]?.DeepClone(),
                            ["raw_input"] = s["raw_input"]?.DeepClone(),
                            ["physical"] = s["physical"]?.DeepClone(),
                            ["foreground"] = s["foreground"]?.DeepClone(),
                            ["focus"] = s["focus"]?.DeepClone()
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
                else if (op == "click" || op == "double_click" || op == "right_click" || op == "middle_click")
                {
                    if (op == "double_click") s["clicks"] = 2;
                    if (op == "right_click") s["button"] = "right";
                    if (op == "middle_click") s["button"] = "middle";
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
        staThread.Join(10_000);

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
