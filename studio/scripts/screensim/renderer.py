"""ScreenSim renderer: Windows 11 dark Bloom + faithful Antigravity 2.0 UI (Pillow 13)."""
import math
import os
from functools import lru_cache
from PIL import Image, ImageDraw, ImageFilter, ImageFont

C_BG = (8, 8, 10)
C_SIDE = (16, 16, 19)
C_CARD = (22, 22, 26)
C_HOVER = (32, 32, 39)
C_BORDER = (46, 46, 56)
C_TXT = (242, 242, 246)
C_MUTED = (144, 144, 158)
C_DIM = (98, 98, 112)
C_BLUE = (59, 130, 246)
C_GREEN = (74, 222, 128)
C_AMBER = (250, 204, 21)


@lru_cache(maxsize=32)
def font(name, size):
    for p in (f"C:/Windows/Fonts/{name}", "C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


@lru_cache(maxsize=4)
def win11_wallpaper(w=1920, h=1080):
    img = Image.new("RGB", (w, h), (8, 12, 26))
    d = ImageDraw.Draw(img)
    sx, sy = w / 1920.0, h / 1080.0
    for box, col in (
        ([260, 40, 1680, 1020], (16, 36, 86)),
        ([480, 160, 1460, 900], (28, 72, 160)),
        ([660, 250, 1290, 790], (48, 120, 225)),
        ([820, 310, 1180, 640], (95, 168, 255)),
        ([420, 440, 920, 880], (38, 58, 145)),
    ):
        d.ellipse([box[0] * sx, box[1] * sy, box[2] * sx, box[3] * sy], fill=col)
    return img.filter(ImageFilter.GaussianBlur(radius=max(30, int(90 * min(sx, sy)))))


def draw_arch(d, cx, cy, scale=1.0, fill=C_TXT):
    pts = [
        (cx - 14 * scale, cy + 14 * scale), (cx - 5 * scale, cy - 14 * scale),
        (cx + 5 * scale, cy - 14 * scale), (cx + 14 * scale, cy + 14 * scale),
        (cx + 8 * scale, cy + 14 * scale), (cx + 2 * scale, cy - 2 * scale),
        (cx - 2 * scale, cy - 2 * scale), (cx - 8 * scale, cy + 14 * scale),
    ]
    d.polygon(pts, fill=fill)


def draw_ring(d, bbox, pct, color):
    d.ellipse(bbox, outline=(48, 48, 58), width=3)
    if pct > 0:
        d.arc(bbox, start=-90, end=-90 + int(360 * pct / 100.0), fill=color, width=3)


def draw_cursor(d, x, y, click_r=0.0):
    if click_r > 0:
        r = int(10 + 26 * click_r)
        d.ellipse([x - r, y - r, x + r, y + r], outline=(120, 190, 255), width=2)
    pts = [(x, y), (x, y + 26), (x + 7, y + 20), (x + 13, y + 30), (x + 17, y + 28), (x + 11, y + 18), (x + 20, y + 18)]
    d.polygon(pts, fill=(255, 255, 255), outline=(12, 12, 18))


def draw_taskbar(img, d, ag_open=True, note_open=False, clock="02:14 a. m.", date="03/12/2026"):
    W, H = img.size
    ty = H - 52
    d.rectangle([0, ty, W, H], fill=(20, 22, 30))
    d.line([(0, ty), (W, ty)], fill=(52, 56, 72), width=1)
    cx = W // 2 - 140
    for dx in (0, 12):
        for dy in (0, 12):
            d.rectangle([cx + dx, ty + 14 + dy, cx + dx + 10, ty + 14 + dy + 10], fill=(76, 178, 255))
    sx = cx + 40
    d.rounded_rectangle([sx, ty + 9, sx + 132, ty + 43], radius=17, fill=(38, 42, 54), outline=(66, 72, 90), width=1)
    d.ellipse([sx + 12, ty + 18, sx + 24, ty + 30], outline=(185, 195, 215), width=2)
    d.line([(sx + 22, ty + 28), (sx + 27, ty + 33)], fill=(185, 195, 215), width=2)
    d.text((sx + 36, ty + 15), "Search", fill=(185, 195, 215), font=font("segoeui.ttf", 16))
    fx = sx + 156
    d.rounded_rectangle([fx, ty + 16, fx + 24, ty + 36], radius=3, fill=(245, 196, 66))
    d.rectangle([fx, ty + 14, fx + 11, ty + 18], fill=(224, 168, 42))
    agx = fx + 52
    if ag_open:
        d.rounded_rectangle([agx - 16, ty + 5, agx + 22, ty + 47], radius=6, fill=(40, 44, 58))
        d.rectangle([agx - 5, ty + 44, agx + 11, ty + 47], fill=(96, 185, 255))
    draw_arch(d, agx + 3, ty + 25, scale=0.82, fill=(244, 246, 252))
    ntx = agx + 48
    if note_open:
        d.rounded_rectangle([ntx - 16, ty + 5, ntx + 22, ty + 47], radius=6, fill=(40, 44, 58))
        d.rectangle([ntx - 5, ty + 44, ntx + 11, ty + 47], fill=(96, 185, 255))
    d.rounded_rectangle([ntx - 8, ty + 13, ntx + 14, ty + 37], radius=3, fill=(135, 195, 245))
    for off, w in ((18, 14), (24, 14), (30, 10)):
        d.rectangle([ntx - 4, ty + off, ntx - 4 + w, ty + off + 2], fill=(35, 65, 110))
    d.text((W - 140, ty + 8), clock, fill=(226, 230, 242), font=font("segoeui.ttf", 14))
    d.text((W - 140, ty + 26), date, fill=(165, 172, 190), font=font("segoeui.ttf", 14))


def draw_sidebar(d, H, projects, convs, active_nav=""):
    d.rectangle([0, 38, 340, H], fill=C_SIDE)
    d.line([(340, 38), (340, H)], fill=C_BORDER, width=1)
    draw_arch(d, 30, 68, scale=0.85, fill=C_TXT)
    d.rectangle([58, 57, 74, 78], outline=C_MUTED, width=2)
    d.rounded_rectangle([16, 98, 324, 140], radius=10, fill=C_CARD, outline=C_BORDER, width=1)
    d.text((32, 106), "+  New Conversation", fill=C_TXT, font=font("segoeuib.ttf", 20))
    for i, nav in enumerate(("Automations", "Customizations")):
        ny = 154 + i * 38
        if active_nav == nav:
            d.rounded_rectangle([12, ny - 4, 328, ny + 28], radius=8, fill=C_HOVER)
        d.text((32, ny), nav, fill=C_TXT if active_nav == nav else C_MUTED, font=font("segoeui.ttf", 19))
    d.line([(16, 234), (324, 234)], fill=C_BORDER, width=1)
    d.text((20, 246), "Projects", fill=C_DIM, font=font("segoeui.ttf", 16))
    for i, pr in enumerate(projects[:4]):
        py = 276 + i * 30
        d.rectangle([22, py + 4, 34, py + 15], outline=C_MUTED, width=1)
        d.text((44, py), pr, fill=C_MUTED, font=font("segoeui.ttf", 16))
    cy0 = 286 + max(1, len(projects[:4])) * 30
    d.line([(16, cy0), (324, cy0)], fill=C_BORDER, width=1)
    d.text((20, cy0 + 12), "Conversations", fill=C_DIM, font=font("segoeui.ttf", 16))
    for i, (title, ago, act) in enumerate(convs[:6]):
        cy = cy0 + 42 + i * 38
        if act:
            d.rounded_rectangle([12, cy - 4, 328, cy + 28], radius=8, fill=C_HOVER)
        d.text((22, cy), title[:26], fill=C_TXT if act else C_MUTED, font=font("segoeui.ttf", 16))
        d.text((290, cy), ago, fill=C_DIM, font=font("segoeui.ttf", 14))
    d.text((28, H - 40), "Settings", fill=C_MUTED, font=font("segoeui.ttf", 17))


def draw_composer(d, x1, y1, x2, y2, prompt_text, model_name="Gemini 4 Neon", thinking="Medium", cursor_on=True):
    d.rounded_rectangle([x1, y1, x2, y2], radius=16, fill=C_CARD, outline=C_BORDER, width=1)
    d.text((x1 + 22, y1 + 14), "This Computer    No Project", fill=C_DIM, font=font("segoeui.ttf", 15))
    shown = prompt_text if prompt_text else "Ask anything, @ to mention, / for actions"
    col = C_TXT if prompt_text else C_DIM
    d.text((x1 + 22, y1 + 48), shown, fill=col, font=font("segoeui.ttf", 20))
    if prompt_text and cursor_on:
        tw = d.textlength(prompt_text, font=font("segoeui.ttf", 20))
        d.line([(x1 + 24 + tw, y1 + 48), (x1 + 24 + tw, y1 + 72)], fill=C_BLUE, width=2)
    d.text((x1 + 22, y2 - 38), f"+    {model_name}  {thinking}  v", fill=C_MUTED, font=font("segoeui.ttf", 17))
    d.text((x2 - 140, y2 - 38), "Turbo  v", fill=C_MUTED, font=font("segoeui.ttf", 17))
    d.ellipse([x2 - 52, y2 - 46, x2 - 18, y2 - 12], fill=C_BLUE)
    d.line([(x2 - 41, y2 - 29), (x2 - 29, y2 - 29)], fill=C_TXT, width=2)


def draw_model_usage_popover(d, x0, y0, show_usage=True, claude_pct=0, gemini_pct=57):
    mw, mh = 390, 355
    d.rounded_rectangle([x0, y0, x0 + mw, y0 + mh], radius=14, fill=C_CARD, outline=C_BORDER, width=1)
    d.text((x0 + 20, y0 + 16), "Model", fill=C_MUTED, font=font("segoeui.ttf", 16))
    models = [
        ("Gemini 4 Neon", "Medium", True), ("Gemini 4 Carbon", "Medium", False),
        ("Gemini 4 Hydrogen", "Medium", False), ("Orchestrator", "Neon High", False),
        ("Claude Opus 5.5", "Medium", False), ("Claude Sonnet 5.5", "Medium", False),
    ]
    for i, (m, lv, sel) in enumerate(models):
        my = y0 + 48 + i * 36
        if sel:
            d.rounded_rectangle([x0 + 10, my - 4, x0 + mw - 10, my + 26], radius=8, fill=C_HOVER)
        d.text((x0 + 20, my), f"{m}  {lv}", fill=C_TXT if sel else C_MUTED, font=font("segoeui.ttf", 16))
    d.line([(x0 + 14, y0 + 270), (x0 + mw - 14, y0 + 270)], fill=C_BORDER, width=1)
    d.rounded_rectangle([x0 + 10, y0 + 280, x0 + mw - 10, y0 + 318], radius=8, fill=C_HOVER if show_usage else C_CARD)
    d.text((x0 + 22, y0 + 288), "View Usage", fill=C_TXT, font=font("segoeui.ttf", 17))
    if show_usage:
        ux, uy, uw, uh = x0 + mw + 12, y0 + 50, 340, 295
        d.rounded_rectangle([ux, uy, ux + uw, uy + uh], radius=14, fill=C_CARD, outline=C_BORDER, width=1)
        d.text((ux + 20, uy + 16), "Usage", fill=C_MUTED, font=font("segoeui.ttf", 16))
        d.text((ux + 20, uy + 48), "Gemini Models", fill=C_TXT, font=font("segoeuib.ttf", 17))
        d.text((ux + 20, uy + 78), "Weekly limit", fill=C_MUTED, font=font("segoeui.ttf", 15))
        d.text((ux + 225, uy + 78), f"{gemini_pct}% left", fill=C_GREEN, font=font("segoeuib.ttf", 15))
        draw_ring(d, [ux + 300, uy + 76, ux + 320, uy + 96], gemini_pct, C_GREEN)
        d.text((ux + 20, uy + 114), "5h limit", fill=C_MUTED, font=font("segoeui.ttf", 15))
        d.text((ux + 225, uy + 114), "72% left", fill=C_GREEN, font=font("segoeuib.ttf", 15))
        draw_ring(d, [ux + 300, uy + 112, ux + 320, uy + 132], 72, C_GREEN)
        d.line([(ux + 16, uy + 150), (ux + uw - 16, uy + 150)], fill=C_BORDER, width=1)
        d.text((ux + 20, uy + 164), "Claude and GPT models", fill=C_TXT, font=font("segoeuib.ttf", 17))
        d.text((ux + 20, uy + 196), "Weekly limit", fill=C_MUTED, font=font("segoeui.ttf", 15))
        col = C_AMBER if claude_pct == 0 else C_GREEN
        d.text((ux + 225, uy + 196), f"{claude_pct}% left", fill=col, font=font("segoeuib.ttf", 15))
        draw_ring(d, [ux + 300, uy + 194, ux + 320, uy + 214], claude_pct, col)
        d.rounded_rectangle([ux + 170, uy + 242, ux + uw - 18, uy + 278], radius=18, fill=(36, 36, 44), outline=C_BORDER)
        d.text((ux + 184, uy + 250), "Upgrade to AI Ultra", fill=C_TXT, font=font("segoeuib.ttf", 14))


def draw_notepad(img, d, text, title="recordar.txt: Bloc de notas", x=460, y=150, w=960, h=600, cursor_on=True):
    d.rounded_rectangle([x + 8, y + 10, x + w + 8, y + h + 10], radius=12, fill=(4, 5, 10))
    d.rounded_rectangle([x, y, x + w, y + h], radius=12, fill=(32, 34, 42), outline=(72, 76, 92), width=1)
    d.rounded_rectangle([x, y, x + w, y + 42], radius=12, fill=(24, 26, 34))
    d.text((x + 18, y + 10), title, fill=C_TXT, font=font("segoeui.ttf", 17))
    d.text((x + w - 85, y + 10), "-   []   X", fill=C_MUTED, font=font("segoeui.ttf", 16))
    d.rectangle([x + 1, y + 42, x + w - 1, y + h - 8], fill=(28, 30, 38))
    lines = (text or "").split("\n")
    nf = font("consola.ttf", 24)
    for i, ln in enumerate(lines[:14]):
        ly = y + 64 + i * 36
        d.text((x + 28, ly), ln, fill=C_TXT, font=nf)
    if cursor_on:
        last = lines[-1] if lines else ""
        tw = d.textlength(last, font=nf)
        ly = y + 64 + max(0, len(lines) - 1) * 36
        d.line([(x + 30 + tw, ly), (x + 30 + tw, ly + 28)], fill=C_TXT, width=2)


def render_state(state, width=1920, height=1080):
    img = win11_wallpaper(width, height).copy()
    d = ImageDraw.Draw(img)
    screen = state.get("screen", "antigravity_new_chat")
    ag_open = state.get("ag_open", screen != "desktop_idle")
    note_open = state.get("note_open", screen == "notepad_typing")
    projects = state.get("projects", ["tiktok-gemini4", "Studio Suite", "Zulvako Host"])
    convs = state.get("convs", [
        ("Deploy Proyecto Prod", "now", True), ("Arreglar API Urgente", "16m", False),
        ("Revisar Cuota Opus 5.5", "48m", False), ("Capabilities Gemini 4", "1d", False),
    ])
    if ag_open:
        H_ag = height - 52
        d.rectangle([0, 0, width, H_ag], fill=C_BG)
        d.rectangle([0, 0, width, 38], fill=C_SIDE)
        d.text((18, 8), "Antigravity    Workspace    View    Window", fill=C_MUTED, font=font("segoeui.ttf", 18))
        d.text((width - 110, 8), "-   []   X", fill=C_MUTED, font=font("segoeui.ttf", 17))
        nav = "Customizations" if screen == "antigravity_customizations" else ""
        draw_sidebar(d, H_ag, projects, convs, active_nav=nav)
        mx = 360
        if screen == "antigravity_new_chat" or screen == "antigravity_usage_popover":
            cx = mx + (width - mx) // 2
            draw_arch(d, cx, 320, scale=2.4, fill=(46, 48, 58))
            user = state.get("user", "Mauri")
            msg = f"Welcome back, {user}. Where should we pick up?"
            tf = font("segoeuib.ttf", 34)
            tw = d.textlength(msg, font=tf)
            d.text((cx - tw / 2, 390), msg, fill=C_TXT, font=tf)
            draw_composer(d, mx + 120, H_ag - 170, width - 120, H_ag - 38, state.get("prompt", ""), state.get("model", "Gemini 4 Neon"), cursor_on=state.get("cursor_on", True))
            if screen == "antigravity_usage_popover" or state.get("popover"):
                draw_model_usage_popover(d, mx + 120, H_ag - 535, show_usage=True, claude_pct=state.get("claude_pct", 0), gemini_pct=state.get("gemini_pct", 57))
        elif screen == "antigravity_chat_working":
            d.text((mx + 24, 54), state.get("title", "Deploy Proyecto Prod"), fill=C_TXT, font=font("segoeuib.ttf", 22))
            y = 104
            for step in state.get("steps", ["Ran check pipeline >", "Thought for 12s >", "Edited server.mjs +24 -4"]):
                d.rounded_rectangle([mx + 24, y, width - 60, y + 40], radius=8, fill=C_CARD, outline=C_BORDER)
                d.text((mx + 42, y + 8), step, fill=C_MUTED, font=font("segoeui.ttf", 17))
                y += 50
            reply = state.get("agent_reply", "Todo en verde con Gemini 4 Neon. Listo para publicar.")
            d.rounded_rectangle([mx + 24, y + 12, width - 60, y + 170], radius=12, fill=C_CARD, outline=C_BORDER)
            d.text((mx + 44, y + 26), f"{state.get('model', 'Gemini 4 Neon')}:", fill=C_GREEN, font=font("segoeuib.ttf", 18))
            d.text((mx + 44, y + 60), reply, fill=C_TXT, font=font("segoeui.ttf", 21))
            draw_composer(d, mx + 40, H_ag - 160, width - 60, H_ag - 30, state.get("prompt", ""), state.get("model", "Gemini 4 Neon"), cursor_on=state.get("cursor_on", True))
        elif screen == "antigravity_customizations":
            d.text((mx + 40, 66), "Customizations", fill=C_TXT, font=font("segoeuib.ttf", 30))
            d.rounded_rectangle([mx + 40, 120, width - 80, 164], radius=10, fill=C_CARD, outline=C_BORDER)
            d.text((mx + 60, 131), "Search customizations...", fill=C_DIM, font=font("segoeui.ttf", 18))
            d.rounded_rectangle([mx + 40, 190, width - 80, 390], radius=16, fill=(18, 24, 42), outline=C_BORDER)
            d.text((mx + 80, 230), "Featured: Firebase", fill=C_TXT, font=font("segoeuib.ttf", 26))
            d.text((mx + 80, 274), "Prototype, build & run modern apps with Firebase.", fill=C_MUTED, font=font("segoeui.ttf", 18))
            d.rounded_rectangle([mx + 80, 322, mx + 170, 360], radius=18, fill=C_BLUE)
            d.text((mx + 100, 330), "+ Add", fill=C_TXT, font=font("segoeuib.ttf", 17))
        elif screen == "antigravity_voice_settings":
            d.text((mx + 60, 72), "Settings  >  Voice mode", fill=C_TXT, font=font("segoeuib.ttf", 28))
            d.rounded_rectangle([mx + 60, 140, width - 100, 380], radius=14, fill=C_CARD, outline=C_BORDER)
            rows = [("Voice", "The voice used in Voice mode. Powered by Gemini Live.", state.get("voice", "Cleo")),
                    ("Microphone", "Input device for voice mode and dictation.", "System default"),
                    ("Volume", "How loud Antigravity's voice is.", "100%")]
            for i, (k, sub, val) in enumerate(rows):
                ry = 165 + i * 72
                d.text((mx + 84, ry), k, fill=C_TXT, font=font("segoeuib.ttf", 19))
                d.text((mx + 84, ry + 26), sub, fill=C_DIM, font=font("segoeui.ttf", 15))
                d.text((width - 260, ry + 10), val, fill=C_MUTED, font=font("segoeui.ttf", 18))
                if i > 0:
                    d.line([(mx + 80, ry - 12), (width - 120, ry - 12)], fill=C_BORDER, width=1)
    if note_open:
        draw_notepad(img, d, state.get("note_text", ""), cursor_on=state.get("cursor_on", True))
    draw_taskbar(img, d, ag_open=ag_open, note_open=note_open)
    if state.get("cursor"):
        cx, cy = state["cursor"]
        draw_cursor(d, cx, cy, click_r=state.get("click_r", 0.0))
    return img
