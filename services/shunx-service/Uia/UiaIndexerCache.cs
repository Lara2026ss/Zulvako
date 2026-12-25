using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using SWA = System.Windows.Automation;
using SakiroShunX.Input;
using SakiroShunX.Native;
using SakiroShunX.Ocr;

namespace SakiroShunX.Uia;

internal sealed class CachedSnapItem
{
    public int RefId;
    public string Key;
    public string Type;
    public string Name;
    public string Id;
    public string Value;
    public bool Enabled;
    public int X;
    public int Y;
    public int Width;
    public int Height;
    public int CenterX;
    public int CenterY;
    public SWA.AutomationElement Element;
}

internal sealed class CachedTreeEntry
{
    public DateTime CapturedAtUtc;
    public string WindowTitle;
    public List<CachedSnapItem> Items;
}

internal static class UiaIndexerCache
{
    public static readonly SWA.Condition InteractiveCondition = new SWA.AndCondition(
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

    private static readonly object CacheLock = new();
    private static readonly Dictionary<long, CachedTreeEntry> TreeCache = new();
    private static readonly Dictionary<long, List<CachedSnapItem>> LastSnapshots = new();
    private static readonly Dictionary<long, long> LastSnapshotIds = new();
    private static readonly LinkedList<long> LastSnapshotsOrder = new();
    private static readonly ConcurrentDictionary<long, object> WindowLocks = new();
    private static long _nextSnapId = 0;
    private const int MaxCachedWindows = 16;
    private static readonly TimeSpan DefaultTtl = TimeSpan.FromMilliseconds(900);
    private static readonly HashSet<string> NonInteractiveTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        "Text", "Image", "Pane", "Group", "Separator", "ToolTip", "StatusBar", "TitleBar", "ScrollBar", "Header", "HeaderItem"
    };

    public static void Invalidate(long hwndKey, bool removeSnapshot = false)
    {
        lock (CacheLock)
        {
            TreeCache.Remove(hwndKey);
            if (removeSnapshot)
            {
                LastSnapshots.Remove(hwndKey);
                LastSnapshotIds.Remove(hwndKey);
                LastSnapshotsOrder.Remove(hwndKey);
            }
        }
    }

    public static CachedSnapItem GetRef(long hwndKey, int refId)
    {
        lock (CacheLock)
        {
            if (LastSnapshots.TryGetValue(hwndKey, out var list))
                return list.Find(x => x.RefId == refId);
            if (TreeCache.TryGetValue(hwndKey, out var entry))
                return entry.Items.Find(x => x.RefId == refId);
        }
        return null;
    }

    public static bool TryResolveRef(long hwndKey, string rawRef, out CachedSnapItem item, out string errorCode, out string error)
    {
        item = null;
        errorCode = null;
        error = null;
        string trimmed = (rawRef ?? "").Trim();
        if (string.IsNullOrEmpty(trimmed))
        {
            errorCode = "INVALID_ARGUMENT";
            error = "Falta 'ref' (ej. '@s1:e0' o '@0').";
            return false;
        }

        string clean = trimmed.TrimStart('@');
        if ((clean.StartsWith("s", StringComparison.OrdinalIgnoreCase)) && clean.Contains(":e", StringComparison.OrdinalIgnoreCase))
        {
            int colonIdx = clean.IndexOf(":e", StringComparison.OrdinalIgnoreCase);
            if (!long.TryParse(clean.AsSpan(1, colonIdx - 1), out long snapId) ||
                !int.TryParse(clean.AsSpan(colonIdx + 2), out int verRefId))
            {
                errorCode = "INVALID_ARGUMENT";
                error = $"Formato de ref versionada inválido: '{rawRef}'. Esperado '@s<snapId>:e<n>'.";
                return false;
            }

            lock (CacheLock)
            {
                if (!LastSnapshotIds.TryGetValue(hwndKey, out long currentSnapId) || currentSnapId != snapId)
                {
                    errorCode = "STALE_REF";
                    error = $"Snapshot ref '{rawRef}' obsoleta (snapshot actual: s{currentSnapId}). Ejecuta snapshot nuevamente.";
                    return false;
                }
                if (LastSnapshots.TryGetValue(hwndKey, out var list))
                    item = list.Find(x => x.RefId == verRefId);
            }

            if (item == null)
            {
                errorCode = "REF_NOT_FOUND";
                error = $"Ref {rawRef} no encontrada en snapshot s{snapId} de hwnd {hwndKey}.";
                return false;
            }
            return true;
        }

        if (!int.TryParse(clean, out int refId))
        {
            errorCode = "INVALID_ARGUMENT";
            error = $"Falta 'ref' numérico o versionado válido (ej. '@s1:e0' o '@0'). Recibido: '{rawRef}'.";
            return false;
        }

        item = GetRef(hwndKey, refId);
        if (item == null)
        {
            errorCode = "REF_NOT_FOUND";
            error = $"Ref @{refId} no encontrada en snapshot de hwnd {hwndKey}. Ejecuta snapshot primero.";
            return false;
        }
        return true;
    }

