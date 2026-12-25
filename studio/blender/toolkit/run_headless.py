"""
Headless Blender batch runner invoked by Animation.run_headless_job.
Usage: blender --background [file.blend] --python run_headless.py -- <job.json>
"""

import json
import os
import sys
import traceback

import bpy

_THIS_DIR = os.path.dirname(os.path.abspath(__file__))
_BLENDER_DIR = os.path.dirname(_THIS_DIR)
if _BLENDER_DIR not in sys.path:
    sys.path.insert(0, _BLENDER_DIR)

from toolkit import dispatch as toolkit_dispatch


def _parse_job_path():
    argv = sys.argv
    if "--" in argv:
        rest = argv[argv.index("--") + 1:]
        if rest:
            return os.path.abspath(rest[0])
    return None


def main():
    job_path = _parse_job_path()
    if not job_path or not os.path.exists(job_path):
        print("[ZULVAKO_HEADLESS] Missing job.json path", file=sys.stderr)
        sys.exit(2)

    res_path = os.path.splitext(job_path)[0] + ".result.json"
    err_path = os.path.splitext(job_path)[0] + ".error.txt"

    try:
        with open(job_path, "r", encoding="utf-8") as f:
            job = json.load(f)

        step_results = []
        for idx, step in enumerate(job.get("steps") or []):
            action = step.get("action") or step.get("operation")
            params = step.get("params") or step.get("args") or {}
            res = toolkit_dispatch(action, params)
            if res is None:
                res = {"ok": False, "error": f"Unknown headless toolkit action: {action}"}
            step_results.append({"step": idx + 1, "action": action, **res})
            if not res.get("ok") and step.get("stopOnError", False):
                break

        saved_path = None
        if job.get("save"):
            saved_path = os.path.abspath(job["save"])
            os.makedirs(os.path.dirname(saved_path), exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=saved_path)

        render_out = None
        render_error = None
        rcfg = job.get("render")
        if isinstance(rcfg, dict) and rcfg.get("output"):
            try:
                scene = bpy.context.scene
                out = os.path.abspath(rcfg["output"])
                os.makedirs(os.path.dirname(out), exist_ok=True)
                scene.render.filepath = out
                if rcfg.get("frameStart") is not None:
                    scene.frame_start = int(rcfg["frameStart"])
                if rcfg.get("frameEnd") is not None:
                    scene.frame_end = int(rcfg["frameEnd"])
                if rcfg.get("animation"):
                    bpy.ops.render.render(animation=True)
                else:
                    if rcfg.get("frame") is not None:
                        scene.frame_set(int(rcfg["frame"]))
                    bpy.ops.render.render(write_still=True)
                render_out = out
            except Exception as exc:
                render_error = str(exc)

        payload = {
            "ok": all(s.get("ok") for s in step_results) and not render_error,
            "steps": step_results,
            "saved": saved_path,
            "renderOutput": render_out,
            "renderError": render_error,
        }
        with open(res_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, default=str)
    except Exception:
        with open(err_path, "w", encoding="utf-8") as f:
            f.write(traceback.format_exc())
        sys.exit(1)


if __name__ == "__main__":
    main()
