"""ScreenSim timeline evaluator + CLI (__main__.py) to render frame/MP4."""
import json
import os
import subprocess
import sys

from .renderer import render_state


def _ease(x):
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def eval_state(tl, t):
    st = dict(tl.get("initial", {"screen": "antigravity_new_chat", "cursor": [960, 540]}))
    events = sorted(tl.get("events", []), key=lambda e: e.get("t", 0))
    cur_pos = list(st.get("cursor", [960, 540]))
    click_r = 0.0
    for ev in events:
        t0 = float(ev.get("t", 0))
        dur = float(ev.get("duration", 0.4))
        tp = ev.get("type")
        if t < t0:
            continue
        frac = 1.0 if dur <= 0 else min(1.0, (t - t0) / dur)
        if tp == "switch_screen":
            st["screen"] = ev["screen"]
            if "ag_open" in ev: st["ag_open"] = ev["ag_open"]
            if "note_open" in ev: st["note_open"] = ev["note_open"]
        elif tp == "open_window":
            if ev.get("window") == "notepad": st["note_open"] = True
            else: st["ag_open"] = True
        elif tp == "close_window":
            if ev.get("window") == "notepad": st["note_open"] = False
            else: st["ag_open"] = False
        elif tp == "open_popover": st["popover"] = True
        elif tp == "close_popover": st["popover"] = False
        elif tp == "move_cursor":
            to = ev["to"]
            k = _ease(frac)
            cur_pos = [int(cur_pos[0] + (to[0] - cur_pos[0]) * k), int(cur_pos[1] + (to[1] - cur_pos[1]) * k)]
        elif tp == "click":
            if t - t0 < 0.35:
                click_r = (t - t0) / 0.35
        elif tp == "type_text":
            txt = ev.get("text", "")
            field = ev.get("field", "prompt")
            n = int(round(len(txt) * frac))
            st[field] = txt[:n]
        elif tp == "agent_message_stream":
            txt = ev.get("text", "")
            st["agent_reply"] = txt[: max(1, int(round(len(txt) * frac)))]
        elif tp == "set_state":
            st.update(ev.get("patch", {}))
    st["cursor"] = cur_pos
    st["click_r"] = click_r
    st["cursor_on"] = (int(t * 2) % 2) == 0
    return st


def render_timeline(tl, out_mp4, frames_dir=None, ffmpeg="ffmpeg"):
    fps = int(tl.get("fps", 30))
    dur = float(tl.get("duration", 6.0))
    w, h = int(tl.get("width", 1920)), int(tl.get("height", 1080))
    n_frames = max(1, int(round(dur * fps)))
    fdir = frames_dir or os.path.join(os.path.dirname(os.path.abspath(out_mp4)), "_ss_frames")
    os.makedirs(fdir, exist_ok=True)
    for i in range(n_frames):
        st = eval_state(tl, i / fps)
        render_state(st, w, h).save(os.path.join(fdir, f"f_{i:05d}.png"))
    os.makedirs(os.path.dirname(os.path.abspath(out_mp4)), exist_ok=True)
    cmd = [ffmpeg, "-y", "-framerate", str(fps), "-i", os.path.join(fdir, "f_%05d.png"),
           "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-pix_fmt", "yuv420p", out_mp4]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {"frames": n_frames, "fps": fps, "outputPath": out_mp4}


def main():
    job = json.loads(open(sys.argv[1], "r", encoding="utf-8-sig").read())
    mode = job.get("mode", "frame")
    if mode == "frame":
        img = render_state(job.get("state", {}), int(job.get("width", 1920)), int(job.get("height", 1080)))
        os.makedirs(os.path.dirname(os.path.abspath(job["outputPath"])), exist_ok=True)
        img.save(job["outputPath"])
        print(json.dumps({"ok": True, "outputPath": job["outputPath"]}))
    else:
        res = render_timeline(job["timeline"], job["outputPath"], job.get("framesDir"), job.get("ffmpeg", "ffmpeg"))
        print(json.dumps({"ok": True, **res}))


if __name__ == "__main__":
    main()