    public static void RegisterSnapshotItems(long hwndKey, List<CachedSnapItem> items)
    {
        if (items == null) return;
        long snapId = Interlocked.Increment(ref _nextSnapId);
        lock (CacheLock)
        {
            LastSnapshotsOrder.Remove(hwndKey);
            LastSnapshotsOrder.AddLast(hwndKey);
            LastSnapshots[hwndKey] = items;
            LastSnapshotIds[hwndKey] = snapId;
            while (LastSnapshotsOrder.Count > MaxCachedWindows)
            {
                long oldest = LastSnapshotsOrder.First!.Value;
                LastSnapshotsOrder.RemoveFirst();
                LastSnapshots.Remove(oldest);
                LastSnapshotIds.Remove(oldest);
            }
        }
    }

    public static string NormalizeMatchText(string input)
    {
        if (string.IsNullOrWhiteSpace(input)) return "";
        string formD = SanitizeUnicode(input.Trim()).Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder(formD.Length);
        bool lastSpace = false;
        foreach (char ch in formD)
        {
            var cat = CharUnicodeInfo.GetUnicodeCategory(ch);
            if (cat == UnicodeCategory.NonSpacingMark) continue;
            if (char.IsWhiteSpace(ch))
            {
                if (!lastSpace) { sb.Append(' '); lastSpace = true; }
            }
            else
            {
                sb.Append(char.ToLowerInvariant(ch));
                lastSpace = false;
            }
        }
        return sb.ToString().Trim();
    }

    private static int LevenshteinDist(string a, string b)
    {
        if (a == b) return 0;
        if (a.Length == 0) return b.Length;
        if (b.Length == 0) return a.Length;
        var prev = new int[b.Length + 1];
        var curr = new int[b.Length + 1];
        for (int j = 0; j <= b.Length; j++) prev[j] = j;
        for (int i = 1; i <= a.Length; i++)
        {
            curr[0] = i;
            for (int j = 1; j <= b.Length; j++)
            {
                int cost = a[i - 1] == b[j - 1] ? 0 : 1;
                curr[j] = Math.Min(Math.Min(curr[j - 1] + 1, prev[j] + 1), prev[j - 1] + cost);
            }
            (prev, curr) = (curr, prev);
        }
        return prev[b.Length];
    }

