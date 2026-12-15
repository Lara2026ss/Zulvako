using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using SD = System.Drawing;
using SDI = System.Drawing.Imaging;
using SWA = System.Windows.Automation;
using SWF = System.Windows.Forms;

namespace ZalvryxPulseX;

internal static class Win32
{
    public const uint PW_RENDERFULLCONTENT = 0x00000002;
    public const uint WM_CLOSE = 0x0010;
    public const uint WM_MOUSEMOVE = 0x0200;
    public const uint WM_LBUTTONDOWN = 0x0201;
    public const uint WM_LBUTTONUP = 0x0202;
    public const uint WM_LBUTTONDBLCLK = 0x0203;
    public const uint WM_RBUTTONDOWN = 0x0204;
    public const uint WM_RBUTTONUP = 0x0205;
    public const uint WM_MBUTTONDOWN = 0x0207;
    public const uint WM_MBUTTONUP = 0x0208;
    public const uint WM_MOUSEWHEEL = 0x020A;
    public const uint WM_CONTEXTMENU = 0x007B;
    public const uint WM_KEYDOWN = 0x0100;
    public const uint WM_KEYUP = 0x0101;
    public const uint WM_CHAR = 0x0102;

    public const uint INPUT_MOUSE = 0;
    public const uint INPUT_KEYBOARD = 1;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
    public const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; public POINT(int x, int y) { X = x; Y = y; } }

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int left, top, right, bottom; public int Width => right - left; public int Height => bottom - top; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT { public int dx, dy, mouseData; public uint dwFlags, time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public IntPtr dwExtraInfo; }

    [StructLayout(LayoutKind.Explicit)]
    public struct INPUT_UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT { public uint type; public INPUT_UNION u; }

    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdcBlt, uint nFlags);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT lpPoint);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT Point);
    [DllImport("user32.dll")] public static extern IntPtr ChildWindowFromPointEx(IntPtr hwndParent, POINT pt, uint flags);
    [DllImport("user32.dll")] public static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
}

internal sealed class CachedSnapItem
{
    public int RefId;
    public string Key;
    public string Type;
    public string Name;
    public string Id;
    public string Value;
    public bool Enabled;
    public int CenterX;
    public int CenterY;
    public SWA.AutomationElement Element;
}

