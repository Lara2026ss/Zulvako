using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace ZalvryxPulseX.Overlay;

/// <summary>
/// Lightweight, zero-dependency polyphonic WinMM waveOut PCM mixer (22050 Hz, 16-bit, mono).
/// Fixes the single-channel Win32 PlaySound bug where ambient loops killed morph/icon sounds
/// and icon sounds killed transformation sounds. Adds soft-knee saturation so no mix can clip
/// or sound harsh/explosive.
/// </summary>
internal static class HudAudioMixer
{
    private const int SampleRate = 22050;
    private const int ChunkSamples = 512; // ~23 ms latency
    private const int NumBuffers = 4;
    private const int MaxOneShotVoices = 8;

    private static readonly object Sync = new();
    private static readonly Dictionary<string, short[]> PcmCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly Dictionary<string, long> LastPlayTicks = new(StringComparer.OrdinalIgnoreCase);
    private static float _masterVolume = 1.0f;
    private static volatile bool _muted;

    private sealed class Voice
    {
        public short[] Samples;
        public int Position;
        public int DelaySamples;
        public float Volume;
        public bool IsLoop;
        public float FadeGain; // 0..1 for smooth loop crossfade
        public float FadeStep; // per sample
        public bool Removing;
        public string Key;
    }

    private static readonly List<Voice> Voices = new(12);
    private static Voice _activeLoop;
    private static string _activeLoopKey;

    private static IntPtr _hWaveOut = IntPtr.Zero;
    private static Thread _thread;
    private static volatile bool _running;
    private static volatile bool _disabled;
    private static AutoResetEvent _wake;

    [StructLayout(LayoutKind.Sequential)]
    private struct WAVEFORMATEX
    {
        public ushort wFormatTag;
        public ushort nChannels;
        public uint nSamplesPerSec;
        public uint nAvgBytesPerSec;
        public ushort nBlockAlign;
        public ushort wBitsPerSample;
        public ushort cbSize;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WAVEHDR
    {
        public IntPtr lpData;
        public uint dwBufferLength;
        public uint dwBytesRecorded;
        public IntPtr dwUser;
        public uint dwFlags;
        public uint dwLoops;
        public IntPtr lpNext;
        public IntPtr reserved;
    }

    private const uint WHDR_DONE = 0x00000001;
    private const uint WHDR_PREPARED = 0x00000002;
    private const int WAVE_MAPPER = -1;

    [DllImport("winmm.dll")]
    private static extern int waveOutOpen(out IntPtr hWaveOut, int uDeviceID, ref WAVEFORMATEX lpFormat, IntPtr dwCallback, IntPtr dwInstance, uint fdwOpen);

    [DllImport("winmm.dll")]
    private static extern int waveOutPrepareHeader(IntPtr hWaveOut, IntPtr lpWaveOutHdr, uint uSize);

    [DllImport("winmm.dll")]
    private static extern int waveOutUnprepareHeader(IntPtr hWaveOut, IntPtr lpWaveOutHdr, uint uSize);

    [DllImport("winmm.dll")]
    private static extern int waveOutWrite(IntPtr hWaveOut, IntPtr lpWaveOutHdr, uint uSize);

    [DllImport("winmm.dll")]
    private static extern int waveOutReset(IntPtr hWaveOut);

    [DllImport("winmm.dll")]
    private static extern int waveOutClose(IntPtr hWaveOut);

    public static void Initialize(Dictionary<string, byte[]> wavFiles, bool disabled)
    {
        _disabled = disabled;
        if (disabled || wavFiles == null) return;

        lock (Sync)
        {
            PcmCache.Clear();
            foreach (var kv in wavFiles)
            {
                var pcm = ParseWavToMono22k16(kv.Value);
                if (pcm != null && pcm.Length > 0)
                {
                    PcmCache[kv.Key] = pcm;
                }
            }
            if (_running) return;
            _running = true;
            _wake = new AutoResetEvent(false);
            _thread = new Thread(AudioLoop)
            {
                IsBackground = true,
                Name = "ZalvryxHudAudioMixer",
                Priority = ThreadPriority.AboveNormal,
            };
            _thread.Start();
        }
    }

