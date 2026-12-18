using System;
using System.Net;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using ZalvryxPulseX.Capture;
using ZalvryxPulseX.Http;
using ZalvryxPulseX.Input;
using ZalvryxPulseX.Native;
using ZalvryxPulseX.Ocr;
using ZalvryxPulseX.Overlay;
using ZalvryxPulseX.Safety;
using ZalvryxPulseX.Uia;

namespace ZalvryxPulseX;

internal static class Program
{
    private static async Task Main(string[] args)
    {
        Win32.SetProcessDpiAwarenessContext(Win32.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        int port = 44766;
        int parentPid = 0;
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (args[i] == "--port" && int.TryParse(args[i + 1], out int p)) port = p;
            if (args[i] == "--parent-pid" && int.TryParse(args[i + 1], out int pp)) parentPid = pp;
        }

        using var mutex = new Mutex(true, $"Local\\ZalvryxPulseX_{port}", out bool isNew);
        if (!isNew) return;

        using var cts = new CancellationTokenSource();
        using var listener = new HttpListener();
        listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        listener.Start();

        EscKillSwitch.StartParentWatchdog(parentPid, cts.Token, () => Shutdown(cts, listener));
        LiveSessionWatcher.Start(cts.Token, live => BackgroundDispatcher.GetHud().SetLiveState(live));
        var server = new LocalAuthServer(port);

        await server.RunAsync(async (path, body) =>
        {
            return path switch
            {
                "/health" or "/status" => new
                {
                    ok = true,
                    service = "ZalvryxPulseX",
                    version = "7.0.0",
                    engine = "pulse-x-skydive",
                    headless_default = true,
                    hud_supported = true,
                    auth_required = true,
                    parent_pid = parentPid,
                    esc_kill_switch = true,
                    backends = new[] { "uia_ttl_cache", "background_win32_postmessage", "background_printwindow_dxgi_fallback", "burst_pipeline_short_circuit", "skydive_hud_noactivate" }
                },
                "/windows" => new { ok = true, windows = UiaIndexerCache.ListWindows(body["title_filter"]?.GetValue<string>() ?? "") },
                "/launch" => await BackgroundDispatcher.LaunchAppAsync(body).ConfigureAwait(false),
                "/attach" => BackgroundDispatcher.AttachWindow(body),
                "/close" => BackgroundDispatcher.CloseWindow(body),
                "/find" => BackgroundDispatcher.FindTopCandidates(body),
                "/snapshot" => UiaIndexerCache.BuildSnapshotWithDiff(body),
                "/ref_act" => BackgroundDispatcher.ActOnRef(body, out _),
                "/read_text" => UiaIndexerCache.ReadWindowText(body),
                "/ocr" => await WindowsOcrEngine.ReadWindowTextOcrAsync(UiaIndexerCache.ResolveTargetHwnd(body)).ConfigureAwait(false),
                "/wait_for" => await BackgroundDispatcher.WaitForConditionAsync(body).ConfigureAwait(false),
                "/capture" => ScreenCaptureEngine.Capture(body),
                "/click" => BackgroundDispatcher.ClickBackground(body),
                "/type" => BackgroundDispatcher.TypeBackground(body, clearFirst: false),
                "/fill" => BackgroundDispatcher.TypeBackground(body, clearFirst: true),
                "/paste_prompt" => BackgroundDispatcher.PastePrompt(body),
                "/hotkey" => BackgroundDispatcher.HotkeyBackground(body),
                "/scroll" => BackgroundDispatcher.ScrollBackground(body),
                "/find_and_act" => BackgroundDispatcher.FindAndActBackground(body, out _),
                "/batch" or "/pipeline" => await BackgroundDispatcher.ExecutePipelineAsync(body).ConfigureAwait(false),
                "/hud/state" => BackgroundDispatcher.SetHudState(body),
                "/record/start" => ActionRecorder.Start(body, BackgroundDispatcher.GetHud()),
                "/record/stop" => ActionRecorder.Stop(BackgroundDispatcher.GetHud()),
                "/record/status" => ActionRecorder.Status(),
                "/tray/remote" => TrayKillSwitch.Configure(body),
                "/shutdown" => Shutdown(cts, listener),
                _ => new { ok = false, error = $"Endpoint desconocido: {path}" }
            };
        }, cts, listener).ConfigureAwait(false);
    }

    private static object Shutdown(CancellationTokenSource cts, HttpListener listener)
    {
        _ = Task.Run(async () =>
        {
            await Task.Delay(40).ConfigureAwait(false);
            try { ActionRecorder.DisposeGlobal(); } catch { }
            try { BackgroundDispatcher.DisposeHud(); } catch { }
            try { TrayKillSwitch.DisposeGlobal(); } catch { }
            try { cts.Cancel(); } catch { }
            try { listener.Stop(); } catch { }
        });
        return new { ok = true, shutting_down = true };
    }
}