    public static List<Dictionary<string, object>> ListWindows(string titleFilter = "", bool includeHud = false)
    {
        string filt = (titleFilter ?? "").Trim().ToLowerInvariant();
        int selfPid = Environment.ProcessId;
        var list = new List<Dictionary<string, object>>();
        IntPtr fg = Win32.GetForegroundWindow();

        Win32.EnumWindows((hwnd, _) =>
        {
            if (!Win32.IsWindowVisible(hwnd)) return true;
            Win32.GetWindowThreadProcessId(hwnd, out uint pid);
            if (!includeHud && pid == selfPid) return true;
            int len = Win32.GetWindowTextLength(hwnd);
            if (len <= 0) return true;
            var sb = new StringBuilder(len + 1);
            Win32.GetWindowText(hwnd, sb, sb.Capacity);
            string title = sb.ToString();
            if (!includeHud && title == "Pulse X Dynamic Island") return true;
            if (!string.IsNullOrEmpty(filt) && !title.ToLowerInvariant().Contains(filt)) return true;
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
            return wins.Count > 0 ? new IntPtr((long)wins[0]["hwnd"]) : IntPtr.Zero;
        }
        if (b["x"] != null && b["y"] != null)
        {
            IntPtr w = Win32.WindowFromPoint(new Win32.POINT(b["x"].GetValue<int>(), b["y"].GetValue<int>()));
            if (w != IntPtr.Zero) return w;
        }
        return Win32.GetForegroundWindow();
    }

    private const int UiaConnectTimeoutMs = 2000;
    private const int UiaTransactionTimeoutMs = 5000;
    private static readonly HashSet<string> ExcludedProcessNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "csrss", "dwm", "smss", "wininit", "services", "lsass", "audiodg", "fontdrvhost", "LockApp"
    };

    private static bool IsExcludedProcess(IntPtr hwnd)
    {
        try
        {
            Win32.GetWindowThreadProcessId(hwnd, out uint pid);
            if (pid == 0) return true;
            using var p = Process.GetProcessById((int)pid);
            return ExcludedProcessNames.Contains(p.ProcessName);
        }
        catch { return false; }
    }

    private static void ReleaseComReverse(List<object> comObjects)
    {
        if (comObjects == null) return;
        for (int i = comObjects.Count - 1; i >= 0; i--)
        {
            try
            {
                if (comObjects[i] != null && Marshal.IsComObject(comObjects[i]))
                    Marshal.FinalReleaseComObject(comObjects[i]);
            }
            catch { }
        }
    }

