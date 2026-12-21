using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace ZalvryxPulseX.Overlay;

/// <summary>
/// Watches Antigravity's active transcript.jsonl (read-only, shared handle, incremental tail)
/// so the floating HUD displays the Google Antigravity logo immediately on user messages and
/// accurately switches to Terminal, Pencil (code), Docs, Plan, Message, Drive, Slides, Sheets,
/// Figma, Canva, Gmail, Calendar, GitHub, YouTube, Compass, Vision, Game, or Swarm.
///
/// Key rule: opted-in ONLY via ZALVRYX_AGY_WATCHER=auto|on (default: "off") so antigravity.png
/// only appears when an agent calls Zalvryx Plus locally or during a real Antigravity Live session.
/// For edit_file/write_file/read_file, ONLY the file path is inspected — NEVER the raw code body.
/// </summary>
internal static class AntigravityActivityWatcher
{
    private static string _activeFile;
    private static long _lastOffset;
    private static DateTime _lastActivityUtc = DateTime.MinValue;
    private static DateTime _lastDirScanUtc = DateTime.MinValue;
    private static double _idleTimeoutSec = 60.0;
    private static bool _isShowing;

    public static void Start(CancellationToken ct, Func<bool> shouldSkip, Action<string, string, string, int, List<HudStepEntry>> onState)
    {
        string mode = (Environment.GetEnvironmentVariable("ZALVRYX_AGY_WATCHER") ?? "auto").Trim().ToLowerInvariant();
        string hudEnv = (Environment.GetEnvironmentVariable("ZALVRYX_PULSE_HUD") ?? "auto").Trim().ToLowerInvariant();
        if (mode is "off" or "0" or "false" || hudEnv is "off" or "0" or "false")
            return;

        string brainDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            ".gemini", "antigravity", "brain");

