using System;
using System.Diagnostics;
using System.Threading;
using System.Threading.Tasks;
using ZulvakoPulseX.Native;

namespace ZulvakoPulseX.Safety;

internal static class EscKillSwitch
{
    public static bool IsEscapePressed() => (Win32.GetAsyncKeyState(0x1B) & 0x8000) != 0;

    public static void StartParentWatchdog(int parentPid, CancellationToken ct, Action onParentExit)
    {
        if (parentPid <= 0) return;
        _ = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    using var p = Process.GetProcessById(parentPid);
                    if (p.HasExited)
                    {
                        onParentExit();
                        return;
                    }
                }
                catch
                {
                    onParentExit();
                    return;
                }
                await Task.Delay(500, ct).ConfigureAwait(false);
            }
        }, ct);
    }
}