    public static float MasterVolume => _masterVolume;
    public static bool IsMuted => _muted || _disabled;

    public static void SetMasterVolume(float volume)
    {
        _masterVolume = Math.Clamp(volume, 0f, 1.5f);
    }

    public static void SetMuted(bool muted)
    {
        _muted = muted;
        if (muted)
        {
            StopLoop();
            lock (Sync)
            {
                foreach (var v in Voices)
                {
                    v.Removing = true;
                    v.FadeStep = -1f / (SampleRate * 0.04f); // 40ms smooth anti-click fade-out
                }
            }
        }
    }

    public static string ResolveEventKey(string eventName)
    {
        if (string.IsNullOrWhiteSpace(eventName)) return null;
        string ev = eventName.Trim().ToLowerInvariant();
        return ev switch
        {
            "spawn" => "spawn",
            "despawn" => "sfx_despawn",
            "detransform" or "morph_out" => HasSound("sfx_detransform") ? "sfx_detransform" : "sfx_despawn",
            "click" => HasSound("sfx_click") ? "sfx_click" : "sfx_tasks",
            "done" => "done",
            _ => ev,
        };
    }

    public static bool HasSound(string key)
    {
        if (string.IsNullOrEmpty(key)) return false;
        lock (Sync)
        {
            return PcmCache.ContainsKey(key);
        }
    }

    public static void PlayOneShot(string key, float volume = 0.72f, int delayMs = 0, int cooldownMs = 70)
    {
        if (_disabled || _muted || string.IsNullOrEmpty(key)) return;
        lock (Sync)
        {
            if (!PcmCache.TryGetValue(key, out var pcm) || pcm.Length == 0) return;
            long nowTicks = Environment.TickCount64;
            if (cooldownMs > 0 && LastPlayTicks.TryGetValue(key, out long lastTick) && (nowTicks - lastTick) < cooldownMs)
                return;
            LastPlayTicks[key] = nowTicks;

            // Keep voice count bounded (drop oldest one-shot if saturated)
            int oneShots = 0;
            int oldestIdx = -1;
            for (int i = 0; i < Voices.Count; i++)
            {
                if (!Voices[i].IsLoop)
                {
                    if (oldestIdx < 0) oldestIdx = i;
                    oneShots++;
                }
            }
            if (oneShots >= MaxOneShotVoices && oldestIdx >= 0)
            {
                Voices.RemoveAt(oldestIdx);
            }

            Voices.Add(new Voice
            {
                Samples = pcm,
                Position = 0,
                DelaySamples = Math.Max(0, (int)(SampleRate * (delayMs / 1000.0))),
                Volume = Math.Clamp(volume * _masterVolume, 0f, 1.0f),
                IsLoop = false,
                FadeGain = 1f,
                FadeStep = 0f,
                Key = key,
            });
            _wake?.Set();
        }
    }

    public static void SetLoop(string key, float volume = 0.22f)
    {
        if (_disabled || string.IsNullOrEmpty(key)) return;
        lock (Sync)
        {
            if (string.Equals(_activeLoopKey, key, StringComparison.OrdinalIgnoreCase)) return;
            if (!PcmCache.TryGetValue(key, out var pcm) || pcm.Length == 0) return;

            // Fade out previous loop smoothly (~90 ms)
            if (_activeLoop != null)
            {
                _activeLoop.Removing = true;
                _activeLoop.FadeStep = -1f / (SampleRate * 0.09f);
            }

            var v = new Voice
            {
                Samples = pcm,
                Position = 0,
                DelaySamples = 0,
                Volume = Math.Clamp(volume, 0f, 0.5f),
                IsLoop = true,
                FadeGain = 0f,
                FadeStep = 1f / (SampleRate * 0.12f),
                Key = key,
            };
            _activeLoop = v;
            _activeLoopKey = key;
            Voices.Add(v);
            _wake?.Set();
        }
    }

    public static void StopLoop()
    {
        lock (Sync)
        {
            _activeLoopKey = null;
            if (_activeLoop != null)
            {
                _activeLoop.Removing = true;
                _activeLoop.FadeStep = -1f / (SampleRate * 0.08f);
                _activeLoop = null;
            }
        }
    }