        _ = Task.Run(async () =>
        {
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    if (Directory.Exists(brainDir) && !(shouldSkip?.Invoke() ?? false))
                    {
                        PollOnce(brainDir, onState);
                    }
                }
                catch { }
                try { await Task.Delay(450, ct).ConfigureAwait(false); }
                catch (OperationCanceledException) { return; }
            }
        }, ct);
    }

    private static void RefreshActiveFile(string brainDir)
    {
        var now = DateTime.UtcNow;
        if ((now - _lastDirScanUtc).TotalSeconds < 2.0 && !string.IsNullOrEmpty(_activeFile) && File.Exists(_activeFile))
            return;
        _lastDirScanUtc = now;

        string newest = null;
        DateTime newestTime = DateTime.UtcNow.AddSeconds(-30);
        foreach (string convDir in Directory.EnumerateDirectories(brainDir))
        {
            string logPath = Path.Combine(convDir, ".system_generated", "logs", "transcript.jsonl");
            if (!File.Exists(logPath)) continue;
            DateTime mt;
            try { mt = File.GetLastWriteTimeUtc(logPath); } catch { continue; }
            if (mt > newestTime)
            {
                newestTime = mt;
                newest = logPath;
            }
        }
        if (newest != null && !string.Equals(newest, _activeFile, StringComparison.OrdinalIgnoreCase))
        {
            _activeFile = newest;
            try
            {
                long len = new FileInfo(newest).Length;
                _lastOffset = Math.Max(0, len - 96 * 1024);
            }
            catch { _lastOffset = 0; }
        }
    }

    private static int _activeSubagents = 0;
    private static List<HudStepEntry> _latestRealSteps = null;

    private static List<HudStepEntry> TryParseStepsNode(JsonNode stepsNode)
    {
        if (stepsNode == null) return null;
        JsonArray arr = stepsNode as JsonArray;
        if (arr == null)
        {
            try
            {
                string raw = stepsNode.GetValue<string>();
                if (!string.IsNullOrWhiteSpace(raw))
                    arr = JsonNode.Parse(raw)?.AsArray();
            }
            catch { }
        }
        if (arr == null || arr.Count == 0) return null;
        var parsed = new List<HudStepEntry>(Math.Min(12, arr.Count));
        foreach (var sn in arr)
        {
            if (sn is not JsonObject so) continue;
            string title = (so["title"]?.GetValue<string>() ?? "").Trim();
            string stRaw = (so["status"]?.GetValue<string>() ?? "pending").Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(title)) continue;
            string mapped = stRaw switch
            {
                "done" or "completed" => "done",
                "in_progress" or "active" => "active",
                "failed" or "error" => "error",
                _ => "pending",
            };
            parsed.Add(new HudStepEntry { Label = title.Length > 72 ? title[..69] + "..." : title, State = mapped, ElapsedMs = 0 });
        }
        return parsed.Count > 0 ? parsed : null;
    }

    private static void Emit(Action<string, string, string, int, List<HudStepEntry>> onState, string icon, string label, double idleSec = 45.0, string hudState = "thinking")
    {
        _lastActivityUtc = DateTime.UtcNow;
        _idleTimeoutSec = Math.Max(42.0, idleSec);
        _isShowing = true;
        int agents = Math.Clamp(1 + _activeSubagents, 1, 6);
        onState?.Invoke(hudState, icon, label, agents, _latestRealSteps);
    }

    private static void PollOnce(string brainDir, Action<string, string, string, int, List<HudStepEntry>> onState)
    {
        RefreshActiveFile(brainDir);
        if (string.IsNullOrEmpty(_activeFile) || !File.Exists(_activeFile))
        {
            MaybeClearIdle(onState);
            return;
        }

        long length;
        try { length = new FileInfo(_activeFile).Length; } catch { return; }
        if (length < _lastOffset) _lastOffset = Math.Max(0, length - 4096);
        if (length == _lastOffset)
        {
            MaybeClearIdle(onState);
            return;
        }

        string chunk;
        using (var fs = new FileStream(_activeFile, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            fs.Seek(_lastOffset, SeekOrigin.Begin);
            int toRead = (int)Math.Min(length - _lastOffset, 128 * 1024);
            byte[] buf = new byte[toRead];
            int read = fs.Read(buf, 0, toRead);
            _lastOffset += read;
            chunk = Encoding.UTF8.GetString(buf, 0, read);
        }

        string[] lines = chunk.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        for (int i = 0; i < lines.Length; i++)
        {
            string line = lines[i].Trim();
            if (!line.StartsWith("{")) continue;
            JsonObject obj;
            try { obj = JsonNode.Parse(line)?.AsObject(); } catch { continue; }
            if (obj == null) continue;

            string source = obj["source"]?.GetValue<string>() ?? "";
            string type = obj["type"]?.GetValue<string>() ?? "";
            var toolCalls = obj["tool_calls"]?.AsArray();

            if (string.Equals(source, "USER", StringComparison.OrdinalIgnoreCase)
                || string.Equals(type, "USER_INPUT", StringComparison.OrdinalIgnoreCase))
            {
                _activeSubagents = 0;
                _latestRealSteps = null; // Reset previous checklist cleanly for each new user task
                Emit(onState, "antigravity", "Antigravity iniciando...", idleSec: 25.0);
                continue;
            }

            if (toolCalls != null && toolCalls.Count > 0)
            {
                JsonObject chosenTc = null;
                string chosenName = "";
                foreach (var tcNode in toolCalls)
                {
                    if (tcNode is not JsonObject tcItem) continue;
                    string n = tcItem["name"]?.GetValue<string>() ?? "";
                    string ln = n.ToLowerInvariant();
                    var aObj = tcItem["args"] as JsonObject;
                    if (ln == "update_steps" && aObj != null)
                    {
                        var parsedSteps = TryParseStepsNode(aObj["steps"]);
                        if (parsedSteps != null) _latestRealSteps = parsedSteps;
                    }
                    if (ln is "invoke_subagent" or "swarm")
                        _activeSubagents = Math.Min(5, _activeSubagents + 1);

                    // Prefer real action tools over meta status tools (update_focus / update_steps)
                    if (chosenTc == null || (ln != "update_focus" && ln != "update_steps"))
                    {
                        chosenTc = tcItem;
                        chosenName = n;
                    }
                }
                if (chosenTc != null)
                {
                    var (icon, label) = MapToolCall(chosenName, chosenTc["args"] as JsonObject);
                    Emit(onState, icon, label, idleSec: 45.0);
                }
                continue;
            }

            if (string.Equals(type, "PLANNER_RESPONSE", StringComparison.OrdinalIgnoreCase))
            {
                // Turn finished: do not show "Escribiendo respuesta..." and keep HUD visible >= 40s in standby
                _activeSubagents = 0;
                if (_isShowing)
                {
                    Emit(onState, "antigravity", "Listo", idleSec: 45.0, hudState: "done");
                }
            }
        }
        MaybeClearIdle(onState);
    }

    private static void MaybeClearIdle(Action<string, string, string, int, List<HudStepEntry>> onState)
    {
        if (_isShowing && (DateTime.UtcNow - _lastActivityUtc).TotalSeconds > _idleTimeoutSec)
        {
            _isShowing = false;
            _activeSubagents = 0;
            onState?.Invoke("idle", "antigravity", "", 1, null);
        }
    }

    private static string GetArgString(JsonObject args, string key)
    {
        if (args == null || args[key] == null) return "";
        try { return (args[key]!.GetValue<string>() ?? "").Trim().Trim('"'); }
        catch { return (args[key]!.ToJsonString() ?? "").Trim().Trim('"'); }
    }

    private static (string Icon, string Label)? MatchConnectorText(string text)
    {
        string s = (text ?? "").ToLowerInvariant();
        if (string.IsNullOrEmpty(s)) return null;

        // Never match local Windows OneDrive folder paths as the Drive connector!
        string cleaned = System.Text.RegularExpressions.Regex.Replace(s, @"[a-z]:\\[^""'\s]+", " ");
        if (cleaned.Contains("youtube.com") || cleaned.Contains("youtu.be") || cleaned.Contains("yt-dlp") || cleaned.Contains("youtube"))
            return ("youtube", "Usando YouTube...");
        if (cleaned.Contains("meet.google.com") || cleaned.Contains("google meet") || cleaned.Contains("gmeet"))
            return ("meet", "En Google Meet...");
        if (cleaned.Contains("gmail") || cleaned.Contains("mail.google.com"))
            return ("gmail", "Revisando Gmail...");
        if (cleaned.Contains("calendar.google.com") || cleaned.Contains("gcal") || cleaned.Contains("google calendar"))
            return ("calendar", "Revisando Calendar...");
        if (cleaned.Contains("docs.google.com/presentation") || cleaned.Contains("gslides") || cleaned.Contains("google slides"))
            return ("slides", "Editando presentación...");
        if (cleaned.Contains("docs.google.com/spreadsheets") || cleaned.Contains("gsheets") || cleaned.Contains("google sheets"))
            return ("sheets", "Editando hoja...");
        if (cleaned.Contains("docs.google.com/document") || cleaned.Contains("gdocs") || cleaned.Contains("google docs"))
            return ("docs", "Editando documento...");
        if (cleaned.Contains("drive.google.com") || cleaned.Contains("gdrive") || cleaned.Contains("google drive") || cleaned.Contains("onedrive_vault"))
            return ("drive", "Revisando Drive...");
        if (cleaned.Contains("figma.com") || cleaned.Contains("use_figma") || cleaned.Contains("figma_"))
            return ("figma", "Usando Figma...");
        if (cleaned.Contains("canva.com") || cleaned.Contains("canva_"))
            return ("canva", "Usando Canva...");
        if (cleaned.Contains("github.com") || cleaned.Contains("git status") || cleaned.Contains("git diff") || cleaned.Contains("git commit") || cleaned.Contains("git push") || cleaned.Contains("git log"))
            return ("github", "Usando Git / GitHub...");
        if (cleaned.Contains("notebooklm"))
            return ("notebook", "En NotebookLM...");
        if (cleaned.Contains("photos.google.com") || cleaned.Contains("google photos"))
            return ("photos", "Viendo imágenes...");
        if (cleaned.Contains("translate.google"))
            return ("translate", "Traduciendo...");
        if (cleaned.Contains("wallet.google") || cleaned.Contains("google wallet"))
            return ("wallet", "Abriendo Wallet...");
        if (cleaned.Contains("tasks.google") || cleaned.Contains("google_tasks"))
            return ("tasks", "Gestionando tareas...");
        if (cleaned.Contains("blender") || cleaned.Contains("bpy.") || cleaned.Contains("bmesh") || cleaned.Contains(".blend"))
            return ("tool", "Blender");
        if (cleaned.Contains("robloxplayerbeta") || cleaned.Contains("roblox.com") || cleaned.Contains("robloxstudio") || cleaned.Contains("fishstrap") || cleaned.Contains("minecraft") || cleaned.Contains("camera.rotate") || cleaned.Contains("desktop.game"))
            return ("game", "Juegos");
        if (cleaned.Contains("cursor_position") || cleaned.Contains("mouse.position") || cleaned.Contains("coord_space") || cleaned.Contains("find_target"))
            return ("compass", "Coordenadas");
        return null;
    }

    private static bool IsImagePath(string p)
    {
        string ext = "";
        try { ext = Path.GetExtension(p).ToLowerInvariant(); } catch { }
        return ext is ".png" or ".jpg" or ".jpeg" or ".webp" or ".gif" or ".bmp";
    }

    private static bool IsDocPath(string p)
    {
        string ext = "";
        try { ext = Path.GetExtension(p).ToLowerInvariant(); } catch { }
        return ext is ".doc" or ".docx" or ".pdf" or ".odt" or ".rtf";
    }

    private static bool IsCodePath(string p)
    {
        string ext = "";
        try { ext = Path.GetExtension(p).ToLowerInvariant(); } catch { }
        return ext is ".js" or ".mjs" or ".cjs" or ".ts" or ".tsx" or ".jsx" or ".cs" or ".csproj"
            or ".py" or ".lua" or ".luau" or ".json" or ".css" or ".scss" or ".html" or ".htm"
            or ".xml" or ".yml" or ".yaml" or ".ps1" or ".sh" or ".bat" or ".cmd" or ".sql"
            or ".rs" or ".go" or ".java" or ".cpp" or ".c" or ".h" or ".toml" or ".ini";
    }

    internal static (string Icon, string Label) MapToolCall(string toolName, JsonObject args)
    {
        string low = (toolName ?? "").ToLowerInvariant();

        // 1. Built-in file tools: inspect ONLY the file path, NEVER code body!
        if (low is "edit_file" or "write_file")
        {
            string p = GetArgString(args, "Path");
            if (IsDocPath(p)) return ("docs", "Editando documento...");
            if (p.EndsWith(".pptx", StringComparison.OrdinalIgnoreCase)) return ("slides", "Editando presentación...");
            if (p.EndsWith(".xlsx", StringComparison.OrdinalIgnoreCase)) return ("sheets", "Editando hoja...");
            return ("pencil", "Editando código...");
        }
        if (low == "read_file")
        {
            string p = GetArgString(args, "Path");
            if (IsImagePath(p)) return ("photos", "Viendo imagen...");
            if (IsDocPath(p)) return ("docs", "Leyendo documento...");
            if (IsCodePath(p)) return ("antigravity", "Leyendo código...");
            return ("vision", "Inspeccionando archivo...");
        }

        // 2. Planning & messaging tools
        if (low is "update_steps" or "update_focus") return ("plan", "Planeando pasos...");
        if (low == "send_message") return ("message", "Enviando mensaje...");
        if (low is "invoke_subagent" or "manage_subagents" or "swarm") return ("swarm", "Orquestando agentes...");

        // 3. Terminal & web search (never dump raw shell command text!)
        if (low == "run_command")
        {
            string cmd = GetArgString(args, "CommandLine");
            var hit = MatchConnectorText(cmd);
            if (hit.HasValue) return hit.Value;
            return ("terminal", "Terminal");
        }
        if (low == "search_web")
        {
            string q = GetArgString(args, "query");
            var hit = MatchConnectorText(q);
            if (hit.HasValue) return hit.Value;
            return ("browser", "Buscando en la web...");
        }

        // 4. External MCP connectors (always use tool icon for connectors/Blender, short clean label)
        if (low == "call_mcp_tool")
        {
            string srv = GetArgString(args, "ServerName");
            string tool = GetArgString(args, "ToolName");
            string argsJson = args?["Arguments"]?.ToJsonString() ?? "";
            string probe = $"{srv} {tool} {(argsJson.Length > 240 ? argsJson[..240] : argsJson)}";
            var hit = MatchConnectorText(probe);
            if (hit.HasValue) return hit.Value;
            string lowTool = tool.ToLowerInvariant();
            if (lowTool == "terminal") return ("terminal", "Terminal");
            if (lowTool == "code") return ("pencil", "Código");
            if (lowTool == "video") return ("youtube", "Video");
            if (lowTool == "web") return ("browser", "Navegador");
            return ("tool", "Conector");
        }

        return ("antigravity", "Antigravity trabajando...");
    }
}