internal static class PulseXEngine
{
    private static readonly SWA.Condition InteractiveCondition = new SWA.AndCondition(
        new SWA.PropertyCondition(SWA.AutomationElement.IsOffscreenProperty, false),
        new SWA.OrCondition(
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.Button),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.Edit),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.Document),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.Text),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.MenuItem),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.TabItem),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.CheckBox),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.RadioButton),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.ComboBox),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.ListItem),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.Hyperlink),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.TreeItem),
            new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.Slider)
        )
    );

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

    public static List<Dictionary<string, object>> ListWindows(string titleFilter = "")
    {
        string filt = (titleFilter ?? "").Trim().ToLowerInvariant();
        var list = new List<Dictionary<string, object>>();
        IntPtr fg = Win32.GetForegroundWindow();

        Win32.EnumWindows((hwnd, _) =>
        {
            if (!Win32.IsWindowVisible(hwnd)) return true;
            int len = Win32.GetWindowTextLength(hwnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            Win32.GetWindowText(hwnd, sb, sb.Capacity);
            string title = sb.ToString();
            if (!string.IsNullOrEmpty(filt) && !title.ToLowerInvariant().Contains(filt)) return true;

            Win32.GetWindowThreadProcessId(hwnd, out uint pid);
            string procName = "";
            try { procName = Process.GetProcessById((int)pid).ProcessName; } catch { }
            Win32.GetWindowRect(hwnd, out var r);
            if (r.Width <= 0 || r.Height <= 0) return true;

            list.Add(new Dictionary<string, object>
            {
                ["hwnd"] = (long)hwnd,
                ["title"] = title,
                ["process"] = procName,
                ["pid"] = pid,
                ["is_foreground"] = hwnd == fg,
                ["is_minimized"] = Win32.IsIconic(hwnd),
                ["rect"] = new { x = r.left, y = r.top, width = r.Width, height = r.Height }
            });
            return true;
        }, IntPtr.Zero);
        return list;
    }

    public static IntPtr ResolveTargetHwnd(JsonObject b)
    {
        if (b["hwnd"] != null) return new IntPtr(b["hwnd"].GetValue<long>());
        string winTitle = b["window_title"]?.GetValue<string>() ?? b["window"]?.GetValue<string>() ?? "";
        if (!string.IsNullOrWhiteSpace(winTitle))
        {
            var wins = ListWindows(winTitle);
            if (wins.Count > 0) return new IntPtr((long)wins[0]["hwnd"]);
        }
        if (b["x"] != null && b["y"] != null)
        {
            IntPtr w = Win32.WindowFromPoint(new Win32.POINT(b["x"].GetValue<int>(), b["y"].GetValue<int>()));
            if (w != IntPtr.Zero) return w;
        }
        return Win32.GetForegroundWindow();
    }

    public static async Task<object> LaunchAppAsync(JsonObject b)
    {
        string exe = (b["exe"]?.GetValue<string>() ?? b["app"]?.GetValue<string>() ?? b["path"]?.GetValue<string>() ?? "").Trim();
        if (string.IsNullOrEmpty(exe)) return new { ok = false, error = "Falta 'exe' (ej. 'calc.exe' o 'notepad.exe')." };
        string args = b["args"]?.GetValue<string>() ?? "";
        string waitTitle = (b["wait_title"]?.GetValue<string>() ?? b["window_title"]?.GetValue<string>() ?? "").Trim();
        int timeoutMs = Math.Clamp(b["timeout_ms"]?.GetValue<int>() ?? 6000, 200, 30000);
        bool background = b["background"]?.GetValue<bool>() ?? true;

        var sw = Stopwatch.StartNew();
        IntPtr fgBefore = Win32.GetForegroundWindow();
        try
        {
            var psi = new ProcessStartInfo
            {
                FileName = exe,
                Arguments = args,
                UseShellExecute = true,
                WindowStyle = background ? ProcessWindowStyle.Normal : ProcessWindowStyle.Normal
            };
            var proc = Process.Start(psi);
            int pid = proc?.Id ?? 0;

            long foundHwnd = 0;
            string foundTitle = "";
            if (!string.IsNullOrEmpty(waitTitle) || pid > 0)
            {
                while (sw.ElapsedMilliseconds < timeoutMs)
                {
                    if (IsEscapePressed()) return new { ok = false, aborted_by_user_esc = true };
                    var wins = !string.IsNullOrEmpty(waitTitle) ? ListWindows(waitTitle) : ListWindows("");
                    foreach (var w in wins)
                    {
                        if (!string.IsNullOrEmpty(waitTitle) || (pid > 0 && Convert.ToInt32(w["pid"]) == pid))
                        {
                            foundHwnd = (long)w["hwnd"];
                            foundTitle = (string)w["title"];
                            break;
                        }
                    }
                    if (foundHwnd != 0) break;
                    await Task.Delay(60);
                }
            }

            if (background && fgBefore != IntPtr.Zero && Win32.GetForegroundWindow() != fgBefore)
                Win32.SetForegroundWindow(fgBefore);

            return new
            {
                ok = true,
                exe,
                pid,
                hwnd = foundHwnd,
                title = foundTitle,
                waited_ms = sw.ElapsedMilliseconds
            };
        }
        catch (Exception ex)
        {
            return new { ok = false, error = ex.Message };
        }
    }

    public static object CloseWindow(JsonObject b)
    {
        IntPtr hwnd = ResolveTargetHwnd(b);
        bool force = b["force"]?.GetValue<bool>() ?? false;
        if (hwnd == IntPtr.Zero) return new { ok = false, error = "Ventana objetivo no encontrada para cerrar." };

        Win32.GetWindowThreadProcessId(hwnd, out uint pid);
        if (force && pid > 0)
        {
            try { Process.GetProcessById((int)pid).Kill(true); return new { ok = true, hwnd = (long)hwnd, pid, method = "process_kill" }; }
            catch (Exception ex) { return new { ok = false, error = ex.Message }; }
        }
        bool posted = Win32.PostMessage(hwnd, Win32.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        return new { ok = posted, hwnd = (long)hwnd, pid, method = "wm_close" };
    }

    public static object Capture(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        string outPath = b["output_path"]?.GetValue<string>() ?? Path.Combine(Path.GetTempPath(), $"pulsex_bg_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}.png");
        Directory.CreateDirectory(Path.GetDirectoryName(outPath)!);

        bool targetWindow = b["hwnd"] != null || b["window_title"] != null || b["window"] != null;
        if (targetWindow)
        {
            IntPtr hwnd = ResolveTargetHwnd(b);
            if (hwnd == IntPtr.Zero || !Win32.GetWindowRect(hwnd, out var r) || r.Width <= 0 || r.Height <= 0)
                return new { ok = false, error = "Ventana objetivo no encontrada o sin dimensiones válidas." };

            using var bmp = new SD.Bitmap(r.Width, r.Height, SDI.PixelFormat.Format32bppArgb);
            using (var g = SD.Graphics.FromImage(bmp))
            {
                IntPtr hdc = g.GetHdc();
                bool printed = Win32.PrintWindow(hwnd, hdc, Win32.PW_RENDERFULLCONTENT);
                if (!printed) Win32.PrintWindow(hwnd, hdc, 0);
                g.ReleaseHdc(hdc);
            }
            bmp.Save(outPath, SDI.ImageFormat.Png);
            return new
            {
                ok = true,
                mode = "background_printwindow",
                hwnd = (long)hwnd,
                path = outPath,
                bounds = new { x = r.left, y = r.top, width = r.Width, height = r.Height },
                capture_ms = sw.ElapsedMilliseconds
            };
        }

        var vs = SWF.SystemInformation.VirtualScreen;
        int x = b["x"]?.GetValue<int>() ?? vs.Left;
        int y = b["y"]?.GetValue<int>() ?? vs.Top;
        int w = Math.Clamp(b["width"]?.GetValue<int>() ?? vs.Width, 16, vs.Width);
        int h = Math.Clamp(b["height"]?.GetValue<int>() ?? vs.Height, 16, vs.Height);

        using var sbmp = new SD.Bitmap(w, h, SDI.PixelFormat.Format24bppRgb);
        using (var g = SD.Graphics.FromImage(sbmp))
            g.CopyFromScreen(x, y, 0, 0, new SD.Size(w, h), SD.CopyPixelOperation.SourceCopy);
        sbmp.Save(outPath, SDI.ImageFormat.Png);
        return new
        {
            ok = true,
            mode = "desktop_bitblt",
            path = outPath,
            bounds = new { x, y, width = w, height = h },
            capture_ms = sw.ElapsedMilliseconds
        };
    }

    public static (string window, long hwnd, List<Dictionary<string, object>> elements, long elapsedMs) InspectUi(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        int maxItems = Math.Clamp(b["limit"]?.GetValue<int>() ?? 80, 5, 250);
        string query = (b["query"]?.GetValue<string>() ?? b["name"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        string typeFilter = (b["control_type"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        IntPtr hwnd = ResolveTargetHwnd(b);

        var list = new List<Dictionary<string, object>>();
        string winTitle = "";
        try
        {
            var root = SWA.AutomationElement.FromHandle(hwnd);
            if (root != null)
            {
                winTitle = root.Current.Name ?? "";
                var all = root.FindAll(SWA.TreeScope.Descendants, InteractiveCondition);
                int idx = 0;
                foreach (SWA.AutomationElement el in all)
                {
                    if (list.Count >= maxItems) break;
                    try
                    {
                        var c = el.Current;
                        var r = c.BoundingRectangle;
                        if (r.Width <= 0 || r.Height <= 0 || double.IsInfinity(r.Width)) continue;
                        string nm = c.Name ?? "";
                        string aid = c.AutomationId ?? "";
                        if (string.IsNullOrEmpty(nm) && string.IsNullOrEmpty(aid)) continue;
                        string tp = (c.ControlType?.ProgrammaticName ?? "").Replace("ControlType.", "");
                        if (!string.IsNullOrEmpty(query) && !nm.ToLowerInvariant().Contains(query) && !aid.ToLowerInvariant().Contains(query)) continue;
                        if (!string.IsNullOrEmpty(typeFilter) && !tp.ToLowerInvariant().Contains(typeFilter)) continue;

                        int cx = (int)(r.X + r.Width / 2.0);
                        int cy = (int)(r.Y + r.Height / 2.0);
                        list.Add(new Dictionary<string, object>
                        {
                            ["idx"] = idx++,
                            ["name"] = nm,
                            ["type"] = tp,
                            ["id"] = aid,
                            ["hwnd"] = (long)c.NativeWindowHandle,
                            ["rect"] = new { x = (int)r.X, y = (int)r.Y, width = (int)r.Width, height = (int)r.Height },
                            ["center"] = new { x = cx, y = cy }
                        });
                    }
                    catch { }
                }
            }
        }
        catch { }
        return (winTitle, (long)hwnd, list, sw.ElapsedMilliseconds);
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

    public static object ClickBackground(JsonObject b)
    {
        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();

        string button = (b["button"]?.GetValue<string>() ?? "left").ToLowerInvariant();
        int clicks = Math.Clamp(b["clicks"]?.GetValue<int>() ?? 1, 1, 3);
        bool allowForeground = b["foreground"]?.GetValue<bool>() ?? false;
        string backend = (b["backend"]?.GetValue<string>() ?? "auto").ToLowerInvariant();

        IntPtr rootHwnd = ResolveTargetHwnd(b);
        int screenX, screenY;

        if (b["x"] != null && b["y"] != null)
        {
            bool relative = b["relative"]?.GetValue<bool>() ?? false;
            if (relative && rootHwnd != IntPtr.Zero && Win32.GetWindowRect(rootHwnd, out var wr))
            {
                screenX = wr.left + b["x"].GetValue<int>();
                screenY = wr.top + b["y"].GetValue<int>();
            }
            else
            {
                screenX = b["x"].GetValue<int>();
                screenY = b["y"].GetValue<int>();
            }
        }
        else
        {
            return new { ok = false, error = "Faltan coordenadas 'x' e 'y' (o usa 'query'/'name'/'ref')." };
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
                        Thread.Sleep(14);
                        Win32.PostMessage(targetHwnd, upMsg, IntPtr.Zero, lParam);
                        if (button == "right")
                        {
                            IntPtr scrLParam = (IntPtr)(((screenY & 0xFFFF) << 16) | (screenX & 0xFFFF));
                            Win32.PostMessage(targetHwnd, Win32.WM_CONTEXTMENU, targetHwnd, scrLParam);
                        }
                        if (i < clicks - 1) Thread.Sleep(35);
                    }
                    backendUsed = "background_win32_postmessage";
                }
                else if (button == "left" && clicks == 1 && TryUiaInvokeAt(rootHwnd, screenX, screenY))
                {
                    backendUsed = "background_uia";
                }
            }
        }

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

    private static SWA.AutomationElement FindUiaElementInWindowAt(IntPtr rootHwnd, int x, int y)
    {
        if (rootHwnd == IntPtr.Zero) return null;
        try
        {
            var root = SWA.AutomationElement.FromHandle(rootHwnd);
            if (root == null) return null;
            var all = root.FindAll(SWA.TreeScope.Descendants, InteractiveCondition);
            SWA.AutomationElement best = null;
            double bestArea = double.MaxValue;
            foreach (SWA.AutomationElement el in all)
            {
                try
                {
                    var r = el.Current.BoundingRectangle;
                    if (r.Width <= 0 || r.Height <= 0 || double.IsInfinity(r.Width)) continue;
                    if (x >= r.Left && x <= r.Right && y >= r.Top && y <= r.Bottom)
                    {
                        double area = r.Width * r.Height;
                        if (area < bestArea) { bestArea = area; best = el; }
                    }
                }
                catch { }
            }
            return best ?? root;
        }
        catch { return null; }
    }

    private static bool TryUiaInvokeAt(IntPtr hwnd, int x, int y)
    {
        try
        {
            var el = FindUiaElementInWindowAt(hwnd, x, y);
            if (el == null) return false;
            if (el.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv) { inv.Invoke(); return true; }
            if (el.TryGetCurrentPattern(SWA.TogglePattern.Pattern, out object togObj) && togObj is SWA.TogglePattern tog) { tog.Toggle(); return true; }
            if (el.TryGetCurrentPattern(SWA.SelectionItemPattern.Pattern, out object selObj) && selObj is SWA.SelectionItemPattern sel) { sel.Select(); return true; }
        }
        catch { }
        return false;
    }

    public static object TypeBackground(JsonObject b)
    {
        string text = b["text"]?.GetValue<string>() ?? "";
        if (string.IsNullOrEmpty(text)) return new { ok = false, error = "Falta 'text'." };

        Win32.GetCursorPos(out var physBefore);
        IntPtr fgBefore = Win32.GetForegroundWindow();
        bool allowForeground = b["foreground"]?.GetValue<bool>() ?? false;
        IntPtr rootHwnd = ResolveTargetHwnd(b);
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
                    ? FindUiaElementInWindowAt(rootHwnd, b["x"].GetValue<int>(), b["y"].GetValue<int>())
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

                foreach (char ch in text)
                {
                    if (ch == '\r') continue;
                    if (ch == '\n') { Win32.PostMessage(targetHwnd, Win32.WM_KEYDOWN, (IntPtr)0x0D, IntPtr.Zero); Win32.PostMessage(targetHwnd, Win32.WM_KEYUP, (IntPtr)0x0D, IntPtr.Zero); }
                    else Win32.PostMessage(targetHwnd, Win32.WM_CHAR, (IntPtr)ch, IntPtr.Zero);
                    Thread.Sleep(2);
                }
                backendUsed = "background_win32_wm_char";
            }
        }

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
        IntPtr targetHwnd = ResolveTargetHwnd(b);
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
        IntPtr rootHwnd = ResolveTargetHwnd(b);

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

    public static object FindAndActBackground(JsonObject b)
    {
        string act = (b["act"]?.GetValue<string>() ?? "click").ToLowerInvariant();
        string query = (b["query"]?.GetValue<string>() ?? b["name"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        string typeFilter = (b["control_type"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        IntPtr hwnd = ResolveTargetHwnd(b);

        if (hwnd != IntPtr.Zero && (!string.IsNullOrEmpty(query) || !string.IsNullOrEmpty(typeFilter)))
        {
            try
            {
                var root = SWA.AutomationElement.FromHandle(hwnd);
                if (root != null)
                {
                    var all = root.FindAll(SWA.TreeScope.Descendants, InteractiveCondition);
                    foreach (SWA.AutomationElement el in all)
                    {
                        try
                        {
                            var c = el.Current;
                            string nm = c.Name ?? "";
                            string aid = c.AutomationId ?? "";
                            string tp = (c.ControlType?.ProgrammaticName ?? "").Replace("ControlType.", "");
                            if (!string.IsNullOrEmpty(query) && !nm.ToLowerInvariant().Contains(query) && !aid.ToLowerInvariant().Contains(query)) continue;
                            if (!string.IsNullOrEmpty(typeFilter) && !tp.ToLowerInvariant().Contains(typeFilter)) continue;

                            if (act == "type")
                            {
                                string text = b["text"]?.GetValue<string>() ?? "";
                                if (el.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp && !vp.Current.IsReadOnly)
                                {
                                    vp.SetValue(text);
                                    object pc = b["capture_after"]?.GetValue<bool>() == true ? Capture(new JsonObject { ["hwnd"] = (long)hwnd }) : null;
                                    return new { ok = true, act, hwnd = (long)hwnd, matched = nm, backend_used = "background_uia_value_direct", capture_after = pc };
                                }
                            }
                            else if (act == "click")
                            {
                                if (el.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv)
                                {
                                    inv.Invoke();
                                    object pc = b["capture_after"]?.GetValue<bool>() == true ? Capture(new JsonObject { ["hwnd"] = (long)hwnd }) : null;
                                    return new { ok = true, act, hwnd = (long)hwnd, matched = nm, backend_used = "background_uia_invoke_direct", capture_after = pc };
                                }
                            }
                        }
                        catch { }
                    }
                }
            }
            catch { }
        }

        var (win, foundHwnd, els, _) = InspectUi(b);
        if (els.Count == 0) return new { ok = false, error = $"No se encontró elemento UI para '{b["query"] ?? b["name"]}' en '{win}'" };

        var first = els[0];
        dynamic ctr = first["center"];
        b["hwnd"] = foundHwnd;
        b["x"] = (int)ctr.x;
        b["y"] = (int)ctr.y;
        b["relative"] = false;

        object res = act switch
        {
            "double_click" => ClickBackground(new JsonObject { ["hwnd"] = foundHwnd, ["x"] = (int)ctr.x, ["y"] = (int)ctr.y, ["clicks"] = 2, ["foreground"] = b["foreground"]?.DeepClone() }),
            "right_click" => ClickBackground(new JsonObject { ["hwnd"] = foundHwnd, ["x"] = (int)ctr.x, ["y"] = (int)ctr.y, ["button"] = "right", ["foreground"] = b["foreground"]?.DeepClone() }),
            "type" => TypeBackground(b),
            "scroll" => ScrollBackground(b),
            _ => ClickBackground(b)
        };

        object postCap = b["capture_after"]?.GetValue<bool>() == true ? Capture(new JsonObject { ["hwnd"] = foundHwnd }) : null;
        return new { ok = true, act, window = win, hwnd = foundHwnd, matched_element = first, result = res, capture_after = postCap };
    }

    public static async Task<object> BatchBackgroundAsync(JsonObject b)
    {
        if (b["steps"] is not JsonArray steps || steps.Count == 0) return new { ok = false, error = "Falta array 'steps'." };
        var results = new List<object>();
        for (int i = 0; i < steps.Count; i++)
        {
            if (IsEscapePressed())
                return new { ok = false, aborted_by_user_esc = true, steps_completed = results.Count, results };
            var s = steps[i]?.AsObject() ?? new JsonObject();
            if (b["hwnd"] != null && s["hwnd"] == null) s["hwnd"] = b["hwnd"].DeepClone();
            if (b["window_title"] != null && s["window_title"] == null) s["window_title"] = b["window_title"].DeepClone();
            string act = (s["action"]?.GetValue<string>() ?? s["act"]?.GetValue<string>() ?? "").ToLowerInvariant();
            object r = act switch
            {
                "click" or "mouse_click" => ClickBackground(s),
                "double_click" => ClickBackground(new JsonObject { ["hwnd"] = s["hwnd"]?.DeepClone(), ["window_title"] = s["window_title"]?.DeepClone(), ["x"] = s["x"]?.DeepClone(), ["y"] = s["y"]?.DeepClone(), ["clicks"] = 2 }),
                "right_click" => ClickBackground(new JsonObject { ["hwnd"] = s["hwnd"]?.DeepClone(), ["window_title"] = s["window_title"]?.DeepClone(), ["x"] = s["x"]?.DeepClone(), ["y"] = s["y"]?.DeepClone(), ["button"] = "right" }),
                "type" or "keyboard_type" => TypeBackground(s),
                "hotkey" or "keyboard_hotkey" => HotkeyBackground(s),
                "scroll" or "mouse_scroll" => ScrollBackground(s),
                "find_and_act" => FindAndActBackground(s),
                "launch" => await LaunchAppAsync(s),
                "close" => CloseWindow(s),
                "wait" or "sleep" => await WaitAsync(s["ms"]?.GetValue<int>() ?? 100),
                _ => new { ok = false, error = $"Acción desconocida en batch: {act}" }
            };
            results.Add(new { step = i + 1, action = act, result = r });
        }
        object postCap = b["capture_at_end"]?.GetValue<bool>() == true
            ? Capture(new JsonObject { ["hwnd"] = b["hwnd"]?.DeepClone(), ["window_title"] = b["window_title"]?.DeepClone() })
            : null;
        return new { ok = true, steps_completed = results.Count, results, capture_at_end = postCap };
    }

    private static readonly object SnapLock = new();
    private static readonly Dictionary<long, List<CachedSnapItem>> LastSnapshots = new();

    public static bool IsEscapePressed() => (Win32.GetAsyncKeyState(0x1B) & 0x8000) != 0;

    public static object BuildSnapshotWithDiff(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        int maxItems = Math.Clamp(b["limit"]?.GetValue<int>() ?? 90, 5, 250);
        string query = (b["query"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        bool compactMode = b["compact"]?.GetValue<bool>() ?? true;
        IntPtr hwnd = ResolveTargetHwnd(b);
        long hwndKey = (long)hwnd;
        var items = new List<CachedSnapItem>();
        string winTitle = "";

        try
        {
            var root = SWA.AutomationElement.FromHandle(hwnd);
            if (root != null)
            {
                winTitle = root.Current.Name ?? "";
                var all = root.FindAll(SWA.TreeScope.Descendants, InteractiveCondition);
                int refIdx = 0;
                foreach (SWA.AutomationElement el in all)
                {
                    if (items.Count >= maxItems) break;
                    try
                    {
                        var c = el.Current;
                        var r = c.BoundingRectangle;
                        if (r.Width <= 0 || r.Height <= 0 || double.IsInfinity(r.Width)) continue;
                        string nm = c.Name ?? "";
                        string aid = c.AutomationId ?? "";
                        string tp = (c.ControlType?.ProgrammaticName ?? "").Replace("ControlType.", "");
                        string val = "";
                        if (el.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp)
                            val = vp.Current.Value ?? "";
                        if (string.IsNullOrEmpty(nm) && string.IsNullOrEmpty(aid) && string.IsNullOrEmpty(val)) continue;
                        if (!string.IsNullOrEmpty(query) && !nm.ToLowerInvariant().Contains(query) && !aid.ToLowerInvariant().Contains(query) && !val.ToLowerInvariant().Contains(query)) continue;

                        string sigKey = $"{tp}|{aid}|{nm}";
                        items.Add(new CachedSnapItem
                        {
                            RefId = refIdx++,
                            Key = sigKey,
                            Type = tp,
                            Name = nm,
                            Id = aid,
                            Value = val,
                            Enabled = c.IsEnabled,
                            CenterX = (int)(r.X + r.Width / 2.0),
                            CenterY = (int)(r.Y + r.Height / 2.0),
                            Element = el
                        });
                    }
                    catch { }
                }
            }
        }
        catch { }

        List<CachedSnapItem> prev = null;
        lock (SnapLock)
        {
            LastSnapshots.TryGetValue(hwndKey, out prev);
            LastSnapshots[hwndKey] = items;
        }

        var added = new List<string>();
        var changed = new List<string>();
        var removed = new List<string>();
        if (prev != null)
        {
            var prevMap = new Dictionary<string, CachedSnapItem>();
            foreach (var p in prev) prevMap[p.Key] = p;
            var curKeys = new HashSet<string>();
            foreach (var cur in items)
            {
                curKeys.Add(cur.Key);
                if (!prevMap.TryGetValue(cur.Key, out var old))
                    added.Add($"+@{cur.RefId} {cur.Type} \"{cur.Name}\"");
                else if (old.Value != cur.Value || old.Enabled != cur.Enabled)
                    changed.Add($"~@{cur.RefId} {cur.Type} \"{cur.Name}\": \"{old.Value}\" -> \"{cur.Value}\"");
            }
            foreach (var p in prev)
                if (!curKeys.Contains(p.Key)) removed.Add($"-{p.Type} \"{p.Name}\"");
        }

        var treeLines = new List<string>(items.Count);
        var structured = compactMode ? null : new List<object>(items.Count);
        foreach (var it in items)
        {
            var sb = new StringBuilder();
            sb.Append('@').Append(it.RefId).Append(' ').Append(it.Type);
            if (!string.IsNullOrEmpty(it.Name)) sb.Append(" \"").Append(it.Name.Replace("\"", "'")).Append('"');
            if (!string.IsNullOrEmpty(it.Value)) sb.Append(" val=\"").Append(it.Value.Replace("\"", "'")).Append('"');
            if (!string.IsNullOrEmpty(it.Id)) sb.Append(" [").Append(it.Id).Append(']');
            if (!it.Enabled) sb.Append(" (disabled)");
            sb.Append(" (").Append(it.CenterX).Append(',').Append(it.CenterY).Append(')');
            treeLines.Add(sb.ToString());

            structured?.Add(new
            {
                @ref = "@" + it.RefId,
                type = it.Type,
                name = it.Name,
                id = it.Id,
                value = it.Value,
                enabled = it.Enabled,
                center = new { x = it.CenterX, y = it.CenterY }
            });
        }

        return new
        {
            ok = true,
            window = winTitle,
            hwnd = hwndKey,
            count = items.Count,
            snapshot_ms = sw.ElapsedMilliseconds,
            compact_tree = string.Join("\n", treeLines),
            elements = structured,
            diff = prev == null ? null : new { added, changed, removed }
        };
    }

    public static object ActOnRef(JsonObject b)
    {
        IntPtr hwnd = ResolveTargetHwnd(b);
        long hwndKey = (long)hwnd;
        string rawRef = b["ref"]?.ToString()?.Trim().TrimStart('@') ?? "";
        if (!int.TryParse(rawRef, out int refId)) return new { ok = false, error = "Falta 'ref' numérico (ej. '@0' o 0)." };
        string act = (b["act"]?.GetValue<string>() ?? "click").ToLowerInvariant();

        CachedSnapItem item = null;
        lock (SnapLock)
        {
            if (LastSnapshots.TryGetValue(hwndKey, out var list))
                item = list.Find(x => x.RefId == refId);
        }
        if (item == null) return new { ok = false, error = $"Ref @{refId} no encontrada en snapshot actual de hwnd {hwndKey}. Ejecuta pulse_see(mode='snapshot') primero." };

        try
        {
            if (act == "type")
            {
                string text = b["text"]?.GetValue<string>() ?? "";
                if (item.Element != null && item.Element.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp && !vp.Current.IsReadOnly)
                {
                    vp.SetValue(text);
                    return new { ok = true, @ref = "@" + refId, act, backend_used = "ref_uia_value_direct" };
                }
                return TypeBackground(new JsonObject { ["hwnd"] = hwndKey, ["x"] = item.CenterX, ["y"] = item.CenterY, ["text"] = text });
            }
            if (act == "click")
            {
                if (item.Element != null && item.Element.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv)
                {
                    inv.Invoke();
                    return new { ok = true, @ref = "@" + refId, act, backend_used = "ref_uia_invoke_direct" };
                }
                return ClickBackground(new JsonObject { ["hwnd"] = hwndKey, ["x"] = item.CenterX, ["y"] = item.CenterY });
            }
        }
        catch { }
        return ClickBackground(new JsonObject { ["hwnd"] = hwndKey, ["x"] = item.CenterX, ["y"] = item.CenterY, ["button"] = act == "right_click" ? "right" : "left", ["clicks"] = act == "double_click" ? 2 : 1 });
    }

    public static object ReadWindowText(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        IntPtr hwnd = ResolveTargetHwnd(b);
        var lines = new List<string>();
        string winTitle = "";
        try
        {
            var root = SWA.AutomationElement.FromHandle(hwnd);
            if (root != null)
            {
                winTitle = root.Current.Name ?? "";
                var all = root.FindAll(SWA.TreeScope.Descendants, InteractiveCondition);
                var seen = new HashSet<string>();
                foreach (SWA.AutomationElement el in all)
                {
                    if (lines.Count >= 180) break;
                    try
                    {
                        string nm = (el.Current.Name ?? "").Trim();
                        string val = "";
                        if (el.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp)
                            val = (vp.Current.Value ?? "").Trim();
                        string line = !string.IsNullOrEmpty(val) && val != nm
                            ? (string.IsNullOrEmpty(nm) ? val : $"{nm}: {val}")
                            : nm;
                        if (!string.IsNullOrEmpty(line) && seen.Add(line)) lines.Add(line);
                    }
                    catch { }
                }
            }
        }
        catch { }
        return new { ok = true, window = winTitle, hwnd = (long)hwnd, read_ms = sw.ElapsedMilliseconds, line_count = lines.Count, text = string.Join("\n", lines) };
    }

    public static async Task<object> WaitForConditionAsync(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        int timeoutMs = Math.Clamp(b["timeout_ms"]?.GetValue<int>() ?? 5000, 100, 30000);
        int pollMs = Math.Clamp(b["poll_ms"]?.GetValue<int>() ?? 60, 25, 500);
        string query = (b["query"]?.GetValue<string>() ?? b["name"]?.GetValue<string>() ?? "").Trim();
        string textContains = (b["text_contains"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        bool gone = b["gone"]?.GetValue<bool>() ?? false;

        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            if (IsEscapePressed())
                return new { ok = false, aborted_by_user_esc = true, waited_ms = sw.ElapsedMilliseconds };

            if (!string.IsNullOrEmpty(textContains))
            {
                dynamic rd = ReadWindowText(b);
                string txt = ((string)rd.text).ToLowerInvariant();
                bool has = txt.Contains(textContains);
                if ((!gone && has) || (gone && !has))
                    return new { ok = true, matched = true, waited_ms = sw.ElapsedMilliseconds, text_contains = textContains, gone };
            }
            else if (!string.IsNullOrEmpty(query))
            {
                var (_, _, els, _) = InspectUi(b);
                bool found = els.Count > 0;
                if ((!gone && found) || (gone && !found))
                    return new { ok = true, matched = true, waited_ms = sw.ElapsedMilliseconds, query, gone, element = found ? els[0] : null };
            }
            await Task.Delay(pollMs);
        }
        return new { ok = false, matched = false, timeout = true, waited_ms = sw.ElapsedMilliseconds };
    }

    private static async Task<object> WaitAsync(int ms) { await Task.Delay(Math.Clamp(ms, 10, 10000)); return new { ok = true, waited_ms = ms }; }
}

internal static class Program
{
    private static async Task Main(string[] args)
    {
        int port = 44766;
        for (int i = 0; i < args.Length - 1; i++)
            if (args[i] == "--port" && int.TryParse(args[i + 1], out int p)) port = p;

        using var mutex = new Mutex(true, $"Local\\ZalvryxPulseX_{port}", out bool isNew);
        if (!isNew) return;

        using var cts = new CancellationTokenSource();
        using var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        listener.Start();

        while (!cts.IsCancellationRequested)
        {
            HttpListenerContext ctx;
            try { ctx = await listener.GetContextAsync(); } catch { break; }
            _ = Task.Run(async () =>
            {
                string path = ctx.Request.Url?.AbsolutePath?.ToLowerInvariant() ?? "/";
                JsonObject body = new();
                if (ctx.Request.HasEntityBody)
                {
                    using var sr = new StreamReader(ctx.Request.InputStream, Encoding.UTF8);
                    string raw = await sr.ReadToEndAsync();
                    if (!string.IsNullOrWhiteSpace(raw))
                        try { body = JsonNode.Parse(raw)?.AsObject() ?? new JsonObject(); } catch { }
                }

                try
                {
                    object resp = path switch
                    {
                        "/status" => new { ok = true, service = "ZalvryxPulseX", version = "6.0.0", engine = "pulse-x", headless = true, zero_overlay = true, esc_kill_switch = true, backends = new[] { "uia_com_filtered", "background_win32_postmessage", "background_printwindow", "compact_snapshot_diff", "native_launch_close" } },
                        "/windows" => new { ok = true, windows = PulseXEngine.ListWindows(body["title_filter"]?.GetValue<string>() ?? "") },
                        "/launch" => await PulseXEngine.LaunchAppAsync(body),
                        "/close" => PulseXEngine.CloseWindow(body),
                        "/snapshot" => PulseXEngine.BuildSnapshotWithDiff(body),
                        "/ref_act" => PulseXEngine.ActOnRef(body),
                        "/read_text" => PulseXEngine.ReadWindowText(body),
                        "/wait_for" => await PulseXEngine.WaitForConditionAsync(body),
                        "/capture" => PulseXEngine.Capture(body),
                        "/ui_inspect" => BuildUiResp(body),
                        "/perceive" => BuildPerceiveResp(body),
                        "/click" => PulseXEngine.ClickBackground(body),
                        "/type" => PulseXEngine.TypeBackground(body),
                        "/hotkey" => PulseXEngine.HotkeyBackground(body),
                        "/scroll" => PulseXEngine.ScrollBackground(body),
                        "/find_and_act" => PulseXEngine.FindAndActBackground(body),
                        "/batch" => await PulseXEngine.BatchBackgroundAsync(body),
                        "/shutdown" => Shutdown(cts, listener),
                        _ => new { ok = false, error = $"Endpoint desconocido: {path}" }
                    };
                    byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(resp));
                    ctx.Response.StatusCode = 200;
                    ctx.Response.ContentType = "application/json; charset=utf-8";
                    ctx.Response.ContentLength64 = bytes.Length;
                    await ctx.Response.OutputStream.WriteAsync(bytes, 0, bytes.Length);
                    ctx.Response.Close();
                }
                catch (Exception ex)
                {
                    byte[] bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new { ok = false, error = ex.Message }));
                    ctx.Response.StatusCode = 500;
                    ctx.Response.ContentType = "application/json; charset=utf-8";
                    ctx.Response.ContentLength64 = bytes.Length;
                    await ctx.Response.OutputStream.WriteAsync(bytes, 0, bytes.Length);
                    ctx.Response.Close();
                }
            });
        }
    }

    private static object BuildUiResp(JsonObject b)
    {
        var (win, hwnd, els, ms) = PulseXEngine.InspectUi(b);
        return new { ok = true, window = win, hwnd, count = els.Count, inspect_ms = ms, elements = els };
    }

    private static object BuildPerceiveResp(JsonObject b)
    {
        var cap = PulseXEngine.Capture(b);
        var (win, hwnd, els, ms) = PulseXEngine.InspectUi(b);
        return new { ok = true, capture = cap, ui = new { window = win, hwnd, count = els.Count, inspect_ms = ms, elements = els } };
    }

    private static object Shutdown(CancellationTokenSource cts, HttpListener listener)
    {
        cts.Cancel();
        try { listener.Stop(); } catch { }
        return new { ok = true, shutting_down = true };
    }
}