    public static void Shutdown()
    {
        lock (Sync)
        {
            _running = false;
            Voices.Clear();
            _activeLoop = null;
            _activeLoopKey = null;
            _wake?.Set();
        }
    }

    private static void AudioLoop()
    {
        var fmt = new WAVEFORMATEX
        {
            wFormatTag = 1, // PCM
            nChannels = 1,
            nSamplesPerSec = SampleRate,
            wBitsPerSample = 16,
            nBlockAlign = 2,
            nAvgBytesPerSec = SampleRate * 2,
            cbSize = 0,
        };

        if (waveOutOpen(out _hWaveOut, WAVE_MAPPER, ref fmt, IntPtr.Zero, IntPtr.Zero, 0) != 0 || _hWaveOut == IntPtr.Zero)
        {
            _running = false;
            return;
        }

        int byteLen = ChunkSamples * 2;
        uint hdrSize = (uint)Marshal.SizeOf<WAVEHDR>();
        var hdrPtrs = new IntPtr[NumBuffers];
        var dataPtrs = new IntPtr[NumBuffers];
        var hdrs = new WAVEHDR[NumBuffers];
        var mixBuf = new float[ChunkSamples];
        var outBuf = new short[ChunkSamples];

        for (int i = 0; i < NumBuffers; i++)
        {
            dataPtrs[i] = Marshal.AllocHGlobal(byteLen);
            hdrPtrs[i] = Marshal.AllocHGlobal((int)hdrSize);
            hdrs[i] = new WAVEHDR
            {
                lpData = dataPtrs[i],
                dwBufferLength = (uint)byteLen,
                dwFlags = WHDR_DONE,
            };
            Marshal.StructureToPtr(hdrs[i], hdrPtrs[i], false);
        }

        try
        {
            int nextBuf = 0;
            while (_running)
            {
                bool hasVoices;
                lock (Sync) { hasVoices = Voices.Count > 0; }
                if (!hasVoices)
                {
                    _wake?.WaitOne(80);
                    continue;
                }

                var cur = Marshal.PtrToStructure<WAVEHDR>(hdrPtrs[nextBuf]);
                if ((cur.dwFlags & WHDR_DONE) == 0 && (cur.dwFlags & WHDR_PREPARED) != 0)
                {
                    Thread.Sleep(6);
                    continue;
                }
                if ((cur.dwFlags & WHDR_PREPARED) != 0)
                {
                    waveOutUnprepareHeader(_hWaveOut, hdrPtrs[nextBuf], hdrSize);
                }

                Array.Clear(mixBuf, 0, ChunkSamples);
                lock (Sync)
                {
                    for (int vi = Voices.Count - 1; vi >= 0; vi--)
                    {
                        var v = Voices[vi];
                        var src = v.Samples;
                        int len = src.Length;
                        bool done = false;

                        for (int s = 0; s < ChunkSamples; s++)
                        {
                            if (v.DelaySamples > 0)
                            {
                                v.DelaySamples--;
                                continue;
                            }
                            if (v.Position >= len)
                            {
                                if (v.IsLoop) v.Position = 0;
                                else { done = true; break; }
                            }

                            if (v.FadeStep != 0f)
                            {
                                v.FadeGain += v.FadeStep;
                                if (v.FadeGain >= 1f) { v.FadeGain = 1f; v.FadeStep = 0f; }
                                else if (v.FadeGain <= 0f)
                                {
                                    v.FadeGain = 0f;
                                    v.FadeStep = 0f;
                                    if (v.Removing) { done = true; break; }
                                }
                            }

                            mixBuf[s] += (src[v.Position++] / 32768f) * v.Volume * v.FadeGain;
                        }

                        if (done) Voices.RemoveAt(vi);
                    }
                }

                // Soft-knee tanh limiting prevents clipping / "explosion" spikes even with 8 layered voices
                for (int s = 0; s < ChunkSamples; s++)
                {
                    float x = mixBuf[s] * 1.05f;
                    float y = MathF.Tanh(x) * 0.85f;
                    int iv = (int)(y * 32767f);
                    if (iv > 32767) iv = 32767;
                    else if (iv < -32768) iv = -32768;
                    outBuf[s] = (short)iv;
                }

                Marshal.Copy(outBuf, 0, dataPtrs[nextBuf], ChunkSamples);
                cur = new WAVEHDR
                {
                    lpData = dataPtrs[nextBuf],
                    dwBufferLength = (uint)byteLen,
                };
                Marshal.StructureToPtr(cur, hdrPtrs[nextBuf], false);
                waveOutPrepareHeader(_hWaveOut, hdrPtrs[nextBuf], hdrSize);
                waveOutWrite(_hWaveOut, hdrPtrs[nextBuf], hdrSize);

                nextBuf = (nextBuf + 1) % NumBuffers;
            }
        }
        catch { }
        finally
        {
            try { waveOutReset(_hWaveOut); } catch { }
            for (int i = 0; i < NumBuffers; i++)
            {
                try { waveOutUnprepareHeader(_hWaveOut, hdrPtrs[i], hdrSize); } catch { }
                try { Marshal.FreeHGlobal(hdrPtrs[i]); } catch { }
                try { Marshal.FreeHGlobal(dataPtrs[i]); } catch { }
            }
            try { waveOutClose(_hWaveOut); } catch { }
            _hWaveOut = IntPtr.Zero;
        }
    }

