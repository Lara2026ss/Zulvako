using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

namespace ZalvryxPulseX.Overlay;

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
        string mode = (Environment.GetEnvironmentVariable("ZALVRYX_LIVE_WATCHER") ?? "auto").Trim().ToLowerInvariant();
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
                    await Task.Delay(1500, ct).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    return;
                }
            }
        }, ct);
    }

    private static HashSet<uint> GetAntigravityPids()
    {
        var pids = new HashSet<uint>();
        foreach (var p in Process.GetProcesses())
        {
            try
            {
                string name = p.ProcessName ?? "";
                string title = "";
                try { title = p.MainWindowTitle ?? ""; } catch { }
                if (name.Contains("antigravity", StringComparison.OrdinalIgnoreCase) ||
                    title.Contains("antigravity", StringComparison.OrdinalIgnoreCase))
                {
                    pids.Add((uint)p.Id);
                }
            }
            catch { }
            finally
            {
                p.Dispose();
            }
        }
        return pids;
    }

    private static bool CheckAntigravityLiveActive(bool forceMode)
    {
        var pids = GetAntigravityPids();
        if (pids.Count == 0) return false;

        if (HasActiveCaptureSessionForPids(pids, ECommunications)) return true;
        if (HasActiveCaptureSessionForPids(pids, EMultimedia)) return true;
        return forceMode && HasActiveCaptureSessionForPids(null, ECommunications);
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
        [PreserveSig] int EnumAudioEndpoints(int dataFlow, uint dwStateMask, out IntPtr ppDevices);
        [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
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
