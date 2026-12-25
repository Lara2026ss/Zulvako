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
    private static readonly object InputLock = new();
    private static readonly SkydiveHudWindow Hud = new();

    private static bool HasWindowSelector(JsonObject b) =>
        b["hwnd"] != null || b["window_title"] != null || b["window"] != null;

    private static bool IsModifierVk(ushort vk) => vk == 0x10 || vk == 0x11 || vk == 0x12 || vk == 0x5B;

    public static SkydiveHudWindow GetHud() => Hud;
    public static void DisposeHud() => Hud.Dispose();
    public static object GetHudStatus() => Hud.GetStatusSnapshot();

    public static object SetHudState(JsonObject b)
    {
        string state = b["state"]?.GetValue<string>() ?? "idle";
        string label = b["label"]?.GetValue<string>() ?? "Sakiro";
        string icon = b["icon"]?.GetValue<string>() ?? "";
        string source = b["source_client"]?.GetValue<string>() ?? b["source"]?.GetValue<string>() ?? "";
        string agentId = b["agent_id"]?.GetValue<string>() ?? "";
        string role = b["role"]?.GetValue<string>() ?? "";
        string parentSessionId = b["parent_session_id"]?.GetValue<string>() ?? "";
        bool burstHint = b["burst_hint"]?.GetValue<bool>() ?? false;
        string srcLow = source.Trim().ToLowerInvariant();
        bool isRemote = (b["is_remote"]?.GetValue<bool>() ?? false)
            || srcLow is "remote" or "gemini_app" or "gemini";
        long hwndVal = b["hwnd"]?.GetValue<long>() ?? 0;
        int ttlMs = b["ttl_ms"]?.GetValue<int>() ?? 15000;
        int agents = b["agents"]?.GetValue<int>() ?? 1;
        bool? pillHidden = b["pill_hidden"] != null ? b["pill_hidden"].GetValue<bool>() : null;
        bool? stayStandby = b["stay_standby"] != null ? b["stay_standby"].GetValue<bool>() : null;
        int? standbyMs = b["standby_ms"] != null ? b["standby_ms"].GetValue<int>() : null;

        if (b["sound_muted"] != null)
            SakiroShunX.Overlay.HudAudioMixer.SetMuted(b["sound_muted"].GetValue<bool>());
        if (b["sound_volume"] != null)
            SakiroShunX.Overlay.HudAudioMixer.SetMasterVolume((float)b["sound_volume"].GetValue<double>());

        List<HudStepEntry> externalSteps = null;
        if (b["steps"] is JsonArray stepsArr)
        {
            externalSteps = new List<HudStepEntry>(Math.Min(6, stepsArr.Count));
            foreach (var node in stepsArr)
            {
                if (node is JsonObject so)
                {
                    string sl = so["label"]?.GetValue<string>() ?? so["title"]?.GetValue<string>() ?? "";
                    if (string.IsNullOrWhiteSpace(sl)) continue;
                    externalSteps.Add(new HudStepEntry
                    {
                        Label = sl.Length > 80 ? sl[..77] + "..." : sl,
                        State = so["state"]?.GetValue<string>() ?? so["status"]?.GetValue<string>() ?? "active",
                        ElapsedMs = so["elapsed_ms"]?.GetValue<long>() ?? 0
                    });
                    if (externalSteps.Count >= 6) break;
                }
            }
        }
        else if (b["thoughts"] is JsonArray thoughtsArr)
        {
            externalSteps = new List<HudStepEntry>(Math.Min(6, thoughtsArr.Count));
            foreach (var node in thoughtsArr)
            {
                string tl = node?.GetValue<string>() ?? "";
                if (string.IsNullOrWhiteSpace(tl)) continue;
                externalSteps.Add(new HudStepEntry
                {
                    Label = tl.Length > 80 ? tl[..77] + "..." : tl,
                    State = "done",
                    ElapsedMs = 0
                });
                if (externalSteps.Count >= 6) break;
            }
        }

        return Hud.SetHudState(state, label, isRemote, new IntPtr(hwndVal), ttlMs, iconKind: icon, agents: agents, pillHidden: pillHidden, stayStandby: stayStandby, standbyMs: standbyMs, source: source, externalSteps: externalSteps, agentId: agentId, role: role, parentSessionId: parentSessionId, burstHint: burstHint);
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
        int timeoutMs = Math.Clamp(b["wait_ms"]?.GetValue<int>() ?? b["timeout_ms"]?.GetValue<int>() ?? 7000, 200, 30000);
        string exeBase = System.IO.Path.GetFileNameWithoutExtension(exe);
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
                    if ((pid > 0 && wPid == pid) || (!beforeHwnds.Contains(hw) && ((!string.IsNullOrEmpty(exeBase) && wProc.Equals(exeBase, StringComparison.OrdinalIgnoreCase)) || wProc.Equals("ApplicationFrameHost", StringComparison.OrdinalIgnoreCase) || wProc.Contains("Calculator", StringComparison.OrdinalIgnoreCase))))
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

}