    private static short[] ParseWavToMono22k16(byte[] wav)
    {
        if (wav == null || wav.Length < 44) return null;
        // Verify RIFF/WAVE header
        if (wav[0] != 'R' || wav[1] != 'I' || wav[2] != 'F' || wav[3] != 'F') return null;
        int pos = 12;
        int channels = 1;
        int sourceSampleRate = SampleRate;
        int bitsPerSample = 16;
        int dataOffset = -1;
        int dataLen = 0;

        while (pos + 8 <= wav.Length)
        {
            int chunkId = BitConverter.ToInt32(wav, pos);
            int chunkSize = BitConverter.ToInt32(wav, pos + 4);
            pos += 8;
            if (chunkSize < 0 || pos + chunkSize > wav.Length) break;

            // "fmt " = 0x20746D66
            if (chunkId == 0x20746D66 && chunkSize >= 16)
            {
                channels = BitConverter.ToInt16(wav, pos + 2);
                sourceSampleRate = BitConverter.ToInt32(wav, pos + 4);
                bitsPerSample = BitConverter.ToInt16(wav, pos + 14);
            }
            // "data" = 0x61746164
            else if (chunkId == 0x61746164)
            {
                dataOffset = pos;
                dataLen = chunkSize;
                break;
            }
            pos += chunkSize + (chunkSize & 1);
        }

        if (dataOffset < 0 || dataLen <= 0 || bitsPerSample != 16 || channels < 1 || sourceSampleRate <= 0) return null;

        int frames = dataLen / (2 * channels);
        var mono = new short[frames];
        if (channels == 1)
        {
            Buffer.BlockCopy(wav, dataOffset, mono, 0, frames * 2);
        }
        else
        {
            for (int i = 0; i < frames; i++)
            {
                int sum = 0;
                for (int c = 0; c < channels; c++)
                    sum += BitConverter.ToInt16(wav, dataOffset + (i * channels + c) * 2);
                mono[i] = (short)(sum / channels);
            }
        }

        if (sourceSampleRate == SampleRate || frames < 2)
            return mono;

        // Linear resample to mixer SampleRate so non-22050Hz WAVs never pitch-shift
        double ratio = (double)sourceSampleRate / SampleRate;
        int targetLen = Math.Max(1, (int)Math.Round(frames / ratio));
        var resampled = new short[targetLen];
        for (int i = 0; i < targetLen; i++)
        {
            double srcPos = i * ratio;
            int idx = (int)srcPos;
            if (idx >= frames - 1) { resampled[i] = mono[frames - 1]; continue; }
            double frac = srcPos - idx;
            double v = mono[idx] + (mono[idx + 1] - mono[idx]) * frac;
            resampled[i] = (short)Math.Clamp((int)Math.Round(v), short.MinValue, short.MaxValue);
        }
        return resampled;
    }
}
