using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace SakiroShunX.Overlay;

/// <summary>
/// Zero-noise Antigravity activity watcher.
/// Tails active transcript.jsonl and emits HUD updates ONLY for:
/// 1) update_steps checklists ({ title, status })
/// 2) Real subagent/workflow/swarm delegation (invoke_subagent, manage_subagents, run_workflow, swarm)
/// Never triggers on USER_INPUT, read_file, run_command, search_web, edit_file, write_file.
/// </summary>
internal static class AntigravityActivityWatcher
{
    private static string _activePath;
    private static long _fileOffset;
    private static readonly List<HudStepEntry> CurrentSteps = new(8);
    private static readonly HashSet<string> ActiveSubagents = new(StringComparer.OrdinalIgnoreCase);
    private static long _allDoneHoldUntilMs;
    private static string _lastEmittedSignature = "";

    public static void Start(
        CancellationToken ct,
        Func<bool> shouldSkip,
        Action<string, string, string, int, List<HudStepEntry>> onState)
    {
        if (onState == null) return;
        string mode = (Environment.GetEnvironmentVariable("SAKIRO_AGY_WATCHER")
            ?? Environment.GetEnvironmentVariable("ZULVAKO_AGY_WATCHER")
            ?? "auto").Trim().ToLowerInvariant();
        if (mode is "off" or "0" or "false") return;

        _ = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    if (shouldSkip == null || !shouldSkip())
                        PollOnce(onState);
                }
                catch { }

