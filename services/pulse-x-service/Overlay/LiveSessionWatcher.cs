using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace ZulvakoPulseX.Overlay;

internal static class LiveSessionWatcher
{
    private static readonly Guid CLSID_MMDeviceEnumerator = new("BCDE0395-E52F-467C-8E3D-C4579291692E");
    private static readonly Guid IID_IAudioSessionManager2 = new("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F");

    private const int ECapture = 1;
    private const int EMultimedia = 1;
    private const int ECommunications = 2;
    private const int AudioSessionStateActive = 1;
    private const uint CLSCTX_ALL = 23;

    private static bool _lastLive;

    public static void Start(CancellationToken ct, Action<bool> onLiveChanged)
    {
        string mode = (Environment.GetEnvironmentVariable("ZULVAKO_LIVE_WATCHER") ?? "auto").Trim().ToLowerInvariant();
        if (mode == "off" || mode == "0" || mode == "false") return;

        _ = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    bool isLive = CheckAntigravityLiveActive(mode == "on");
                    if (isLive != _lastLive)
                    {
                        _lastLive = isLive;
                        onLiveChanged?.Invoke(isLive);
                    }
                }
                catch
                {
                    // Never crash background watcher on transient COM/process errors
                }
                try
                {
                    await Task.Delay(750, ct).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return;
                }
            }
        }, ct);
    }

    private static HashSet<uint> GetVoiceHostPids()
    {
        var pids = new HashSet<uint>();
        var browserNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var allProcs = new List<(uint Id, string Name, string Title)>();

        foreach (var p in Process.GetProcesses())
        {
            try
            {
                string name = p.ProcessName ?? "";
                string title = "";
                try { title = p.MainWindowTitle ?? ""; } catch { }
                allProcs.Add(((uint)p.Id, name, title));

                if (name.Contains("antigravity", StringComparison.OrdinalIgnoreCase))
                {
                    pids.Add((uint)p.Id);
                    browserNames.Add(name);
                }
                else if (name.Contains("language_server", StringComparison.OrdinalIgnoreCase))
                {
                    pids.Add((uint)p.Id);
                }
                // Strictly scoped by ProcessName to Antigravity / language_server (zero false positives from Chrome tabs)
            }
            catch { }
            finally
            {
                p.Dispose();
            }
        }

        // Chrome/Edge/Electron run WASAPI audio capture in helper/utility child processes with the same ProcessName.
        if (browserNames.Count > 0)
        {
            foreach (var proc in allProcs)
            {
                if (browserNames.Contains(proc.Name))
                    pids.Add(proc.Id);
            }
        }
        return pids;
    }

    private static bool HasActiveAntigravityVoiceChatFile()
    {
        try
        {
            string dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".gemini", "antigravity", "voice_chats");
            if (!Directory.Exists(dir)) return false;
            var cutoff = DateTime.UtcNow.AddSeconds(-120);
            foreach (string file in Directory.EnumerateFiles(dir, "*.json"))
            {
                try
                {
                    if (File.GetLastWriteTimeUtc(file) < cutoff) continue;
                    string raw = File.ReadAllText(file);
                    var root = JsonNode.Parse(raw);
                    var chats = root?["chats"]?.AsArray();
                    if (chats == null || chats.Count == 0) continue;
                    var last = chats[chats.Count - 1]?.AsObject();
                    if (last == null) continue;
                    string started = last["startedAt"]?.GetValue<string>() ?? "";
                    string stopped = last["stoppedAt"]?.GetValue<string>() ?? "";
                    if (!string.IsNullOrWhiteSpace(started) && string.IsNullOrWhiteSpace(stopped))
                        return true;
                }
                catch { }
            }
        }
        catch { }
        return false;
    }

    private const uint DEVICE_STATE_ACTIVE = 0x00000001;

    private static bool CheckAntigravityLiveActive(bool forceMode)
    {
        var pids = GetVoiceHostPids();
        if (pids.Count == 0) return false;

        if (HasActiveAntigravityVoiceChatFile()) return true;
        if (HasActiveCaptureSessionAcrossAllDevices(pids)) return true;
        if (HasActiveCaptureSessionForPids(pids, ECommunications)) return true;
        if (HasActiveCaptureSessionForPids(pids, EMultimedia)) return true;
        return forceMode && HasActiveCaptureSessionForPids(null, ECommunications);
    }

    private static bool HasActiveCaptureSessionAcrossAllDevices(HashSet<uint> targetPids)
    {
        object enumeratorObj = null;
        IMMDeviceEnumerator enumerator = null;
        IMMDeviceCollection collection = null;
        try
        {
            var type = Type.GetTypeFromCLSID(CLSID_MMDeviceEnumerator);
            if (type == null) return false;
            enumeratorObj = Activator.CreateInstance(type);
            enumerator = enumeratorObj as IMMDeviceEnumerator;
            if (enumerator == null) return false;

            if (enumerator.EnumAudioEndpoints(ECapture, DEVICE_STATE_ACTIVE, out collection) != 0 || collection == null)
                return false;
            if (collection.GetCount(out uint devCount) != 0) return false;

            for (uint d = 0; d < devCount; d++)
            {
                IMMDevice dev = null;
                try
                {
                    if (collection.Item(d, out dev) == 0 && dev != null && CheckDeviceForPids(dev, targetPids))
                        return true;
                }
                finally
                {
                    ReleaseCom(dev);
                }
            }
            return false;
        }
        catch
        {
            return false;
        }
        finally
        {
            ReleaseCom(collection);
            ReleaseCom(enumerator);
            if (!ReferenceEquals(enumeratorObj, enumerator)) ReleaseCom(enumeratorObj);
        }
    }

    private static bool CheckDeviceForPids(IMMDevice device, HashSet<uint> targetPids)
    {
        object mgrObj = null;
        IAudioSessionManager2 mgr = null;
        IAudioSessionEnumerator sessionEnum = null;
        try
        {
            Guid iid = IID_IAudioSessionManager2;
            if (device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out mgrObj) != 0 || mgrObj == null)
                return false;
            mgr = mgrObj as IAudioSessionManager2;
            if (mgr == null || mgr.GetSessionEnumerator(out sessionEnum) != 0 || sessionEnum == null)
                return false;
            if (sessionEnum.GetCount(out int count) != 0) return false;
            for (int i = 0; i < count; i++)
            {
                IAudioSessionControl ctrl = null;
                IAudioSessionControl2 ctrl2 = null;
                try
                {
                    if (sessionEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
                    if (ctrl.GetState(out int state) != 0 || state != AudioSessionStateActive) continue;
                    ctrl2 = ctrl as IAudioSessionControl2;
                    if (ctrl2 == null) continue;
                    if (ctrl2.GetProcessId(out uint pid) != 0) continue;
                    if (targetPids == null || targetPids.Contains(pid))
                        return true;
                }
                finally
                {
                    ReleaseCom(ctrl2);
                    if (!ReferenceEquals(ctrl, ctrl2)) ReleaseCom(ctrl);
                }
            }
            return false;
        }
        catch { return false; }
        finally
        {
            ReleaseCom(sessionEnum);
            ReleaseCom(mgr);
            if (!ReferenceEquals(mgrObj, mgr)) ReleaseCom(mgrObj);
        }
    }

    private static bool HasActiveCaptureSessionForPids(HashSet<uint> targetPids, int role)
    {
        object enumeratorObj = null;
        IMMDeviceEnumerator enumerator = null;
        IMMDevice device = null;
        object mgrObj = null;
        IAudioSessionManager2 mgr = null;
        IAudioSessionEnumerator sessionEnum = null;

        try
        {
            var type = Type.GetTypeFromCLSID(CLSID_MMDeviceEnumerator);
            if (type == null) return false;
            enumeratorObj = Activator.CreateInstance(type);
            enumerator = enumeratorObj as IMMDeviceEnumerator;
            if (enumerator == null) return false;

            if (enumerator.GetDefaultAudioEndpoint(ECapture, role, out device) != 0 || device == null)
                return false;

            Guid iid = IID_IAudioSessionManager2;
            if (device.Activate(ref iid, CLSCTX_ALL, IntPtr.Zero, out mgrObj) != 0 || mgrObj == null)
                return false;

            mgr = mgrObj as IAudioSessionManager2;
            if (mgr == null || mgr.GetSessionEnumerator(out sessionEnum) != 0 || sessionEnum == null)
                return false;

            if (sessionEnum.GetCount(out int count) != 0) return false;
            for (int i = 0; i < count; i++)
            {
                IAudioSessionControl ctrl = null;
                IAudioSessionControl2 ctrl2 = null;
                try
                {
                    if (sessionEnum.GetSession(i, out ctrl) != 0 || ctrl == null) continue;
                    if (ctrl.GetState(out int state) != 0 || state != AudioSessionStateActive) continue;

                    ctrl2 = ctrl as IAudioSessionControl2;
                    if (ctrl2 == null) continue;
                    if (ctrl2.GetProcessId(out uint pid) != 0) continue;

                    if (targetPids == null || targetPids.Contains(pid))
                        return true;
                }
                finally
                {
                    ReleaseCom(ctrl2);
                    if (!ReferenceEquals(ctrl, ctrl2)) ReleaseCom(ctrl);
                }
            }
            return false;
        }
        catch
        {
            return false;
        }
        finally
        {
            ReleaseCom(sessionEnum);
            ReleaseCom(mgr);
            if (!ReferenceEquals(mgrObj, mgr)) ReleaseCom(mgrObj);
            ReleaseCom(device);
            ReleaseCom(enumerator);
            if (!ReferenceEquals(enumeratorObj, enumerator)) ReleaseCom(enumeratorObj);
        }
    }

    private static void ReleaseCom(object comObj)
    {
        if (comObj != null && Marshal.IsComObject(comObj))
        {
            try { Marshal.FinalReleaseComObject(comObj); } catch { }
        }
    }

    [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IMMDeviceCollection ppDevices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
    }

    [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceCollection
    {
        [PreserveSig] int GetCount(out uint pcDevices);
        [PreserveSig] int Item(uint nDevice, out IMMDevice ppDevice);
    }

    [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig] int Activate(ref Guid iid, uint dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2
    {
        [PreserveSig] int GetAudioSessionControl(IntPtr AudioSessionGuid, uint StreamFlags, out IntPtr SessionControl);
        [PreserveSig] int GetSimpleAudioVolume(IntPtr AudioSessionGuid, uint StreamFlags, out IntPtr AudioVolume);
        [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
    }

    [ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator
    {
        [PreserveSig] int GetCount(out int SessionCount);
        [PreserveSig] int GetSession(int SessionCount, out IAudioSessionControl Session);
    }

    [ComImport, Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl
    {
        [PreserveSig] int GetState(out int pRetVal);
    }

    [ComImport, Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2
    {
        [PreserveSig] int GetState(out int pRetVal);
        [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
        [PreserveSig] int GetGroupingParam(out Guid pRetVal);
        [PreserveSig] int SetGroupingParam(ref Guid Override, ref Guid EventContext);
        [PreserveSig] int RegisterAudioSessionNotification(IntPtr NewNotifications);
        [PreserveSig] int UnregisterAudioSessionNotification(IntPtr NewNotifications);
        [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        [PreserveSig] int GetProcessId(out uint pRetVal);
    }
}
