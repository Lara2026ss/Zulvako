using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;
using SD = System.Drawing;
using SDI = System.Drawing.Imaging;
using SWF = System.Windows.Forms;
using SakiroShunX.Native;
using SakiroShunX.Ocr;
using SakiroShunX.Uia;

namespace SakiroShunX.Capture;

internal sealed class LiveFrameEntry
{
    public string FrameId { get; init; } = "";
    public long Seq { get; init; }
    public long TsMs { get; init; }
    public int Width { get; init; }
    public int Height { get; init; }
    public int OriginX { get; init; }
    public int OriginY { get; init; }
    public long SourceHwnd { get; init; }
    public double DirtyRatio { get; init; }
    public byte[] JpegBytes { get; init; } = Array.Empty<byte>();
    public byte[] SampleGrid { get; init; } = Array.Empty<byte>();
    public List<object> ChangedBoxes { get; init; } = new();
}

internal static class LiveFrameHub
{
    private static readonly object LockObj = new();
    private static readonly LinkedList<LiveFrameEntry> Ring = new();
    private static CancellationTokenSource _cts;
    private static Task _loopTask;
    private static long _seq;
    private static long _totalBytes;
    private static long _lastAccessMs;
    private static int _maxFrames = 12;
    private static long _maxBytes = 64L * 1024 * 1024;
    private static int _targetFps = 4;
    private static int _maxWidth = 1280;
    private static int _quality = 72;
    private static int _idleTimeoutMs = 120_000;
    private static bool _includeCursor = false;
    private static IntPtr _targetHwnd = IntPtr.Zero;
    private static bool _running;
    private static double _fpsActual;
    private static double _lastDirtyRatio;
    private static long _captureWindowStartMs;
    private static int _capturesInWindow;

    private const int GridW = 16;
    private const int GridH = 16;

    public static bool IsRunning
    {
        get { lock (LockObj) return _running; }
    }

