using System;
using System.Collections.Generic;

namespace SakiroShunX.Overlay;

/// <summary>
/// Detects rapid update bursts over a 1,000 ms sliding window and suppresses
/// morph animations, spring bounces, and SFX until 700 ms of calm.
/// </summary>
internal sealed class BurstSuppressor
{
    private const long WindowMs = 1000;
    private const int BurstEventThreshold = 4;
    private const long FastGapMs = 220;
    private const long CalmExitMs = 700;

    private readonly Queue<long> _timestamps = new(8);
    private long _lastEventMs;
    private long _prevGapMs = long.MaxValue;
    private long _suppressedUntilMs;

    public bool IsSuppressed { get; private set; }

    public bool RecordEvent(bool burstHint = false, long? nowOverrideMs = null)
    {
        long now = nowOverrideMs ?? Environment.TickCount64;
        Prune(now);

        long gap = _lastEventMs > 0 ? Math.Max(0, now - _lastEventMs) : long.MaxValue;
        bool twoFastGaps = gap < FastGapMs && _prevGapMs < FastGapMs;

        _prevGapMs = gap;
        _lastEventMs = now;
        _timestamps.Enqueue(now);

        if (burstHint || _timestamps.Count >= BurstEventThreshold || twoFastGaps)
        {
            IsSuppressed = true;
            _suppressedUntilMs = now + CalmExitMs;
        }
        else if (IsSuppressed)
        {
            _suppressedUntilMs = now + CalmExitMs;
        }

        return IsSuppressed;
    }

    public bool Update(long? nowOverrideMs = null)
    {
        long now = nowOverrideMs ?? Environment.TickCount64;
        Prune(now);
        if (IsSuppressed && now >= _suppressedUntilMs)
        {
            IsSuppressed = false;
        }
        return IsSuppressed;
    }

    public void Reset()
    {
        _timestamps.Clear();
        _lastEventMs = 0;
        _prevGapMs = long.MaxValue;
        _suppressedUntilMs = 0;
        IsSuppressed = false;
    }

    private void Prune(long now)
    {
        while (_timestamps.Count > 0 && (now - _timestamps.Peek()) > WindowMs)
        {
            _timestamps.Dequeue();
        }
    }
}