    private static (string winTitle, List<CachedSnapItem> items) WalkWithWatchdog(IntPtr hwnd, int maxItems, int watchdogMs = UiaTransactionTimeoutMs)
    {
        if (hwnd == IntPtr.Zero || IsExcludedProcess(hwnd)) return ("", new List<CachedSnapItem>());
        using var cts = new CancellationTokenSource(watchdogMs);
        var ct = cts.Token;
        var task = Task.Run(() =>
        {
            var items = new List<CachedSnapItem>();
            string winTitle = "";
            var comToRelease = new List<object>();
            try
            {
                if (ct.IsCancellationRequested) return (winTitle, items);
                using var connectCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                connectCts.CancelAfter(UiaConnectTimeoutMs);
                var root = SWA.AutomationElement.FromHandle(hwnd);
                if (root != null)
                {
                    comToRelease.Add(root);
                    winTitle = root.Current.Name ?? "";
                    var all = root.FindAll(SWA.TreeScope.Descendants, InteractiveCondition);
                    if (all != null) comToRelease.Add(all);
                    int refIdx = 0;
                    foreach (SWA.AutomationElement el in all)
                    {
                        if (ct.IsCancellationRequested || items.Count >= maxItems) break;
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
                            {
                                comToRelease.Add(vpObj);
                                val = vp.Current.Value ?? "";
                            }
                            if (string.IsNullOrEmpty(nm) && string.IsNullOrEmpty(aid) && string.IsNullOrEmpty(val)) continue;

                            items.Add(new CachedSnapItem
                            {
                                RefId = refIdx++,
                                Key = $"{tp}|{aid}|{nm}",
                                Type = tp,
                                Name = nm,
                                Id = aid,
                                Value = val,
                                Enabled = c.IsEnabled,
                                X = (int)r.X,
                                Y = (int)r.Y,
                                Width = (int)r.Width,
                                Height = (int)r.Height,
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
            finally
            {
                ReleaseComReverse(comToRelease);
            }
            return (winTitle, items);
        }, ct);

        if (task.Wait(watchdogMs)) return task.Result;
        cts.Cancel();
        return ("", new List<CachedSnapItem>());
    }

    public static (string winTitle, List<CachedSnapItem> items, bool fromCache) GetIndexedItems(IntPtr hwnd, int maxItems = 120, bool forceRefresh = false)
    {
        long key = (long)hwnd;
        if (!forceRefresh)
        {
            lock (CacheLock)
            {
                if (TreeCache.TryGetValue(key, out var cached) && (DateTime.UtcNow - cached.CapturedAtUtc) <= DefaultTtl)
                    return (cached.WindowTitle, cached.Items, true);
            }
        }

        var winLock = WindowLocks.GetOrAdd(key, _ => new object());
        lock (winLock)
        {
            if (!forceRefresh)
            {
                lock (CacheLock)
                {
                    if (TreeCache.TryGetValue(key, out var cached) && (DateTime.UtcNow - cached.CapturedAtUtc) <= DefaultTtl)
                        return (cached.WindowTitle, cached.Items, true);
                }
            }

            var (winTitle, items) = WalkWithWatchdog(hwnd, maxItems);
            lock (CacheLock)
            {
                if (TreeCache.Count >= MaxCachedWindows) TreeCache.Clear();
                TreeCache[key] = new CachedTreeEntry { CapturedAtUtc = DateTime.UtcNow, WindowTitle = winTitle, Items = items };
            }
            return (winTitle, items, false);
        }
    }

    public static SWA.AutomationElement FindUiaElementInWindowAt(IntPtr rootHwnd, int x, int y)
    {
        if (rootHwnd == IntPtr.Zero) return null;
        var (_, items, _) = GetIndexedItems(rootHwnd, 140, forceRefresh: false);
        CachedSnapItem best = null;
        double bestArea = double.MaxValue;
        foreach (var it in items)
        {
            if (x >= it.X && x <= it.X + it.Width && y >= it.Y && y <= it.Y + it.Height)
            {
                double area = (double)it.Width * it.Height;
                if (area < bestArea) { bestArea = area; best = it; }
            }
        }
        return best?.Element;
    }

    public static List<CachedSnapItem> FindCandidates(IntPtr hwnd, string query, string typeFilter = "", int topN = 3, bool forceRefresh = true)
    {
        var (_, items, _) = GetIndexedItems(hwnd, 160, forceRefresh);
        var combined = new List<CachedSnapItem>(items);
        lock (CacheLock)
        {
            if (LastSnapshots.TryGetValue((long)hwnd, out var lastSnap))
            {
                foreach (var ls in lastSnap)
                {
                    if (ls.Element == null) // include ocr_only elements registered by /understand!
                        combined.Add(ls);
                }
            }
        }

        string q = NormalizeMatchText(query);
        string tf = NormalizeMatchText(typeFilter);

        var scored = new List<(int score, CachedSnapItem item)>();
        foreach (var it in combined)
        {
            if (!string.IsNullOrEmpty(tf) && !NormalizeMatchText(it.Type).Contains(tf)) continue;
            if (string.IsNullOrEmpty(q))
            {
                scored.Add((1, it));
                continue;
            }
            string nm = NormalizeMatchText(it.Name);
            string id = NormalizeMatchText(it.Id);
            string val = NormalizeMatchText(it.Value);
            int score = 0;
            if (id == q || nm == q) score = 100;
            else if (id.StartsWith(q) || nm.StartsWith(q)) score = 75;
            else if (nm.Contains(q) || id.Contains(q)) score = 52;
            else if (val.Contains(q)) score = 30;
            else if (q.Length >= 4 && nm.Length >= 3 && Math.Abs(nm.Length - q.Length) <= 2)
            {
                int dist = LevenshteinDist(nm, q);
                int maxDist = q.Length >= 7 ? 2 : 1;
                if (dist <= maxDist) score = 40 - dist * 8;
            }
            if (score == 0 && q.Length >= 3)
            {
                double jwName = !string.IsNullOrEmpty(nm) ? BackgroundDispatcher.FuzzyMatchScore(nm, q) : 0.0;
                double jwId = !string.IsNullOrEmpty(id) ? BackgroundDispatcher.FuzzyMatchScore(id, q) : 0.0;
                double bestJw = Math.Max(jwName, jwId);
                if (bestJw >= 0.82)
                    score = (int)Math.Round(30 + (bestJw - 0.82) * 100);
            }
            if (score > 0) scored.Add((score, it));
        }

        scored.Sort((a, b) => b.score.CompareTo(a.score));
        var outList = new List<CachedSnapItem>();
        for (int i = 0; i < Math.Min(topN, scored.Count); i++) outList.Add(scored[i].item);
        return outList;
    }

    public static object BuildSnapshotWithDiff(JsonObject b, bool forceRefresh = true)
    {
        var sw = Stopwatch.StartNew();
        int maxItems = Math.Clamp(b["limit"]?.GetValue<int>() ?? 90, 5, 250);
        string query = (b["query"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        bool compactMode = b["compact"]?.GetValue<bool>() ?? true;
        bool interactiveOnly = b["interactive_only"]?.GetValue<bool>() ?? b["interactive"]?.GetValue<bool>() ?? false;
        IntPtr hwnd = ResolveTargetHwnd(b);
        long hwndKey = (long)hwnd;

        var (winTitle, rawItems, fromCache) = GetIndexedItems(hwnd, maxItems, forceRefresh);
        var items = new List<CachedSnapItem>();
        int refIdx = 0;
        foreach (var it in rawItems)
        {
            if (items.Count >= maxItems) break;
            if (interactiveOnly && NonInteractiveTypes.Contains(it.Type)) continue;
            if (!string.IsNullOrEmpty(query) &&
                !it.Name.ToLowerInvariant().Contains(query) &&
                !it.Id.ToLowerInvariant().Contains(query) &&
                !it.Value.ToLowerInvariant().Contains(query)) continue;
            items.Add(new CachedSnapItem
            {
                RefId = refIdx++,
                Key = it.Key,
                Type = it.Type,
                Name = it.Name,
                Id = it.Id,
                Value = it.Value,
                Enabled = it.Enabled,
                X = it.X,
                Y = it.Y,
                Width = it.Width,
                Height = it.Height,
                CenterX = it.CenterX,
                CenterY = it.CenterY,
                Element = it.Element
            });
        }

        long snapId = Interlocked.Increment(ref _nextSnapId);
        List<CachedSnapItem> prev = null;
        lock (CacheLock)
        {
            LastSnapshots.TryGetValue(hwndKey, out prev);
            LastSnapshotsOrder.Remove(hwndKey);
            LastSnapshotsOrder.AddLast(hwndKey);
            LastSnapshots[hwndKey] = items;
            LastSnapshotIds[hwndKey] = snapId;
            while (LastSnapshotsOrder.Count > MaxCachedWindows)
            {
                long oldest = LastSnapshotsOrder.First!.Value;
                LastSnapshotsOrder.RemoveFirst();
                LastSnapshots.Remove(oldest);
                LastSnapshotIds.Remove(oldest);
            }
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
                    added.Add($"+@s{snapId}:e{cur.RefId} {cur.Type} \"{cur.Name}\"");
                else if (old.Value != cur.Value || old.Enabled != cur.Enabled)
                    changed.Add($"~@s{snapId}:e{cur.RefId} {cur.Type} \"{cur.Name}\": \"{old.Value}\" -> \"{cur.Value}\"");
            }
            foreach (var p in prev)
                if (!curKeys.Contains(p.Key)) removed.Add($"-{p.Type} \"{p.Name}\"");
        }

        var treeLines = new List<string>(items.Count);
        var structured = compactMode ? null : new List<object>(items.Count);
        foreach (var it in items)
        {
            string verRef = $"@s{snapId}:e{it.RefId}";
            var sb = new StringBuilder();
            sb.Append(verRef).Append(' ').Append(it.Type);
            if (!string.IsNullOrEmpty(it.Name)) sb.Append(" \"").Append(it.Name.Replace("\"", "'")).Append('"');
            if (!string.IsNullOrEmpty(it.Value)) sb.Append(" val=\"").Append(it.Value.Replace("\"", "'")).Append('"');
            if (!string.IsNullOrEmpty(it.Id)) sb.Append(" [").Append(it.Id).Append(']');
            if (!it.Enabled) sb.Append(" (disabled)");
            sb.Append(" (").Append(it.CenterX).Append(',').Append(it.CenterY).Append(')');
            treeLines.Add(sb.ToString());

            structured?.Add(new
            {
                @ref = verRef,
                legacy_ref = "@" + it.RefId,
                type = it.Type,
                name = it.Name,
                id = it.Id,
                value = it.Value,
                enabled = it.Enabled,
                bbox = new { x = it.X, y = it.Y, width = it.Width, height = it.Height },
                center = new { x = it.CenterX, y = it.CenterY }
            });
        }

        return new
        {
            ok = true,
            window = winTitle,
            hwnd = hwndKey,
            snapshot_id = snapId,
            interactive_only = interactiveOnly,
            count = items.Count,
            from_cache = fromCache,
            snapshot_ms = sw.ElapsedMilliseconds,
            compact_tree = string.Join("\n", treeLines),
            elements = structured,
            diff = prev == null ? null : new { added, changed, removed }
        };
    }

    public static object ReadWindowText(JsonObject b)
    {
        var sw = Stopwatch.StartNew();
        IntPtr hwnd = ResolveTargetHwnd(b);
        var (winTitle, items, _) = GetIndexedItems(hwnd, 180, forceRefresh: true);
        var lines = new List<string>();
        var seen = new HashSet<string>();
        foreach (var it in items)
        {
            string line = !string.IsNullOrEmpty(it.Value) && it.Value != it.Name
                ? (string.IsNullOrEmpty(it.Name) ? it.Value : $"{it.Name}: {it.Value}")
                : it.Name;
            if (!string.IsNullOrEmpty(line) && seen.Add(line)) lines.Add(line);
        }
        if (lines.Count == 0 && hwnd != IntPtr.Zero)
        {
            try
            {
                var ocr = WindowsOcrEngine.RecognizeWindowAsync(hwnd).GetAwaiter().GetResult();
                if (ocr.ok && !string.IsNullOrWhiteSpace(ocr.text))
                {
                    return new
                    {
                        ok = true,
                        window = winTitle,
                        hwnd = (long)hwnd,
                        backend_used = "windows_media_ocr",
                        ocr_language = ocr.language,
                        read_ms = sw.ElapsedMilliseconds,
                        line_count = ocr.text.Split('\n').Length,
                        text = ocr.text
                    };
                }
            }
            catch { }
        }
        return new { ok = true, window = winTitle, hwnd = (long)hwnd, backend_used = "uia", read_ms = sw.ElapsedMilliseconds, line_count = lines.Count, text = string.Join("\n", lines) };
    }

    private static string SanitizeUnicode(string input)
    {
        if (string.IsNullOrEmpty(input)) return string.Empty;
        var sb = new System.Text.StringBuilder(input.Length);
        for (int i = 0; i < input.Length; i++)
        {
            char c = input[i];
            if (char.IsHighSurrogate(c))
            {
                if (i + 1 < input.Length && char.IsLowSurrogate(input[i + 1])) { sb.Append(c); sb.Append(input[++i]); }
            }
            else if (!char.IsLowSurrogate(c)) { sb.Append(c); }
        }
        return sb.ToString();
    }
}