    private static byte[] ExtractBgra32(SD.Bitmap bmp)
    {
        var rect = new SD.Rectangle(0, 0, bmp.Width, bmp.Height);
        var data = bmp.LockBits(rect, SDI.ImageLockMode.ReadOnly, SDI.PixelFormat.Format32bppArgb);
        try
        {
            int rowBytes = bmp.Width * 4;
            byte[] buf = new byte[rowBytes * bmp.Height];
            if (data.Stride == rowBytes)
            {
                Marshal.Copy(data.Scan0, buf, 0, buf.Length);
            }
            else
            {
                for (int y = 0; y < bmp.Height; y++)
                    Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), buf, y * rowBytes, rowBytes);
            }
            return buf;
        }
        finally
        {
            bmp.UnlockBits(data);
        }
    }

    private static byte[] ComputeSampleGrid(byte[] bgra, int w, int h)
    {
        var grid = new byte[GridW * GridH];
        if (w <= 0 || h <= 0 || bgra.Length < w * h * 4) return grid;
        for (int gy = 0; gy < GridH; gy++)
        {
            int py = Math.Clamp((int)((gy + 0.5) * h / GridH), 0, h - 1);
            int rowOff = py * w * 4;
            for (int gx = 0; gx < GridW; gx++)
            {
                int px = Math.Clamp((int)((gx + 0.5) * w / GridW), 0, w - 1);
                int idx = rowOff + px * 4;
                int lum = (int)(0.299 * bgra[idx + 2] + 0.587 * bgra[idx + 1] + 0.114 * bgra[idx]);
                grid[gy * GridW + gx] = (byte)Math.Clamp(lum, 0, 255);
            }
        }
        return grid;
    }

    private static (double ratio, List<object> boxes) DiffSampleGrids(byte[] prev, byte[] cur, int originX, int originY, int width, int height, int threshold = 18)
    {
        var boxes = new List<object>();
        if (prev == null || prev.Length != GridW * GridH || cur == null || cur.Length != GridW * GridH)
            return (1.0, boxes);

        int changed = 0;
        int cellW = Math.Max(1, width / GridW);
        int cellH = Math.Max(1, height / GridH);
        bool[] mask = new bool[GridW * GridH];

        for (int i = 0; i < mask.Length; i++)
        {
            if (Math.Abs(cur[i] - prev[i]) >= threshold)
            {
                mask[i] = true;
                changed++;
            }
        }

        double ratio = Math.Round(changed / (double)mask.Length, 4);
        if (changed == 0) return (0.0, boxes);

        bool[] visited = new bool[mask.Length];
        var q = new Queue<int>();
        for (int i = 0; i < mask.Length; i++)
        {
            if (!mask[i] || visited[i]) continue;
            visited[i] = true;
            q.Enqueue(i);
            int minX = int.MaxValue, minY = int.MaxValue, maxX = int.MinValue, maxY = int.MinValue, cnt = 0;
            while (q.Count > 0)
            {
                int c = q.Dequeue();
                int gx = c % GridW, gy = c / GridW;
                if (gx < minX) minX = gx;
                if (gy < minY) minY = gy;
                if (gx > maxX) maxX = gx;
                if (gy > maxY) maxY = gy;
                cnt++;
                if (gx > 0 && mask[c - 1] && !visited[c - 1]) { visited[c - 1] = true; q.Enqueue(c - 1); }
                if (gx + 1 < GridW && mask[c + 1] && !visited[c + 1]) { visited[c + 1] = true; q.Enqueue(c + 1); }
                if (gy > 0 && mask[c - GridW] && !visited[c - GridW]) { visited[c - GridW] = true; q.Enqueue(c - GridW); }
                if (gy + 1 < GridH && mask[c + GridW] && !visited[c + GridW]) { visited[c + GridW] = true; q.Enqueue(c + GridW); }
            }
            int bx = originX + minX * cellW;
            int by = originY + minY * cellH;
            int bw = Math.Max(cellW, (maxX - minX + 1) * cellW);
            int bh = Math.Max(cellH, (maxY - minY + 1) * cellH);
            boxes.Add(new { x = bx, y = by, w = bw, h = bh, cx = bx + bw / 2, cy = by + bh / 2, area = bw * bh, cells = cnt });
        }
        return (ratio, boxes);
    }

    private static byte[] EncodeJpeg(SD.Bitmap bmp, int quality)
    {
        using var ms = new MemoryStream();
        var codec = SDI.ImageCodecInfo.GetImageEncoders().FirstOrDefault(c => c.MimeType == "image/jpeg");
        if (codec != null)
        {
            using var ep = new SDI.EncoderParameters(1);
            ep.Param[0] = new SDI.EncoderParameter(SDI.Encoder.Quality, (long)Math.Clamp(quality, 20, 95));
            bmp.Save(ms, codec, ep);
        }
        else
        {
            bmp.Save(ms, SDI.ImageFormat.Jpeg);
        }
        return ms.ToArray();
    }

    private static byte[] EncodePng(SD.Bitmap bmp)
    {
        using var ms = new MemoryStream();
        bmp.Save(ms, SDI.ImageFormat.Png);
        return ms.ToArray();
    }

    private static SD.Bitmap CaptureFrameBitmap(IntPtr hwnd, int maxWidth, out int originX, out int originY, out int srcW, out int srcH)
    {
        originX = 0; originY = 0; srcW = 0; srcH = 0;
        IntPtr privCheck = hwnd != IntPtr.Zero ? hwnd : Win32.GetForegroundWindow();
        if (Win32.IsPrivacyExcludedWindow(privCheck, out _))
            return null;

        int capX, capY, capW, capH;
        if (hwnd != IntPtr.Zero && Win32.GetWindowRect(hwnd, out var wr) && wr.Width > 0 && wr.Height > 0)
        {
            capX = wr.left; capY = wr.top; capW = wr.Width; capH = wr.Height;
        }
        else
        {
            var prim = SWF.Screen.PrimaryScreen ?? (SWF.Screen.AllScreens.Length > 0 ? SWF.Screen.AllScreens[0] : null);
            capX = prim?.Bounds.Left ?? 0;
            capY = prim?.Bounds.Top ?? 0;
            capW = Math.Max(16, prim?.Bounds.Width ?? 1920);
            capH = Math.Max(16, prim?.Bounds.Height ?? 1080);
        }
        originX = capX; originY = capY; srcW = capW; srcH = capH;

        using var raw = new SD.Bitmap(capW, capH, SDI.PixelFormat.Format32bppArgb);
        using (var g = SD.Graphics.FromImage(raw))
        {
            g.CopyFromScreen(capX, capY, 0, 0, new SD.Size(capW, capH), SD.CopyPixelOperation.SourceCopy);
        }

        if (maxWidth > 0 && capW > maxWidth)
        {
            int dstW = Math.Max(64, maxWidth);
            int dstH = Math.Max(64, (int)Math.Round(capH * (dstW / (double)capW)));
            var scaled = new SD.Bitmap(dstW, dstH, SDI.PixelFormat.Format32bppArgb);
            using (var gs = SD.Graphics.FromImage(scaled))
            {
                gs.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.Bilinear;
                gs.DrawImage(raw, 0, 0, dstW, dstH);
            }
            return scaled;
        }

        return (SD.Bitmap)raw.Clone();
    }

    public static object Start(JsonObject b)
    {
        lock (LockObj)
        {
            _maxFrames = Math.Clamp(b["max_frames"]?.GetValue<int>() ?? _maxFrames, 2, 30);
            int reqMb = Math.Clamp(b["max_mb"]?.GetValue<int>() ?? 64, 4, 128);
            _maxBytes = reqMb * 1024L * 1024L;
            _targetFps = Math.Clamp(b["fps"]?.GetValue<int>() ?? _targetFps, 1, 15);
            _maxWidth = Math.Clamp(b["max_width"]?.GetValue<int>() ?? _maxWidth, 320, 1920);
            _quality = Math.Clamp(b["quality"]?.GetValue<int>() ?? _quality, 25, 92);
            _idleTimeoutMs = Math.Clamp(b["idle_timeout_ms"]?.GetValue<int>() ?? _idleTimeoutMs, 10_000, 600_000);
            _includeCursor = b["include_cursor"]?.GetValue<bool>() ?? false;

            if (b["hwnd"] != null || b["window_title"] != null || b["window"] != null)
                _targetHwnd = UiaIndexerCache.ResolveTargetHwnd(b);
            else
                _targetHwnd = IntPtr.Zero;

            _lastAccessMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            if (_running)
                return BuildStatusDto();

            _cts?.Dispose();
            _cts = new CancellationTokenSource();
            _running = true;
            _captureWindowStartMs = _lastAccessMs;
            _capturesInWindow = 0;
            var token = _cts.Token;
            _loopTask = Task.Run(() => CaptureLoopAsync(token), token);
            return BuildStatusDto();
        }
    }

    public static object Stop()
    {
        CancellationTokenSource oldCts;
        lock (LockObj)
        {
            oldCts = _cts;
            _cts = null;
            _running = false;
            _fpsActual = 0;
        }
        try { oldCts?.Cancel(); oldCts?.Dispose(); } catch { }
        lock (LockObj)
        {
            Ring.Clear();
            _totalBytes = 0;
            return BuildStatusDto();
        }
    }

    public static void DisposeGlobal()
    {
        try { Stop(); } catch { }
    }

    private static async Task CaptureLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            var loopSw = Stopwatch.StartNew();
            int fps;
            int maxW;
            int quality;
            IntPtr hwnd;
            int idleMs;
            long lastAcc;
            lock (LockObj)
            {
                if (!_running) break;
                fps = _targetFps;
                maxW = _maxWidth;
                quality = _quality;
                hwnd = _targetHwnd;
                idleMs = _idleTimeoutMs;
                lastAcc = _lastAccessMs;
            }

            long now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (now - lastAcc > idleMs)
            {
                Stop();
                break;
            }

            try
            {
                using var bmp = CaptureFrameBitmap(hwnd, maxW, out int ox, out int oy, out _, out _);
                if (bmp != null)
                {
                    byte[] bgra = ExtractBgra32(bmp);
                    byte[] grid = ComputeSampleGrid(bgra, bmp.Width, bmp.Height);
                    LiveFrameEntry prev;
                    lock (LockObj) { prev = Ring.Last?.Value; }

                    var (dirtyRatio, changedBoxes) = DiffSampleGrids(prev?.SampleGrid, grid, ox, oy, bmp.Width, bmp.Height);
                    bool shouldEncode = prev == null || dirtyRatio > 0.002 || (now - prev.TsMs) >= 1000;
                    if (shouldEncode)
                    {
                        byte[] jpeg = EncodeJpeg(bmp, quality);
                        lock (LockObj)
                        {
                            long nextSeq = ++_seq;
                            var entry = new LiveFrameEntry
                            {
                                FrameId = $"live_{nextSeq}",
                                Seq = nextSeq,
                                TsMs = now,
                                Width = bmp.Width,
                                Height = bmp.Height,
                                OriginX = ox,
                                OriginY = oy,
                                SourceHwnd = (long)hwnd,
                                DirtyRatio = dirtyRatio,
                                JpegBytes = jpeg,
                                SampleGrid = grid,
                                ChangedBoxes = changedBoxes
                            };
                            Ring.AddLast(entry);
                            _totalBytes += jpeg.Length + grid.Length;
                            _lastDirtyRatio = dirtyRatio;
                            _capturesInWindow++;
                            long elapsed = Math.Max(1, now - _captureWindowStartMs);
                            if (elapsed >= 1000)
                            {
                                _fpsActual = Math.Round(_capturesInWindow * 1000.0 / elapsed, 2);
                                _captureWindowStartMs = now;
                                _capturesInWindow = 0;
                            }
                            while (Ring.Count > _maxFrames || (_totalBytes > _maxBytes && Ring.Count > 1))
                            {
                                var first = Ring.First.Value;
                                _totalBytes -= first.JpegBytes.Length + first.SampleGrid.Length;
                                Ring.RemoveFirst();
                            }
                        }
                    }
                }
            }
            catch { }

            int intervalMs = Math.Max(50, 1000 / Math.Max(1, fps));
            int delay = Math.Max(10, intervalMs - (int)loopSw.ElapsedMilliseconds);
            try { await Task.Delay(delay, ct).ConfigureAwait(false); }
            catch (OperationCanceledException) { break; }
        }
    }

    public static bool TryGetFrameBgra(string frameId, out byte[] bgra, out int width, out int height, out int originX, out int originY)
    {
        bgra = null; width = 0; height = 0; originX = 0; originY = 0;
        if (string.IsNullOrEmpty(frameId)) return false;
        LiveFrameEntry entry = null;
        lock (LockObj)
        {
            _lastAccessMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            entry = Ring.LastOrDefault(e => string.Equals(e.FrameId, frameId, StringComparison.Ordinal));
        }
        if (entry == null || entry.JpegBytes.Length == 0) return false;
        try
        {
            using var ms = new MemoryStream(entry.JpegBytes);
            using var bmp = new SD.Bitmap(ms);
            bgra = ExtractBgra32(bmp);
            width = bmp.Width;
            height = bmp.Height;
            originX = entry.OriginX;
            originY = entry.OriginY;
            return true;
        }
        catch { return false; }
    }

    private static object BuildStatusDto()
    {
        long latestSeq = Ring.Last?.Value.Seq ?? 0;
        string latestId = Ring.Last?.Value.FrameId ?? "";
        return new
        {
            ok = true,
            running = _running,
            fps_target = _targetFps,
            fps_actual = _fpsActual,
            frame_seq = latestSeq,
            latest_frame_id = latestId,
            buffer_frames = Ring.Count,
            max_frames = _maxFrames,
            buffer_mb = Math.Round(_totalBytes / (1024.0 * 1024.0), 3),
            max_mb = Math.Round(_maxBytes / (1024.0 * 1024.0), 1),
            last_dirty_ratio = _lastDirtyRatio,
            target_hwnd = (long)_targetHwnd,
            stream_url_token_required = true
        };
    }

    public static object Status()
    {
        lock (LockObj)
        {
            _lastAccessMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            return BuildStatusDto();
        }
    }

    public static async Task<object> GetFrameAsync(JsonObject b)
    {
        long sinceSeq = b["since_seq"]?.GetValue<long>() ?? 0;
        bool returnImage = b["return_image"]?.GetValue<bool>() ?? true;
        bool includeOcr = b["include_ocr"]?.GetValue<bool>() ?? false;
        bool includeSceneMap = b["include_scene_map"]?.GetValue<bool>() ?? false;
        string format = (b["format"]?.GetValue<string>() ?? "jpeg").Trim().ToLowerInvariant();
        int quality = Math.Clamp(b["quality"]?.GetValue<int>() ?? _quality, 25, 92);
        int reqMaxW = Math.Clamp(b["max_width"]?.GetValue<int>() ?? _maxWidth, 320, 1920);

        LiveFrameEntry entry = null;
        lock (LockObj)
        {
            _lastAccessMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            entry = Ring.Last?.Value;
        }

        if (entry == null)
        {
            using var onDemand = CaptureFrameBitmap(_targetHwnd, reqMaxW, out int ox, out int oy, out _, out _);
            if (onDemand == null) return new { ok = false, error = "No se pudo capturar frame." };
            byte[] bgra = ExtractBgra32(onDemand);
            byte[] grid = ComputeSampleGrid(bgra, onDemand.Width, onDemand.Height);
            byte[] jpeg = EncodeJpeg(onDemand, quality);
            lock (LockObj)
            {
                long nextSeq = ++_seq;
                entry = new LiveFrameEntry
                {
                    FrameId = $"live_{nextSeq}",
                    Seq = nextSeq,
                    TsMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    Width = onDemand.Width,
                    Height = onDemand.Height,
                    OriginX = ox,
                    OriginY = oy,
                    SourceHwnd = (long)_targetHwnd,
                    DirtyRatio = 1.0,
                    JpegBytes = jpeg,
                    SampleGrid = grid,
                    ChangedBoxes = new List<object>()
                };
                Ring.AddLast(entry);
                _totalBytes += jpeg.Length + grid.Length;
                while (Ring.Count > _maxFrames || (_totalBytes > _maxBytes && Ring.Count > 1))
                {
                    var first = Ring.First.Value;
                    _totalBytes -= first.JpegBytes.Length + first.SampleGrid.Length;
                    Ring.RemoveFirst();
                }
            }
        }

        if (sinceSeq > 0 && entry.Seq <= sinceSeq)
        {
            return new
            {
                ok = true,
                unchanged = true,
                frame_id = entry.FrameId,
                seq = entry.Seq,
                ts_ms = entry.TsMs,
                width = entry.Width,
                height = entry.Height,
                delta_ratio = 0.0,
                changed_boxes = Array.Empty<object>()
            };
        }

        byte[] outBytes = entry.JpegBytes;
        string mime = "image/jpeg";
        int outW = entry.Width, outH = entry.Height;
        object sceneMapObj = null;
        object ocrObj = null;

        bool needDecode = format == "png" || b["region"] is JsonObject || includeSceneMap;
        if (needDecode)
        {
            using var ms = new MemoryStream(entry.JpegBytes);
            using var decoded = new SD.Bitmap(ms);
            SD.Bitmap working = decoded;
            bool disposeWorking = false;
            try
            {
                if (b["region"] is JsonObject reg)
                {
                    int rx = Math.Clamp(reg["x"]?.GetValue<int>() ?? 0, 0, Math.Max(0, decoded.Width - 1));
                    int ry = Math.Clamp(reg["y"]?.GetValue<int>() ?? 0, 0, Math.Max(0, decoded.Height - 1));
                    int rw = Math.Clamp(reg["w"]?.GetValue<int>() ?? decoded.Width - rx, 8, decoded.Width - rx);
                    int rh = Math.Clamp(reg["h"]?.GetValue<int>() ?? decoded.Height - ry, 8, decoded.Height - ry);
                    working = decoded.Clone(new SD.Rectangle(rx, ry, rw, rh), SDI.PixelFormat.Format32bppArgb);
                    disposeWorking = true;
                    outW = rw; outH = rh;
                }
                if (includeSceneMap)
                {
                    sceneMapObj = FastVisionEngine.BuildSceneMapFromBitmap(working, entry.OriginX, entry.OriginY, 40, 20, "");
                }
                if (returnImage)
                {
                    if (format == "png") { outBytes = EncodePng(working); mime = "image/png"; }
                    else { outBytes = EncodeJpeg(working, quality); mime = "image/jpeg"; }
                }
            }
            finally
            {
                if (disposeWorking) working.Dispose();
            }
        }

        if (includeOcr)
        {
            ocrObj = await WindowsOcrEngine.ReadWindowTextOcrAsync(
                (IntPtr)entry.SourceHwnd, compact: true, includeWordsFlag: false, includeText: true, reqCaptureMode: "auto", preset: "default"
            ).ConfigureAwait(false);
        }

        return new
        {
            ok = true,
            unchanged = false,
            frame_id = entry.FrameId,
            seq = entry.Seq,
            ts_ms = entry.TsMs,
            width = outW,
            height = outH,
            origin_x = entry.OriginX,
            origin_y = entry.OriginY,
            source_hwnd = entry.SourceHwnd,
            delta_ratio = entry.DirtyRatio,
            changed_boxes = entry.ChangedBoxes,
            mime_type = mime,
            image_base64 = returnImage ? Convert.ToBase64String(outBytes) : null,
            scene_map = sceneMapObj,
            ocr = ocrObj
        };
    }

    public static async Task<object> WaitForChangeAsync(JsonObject b)
    {
        long sinceSeq = b["since_seq"]?.GetValue<long>() ?? 0;
        double minRatio = Math.Clamp(b["min_ratio"]?.GetValue<double>() ?? 0.01, 0.001, 1.0);
        int timeoutMs = Math.Clamp(b["timeout_ms"]?.GetValue<int>() ?? 5000, 100, 30_000);
        bool autoStarted = false;

        lock (LockObj)
        {
            _lastAccessMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if (sinceSeq <= 0 && Ring.Last != null) sinceSeq = Ring.Last.Value.Seq;
            if (!_running) autoStarted = true;
        }
        if (autoStarted) Start(new JsonObject { ["fps"] = 4, ["idle_timeout_ms"] = Math.Max(30_000, timeoutMs + 15_000) });

        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < timeoutMs)
        {
            lock (LockObj)
            {
                _lastAccessMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var latest = Ring.Last?.Value;
                if (latest != null && latest.Seq > sinceSeq && latest.DirtyRatio >= minRatio)
                {
                    return new
                    {
                        ok = true,
                        changed = true,
                        frame_id = latest.FrameId,
                        seq = latest.Seq,
                        delta_ratio = latest.DirtyRatio,
                        changed_boxes = latest.ChangedBoxes,
                        elapsed_ms = sw.ElapsedMilliseconds
                    };
                }
            }
            await Task.Delay(120).ConfigureAwait(false);
        }

        lock (LockObj)
        {
            var latest = Ring.Last?.Value;
            return new
            {
                ok = true,
                changed = false,
                timed_out = true,
                frame_id = latest?.FrameId ?? "",
                seq = latest?.Seq ?? sinceSeq,
                delta_ratio = latest?.DirtyRatio ?? 0.0,
                elapsed_ms = sw.ElapsedMilliseconds
            };
        }
    }

    public static async Task<object> WatchAsync(JsonObject b)
    {
        int durationMs = Math.Clamp(b["duration_ms"]?.GetValue<int>() ?? 2000, 200, 15_000);
        int intervalMs = Math.Clamp(b["interval_ms"]?.GetValue<int>() ?? 250, 100, 2000);
        bool wasRunning = IsRunning;
        if (!wasRunning) Start(new JsonObject { ["fps"] = 4, ["idle_timeout_ms"] = Math.Max(30_000, durationMs + 10_000) });

        var events = new List<object>();
        long lastSeq = 0;
        lock (LockObj) { lastSeq = Ring.Last?.Value.Seq ?? 0; }
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < durationMs)
        {
            await Task.Delay(intervalMs).ConfigureAwait(false);
            lock (LockObj)
            {
                _lastAccessMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                var latest = Ring.Last?.Value;
                if (latest != null && latest.Seq > lastSeq && latest.DirtyRatio > 0.002)
                {
                    events.Add(new
                    {
                        seq = latest.Seq,
                        frame_id = latest.FrameId,
                        ts_ms = latest.TsMs,
                        delta_ratio = latest.DirtyRatio,
                        changed_boxes = latest.ChangedBoxes.Take(8).ToList()
                    });
                    lastSeq = latest.Seq;
                }
            }
        }
        return new { ok = true, duration_ms = sw.ElapsedMilliseconds, event_count = events.Count, events };
    }
}