                try { await Task.Delay(320, ct).ConfigureAwait(false); }
                catch (OperationCanceledException) { return; }
            }
        }, ct);
    }

    private static void PollOnce(Action<string, string, string, int, List<HudStepEntry>> onState)
    {
        string latest = FindLatestTranscriptPath();
        if (string.IsNullOrEmpty(latest)) return;

        if (!string.Equals(latest, _activePath, StringComparison.OrdinalIgnoreCase))
        {
            _activePath = latest;
            _fileOffset = Math.Max(0, new FileInfo(latest).Length - 16384);
            CurrentSteps.Clear();
            ActiveSubagents.Clear();
            _allDoneHoldUntilMs = 0;
        }

        var fi = new FileInfo(_activePath);
        if (!fi.Exists) return;
        if (fi.Length < _fileOffset) _fileOffset = 0;

        bool changed = false;
        if (fi.Length > _fileOffset)
        {
            using var fs = new FileStream(_activePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            fs.Seek(_fileOffset, SeekOrigin.Begin);
            using var sr = new StreamReader(fs, Encoding.UTF8, detectEncodingFromByteOrderMarks: false, bufferSize: 4096, leaveOpen: true);
            string line;
            while ((line = sr.ReadLine()) != null)
            {
                if (ProcessLine(line)) changed = true;
            }
            _fileOffset = fs.Position;
        }

        long now = Environment.TickCount64;
        if (_allDoneHoldUntilMs > 0 && now >= _allDoneHoldUntilMs && ActiveSubagents.Count == 0)
        {
            CurrentSteps.Clear();
            _allDoneHoldUntilMs = 0;
            changed = true;
        }

        if (changed) EmitState(onState);
    }

    private static bool ProcessLine(string line)
    {
        if (string.IsNullOrWhiteSpace(line)) return false;
        JsonObject root;
        try { root = JsonNode.Parse(line) as JsonObject; }
        catch { return false; }
        if (root == null) return false;

        string type = (root["type"]?.GetValue<string>() ?? "").Trim().ToUpperInvariant();
        if (type == "USER_INPUT")
        {
            if (CurrentSteps.Count > 0 && AllStepsDone())
            {
                CurrentSteps.Clear();
                _allDoneHoldUntilMs = 0;
                return true;
            }
            return false;
        }

        bool changed = false;
        if (TryInspectCalls(root)) changed = true;
        if (TryInspectMessages(root)) changed = true;
        return changed;
    }

    private static bool TryInspectCalls(JsonObject root)
    {
        bool changed = false;
        if (root["tool_calls"] is JsonArray calls)
        {
            foreach (var node in calls)
            {
                if (node is JsonObject call && HandleToolCall(call)) changed = true;
            }
        }
        if (root["name"] != null && HandleToolCall(root)) changed = true;
        return changed;
    }

    private static bool HandleToolCall(JsonObject call)
    {
        string name = (call["name"]?.GetValue<string>() ?? call["tool_name"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        if (string.IsNullOrEmpty(name)) return false;

        if (name is "read_file" or "run_command" or "search_web" or "edit_file" or "write_file" or "list_dir" or "find_by_name")
            return false;

        var args = call["arguments"] as JsonObject ?? call["args"] as JsonObject;
        if (name == "update_steps" && args != null)
        {
            return ParseSteps(args["steps"] as JsonArray ?? args["plan"] as JsonArray);
        }

        if (name == "invoke_subagent" && args != null)
        {
            string id = args["Role"]?.GetValue<string>() ?? args["role"]?.GetValue<string>() ?? $"sub-{ActiveSubagents.Count + 1}";
            ActiveSubagents.Add(id.Trim());
            return true;
        }

        if (name == "manage_subagents" && args != null)
        {
            string action = (args["Action"]?.GetValue<string>() ?? args["action"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
            if (action == "kill_all")
            {
                ActiveSubagents.Clear();
                return true;
            }
            if (action == "kill" && args["ConversationIds"] is JsonArray ids)
            {
                foreach (var idNode in ids)
                {
                    string id = idNode?.GetValue<string>();
                    if (!string.IsNullOrWhiteSpace(id)) ActiveSubagents.Remove(id.Trim());
                }
                return true;
            }
        }

        if (name is "run_workflow" or "swarm")
        {
            string action = (args?["action"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
            if (name == "swarm" && action == "kill")
            {
                string n = args?["name"]?.GetValue<string>();
                if (!string.IsNullOrWhiteSpace(n)) ActiveSubagents.Remove(n.Trim());
                return true;
            }
            string key = args?["name"]?.GetValue<string>() ?? args?["Description"]?.GetValue<string>() ?? name;
            ActiveSubagents.Add(key.Trim());
            return true;
        }

        return false;
    }

    private static bool TryInspectMessages(JsonObject root)
    {
        string sender = root["sender"]?.GetValue<string>() ?? root["from"]?.GetValue<string>();
        string status = (root["status"]?.GetValue<string>() ?? "").Trim().ToLowerInvariant();
        if (!string.IsNullOrWhiteSpace(sender) && (status is "done" or "completed" or "finished" or "error"))
        {
            return ActiveSubagents.Remove(sender.Trim());
        }
        return false;
    }

    private static bool ParseSteps(JsonArray arr)
    {
        if (arr == null) return false;
        CurrentSteps.Clear();
        foreach (var node in arr)
        {
            if (node is not JsonObject obj) continue;
            string title = obj["title"]?.GetValue<string>() ?? obj["label"]?.GetValue<string>() ?? "";
            string status = obj["status"]?.GetValue<string>() ?? obj["state"]?.GetValue<string>() ?? "pending";
            if (string.IsNullOrWhiteSpace(title)) continue;
            CurrentSteps.Add(new HudStepEntry { Label = title.Trim(), State = status.Trim() });
        }
        _allDoneHoldUntilMs = (CurrentSteps.Count > 0 && AllStepsDone()) ? Environment.TickCount64 + 2200 : 0;
        return true;
    }

    private static bool AllStepsDone()
    {
        if (CurrentSteps.Count == 0) return false;
        for (int i = 0; i < CurrentSteps.Count; i++)
        {
            string s = CurrentSteps[i].State.ToLowerInvariant();
            if (s is not ("done" or "completed")) return false;
        }
        return true;
    }

    private static void EmitState(Action<string, string, string, int, List<HudStepEntry>> onState)
    {
        if (CurrentSteps.Count == 0 && ActiveSubagents.Count == 0)
        {
            if (_lastEmittedSignature != "idle")
            {
                _lastEmittedSignature = "idle";
                onState("idle", "", "", 0, null);
            }
            return;
        }

        int agents = 1 + ActiveSubagents.Count;
        string label = ActiveSubagents.Count > 0 ? $"{ActiveSubagents.Count} subagentes" : "Plan en curso";
        var copy = new List<HudStepEntry>(CurrentSteps.Count);
        for (int i = 0; i < CurrentSteps.Count; i++)
        {
            copy.Add(new HudStepEntry { Label = CurrentSteps[i].Label, State = CurrentSteps[i].State, ElapsedMs = CurrentSteps[i].ElapsedMs });
        }

        string sig = $"{agents}:{copy.Count}:{string.Join("|", copy.ConvertAll(s => s.Label + ":" + s.State))}";
        if (sig == _lastEmittedSignature) return;
        _lastEmittedSignature = sig;
        onState("active", "antigravity", label, agents, copy);
    }

    private static string FindLatestTranscriptPath()
    {
        try
        {
            string brainDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".gemini", "antigravity", "brain");
            if (!Directory.Exists(brainDir)) return null;

            string bestPath = null;
            DateTime bestTime = DateTime.MinValue;
            foreach (string dir in Directory.EnumerateDirectories(brainDir))
            {
                string p1 = Path.Combine(dir, ".system_generated", "logs", "transcript.jsonl");
                string p2 = Path.Combine(dir, "transcript.jsonl");
                string candidate = File.Exists(p1) ? p1 : (File.Exists(p2) ? p2 : null);
                if (candidate == null) continue;
                DateTime wt = File.GetLastWriteTimeUtc(candidate);
                if (wt > bestTime)
                {
                    bestTime = wt;
                    bestPath = candidate;
                }
            }
            return bestPath;
        }
        catch { return null; }
    }
}
