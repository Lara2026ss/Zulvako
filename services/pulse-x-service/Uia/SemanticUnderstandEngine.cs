using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.Linq;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using SWA = System.Windows.Automation;
using SWF = System.Windows.Forms;
using ZalvryxPulseX.Native;
using ZalvryxPulseX.Ocr;

namespace ZalvryxPulseX.Uia;

internal sealed class SemanticElementItem
{
    public int RefNum;
    public string Role = "control";
    public string ControlType = "";
    public string Name = "";
    public string Text = "";
    public string Value = "";
    public string Placeholder = "";
    public string AutomationId = "";
    public string Shortcut = "";
    public string Section = "content";
    public string Source = "uia"; // uia | uia+ocr | ocr_only
    public bool Enabled = true;
    public bool Focused;
    public bool Selected;
    public bool Checked;
    public bool Expanded;
    public bool Editable;
    public bool Interactive;
    public int X;
    public int Y;
    public int W;
    public int H;
    public int Cx;
    public int Cy;
    public int Nx;
    public int Ny;
    public SWA.AutomationElement Element;
}

/// <summary>
/// Full semantic Windows perception engine for non-pixel / remote LLM agents (Gemini App & Code Mode).
/// Fuses live Windows UI Automation (UIA) + in-memory Windows.Media.Ocr + spatial layout sections
/// into @1..@N clickable references and a compact ~600-1800 char readable_outline in one fast call.
/// </summary>
internal static class SemanticUnderstandEngine
{
    private static string MapRole(string uiaType, bool editable)
    {
        string t = (uiaType ?? "").Trim().ToLowerInvariant();
        return t switch
        {
            "button" or "splitbutton" => "button",
            "edit" => "input",
            "document" => editable ? "editor" : "document",
            "text" => "text",
            "menuitem" => "menuitem",
            "tabitem" => "tab",
            "checkbox" => "checkbox",
            "radiobutton" => "radio",
            "combobox" => "combobox",
            "listitem" => "listitem",
            "hyperlink" => "link",
            "treeitem" => "treeitem",
            "slider" => "slider",
            _ => string.IsNullOrEmpty(t) ? "control" : t
        };
    }

    private static bool IsInteractiveRole(string role) =>
        role is "button" or "input" or "editor" or "menuitem" or "tab" or "checkbox" or "radio" or "combobox" or "listitem" or "link" or "treeitem" or "slider";

    private static string InferSection(int cx, int cy, int w, int h, Rectangle winRect, Rectangle screenBounds, Rectangle workArea, string role, string parentType)
    {
        // Taskbar check (outside workArea inside screenBounds)
        if (cy >= workArea.Bottom || cy < workArea.Top || cx < workArea.Left || cx >= workArea.Right)
        {
            if (screenBounds.Contains(cx, cy)) return "taskbar";
        }

        if (!string.IsNullOrEmpty(parentType))
        {
            string pt = parentType.ToLowerInvariant();
            if (pt.Contains("window") && w < winRect.Width * 0.88 && h < winRect.Height * 0.82 && w > 120 && h > 80)
                return "dialog";
            if (pt.Contains("menubar") || pt.Contains("menu")) return "menu";
            if (pt.Contains("toolbar")) return "toolbar";
            if (pt.Contains("statusbar")) return "statusbar";
            if (pt.Contains("titlebar")) return "titlebar";
        }

        if (winRect.Width <= 0 || winRect.Height <= 0) return "content";

        double relX = (cx - winRect.Left) / (double)Math.Max(1, winRect.Width);
        double relY = (cy - winRect.Top) / (double)Math.Max(1, winRect.Height);
        int pxFromTop = cy - winRect.Top;
        int pxFromBot = winRect.Bottom - cy;

        if (pxFromTop >= 0 && pxFromTop <= 42)
            return role == "tab" ? "toolbar" : "titlebar";
        if (pxFromTop > 42 && pxFromTop <= 96 && (role is "menuitem" or "button" or "tab" or "combobox" or "input"))
            return role == "menuitem" ? "menu" : "toolbar";
        if (pxFromBot >= 0 && pxFromBot <= 34 && winRect.Height >= 260)
            return "statusbar";
        if (relX >= 0.0 && relX <= 0.22 && winRect.Width >= 680 && relY > 0.10 && relY < 0.94 && w <= winRect.Width * 0.26)
            return "sidebar";

        return "content";
    }

