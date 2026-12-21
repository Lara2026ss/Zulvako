using System;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading;
using ZulvakoPulseX.Native;
using ZulvakoPulseX.Uia;

namespace ZulvakoPulseX.Input;

internal static partial class BackgroundDispatcher
{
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
            screen_x = cur.X,
            screen_y = cur.Y,
            nx,
            ny,
            space = effSpace,
            origin_x = spaceX,
            origin_y = spaceY,
            scale_x = 1.0,
            scale_y = 1.0,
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
}
