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
    public static double FuzzyMatchScore(string a, string b)
    {
        string s1 = UiaIndexerCache.NormalizeMatchText(a);
        string s2 = UiaIndexerCache.NormalizeMatchText(b);
        if (s1.Length == 0 || s2.Length == 0) return s1 == s2 ? 1.0 : 0.0;
        if (s1 == s2) return 1.0;

        int len1 = s1.Length;
        int len2 = s2.Length;
        int matchWindow = Math.Max(0, Math.Max(len1, len2) / 2 - 1);

        var matched1 = new bool[len1];
        var matched2 = new bool[len2];
        int matches = 0;

        for (int i = 0; i < len1; i++)
        {
            int start = Math.Max(0, i - matchWindow);
            int end = Math.Min(i + matchWindow + 1, len2);
            for (int j = start; j < end; j++)
            {
                if (matched2[j] || s1[i] != s2[j]) continue;
                matched1[i] = true;
                matched2[j] = true;
                matches++;
                break;
            }
        }
        if (matches == 0) return 0.0;

        int transpositions = 0;
        int k = 0;
        for (int i = 0; i < len1; i++)
        {
            if (!matched1[i]) continue;
            while (!matched2[k]) k++;
            if (s1[i] != s2[k]) transpositions++;
            k++;
        }

        double m = matches;
        double jaro = (m / len1 + m / len2 + (m - transpositions / 2.0) / m) / 3.0;
        int prefix = 0;
        int maxPrefix = Math.Min(4, Math.Min(len1, len2));
        for (int i = 0; i < maxPrefix && s1[i] == s2[i]; i++) prefix++;
        return jaro + prefix * 0.1 * (1.0 - jaro);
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

        // 1. Fast UIA cache check first
        var uiaCached = UiaIndexerCache.FindCandidates(hwnd, query, typeFilter, 1, forceRefresh: false);
        if (uiaCached.Count > 0)
        {
            var c = uiaCached[0];
            return new
            {
                ok = true,
                backend_used = "uia_cache",
                hwnd = (long)hwnd,
                query,
                matched = c.Name,
                @ref = "@" + c.RefId,
                bbox = new { x = c.X, y = c.Y, width = c.Width, height = c.Height },
                center = new { x = c.CenterX, y = c.CenterY },
                elapsed_ms = sw.ElapsedMilliseconds
            };
        }

        // 2. Simultaneous live UIA refresh + in-memory Windows.Media.Ocr search (accent-insensitive fuzzy)
        var uiaLiveTask = Task.Run(() => UiaIndexerCache.FindCandidates(hwnd, query, typeFilter, 1, forceRefresh: true));
        var ocrTask = WindowsOcrEngine.FindTextBoxAsync(hwnd, query);
        await Task.WhenAll(uiaLiveTask, ocrTask).ConfigureAwait(false);

        var uiaLive = uiaLiveTask.Result;
        if (uiaLive.Count > 0)
        {
            var c = uiaLive[0];
            return new
            {
                ok = true,
                backend_used = "uia_live",
                hwnd = (long)hwnd,
                query,
                matched = c.Name,
                @ref = "@" + c.RefId,
                bbox = new { x = c.X, y = c.Y, width = c.Width, height = c.Height },
                center = new { x = c.CenterX, y = c.CenterY },
                elapsed_ms = sw.ElapsedMilliseconds
            };
        }

        var ocrBox = ocrTask.Result;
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
        string rawRef = b["ref"]?.ToString()?.Trim() ?? "";
        string act = (b["act"]?.GetValue<string>() ?? b["do"]?.GetValue<string>() ?? "click").ToLowerInvariant();

        if (!UiaIndexerCache.TryResolveRef(hwndKey, rawRef, out var item, out string errCode, out string errMsg))
            return new { ok = false, error_code = errCode, error = errMsg, hwnd = hwndKey };
        targetBox = new Rectangle(item.X, item.Y, item.Width, item.Height);

        object comPattern = null;
        try
        {
            if (act == "type" || act == "fill")
            {
                string text = b["text"]?.GetValue<string>() ?? "";
                if (item.Element != null && item.Element.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp && !vp.Current.IsReadOnly)
                {
                    comPattern = vpObj;
                    vp.SetValue(text);
                    UiaIndexerCache.Invalidate(hwndKey);
                    return new { ok = true, @ref = rawRef, act, backend_used = "ref_uia_value_direct" };
                }
                return TypeBackground(new JsonObject { ["hwnd"] = hwndKey, ["x"] = item.CenterX, ["y"] = item.CenterY, ["text"] = text }, clearFirst: act == "fill");
            }
            if (act == "click")
            {
                if (item.Element != null && item.Element.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv)
                {
                    comPattern = invObj;
                    inv.Invoke();
                    UiaIndexerCache.Invalidate(hwndKey);
                    return new { ok = true, @ref = rawRef, act, backend_used = "ref_uia_invoke_direct" };
                }
                return ClickBackground(new JsonObject { ["hwnd"] = hwndKey, ["x"] = item.CenterX, ["y"] = item.CenterY });
            }
        }
        catch { }
        finally
        {
            if (comPattern != null && Marshal.IsComObject(comPattern))
            {
                try { Marshal.FinalReleaseComObject(comPattern); } catch { }
            }
        }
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

        object comPattern = null;
        try
        {
            Win32.GetCursorPos(out var pb);
            IntPtr fb = Win32.GetForegroundWindow();
            if ((act == "type" || act == "fill") && elItem.Element != null &&
                elItem.Element.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp && !vp.Current.IsReadOnly)
            {
                comPattern = vpObj;
                vp.SetValue(b["text"]?.GetValue<string>() ?? "");
                UiaIndexerCache.Invalidate((long)hwnd, removeSnapshot: true);
                Win32.GetCursorPos(out var pa);
                return new { ok = true, act, hwnd = (long)hwnd, matched = elItem.Name, backend_used = "background_uia_value_direct", physical_cursor_moved = pb.X != pa.X || pb.Y != pa.Y, foreground_window_changed = fb != Win32.GetForegroundWindow() };
            }
            if (act == "click" && elItem.Element != null &&
                elItem.Element.TryGetCurrentPattern(SWA.InvokePattern.Pattern, out object invObj) && invObj is SWA.InvokePattern inv)
            {
                comPattern = invObj;
                inv.Invoke();
                UiaIndexerCache.Invalidate((long)hwnd, removeSnapshot: true);
                Win32.GetCursorPos(out var pa);
                return new { ok = true, act, hwnd = (long)hwnd, matched = elItem.Name, backend_used = "background_uia_invoke_direct", physical_cursor_moved = pb.X != pa.X || pb.Y != pa.Y, foreground_window_changed = fb != Win32.GetForegroundWindow() };
            }
        }
        catch { }
        finally
        {
            if (comPattern != null && Marshal.IsComObject(comPattern))
            {
                try { Marshal.FinalReleaseComObject(comPattern); } catch { }
            }
        }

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

        string hudEnv = (Environment.GetEnvironmentVariable("ZULVAKO_PULSE_HUD") ?? "").Trim().ToLowerInvariant();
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
                else if (s["ref"] != null || (s["target"]?.GetValue<string>()?.TrimStart().StartsWith("@") ?? false))
                {
                    if (s["ref"] == null) s["ref"] = s["target"]?.DeepClone();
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

}
