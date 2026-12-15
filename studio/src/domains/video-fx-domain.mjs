/**
 * VIDEOFX domain: professional $0 post-production on FFmpeg (transitions, grading, speed ramps, punch zooms,
 * shake/glitch, finishing, reframe, PiP, animated text, audio mastering, silence cutting, QA).
 * Complements VideoEditor (concat, subtitles, mix, overlay). Paths with spaces/accents are safe (args never go through a shell).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execBinary, findFfmpegBinaries, escapeFfmpegFilterPath } from "../media/ffmpeg-utils.mjs";

const FONT = "C\\:/Windows/Fonts/arialbd.ttf";
const OUT = { vcodec: ["-c:v", "libx264", "-preset", "medium", "-crf", "19", "-pix_fmt", "yuv420p"], acodec: ["-c:a", "aac", "-b:a", "192k"], fast: ["-movflags", "+faststart"] };

function bins() {
  const b = findFfmpegBinaries();
  if (!b.ffmpeg) throw new Error("ffmpeg no encontrado en PATH.");
  return b;
}
const num = (v, d) => (v === undefined || v === null || v === "" || Number.isNaN(Number(v)) ? d : Number(v));
function needFile(p, label = "Entrada") {
  if (!p || !fs.existsSync(p)) throw new Error(`${label} no encontrado: ${p}`);
  return path.resolve(p);
}
function outFile(p) {
  if (!p) throw new Error("Se requiere 'outputPath'.");
  const r = path.resolve(p);
  fs.mkdirSync(path.dirname(r), { recursive: true });
  return r;
}
async function probe(file) {
  const { ffprobe } = bins();
  const r = await execBinary(ffprobe, ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], 30_000);
  if (!r.ok) throw new Error(`ffprobe falló: ${r.stderr}`);
  const j = JSON.parse(r.stdout);
  const v = (j.streams || []).find((s) => s.codec_type === "video");
  const a = (j.streams || []).find((s) => s.codec_type === "audio");
  let fps = 30;
  if (v?.r_frame_rate) { const [n, d] = v.r_frame_rate.split("/").map(Number); if (d) fps = n / d; }
  return { duration: Number(j.format?.duration || v?.duration || 0), width: v?.width, height: v?.height, fps, hasVideo: Boolean(v), hasAudio: Boolean(a), sampleRate: a?.sample_rate };
}
async function ff(args, timeout = 600_000) {
  const { ffmpeg } = bins();
  const r = await execBinary(ffmpeg, ["-y", "-hide_banner", ...args], timeout);
  if (!r.ok) throw new Error(`ffmpeg: ${String(r.stderr).split("\n").slice(-8).join("\n")}`);
  return r;
}
const wrap = (fn) => async (ctx) => {
  try { return await fn(ctx.args || {}); } catch (e) { return { ok: false, error: e.message }; }
};
const beatsToZoom = (beats, amt, d) => beats.map((b) => `between(t,${b},${b + d})*pow(1-(t-${b})/${d},2)`).join("+") || "0";
const norm = (w, h, fps) => `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${fps},format=yuv420p`;

const GRADES = {
  cinematic: "eq=contrast=1.12:saturation=1.08:gamma=0.97,colorbalance=rs=-0.04:bs=0.05:rh=0.05:bh=-0.04",
  warm_tech: "eq=contrast=1.08:saturation=1.12,colorbalance=rs=0.05:gs=0.01:bs=-0.05:rh=0.04:bh=-0.03",
  neon: "eq=contrast=1.18:saturation=1.45:brightness=-0.02,colorbalance=bs=0.08:rs=0.04:bh=0.06",
  clean_pop: "eq=contrast=1.06:saturation=1.22:brightness=0.02",
  desaturated: "eq=contrast=1.1:saturation=0.6",
};
const XFADES = ["fade", "wipeleft", "wiperight", "slideup", "slidedown", "slideleft", "circleopen", "circleclose", "zoomin", "dissolve", "pixelize", "radial", "fadeblack", "fadewhite", "smoothleft"];

async function chain(clips, transition, td, W, H, fps, out, music) {
  const infos = [];
  for (const c of clips) infos.push(await probe(needFile(c, "Clip")));
  const inputs = clips.flatMap((c) => ["-i", path.resolve(c)]);
  const parts = clips.map((_, i) => `[${i}:v]${norm(W, H, fps)}[v${i}]`);
  const anyAudio = infos.every((i) => i.hasAudio);
  if (anyAudio) clips.forEach((_, i) => parts.push(`[${i}:a]aresample=48000,aformat=channel_layouts=stereo[a${i}]`));
  let vl = "v0", al = "a0", acc = infos[0].duration;
  for (let i = 1; i < clips.length; i++) {
    const off = Math.max(0, acc - td);
    parts.push(`[${vl}][v${i}]xfade=transition=${transition}:duration=${td}:offset=${off.toFixed(3)}[vx${i}]`);
    if (anyAudio) parts.push(`[${al}][a${i}]acrossfade=d=${td}[ax${i}]`);
    vl = `vx${i}`; al = `ax${i}`; acc = off + infos[i].duration;
  }
  const maps = ["-map", `[${vl}]`];
  if (anyAudio) maps.push("-map", `[${al}]`);
  await ff([...inputs, "-filter_complex", parts.join(";"), ...maps, ...OUT.vcodec, ...(anyAudio ? OUT.acodec : []), ...OUT.fast, out]);
  return { ok: true, outputPath: out, duration: Number(acc.toFixed(2)), clips: clips.length };
}

const OPS = {
  transition: {
    description: "Une 2+ clips con transición xfade/acrossfade (fade, wipeleft, slideup, circleopen, zoomin, dissolve, pixelize, radial, fadeblack, fadewhite...). Normaliza a la misma resolución/fps.",
    params: { clips: "string[] (2+)", outputPath: "string", transition: "string (fade)", duration: "number (0.4)", width: "number (1080)", height: "number (1920)", fps: "number (30)" },
    run: async (a) => {
      if (!Array.isArray(a.clips) || a.clips.length < 2) throw new Error("clips debe tener 2 o más rutas.");
      const t = a.transition || "fade";
      if (!XFADES.includes(t)) throw new Error(`transition inválida. Usa: ${XFADES.join(", ")}`);
      return chain(a.clips, t, num(a.duration, 0.4), num(a.width, 1080), num(a.height, 1920), num(a.fps, 30), outFile(a.outputPath));
    },
  },
  compose_timeline: {
    description: "Arma un MP4 vertical desde un timeline declarativo: clips (imágenes o videos) en orden con transición, música opcional con ducking simple y título opcional. Valida cada elemento con mensajes claros.",
    params: { items: "[{path, duration? (para imágenes, default 3)}]", transition: "string (fade)", transitionDuration: "number (0.35)", music: "string (audio opcional)", musicVolume: "number (0.18)", outputPath: "string", width: "number (1080)", height: "number (1920)", fps: "number (30)" },
    run: async (a) => {
      if (!Array.isArray(a.items) || !a.items.length) throw new Error("items vacío.");
      const W = num(a.width, 1080), H = num(a.height, 1920), fps = num(a.fps, 30);
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zfx-"));
      try {
        const clips = [];
        for (let i = 0; i < a.items.length; i++) {
          const it = a.items[i]; const p = needFile(it.path, `items[${i}]`);
          if (/\.(png|jpe?g|webp|bmp)$/i.test(p)) {
            const o = path.join(tmp, `i${i}.mp4`);
            await ff(["-loop", "1", "-t", String(num(it.duration, 3)), "-i", p, "-f", "lavfi", "-t", String(num(it.duration, 3)), "-i", "anullsrc=r=48000:cl=stereo", "-vf", norm(W, H, fps), "-shortest", ...OUT.vcodec, ...OUT.acodec, o]);
            clips.push(o);
          } else clips.push(p);
        }
        const out = outFile(a.outputPath);
        const base = clips.length === 1 ? clips[0] : path.join(tmp, "joined.mp4");
        if (clips.length > 1) await chain(clips, a.transition || "fade", num(a.transitionDuration, 0.35), W, H, fps, base);
        if (a.music) {
          const m = needFile(a.music, "music"); const info = await probe(base);
          const vol = num(a.musicVolume, 0.18);
          const f = info.hasAudio ? `[1:a]volume=${vol},aloop=loop=-1:size=2e9[m];[0:a][m]amix=inputs=2:duration=first:dropout_transition=2[a]` : `[1:a]volume=${vol * 2},aloop=loop=-1:size=2e9,atrim=0:${info.duration}[a]`;
          await ff(["-i", base, "-i", m, "-filter_complex", f, "-map", "0:v", "-map", "[a]", "-c:v", "copy", ...OUT.acodec, "-shortest", out]);
        } else fs.copyFileSync(base, out);
        return { ok: true, outputPath: out, duration: (await probe(out)).duration };
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    },
  },
  color_grade: {
    description: "Color grading: presets cinematic, warm_tech, neon, clean_pop, desaturated; ajustes finos (contrast, saturation, brightness, gamma) y LUT .cube opcional.",
    params: { inputPath: "string", outputPath: "string", preset: "string (cinematic)", contrast: "number", saturation: "number", brightness: "number", gamma: "number", lutPath: "string (.cube opcional)", strength: "0..1 (1)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath);
      const preset = a.preset || "cinematic";
      if (preset !== "none" && !GRADES[preset]) throw new Error(`preset inválido. Usa: ${Object.keys(GRADES).join(", ")}, none`);
      const f = [];
      if (preset !== "none") f.push(GRADES[preset]);
      const adj = ["contrast", "saturation", "brightness", "gamma"].filter((k) => a[k] !== undefined).map((k) => `${k}=${num(a[k], 1)}`);
      if (adj.length) f.push(`eq=${adj.join(":")}`);
      if (a.lutPath) f.push(`lut3d=file='${escapeFfmpegFilterPath(needFile(a.lutPath, "LUT"))}'`);
      let vf = f.join(",") || "null";
      const s = num(a.strength, 1);
      if (s < 1) vf = `split[o][g];[g]${vf}[gg];[o][gg]blend=all_expr='A*${(1 - s).toFixed(2)}+B*${s.toFixed(2)}'`;
      await ff(["-i", inp, "-vf", vf, ...OUT.vcodec, "-c:a", "copy", ...OUT.fast, out]);
      return { ok: true, outputPath: out, preset };
    },
  },
  speed_ramp: {
    description: "Velocidad por segmentos [{start,end,speed}] (0.25–4; audio con atempo), el resto a 1x. Soporta reverse y freeze_frame (freezeAt + freezeSec).",
    params: { inputPath: "string", outputPath: "string", segments: "[{start,end,speed}]", freezeAt: "number (seg)", freezeSec: "number (1)", reverse: "boolean" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath); const info = await probe(inp);
      if (a.reverse) { await ff(["-i", inp, "-vf", "reverse", "-af", "areverse", ...OUT.vcodec, ...OUT.acodec, out]); return { ok: true, outputPath: out, reversed: true }; }
      if (a.freezeAt !== undefined) {
        const t = num(a.freezeAt, 0), hold = num(a.freezeSec, 1);
        const f = `[0:v]trim=0:${t},setpts=PTS-STARTPTS[v1];[0:v]trim=start=${t}:end=${t + 0.04},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=${hold}[v2];[0:v]trim=start=${t},setpts=PTS-STARTPTS[v3];[v1][v2][v3]concat=n=3:v=1:a=0[v]`;
        await ff(["-i", inp, "-filter_complex", f, "-map", "[v]", ...OUT.vcodec, "-an", out]);
        return { ok: true, outputPath: out, note: "freeze_frame sin audio (el audio se rehace con mix_audio)" };
      }
      const segs = [...(a.segments || [])].sort((x, y) => x.start - y.start);
      if (!segs.length) throw new Error("Indica segments o freezeAt/reverse.");
      const full = []; let cur = 0;
      for (const s of segs) {
        const sp = num(s.speed, 1); if (sp < 0.25 || sp > 4) throw new Error("speed fuera de 0.25–4");
        if (s.start > cur) full.push({ start: cur, end: s.start, speed: 1 });
        full.push({ start: s.start, end: Math.min(s.end, info.duration), speed: sp }); cur = Math.min(s.end, info.duration);
      }
      if (cur < info.duration) full.push({ start: cur, end: info.duration, speed: 1 });
      const atempo = (sp) => { const ch = []; let r = sp; while (r > 2) { ch.push("atempo=2"); r /= 2; } while (r < 0.5) { ch.push("atempo=0.5"); r /= 0.5; } ch.push(`atempo=${r.toFixed(4)}`); return ch.join(","); };
      const parts = full.map((s, i) => `[0:v]trim=${s.start}:${s.end},setpts=(PTS-STARTPTS)/${s.speed}[v${i}]` + (info.hasAudio ? `;[0:a]atrim=${s.start}:${s.end},asetpts=PTS-STARTPTS,${atempo(s.speed)}[a${i}]` : ""));
      const cc = full.map((_, i) => `[v${i}]` + (info.hasAudio ? `[a${i}]` : "")).join("");
      const f = `${parts.join(";")};${cc}concat=n=${full.length}:v=1:a=${info.hasAudio ? 1 : 0}[v]${info.hasAudio ? "[a]" : ""}`;
      await ff(["-i", inp, "-filter_complex", f, "-map", "[v]", ...(info.hasAudio ? ["-map", "[a]"] : []), ...OUT.vcodec, ...(info.hasAudio ? OUT.acodec : []), out]);
      return { ok: true, outputPath: out, segments: full.length };
    },
  },
  punch_zoom: {
    description: "Micro-zooms estilo TikTok en tiempos dados (beats en segundos): entra rápido y relaja. Mantiene resolución sin bordes.",
    params: { inputPath: "string", outputPath: "string", beats: "number[] (segundos)", amount: "number (0.12)", decaySec: "number (0.35)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath); const info = await probe(inp);
      if (!Array.isArray(a.beats) || !a.beats.length) throw new Error("beats vacío.");
      const z = `(1+${num(a.amount, 0.12)}*(${beatsToZoom(a.beats.map(Number), 0, num(a.decaySec, 0.35))}))`;
      const vf = `scale=w='trunc(${info.width}*${z}/2)*2':h='trunc(${info.height}*${z}/2)*2':eval=frame,crop=${info.width}:${info.height}`;
      await ff(["-i", inp, "-vf", vf, ...OUT.vcodec, "-c:a", "copy", ...OUT.fast, out]);
      return { ok: true, outputPath: out, beats: a.beats.length };
    },
  },
  shake_fx: {
    description: "Cámara temblorosa (handheld/impacto) en rangos [{start,end,amplitude px}] con recorte interno sin bordes.",
    params: { inputPath: "string", outputPath: "string", ranges: "[{start,end,amplitude (12)}]", frequency: "number (23)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath); const info = await probe(inp);
      const rs = a.ranges?.length ? a.ranges : [{ start: 0, end: info.duration, amplitude: 6 }];
      const amp = rs.map((r) => `between(t,${r.start},${r.end})*${num(r.amplitude, 12)}`).join("+");
      const fq = num(a.frequency, 23);
      const m = Math.max(...rs.map((r) => num(r.amplitude, 12))) * 2 + 8;
      const vf = `scale=${info.width + m}:${info.height + m},crop=${info.width}:${info.height}:x='(iw-ow)/2+(${amp})*sin(t*${fq})':y='(ih-oh)/2+(${amp})*cos(t*${fq * 1.3})'`;
      await ff(["-i", inp, "-vf", vf, ...OUT.vcodec, "-c:a", "copy", ...OUT.fast, out]);
      return { ok: true, outputPath: out };
    },
  },
  glitch_fx: {
    description: "Glitch/RGB split + ruido en rangos [{start,end}] (sin cajas, sin cortar audio).",
    params: { inputPath: "string", outputPath: "string", ranges: "[{start,end}]", intensity: "number (8 px)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath);
      if (!a.ranges?.length) throw new Error("ranges vacío.");
      const en = a.ranges.map((r) => `between(t,${r.start},${r.end})`).join("+");
      const i = num(a.intensity, 8);
      const vf = `rgbashift=rh=-${i}:bh=${i}:gv=${Math.round(i / 3)}:enable='${en}',noise=alls=22:allf=t:enable='${en}'`;
      await ff(["-i", inp, "-vf", vf, ...OUT.vcodec, "-c:a", "copy", ...OUT.fast, out]);
      return { ok: true, outputPath: out };
    },
  },
  finishing: {
    description: "Acabado: viñeta, grano, bloom/glow barato, nitidez.",
    params: { inputPath: "string", outputPath: "string", vignette: "boolean (true)", grain: "number (6, 0=off)", bloom: "number (0.25, 0=off)", sharpen: "number (0.6, 0=off)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath);
      const bloom = num(a.bloom, 0.25);
      let vf = bloom > 0 ? `split[a][b];[b]gblur=sigma=24,eq=brightness=-0.05[bl];[a][bl]blend=all_mode=screen:all_opacity=${bloom}` : "null";
      if (a.vignette !== false) vf += ",vignette=PI/5";
      if (num(a.sharpen, 0.6) > 0) vf += `,unsharp=5:5:${num(a.sharpen, 0.6)}`;
      if (num(a.grain, 6) > 0) vf += `,noise=alls=${num(a.grain, 6)}:allf=t`;
      await ff(["-i", inp, "-vf", vf, ...OUT.vcodec, "-c:a", "copy", ...OUT.fast, out]);
      return { ok: true, outputPath: out };
    },
  },
  reframe_vertical: {
    description: "Convierte 16:9 a 9:16: modo blur (fondo desenfocado) o crop (xFrac 0..1 para el encuadre).",
    params: { inputPath: "string", outputPath: "string", mode: "blur|crop (blur)", xFrac: "number (0.5)", width: "number (1080)", height: "number (1920)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath); const W = num(a.width, 1080), H = num(a.height, 1920);
      const vf = (a.mode || "blur") === "crop"
        ? `scale=-2:${H},crop=${W}:${H}:x='(iw-ow)*${num(a.xFrac, 0.5)}':y=0`
        : `split[a][b];[a]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},gblur=sigma=28,eq=brightness=-0.08[bg];[b]scale=${W}:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`;
      await ff(["-i", inp, "-vf", vf, ...OUT.vcodec, "-c:a", "copy", ...OUT.fast, out]);
      return { ok: true, outputPath: out };
    },
  },
  pip: {
    description: "Picture-in-picture con borde, sombra y entrada deslizante animada (corner: tr, tl, br, bl).",
    params: { mainPath: "string", pipPath: "string", outputPath: "string", corner: "string (br)", widthFrac: "number (0.38)", startSec: "number (0)", slideSec: "number (0.4)", border: "number (6)", margin: "number (40)" },
    run: async (a) => {
      const m = needFile(a.mainPath, "mainPath"), p = needFile(a.pipPath, "pipPath"); const out = outFile(a.outputPath);
      const info = await probe(m); const w = Math.round((info.width * num(a.widthFrac, 0.38)) / 2) * 2;
      const b = num(a.border, 6), mg = num(a.margin, 40), t0 = num(a.startSec, 0), sl = num(a.slideSec, 0.4);
      const c = a.corner || "br"; const right = c.endsWith("r"), bottom = c[0] === "b";
      const xEnd = right ? `W-w-${mg}` : `${mg}`; const xStart = right ? "W" : "-w";
      const x = `if(lt(t,${t0}),${xStart},if(lt(t,${t0 + sl}),${xStart}+((${xEnd})-(${xStart}))*(1-pow(1-(t-${t0})/${sl},3)),${xEnd}))`;
      const y = bottom ? `H-h-${mg + 120}` : `${mg + 120}`;
      const f = `[1:v]scale=${w}:-2,pad=iw+${b * 2}:ih+${b * 2}:${b}:${b}:white[p];[0:v][p]overlay=x='${x}':y='${y}':enable='gte(t,${t0})'[v]`;
      await ff(["-i", m, "-i", p, "-filter_complex", f, "-map", "[v]", "-map", "0:a?", ...OUT.vcodec, "-c:a", "copy", "-shortest", ...OUT.fast, out]);
      return { ok: true, outputPath: out };
    },
  },
  animated_text: {
    description: "Texto con fade/pop (title/lower third) SIN caja de fondo: contorno y sombra. Soporta tildes/emoji básicos vía archivo temporal.",
    params: { inputPath: "string", outputPath: "string", text: "string", startSec: "number (0)", endSec: "number (3)", x: "string ((w-text_w)/2)", y: "string (h*0.18)", fontSize: "number (72)", color: "string (white)", fadeSec: "number (0.25)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath);
      if (!a.text) throw new Error("text requerido.");
      const tf = path.join(os.tmpdir(), `zfx_text_${Date.now()}.txt`); fs.writeFileSync(tf, String(a.text), "utf8");
      const s = num(a.startSec, 0), e = num(a.endSec, 3), fd = num(a.fadeSec, 0.25);
      const alpha = `if(lt(t,${s}),0,if(lt(t,${s + fd}),(t-${s})/${fd},if(lt(t,${e - fd}),1,if(lt(t,${e}),(${e}-t)/${fd},0))))`;
      const vf = `drawtext=fontfile='${FONT}':textfile='${escapeFfmpegFilterPath(tf)}':fontsize=${num(a.fontSize, 72)}:fontcolor=${a.color || "white"}:borderw=5:bordercolor=black@0.9:shadowx=3:shadowy=3:x=${a.x || "(w-text_w)/2"}:y='${a.y || "h*0.18"}-(1-${alpha})*30':alpha='${alpha}'`;
      try { await ff(["-i", inp, "-vf", vf, ...OUT.vcodec, "-c:a", "copy", ...OUT.fast, out]); } finally { fs.rmSync(tf, { force: true }); }
      return { ok: true, outputPath: out };
    },
  },
  audio_master: {
    description: "Masterización de voz/mezcla: highpass, compresor, denoise suave opcional y loudnorm (default -14 LUFS, TikTok).",
    params: { inputPath: "string", outputPath: "string", lufs: "number (-14)", denoise: "boolean (false)", highpassHz: "number (70)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath);
      const af = [`highpass=f=${num(a.highpassHz, 70)}`, a.denoise ? "afftdn=nf=-28" : null, "acompressor=threshold=-18dB:ratio=3:attack=8:release=120", `loudnorm=I=${num(a.lufs, -14)}:TP=-1.5:LRA=9`].filter(Boolean).join(",");
      const info = await probe(inp);
      const args = info.hasVideo ? ["-i", inp, "-af", af, "-c:v", "copy", ...OUT.acodec, out] : ["-i", inp, "-af", af, out];
      await ff(args);
      return { ok: true, outputPath: out, targetLufs: num(a.lufs, -14) };
    },
  },
  auto_cut_silence: {
    description: "Detecta silencios (silencedetect) y recorta pausas muertas conservando padding. Devuelve el mapa de cortes. Usa maxCutSec para no matar pausas dramáticas.",
    params: { inputPath: "string", outputPath: "string", thresholdDb: "number (-35)", minSilenceSec: "number (0.5)", paddingSec: "number (0.12)", keepUnderSec: "number (0, conserva pausas cortas)", dryRun: "boolean (false)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const info = await probe(inp);
      const { ffmpeg } = bins();
      const r = await execBinary(ffmpeg, ["-hide_banner", "-i", inp, "-af", `silencedetect=noise=${num(a.thresholdDb, -35)}dB:d=${num(a.minSilenceSec, 0.5)}`, "-f", "null", "-"], 300_000);
      const sil = []; let st = null;
      for (const line of String(r.stderr).split(/\r?\n/)) {
        const s = line.match(/silence_start: ([\d.]+)/); if (s) st = Number(s[1]);
        const e = line.match(/silence_end: ([\d.]+)/); if (e && st !== null) { sil.push([st, Number(e[1])]); st = null; }
      }
      const pad = num(a.paddingSec, 0.12), keepUnder = num(a.keepUnderSec, 0);
      const keep = []; let cur = 0;
      for (const [s, e] of sil) { if (e - s <= keepUnder) continue; const cs = s + pad, ce = e - pad; if (ce - cs <= 0.05) continue; if (cs > cur) keep.push([cur, cs]); cur = ce; }
      if (cur < info.duration) keep.push([cur, info.duration]);
      const removed = Number((info.duration - keep.reduce((t, [s, e]) => t + e - s, 0)).toFixed(2));
      if (a.dryRun) return { ok: true, silences: sil, keep, removedSec: removed };
      const out = outFile(a.outputPath);
      if (!keep.length) throw new Error("Todo el clip es silencio con esos parámetros.");
      const parts = keep.map(([s, e], i) => `[0:v]trim=${s}:${e},setpts=PTS-STARTPTS[v${i}];[0:a]atrim=${s}:${e},asetpts=PTS-STARTPTS[a${i}]`);
      const f = `${parts.join(";")};${keep.map((_, i) => `[v${i}][a${i}]`).join("")}concat=n=${keep.length}:v=1:a=1[v][a]`;
      await ff(["-i", inp, "-filter_complex", f, "-map", "[v]", "-map", "[a]", ...OUT.vcodec, ...OUT.acodec, out]);
      return { ok: true, outputPath: out, removedSec: removed, cuts: keep.length };
    },
  },
  extract_frames: {
    description: "Extrae frames PNG a tiempos dados (times[]) o N uniformes (count) para QA visual.",
    params: { inputPath: "string", outputDir: "string", times: "number[]", count: "number (6)", width: "number (540)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const info = await probe(inp);
      const dir = path.resolve(a.outputDir || path.join(path.dirname(inp), "frames")); fs.mkdirSync(dir, { recursive: true });
      const n = num(a.count, 6);
      const times = a.times?.length ? a.times.map(Number) : Array.from({ length: n }, (_, i) => Number(((info.duration * (i + 0.5)) / n).toFixed(2)));
      const files = [];
      for (const t of times) { const f = path.join(dir, `frame_${String(t).replace(".", "_")}s.png`); await ff(["-ss", String(t), "-i", inp, "-frames:v", "1", "-vf", `scale=${num(a.width, 540)}:-2`, f], 60_000); files.push(f); }
      return { ok: true, frames: files };
    },
  },
  contact_sheet: {
    description: "Mosaico de N frames uniformes en un PNG (revisión rápida del video).",
    params: { inputPath: "string", outputPath: "string", cols: "number (4)", rows: "number (2)", thumbWidth: "number (270)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath); const info = await probe(inp);
      const c = num(a.cols, 4), r = num(a.rows, 2);
      await ff(["-i", inp, "-vf", `fps=${(c * r) / Math.max(info.duration, 0.1)},scale=${num(a.thumbWidth, 270)}:-2,tile=${c}x${r}`, "-frames:v", "1", out], 120_000);
      return { ok: true, outputPath: out };
    },
  },
  chroma_key: {
    description: "Quita un color (fondo verde) y compone sobre imagen/video de fondo.",
    params: { inputPath: "string", backgroundPath: "string", outputPath: "string", color: "string (0x00ff00)", similarity: "number (0.18)", blend: "number (0.08)" },
    run: async (a) => {
      const inp = needFile(a.inputPath), bg = needFile(a.backgroundPath, "backgroundPath"); const out = outFile(a.outputPath);
      const info = await probe(inp); const isImg = /\.(png|jpe?g|webp)$/i.test(bg);
      const f = `[1:v]scale=${info.width}:${info.height}[bg];[0:v]colorkey=${a.color || "0x00ff00"}:${num(a.similarity, 0.18)}:${num(a.blend, 0.08)}[fg];[bg][fg]overlay=shortest=1[v]`;
      await ff(["-i", inp, ...(isImg ? ["-loop", "1"] : ["-stream_loop", "-1"]), "-i", bg, "-filter_complex", f, "-map", "[v]", "-map", "0:a?", ...OUT.vcodec, "-c:a", "copy", "-shortest", out]);
      return { ok: true, outputPath: out };
    },
  },
  stabilize: {
    description: "Estabilización vidstab en 2 pasadas.", params: { inputPath: "string", outputPath: "string", smoothing: "number (15)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath); const trf = path.join(os.tmpdir(), `zfx_${Date.now()}.trf`);
      const trfF = escapeFfmpegFilterPath(trf);
      try {
        await ff(["-i", inp, "-vf", `vidstabdetect=result='${trfF}'`, "-f", "null", "-"]);
        await ff(["-i", inp, "-vf", `vidstabtransform=input='${trfF}':smoothing=${num(a.smoothing, 15)},unsharp=5:5:0.4`, ...OUT.vcodec, "-c:a", "copy", out]);
      } finally { fs.rmSync(trf, { force: true }); }
      return { ok: true, outputPath: out };
    },
  },
  qa_video: {
    description: "QA de entrega: duración, resolución, fps, audio, loudness (LUFS aprox. por loudnorm), frames negros/congelados. Devuelve veredicto y problemas.",
    params: { inputPath: "string", expectWidth: "number (1080)", expectHeight: "number (1920)", minSec: "number (20)", maxSec: "number (60)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const info = await probe(inp); const { ffmpeg } = bins();
      const r = await execBinary(ffmpeg, ["-hide_banner", "-i", inp, "-vf", "blackdetect=d=0.3:pic_th=0.98,freezedetect=n=-55dB:d=1.5", "-af", "loudnorm=print_format=summary", "-f", "null", "-"], 300_000);
      const err = String(r.stderr);
      const black = (err.match(/black_start/g) || []).length, freeze = (err.match(/freeze_start/g) || []).length;
      const lufs = Number((err.match(/Input Integrated:\s*(-?[\d.]+)/) || [])[1]);
      const issues = [];
      if (info.width !== num(a.expectWidth, 1080) || info.height !== num(a.expectHeight, 1920)) issues.push(`resolución ${info.width}x${info.height}`);
      if (info.duration < num(a.minSec, 20) || info.duration > num(a.maxSec, 60)) issues.push(`duración ${info.duration.toFixed(1)}s`);
      if (!info.hasAudio) issues.push("sin audio");
      if (Number.isFinite(lufs) && (lufs < -20 || lufs > -9)) issues.push(`loudness ${lufs} LUFS`);
      if (black) issues.push(`${black} tramos negros`);
      if (freeze) issues.push(`${freeze} tramos congelados`);
      return { ok: true, verdict: issues.length ? "REVISAR" : "OK", issues, info: { ...info, lufs: Number.isFinite(lufs) ? lufs : null, blackSegments: black, freezeSegments: freeze } };
    },
  },
  interpolate_60fps: {
    description: "Elimina lag/stutter convirtiendo cualquier clip (24/30fps) a 60fps reales mediante optical flow (minterpolate).",
    params: { inputPath: "string", outputPath: "string", fps: "number (60)", crf: "number (15)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath);
      const fps = num(a.fps, 60); const crf = num(a.crf, 15);
      await ff([
        "-i", inp,
        "-vf", `minterpolate=fps=${fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir`,
        "-c:v", "libx264", "-preset", "medium", "-crf", String(crf), "-pix_fmt", "yuv420p",
        "-c:a", "copy", ...OUT.fast, out,
      ]);
      return { ok: true, outputPath: out, fps };
    },
  },
  motion_blur_transition: {
    description: "Une clips[] a 1920x1080 @ 60fps con transiciones xfade suaves y pulido de desenfoque de movimiento.",
    params: { clips: "string[]", outputPath: "string", transition: "string (smoothleft|fadewhite|dissolve)", transitionDuration: "number (0.35)", width: "number (1920)", height: "number (1080)", fps: "number (60)" },
    run: async (a) => {
      const clips = Array.isArray(a.clips) ? a.clips : [];
      if (clips.length < 2) throw new Error("Se requieren al menos 2 clips en 'clips'.");
      const tr = String(a.transition || "smoothleft");
      const td = num(a.transitionDuration, 0.35);
      const W = num(a.width, 1920); const H = num(a.height, 1080); const fps = num(a.fps, 60);
      return await chain(clips, tr, td, W, H, fps, outFile(a.outputPath));
    },
  },
  deep_glow: {
    description: "Aplica halo luminoso suave estilo Deep Glow (screen bloom) para iluminación comercial y UI oscura.",
    params: { inputPath: "string", outputPath: "string", sigma: "number (18)", opacity: "number (0.28)" },
    run: async (a) => {
      const inp = needFile(a.inputPath); const out = outFile(a.outputPath);
      const sigma = num(a.sigma, 18); const op = num(a.opacity, 0.28);
      await ff([
        "-i", inp,
        "-vf", `split[a][b];[b]gblur=sigma=${sigma},eq=brightness=0.04[g];[a][g]blend=all_mode=screen:all_opacity=${op}`,
        ...OUT.vcodec, "-c:a", "copy", ...OUT.fast, out,
      ]);
      return { ok: true, outputPath: out, sigma, opacity: op };
    },
  },
};

export function registerVideoFxDomain(kernel) {
  const operations = {};
  for (const [name, spec] of Object.entries(OPS)) {
    operations[name] = { description: spec.description, params: spec.params, timeoutMs: 600_000, local: wrap(spec.run) };
  }
  kernel.registerDomain({
    name: "VideoFX",
    description: "Post-producción pro $0 con FFmpeg: transiciones, timeline declarativo, color grading/LUT, speed ramp, punch zoom, shake, glitch, acabado, reframe 9:16, PiP, texto animado sin caja, mastering de audio, corte de silencios, chroma key, estabilización y QA.",
    operations,
  });
}
