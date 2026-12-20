namespace ZalvryxPulseX.Overlay;

internal enum HudLifecycleState
{
    Hidden,
    Spawning,
    Active,
    MorphingToTarget,
    MorphingToGemini,
    Collapsing,
    Cancelled,
    Faulted
}

internal sealed class HudStepEntry
{
    public string Label;
    public string State; // "done" | "active" | "error"
    public long ElapsedMs;
}