    private static double ComputeIoU(int ax, int ay, int aw, int ah, int bx, int by, int bw, int bh)
    {
        int x1 = Math.Max(ax, bx);
        int y1 = Math.Max(ay, by);
        int x2 = Math.Min(ax + aw, bx + bw);
        int y2 = Math.Min(ay + ah, by + bh);
        if (x2 <= x1 || y2 <= y1) return 0.0;
        double inter = (double)(x2 - x1) * (y2 - y1);
        double union = (double)aw * ah + (double)bw * bh - inter;
        return union > 0 ? inter / union : 0.0;
    }

    private static List<SemanticElementItem> WalkSemanticUia(IntPtr hwnd, Rectangle winRect, Rectangle screenBounds, Rectangle workArea, int maxScan = 200, int watchdogMs = 1400)
    {
        if (hwnd == IntPtr.Zero) return new List<SemanticElementItem>();
        using var cts = new CancellationTokenSource(watchdogMs);
        var ct = cts.Token;
        var task = Task.Run(() =>
        {
            var list = new List<SemanticElementItem>();
            try
            {
                var root = SWA.AutomationElement.FromHandle(hwnd);
                if (root == null) return list;

                var cond = new SWA.AndCondition(
                    new SWA.PropertyCondition(SWA.AutomationElement.IsOffscreenProperty, false),
                    new SWA.OrCondition(
                        new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.Button),
                        new SWA.PropertyCondition(SWA.AutomationElement.ControlTypeProperty, SWA.ControlType.SplitButton),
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

                var all = root.FindAll(SWA.TreeScope.Descendants, cond);
                foreach (SWA.AutomationElement el in all)
                {
                    if (ct.IsCancellationRequested || list.Count >= maxScan) break;
                    try
                    {
                        var c = el.Current;
                        var r = c.BoundingRectangle;
                        if (r.Width < 3 || r.Height < 3 || double.IsInfinity(r.Width) || double.IsNaN(r.X)) continue;

                        int x = (int)Math.Round(r.X);
                        int y = (int)Math.Round(r.Y);
                        int w = Math.Max(1, (int)Math.Round(r.Width));
                        int h = Math.Max(1, (int)Math.Round(r.Height));
                        int cx = x + w / 2;
                        int cy = y + h / 2;

                        string uiaType = (c.ControlType?.ProgrammaticName ?? "").Replace("ControlType.", "");
                        string name = (c.Name ?? "").Trim();
                        string aid = (c.AutomationId ?? "").Trim();
                        string help = (c.HelpText ?? "").Trim();
                        string shortcut = !string.IsNullOrWhiteSpace(c.AcceleratorKey) ? c.AcceleratorKey.Trim()
                            : (!string.IsNullOrWhiteSpace(c.AccessKey) ? c.AccessKey.Trim() : "");

                        string val = "";
                        bool editable = uiaType.Equals("Edit", StringComparison.OrdinalIgnoreCase);
                        if (el.TryGetCurrentPattern(SWA.ValuePattern.Pattern, out object vpObj) && vpObj is SWA.ValuePattern vp)
                        {
                            try
                            {
                                val = (vp.Current.Value ?? "").Trim();
                                if (!vp.Current.IsReadOnly) editable = true;
                            }
                            catch { }
                        }

                        bool selected = false;
                        if (el.TryGetCurrentPattern(SWA.SelectionItemPattern.Pattern, out object selObj) && selObj is SWA.SelectionItemPattern sp)
                        {
                            try { selected = sp.Current.IsSelected; } catch { }
                        }

                        bool isChecked = false;
                        if (el.TryGetCurrentPattern(SWA.TogglePattern.Pattern, out object togObj) && togObj is SWA.TogglePattern tp)
                        {
                            try { isChecked = tp.Current.ToggleState == SWA.ToggleState.On; } catch { }
                        }

                        bool expanded = false;
                        if (el.TryGetCurrentPattern(SWA.ExpandCollapsePattern.Pattern, out object expObj) && expObj is SWA.ExpandCollapsePattern ep)
                        {
                            try { expanded = ep.Current.ExpandCollapseState == SWA.ExpandCollapseState.Expanded; } catch { }
                        }

                        string role = MapRole(uiaType, editable);
                        bool interactive = IsInteractiveRole(role);

                        // Keep unlabeled interactive controls so OCR fusion can label them! Skip completely empty non-interactive StaticText.
                        if (!interactive && string.IsNullOrEmpty(name) && string.IsNullOrEmpty(val) && string.IsNullOrEmpty(aid))
                            continue;

                        if (val.Length > 180) val = val[..177] + "...";
                        if (name.Length > 160) name = name[..157] + "...";

                        string parentType = "";
                        try
                        {
                            var parent = SWA.TreeWalker.ControlViewWalker.GetParent(el);
                            if (parent != null && parent != root)
                                parentType = (parent.Current.ControlType?.ProgrammaticName ?? "").Replace("ControlType.", "");
                        }
                        catch { }

                        string section = InferSection(cx, cy, w, h, winRect, screenBounds, workArea, role, parentType);

                        list.Add(new SemanticElementItem
                        {
                            Role = role,
                            ControlType = uiaType,
                            Name = name,
                            Text = !string.IsNullOrEmpty(name) ? name : val,
                            Value = val,
                            Placeholder = help,
                            AutomationId = aid,
                            Shortcut = shortcut,
                            Section = section,
                            Source = "uia",
                            Enabled = c.IsEnabled,
                            Focused = c.HasKeyboardFocus,
                            Selected = selected,
                            Checked = isChecked,
                            Expanded = expanded,
                            Editable = editable,
                            Interactive = interactive,
                            X = x,
                            Y = y,
                            W = w,
                            H = h,
                            Cx = cx,
                            Cy = cy,
                            Element = el
                        });
                    }
                    catch { }
                }
            }
            catch { }
            return list;
        }, ct);

        if (task.Wait(watchdogMs)) return task.Result;
        cts.Cancel();
        return new List<SemanticElementItem>();
    }

    public static async Task<object> UnderstandAsync(JsonObject b)
    {
        var totalSw = Stopwatch.StartNew();
        string scope = (b["scope"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        bool hasExplicitWin = b["hwnd"] != null || !string.IsNullOrWhiteSpace(b["window_title"]?.GetValue<string>() ?? b["window"]?.GetValue<string>() ?? "");
        if (string.IsNullOrEmpty(scope))
            scope = hasExplicitWin ? "window" : "foreground";

        bool includeOcr = b["include_ocr"]?.GetValue<bool>() ?? true;
        bool interactiveOnly = b["interactive_only"]?.GetValue<bool>() ?? false;
        int maxElements = Math.Clamp(b["max_elements"]?.GetValue<int>() ?? 90, 10, 220);
        int maxOutlineChars = Math.Clamp(b["max_outline_chars"]?.GetValue<int>() ?? 1800, 400, 6000);
        string reqSpace = (b["space"]?.GetValue<string>() ?? "screen").Trim().ToLowerInvariant();

        IntPtr fgHwnd = Win32.GetForegroundWindow();
        IntPtr targetHwnd = scope == "screen" && !hasExplicitWin
            ? fgHwnd
            : UiaIndexerCache.ResolveTargetHwnd(b);
        if (targetHwnd == IntPtr.Zero) targetHwnd = fgHwnd;

        var screen = targetHwnd != IntPtr.Zero ? SWF.Screen.FromHandle(targetHwnd) : (SWF.Screen.PrimaryScreen ?? SWF.Screen.AllScreens.FirstOrDefault());
        var screenBounds = screen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
        var workArea = screen?.WorkingArea ?? new Rectangle(0, 0, 1920, 1040);

        float dpiScale = 1.0f;
        try
        {
            if (targetHwnd != IntPtr.Zero)
            {
                uint dpi = Win32.GetDpiForWindow(targetHwnd);
                if (dpi >= 96) dpiScale = (float)Math.Round(dpi / 96.0, 2);
            }
        }
        catch { }

        Rectangle winRect = screenBounds;
        string winTitle = "";
        string procName = "";
        uint winPid = 0;
        bool isMaximized = false;
        bool isMinimized = false;

        if (targetHwnd != IntPtr.Zero)
        {
            if (Win32.GetWindowRect(targetHwnd, out var wr) && wr.Width > 0 && wr.Height > 0)
                winRect = new Rectangle(wr.left, wr.top, wr.Width, wr.Height);
            int tLen = Win32.GetWindowTextLength(targetHwnd);
            if (tLen > 0)
            {
                var tsb = new StringBuilder(tLen + 1);
                Win32.GetWindowText(targetHwnd, tsb, tsb.Capacity);
                winTitle = tsb.ToString();
            }
            Win32.GetWindowThreadProcessId(targetHwnd, out winPid);
            if (winPid > 0)
            {
                try { procName = Process.GetProcessById((int)winPid).ProcessName; } catch { }
            }
            isMaximized = Win32.IsZoomed(targetHwnd) || (winRect.Width >= workArea.Width && winRect.Height >= workArea.Height);
            isMinimized = Win32.IsIconic(targetHwnd);
        }

        // Other visible windows summary
        var allWindows = UiaIndexerCache.ListWindows("", includeHud: false);
        var otherWindows = new List<object>();
        foreach (var w in allWindows)
        {
            if ((long)w["hwnd"] == (long)targetHwnd) continue;
            if (otherWindows.Count >= 10) break;
            otherWindows.Add(new
            {
                hwnd = w["hwnd"],
                title = w["title"],
                process = w["process"],
                is_minimized = w["is_minimized"],
                rect = w["rect"]
            });
        }

        // Run UIA semantic extraction and in-memory Windows OCR CONCURRENTLY for <350ms latency
        IntPtr ocrTarget = scope == "screen" ? IntPtr.Zero : targetHwnd;
        var uiaTask = Task.Run(() => WalkSemanticUia(targetHwnd, winRect, screenBounds, workArea, maxScan: Math.Max(maxElements * 2, 160)));
        var ocrTask = includeOcr
            ? WindowsOcrEngine.RecognizeWindowAsync(ocrTarget, reqCaptureMode: "auto", preset: "default")
            : Task.FromResult((ok: false, text: "", lines: new List<OcrLineBox>(), words: new List<OcrWordBox>(), language: "", captureMode: "skipped", captureMs: 0L, ocrMs: 0L, error: (string)null));

        await Task.WhenAll(uiaTask, ocrTask).ConfigureAwait(false);
        var uiaItems = uiaTask.Result;
        var ocrRes = ocrTask.Result;

        int uiaCountBefore = uiaItems.Count;
        int ocrMergedCount = 0;
        int ocrOnlyCount = 0;

        // Fuse OCR lines into unlabeled UIA controls or emit new clickable ocr_only elements
        if (ocrRes.ok && ocrRes.lines.Count > 0)
        {
            var consumedOcr = new bool[ocrRes.lines.Count];

            // Pass 1: enrich UIA controls missing Name/Text or check overlap to prevent duplicates
            for (int oi = 0; oi < ocrRes.lines.Count; oi++)
            {
                var ln = ocrRes.lines[oi];
                string oText = (ln.Text ?? "").Trim();
                if (oText.Length == 0) { consumedOcr[oi] = true; continue; }

                SemanticElementItem bestMatch = null;
                double bestScore = 0.0;

                foreach (var ui in uiaItems)
                {
                    bool centerInside = ln.CenterX >= ui.X - 4 && ln.CenterX <= ui.X + ui.W + 4 &&
                                        ln.CenterY >= ui.Y - 4 && ln.CenterY <= ui.Y + ui.H + 4;
                    double iou = ComputeIoU(ln.X, ln.Y, ln.Width, ln.Height, ui.X, ui.Y, ui.W, ui.H);
                    double dist = double.Hypot(ln.CenterX - ui.Cx, ln.CenterY - ui.Cy);

                    string normO = UiaIndexerCache.NormalizeMatchText(oText);
                    string normU = UiaIndexerCache.NormalizeMatchText(ui.Text);
                    bool sameText = !string.IsNullOrEmpty(normO) && !string.IsNullOrEmpty(normU) &&
                                    (normO == normU || normU.Contains(normO) || normO.Contains(normU));

                    if (sameText && (centerInside || iou >= 0.12 || dist <= 38))
                    {
                        consumedOcr[oi] = true;
                        break;
                    }

                    if (centerInside || iou >= 0.22)
                    {
                        // Prefer smaller tightest container control
                        double areaPenalty = Math.Max(1.0, (ui.W * ui.H) / (double)Math.Max(1, winRect.Width * winRect.Height));
                        if (areaPenalty > 0.45) continue; // Don't merge into giant root panes
                        double score = (iou + (centerInside ? 0.5 : 0.0)) / (0.1 + areaPenalty);
                        if (score > bestScore)
                        {
                            bestScore = score;
                            bestMatch = ui;
                        }
                    }
                }

                if (!consumedOcr[oi] && bestMatch != null)
                {
                    if (string.IsNullOrWhiteSpace(bestMatch.Text))
                    {
                        bestMatch.Text = oText;
                        if (string.IsNullOrWhiteSpace(bestMatch.Name)) bestMatch.Name = oText;
                        bestMatch.Source = "uia+ocr";
                        ocrMergedCount++;
                    }
                    else if (!UiaIndexerCache.NormalizeMatchText(bestMatch.Text).Contains(UiaIndexerCache.NormalizeMatchText(oText))
                             && bestMatch.Text.Length + oText.Length < 120)
                    {
                        bestMatch.Text = $"{bestMatch.Text} ({oText})";
                        bestMatch.Source = "uia+ocr";
                        ocrMergedCount++;
                    }
                    consumedOcr[oi] = true;
                }
            }

            // Pass 2: add remaining visible OCR lines as clickable ocr_only elements (Canvas/Electron/Chrome/Games)
            for (int oi = 0; oi < ocrRes.lines.Count; oi++)
            {
                if (consumedOcr[oi]) continue;
                var ln = ocrRes.lines[oi];
                string oText = (ln.Text ?? "").Trim();
                if (oText.Length < 1) continue;
                if (oText.Length > 150) oText = oText[..147] + "...";

                string sec = InferSection(ln.CenterX, ln.CenterY, ln.Width, ln.Height, winRect, screenBounds, workArea, "ocr_text", "");
                uiaItems.Add(new SemanticElementItem
                {
                    Role = "ocr_text",
                    ControlType = "OcrText",
                    Name = oText,
                    Text = oText,
                    Section = sec,
                    Source = "ocr_only",
                    Enabled = true,
                    Interactive = true, // Clickable via @N coordinates!
                    X = ln.X,
                    Y = ln.Y,
                    W = ln.Width,
                    H = ln.Height,
                    Cx = ln.CenterX,
                    Cy = ln.CenterY,
                    Element = null
                });
                ocrOnlyCount++;
            }
        }

        // Filter out unlabeled empty controls that even OCR couldn't label (unless focused/editable input)
        var filtered = new List<SemanticElementItem>(uiaItems.Count);
        foreach (var el in uiaItems)
        {
            bool hasAnyLabel = !string.IsNullOrWhiteSpace(el.Text) || !string.IsNullOrWhiteSpace(el.Name) ||
                               !string.IsNullOrWhiteSpace(el.Value) || !string.IsNullOrWhiteSpace(el.Placeholder) ||
                               !string.IsNullOrWhiteSpace(el.AutomationId);
            if (!hasAnyLabel && !el.Editable && !el.Focused) continue;
            if (interactiveOnly && !el.Interactive) continue;
            filtered.Add(el);
        }

        // Sort spatially: visual row buckets (~16px) top -> bottom, then left -> right
        filtered.Sort((a, b) =>
        {
            int rowA = a.Cy / 16;
            int rowB = b.Cy / 16;
            if (rowA != rowB) return rowA.CompareTo(rowB);
            return a.Cx.CompareTo(b.Cx);
        });

        if (filtered.Count > maxElements)
            filtered = filtered.GetRange(0, maxElements);

        // Coordinate normalization space (default "screen" so desktop.mouse.click(nx, ny, { normalized: true }) works with zero offset)
        bool useWinSpace = reqSpace == "window" && winRect.Width > 0 && winRect.Height > 0;
        Rectangle spaceRect = useWinSpace ? winRect : screenBounds;
        string effSpace = useWinSpace ? "window" : "screen";

        // Assign @1..@N references and register directly into UiaIndexerCache so @N works in pulse() / ActOnRef!
        var snapToRegister = new List<CachedSnapItem>(filtered.Count);
        var elementsJson = new List<object>(filtered.Count);

        for (int i = 0; i < filtered.Count; i++)
        {
            var el = filtered[i];
            el.RefNum = i + 1;
            el.Nx = Math.Clamp((int)Math.Round((el.Cx - spaceRect.Left) * 1000.0 / Math.Max(1, spaceRect.Width)), 0, 1000);
            el.Ny = Math.Clamp((int)Math.Round((el.Cy - spaceRect.Top) * 1000.0 / Math.Max(1, spaceRect.Height)), 0, 1000);

            snapToRegister.Add(new CachedSnapItem
            {
                RefId = el.RefNum,
                Key = $"{el.ControlType}|{el.AutomationId}|{el.Text}",
                Type = el.ControlType,
                Name = !string.IsNullOrEmpty(el.Name) ? el.Name : el.Text,
                Id = el.AutomationId,
                Value = el.Value,
                Enabled = el.Enabled,
                X = el.X,
                Y = el.Y,
                Width = el.W,
                Height = el.H,
                CenterX = el.Cx,
                CenterY = el.Cy,
                Element = el.Element
            });

            elementsJson.Add(new
            {
                @ref = "@" + el.RefNum,
                role = el.Role,
                name = el.Name,
                text = el.Text,
                value = string.IsNullOrEmpty(el.Value) ? null : el.Value,
                placeholder = string.IsNullOrEmpty(el.Placeholder) ? null : el.Placeholder,
                id = string.IsNullOrEmpty(el.AutomationId) ? null : el.AutomationId,
                shortcut = string.IsNullOrEmpty(el.Shortcut) ? null : el.Shortcut,
                section = el.Section,
                source = el.Source,
                state = new
                {
                    enabled = el.Enabled,
                    focused = el.Focused,
                    selected = el.Selected,
                    @checked = el.Checked,
                    expanded = el.Expanded,
                    editable = el.Editable
                },
                bbox = new { x = el.X, y = el.Y, w = el.W, h = el.H },
                cx = el.Cx,
                cy = el.Cy,
                nx = el.Nx,
                ny = el.Ny
            });
        }

        if (targetHwnd != IntPtr.Zero)
        {
            UiaIndexerCache.RegisterSnapshotItems((long)targetHwnd, snapToRegister);
        }

        string outline = BuildReadableOutline(
            winTitle, procName, (long)targetHwnd, winRect, isMaximized, dpiScale,
            filtered, allWindows, (long)targetHwnd, maxOutlineChars);

        totalSw.Stop();

        return new
        {
            ok = true,
            scope,
            space = effSpace,
            space_rect = new { x = spaceRect.Left, y = spaceRect.Top, w = spaceRect.Width, h = spaceRect.Height },
            monitor = new
            {
                screen_rect = new { x = screenBounds.Left, y = screenBounds.Top, w = screenBounds.Width, h = screenBounds.Height },
                work_area = new { x = workArea.Left, y = workArea.Top, w = workArea.Width, h = workArea.Height },
                dpi_scale = dpiScale
            },
            foreground = new
            {
                hwnd = (long)targetHwnd,
                title = winTitle,
                process = procName,
                pid = winPid,
                is_foreground = targetHwnd == fgHwnd,
                maximized = isMaximized,
                minimized = isMinimized,
                dpi_scale = dpiScale,
                rect = new { x = winRect.Left, y = winRect.Top, width = winRect.Width, height = winRect.Height }
            },
            other_windows = otherWindows,
            readable_outline = outline,
            elements = elementsJson,
            stats = new
            {
                uia_raw_count = uiaCountBefore,
                ocr_merged_count = ocrMergedCount,
                ocr_only_count = ocrOnlyCount,
                total_elements = filtered.Count,
                ocr_capture_mode = ocrRes.captureMode,
                ocr_language = ocrRes.language,
                ocr_ms = ocrRes.ocrMs,
                duration_ms = totalSw.ElapsedMilliseconds
            }
        };
    }

    private static string BuildReadableOutline(
        string winTitle,
        string procName,
        long hwnd,
        Rectangle winRect,
        bool isMaximized,
        float dpiScale,
        List<SemanticElementItem> elements,
        List<Dictionary<string, object>> allWindows,
        long targetHwnd,
        int maxChars)
    {
        var sb = new StringBuilder(Math.Min(maxChars + 256, 2400));
        string stateTag = isMaximized ? " [MAX]" : "";
        sb.AppendLine($"[WINDOW] \"{(string.IsNullOrEmpty(winTitle) ? "Desktop" : winTitle)}\" ({procName}){stateTag} hwnd={hwnd} rect={winRect.Left},{winRect.Top},{winRect.Width}x{winRect.Height} dpi={dpiScale:0.00}");

        string[] sectionOrder = { "titlebar", "menu", "toolbar", "dialog", "sidebar", "content", "statusbar", "taskbar" };
        foreach (string sec in sectionOrder)
        {
            var group = elements.FindAll(e => e.Section == sec);
            if (group.Count == 0) continue;

            if (sb.Length >= maxChars - 120) break;
            sb.Append('[').Append(sec.ToUpperInvariant()).AppendLine("]");

            int curRow = int.MinValue;
            var rowTokens = new List<string>();

            void FlushRow()
            {
                if (rowTokens.Count == 0) return;
                string line = "  " + string.Join(" | ", rowTokens);
                if (sb.Length + line.Length + 2 <= maxChars - 80)
                    sb.AppendLine(line);
                rowTokens.Clear();
            }

            foreach (var el in group)
            {
                int row = el.Cy / 18;
                if (curRow != int.MinValue && row != curRow)
                    FlushRow();
                curRow = row;

                string label = !string.IsNullOrWhiteSpace(el.Text) ? el.Text
                    : !string.IsNullOrWhiteSpace(el.Placeholder) ? $"<{el.Placeholder}>"
                    : !string.IsNullOrWhiteSpace(el.AutomationId) ? $"#{el.AutomationId}"
                    : el.Role;
                label = label.Replace("\r", " ").Replace("\n", " ").Replace("\"", "'").Trim();
                if (label.Length > 52) label = label[..49] + "...";

                var flags = new List<string>(3);
                if (!el.Enabled) flags.Add("disabled");
                if (el.Focused) flags.Add("focused");
                if (el.Checked) flags.Add("checked");
                if (el.Selected) flags.Add("selected");
                if (el.Editable && !string.IsNullOrEmpty(el.Value) && el.Value != el.Name)
                {
                    string vShort = el.Value.Replace("\r", " ").Replace("\n", " ");
                    if (vShort.Length > 28) vShort = vShort[..25] + "...";
                    flags.Add($"val='{vShort}'");
                }

                string flagStr = flags.Count > 0 ? $" [{string.Join(",", flags)}]" : "";
                rowTokens.Add($"@{el.RefNum} {el.Role} \"{label}\"{flagStr} ({el.Nx},{el.Ny})");
                if (rowTokens.Count >= 4) FlushRow();
            }
            FlushRow();
        }

        var others = new List<string>();
        foreach (var w in allWindows)
        {
            if ((long)w["hwnd"] == targetHwnd) continue;
            string t = (w["title"]?.ToString() ?? "").Trim();
            if (string.IsNullOrEmpty(t)) continue;
            if (t.Length > 34) t = t[..31] + "...";
            others.Add($"{t} ({w["process"]})");
            if (others.Count >= 5) break;
        }
        if (others.Count > 0 && sb.Length < maxChars)
        {
            sb.AppendLine($"[OTHER WINDOWS] {string.Join(" · ", others)}");
        }

        string res = sb.ToString().TrimEnd();
        if (res.Length > maxChars)
            res = res[..(maxChars - 16)] + "\n... [outline]";
        return res;
    }
}
