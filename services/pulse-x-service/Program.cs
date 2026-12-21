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
        BackgroundDispatcher.GetHud().EnsureStarted(); // Registers global Ctrl+Alt+Shift+P hotkey at 0% idle CPU
        LiveSessionWatcher.Start(cts.Token, live => BackgroundDispatcher.GetHud().SetLiveState(live));
        AntigravityActivityWatcher.Start(
            cts.Token,
            () => BackgroundDispatcher.GetHud().IsRecording,
            (state, icon, label, agents, realSteps) => BackgroundDispatcher.GetHud().SetHudState(state, label, isRemote: false, targetHwnd: IntPtr.Zero, ttlMs: 24000, iconKind: icon, agents: agents, source: "antigravity", externalSteps: realSteps, agentId: "antigravity"));
        var server = new LocalAuthServer(port);

        await server.RunAsync(async (path, body) =>
        {
            return path switch
            {
                "/health" or "/status" => new
                {
                    ok = true,
                    service = "ZalvryxPulseX",
                    version = "10.0.2",
                    engine = "pulse-x-skydive",
                    hud_renderer = "jelly_3d_classic",
                    headless_default = true,
                    hud_supported = true,
                    auth_required = true,
                    parent_pid = parentPid,
                    esc_kill_switch = true,
                    capture_mode_default = "auto",
                    ocr_presets = new[] { "default", "pixel_hud", "minecraft_f3" },
                    icons_3d_loaded = Hud3DIconRenderer.Loaded3DIconCount,
                    strips_3d_loaded = Hud3DIconRenderer.Loaded3DStripCount,
                    pulse_config = PulseConfigManager.ToJsonDto(PulseConfigManager.Load()),
                    backends = new[] { "semantic_understand_uia_ocr", "uia_ttl_cache", "background_win32_postmessage", "auto_foreground_dxgi_fallback", "pixel_hud_ocr", "single_capture_grid_scan", "burst_pipeline_short_circuit", "skydive_gemini_bezier_hud_v10" }
                },
                "/config" or "/hud/config" => body.Count == 0
                    ? new { ok = true, config = PulseConfigManager.ToJsonDto(PulseConfigManager.Load(forceDisk: true)) }
                    : new { ok = true, config = BackgroundDispatcher.GetHud().ApplyConfig(PulseConfigManager.Update(body), showFeedback: body["show_feedback"]?.GetValue<bool>() ?? false) },
                "/hud/toggle" => new
                {
                    ok = true,
                    config = BackgroundDispatcher.GetHud().ApplyConfig(
                        PulseConfigManager.Update(body.Count > 0 ? body : new JsonObject { ["toggle"] = true }),
                        showFeedback: true)
                },
                "/windows" => new { ok = true, windows = UiaIndexerCache.ListWindows(body["title_filter"]?.GetValue<string>() ?? "", body["include_hud"]?.GetValue<bool>() ?? false) },
                "/launch" => await BackgroundDispatcher.LaunchAppAsync(body).ConfigureAwait(false),
                "/attach" => BackgroundDispatcher.AttachWindow(body),
                "/focus" => BackgroundDispatcher.FocusWindow(body),
                "/close" => BackgroundDispatcher.CloseWindow(body),
                "/find" => BackgroundDispatcher.FindTopCandidates(body),
                "/find_target" => await BackgroundDispatcher.FindTargetUnifiedAsync(body).ConfigureAwait(false),
                "/understand" => await SemanticUnderstandEngine.UnderstandAsync(body).ConfigureAwait(false),
                "/snapshot" => UiaIndexerCache.BuildSnapshotWithDiff(body),
                "/ref_act" => BackgroundDispatcher.ActOnRef(body, out _),
                "/read_text" => UiaIndexerCache.ReadWindowText(body),
                "/ocr" => await WindowsOcrEngine.ReadWindowTextOcrAsync(
                    string.Equals(body["space"]?.GetValue<string>(), "screen", StringComparison.OrdinalIgnoreCase) &&
                    body["hwnd"] == null &&
                    string.IsNullOrWhiteSpace(body["window_title"]?.GetValue<string>() ?? body["window"]?.GetValue<string>() ?? "")
                        ? IntPtr.Zero
                        : UiaIndexerCache.ResolveTargetHwnd(body),
                    body["compact"]?.GetValue<bool>() ?? false,
                    body["include_words"]?.GetValue<bool>() ?? false,
                    body["include_text"]?.GetValue<bool>() ?? false,
                    body["capture_mode"]?.GetValue<string>() ?? "auto",
                    body["preset"]?.GetValue<string>() ?? "default",
                    body["region"] is JsonObject regObj
                        ? new System.Drawing.Rectangle(
                            regObj["x"]?.GetValue<int>() ?? 0,
                            regObj["y"]?.GetValue<int>() ?? 0,
                            Math.Max(8, regObj["w"]?.GetValue<int>() ?? regObj["width"]?.GetValue<int>() ?? 100),
                            Math.Max(8, regObj["h"]?.GetValue<int>() ?? regObj["height"]?.GetValue<int>() ?? 100))
                        : null,
                    body["numeric_mode"]?.GetValue<bool>() ?? false
                ).ConfigureAwait(false),
                "/wait_for" => await BackgroundDispatcher.WaitForConditionAsync(body).ConfigureAwait(false),
                "/capture" => ScreenCaptureEngine.Capture(body),
                "/scene_map" => FastVisionEngine.SceneMap(body),
                "/find_color_blobs" => FastVisionEngine.FindColorBlobs(body),
                "/capture_diff" => FastVisionEngine.CaptureDiff(body),
                "/find_hotbar" => FastVisionEngine.FindHotbar(body),
                "/live/start" => LiveFrameHub.Start(body),
                "/live/stop" => LiveFrameHub.Stop(),
                "/live/status" => LiveFrameHub.Status(),
                "/live/frame" or "/live/peek" => await LiveFrameHub.GetFrameAsync(body).ConfigureAwait(false),
                "/live/wait_for_change" => await LiveFrameHub.WaitForChangeAsync(body).ConfigureAwait(false),
                "/live/watch" => await LiveFrameHub.WatchAsync(body).ConfigureAwait(false),
                "/scan_regions" => await GameVisionEngine.ScanRegionsAsync(body).ConfigureAwait(false),
                "/cursor" or "/mouse_position" => BackgroundDispatcher.GetCursorState(
                    (body.ContainsKey("hwnd") || body.ContainsKey("window_title") || body.ContainsKey("title"))
                        ? UiaIndexerCache.ResolveTargetHwnd(body)
                        : IntPtr.Zero,
                    body["space"]?.GetValue<string>()),
                "/click" => BackgroundDispatcher.ClickBackground(body),
                "/mouse_move" => BackgroundDispatcher.MouseMove(body),
                "/mouse_move_relative" => BackgroundDispatcher.MouseMoveRelative(body),
                "/mouse_down" => BackgroundDispatcher.MouseButtonAction(body, isDown: true),
                "/mouse_up" => BackgroundDispatcher.MouseButtonAction(body, isDown: false),
                "/mouse_drag" => BackgroundDispatcher.MouseDrag(body),
                "/mouse_hold" => await BackgroundDispatcher.MouseHoldAsync(body).ConfigureAwait(false),
                "/mouse_wheel" => BackgroundDispatcher.ScrollBackground(body),
                "/key_hold" => await BackgroundDispatcher.KeyHoldAsync(body).ConfigureAwait(false),
                "/hold/cancel" or "/hold_cancel" => HoldManager.CancelHold(body["hold_id"]?.GetValue<string>()),
                "/hold/status" or "/hold_status" => HoldManager.GetStatus(),
                "/type" => BackgroundDispatcher.TypeBackground(body, clearFirst: false),
                "/type_instant" => BackgroundDispatcher.TypeInstant(body),
                "/fill" => BackgroundDispatcher.TypeBackground(body, clearFirst: true),
                "/paste_prompt" => BackgroundDispatcher.PastePrompt(body),
                "/hotkey" => BackgroundDispatcher.HotkeyBackground(body),
                "/scroll" => BackgroundDispatcher.ScrollBackground(body),
                "/find_and_act" => BackgroundDispatcher.FindAndActBackground(body, out _),
                "/batch" or "/pipeline" => await BackgroundDispatcher.ExecutePipelineAsync(body).ConfigureAwait(false),
                "/hud/state" => BackgroundDispatcher.SetHudState(body),
                "/hud/status" => BackgroundDispatcher.GetHudStatus(),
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
            try { HoldManager.CancelHold(); } catch { }
            try { LiveFrameHub.DisposeGlobal(); } catch { }
            try { ActionRecorder.DisposeGlobal(); } catch { }
            try { BackgroundDispatcher.DisposeHud(); } catch { }
            try { TrayKillSwitch.DisposeGlobal(); } catch { }
            try { cts.Cancel(); } catch { }
            try { listener.Stop(); } catch { }
        });
        return new { ok = true, shutting_down = true };
    }
}
