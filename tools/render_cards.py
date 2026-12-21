"""Рисует коллекционные карточки в едином стиле из портретов скинов.

python tools/render_cards.py OUT_DIR [--ids 1,2,3] [--art-dir DIR]
Портреты берутся из --art-dir/<id>.* (если есть), иначе скачиваются по полю "art" в skins.json.
"""
import argparse, io, json, math, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, "fonts", "Montserrat.ttf")
S = 2                      # суперсэмплинг: рисуем в 2× и уменьшаем
W, H = 480, 760            # итоговый размер карточки
BORDER = 12                # толщина внешней рамки
R_OUT, R_IN = 30, 20       # радиусы скругления

# цвет рамки (светлый, тёмный), акцент текста, число кристаллов
STYLE = {
    "basic":       {"light": (196, 202, 210), "dark": (92, 98, 108),  "accent": (220, 225, 232), "gems": 1, "title": "БАЗОВЫЙ"},
    "common":      {"light": (120, 230, 150), "dark": (24, 110, 60),  "accent": (140, 240, 170), "gems": 2, "title": "ОБЫЧНЫЙ"},
    "exceptional": {"light": (110, 180, 255), "dark": (20, 70, 150),  "accent": (140, 200, 255), "gems": 3, "title": "ИСКЛЮЧИТЕЛЬНЫЙ"},
    "deluxe":      {"light": (200, 140, 255), "dark": (80, 30, 140),  "accent": (215, 170, 255), "gems": 4, "title": "РОСКОШНЫЙ"},
    "exquisite":   {"light": (110, 245, 240), "dark": (10, 110, 125), "accent": (150, 250, 245), "gems": 5, "title": "ИЗЫСКАННЫЙ"},
    "grand":       {"light": (255, 120, 110), "dark": (130, 15, 25),  "accent": (255, 150, 140), "gems": 6, "title": "ВЕЛИКИЙ"},
    "supreme":     {"light": (255, 225, 130), "dark": (150, 90, 10),  "accent": (255, 225, 140), "gems": 7, "title": "ВЫСШИЙ", "holo": True},
}


def font(size, weight="Bold"):
    f = ImageFont.truetype(FONT, size * S)
    f.set_variation_by_name(weight)
    return f


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(len(a)))


def vertical_gradient(w, h, top, bottom):
    g = Image.new("RGB", (1, h))
    for y in range(h):
        g.putpixel((0, y), lerp(top, bottom, y / max(h - 1, 1)))
    return g.resize((w, h))


def holo_gradient(w, h):
    """Радужно-золотая «голографическая» заливка для высшей редкости."""
    stops = [(255, 214, 102), (255, 140, 180), (170, 140, 255), (110, 220, 255), (150, 255, 170), (255, 214, 102)]
    small = Image.new("RGB", (64, 64))
    for y in range(64):
        for x in range(64):
            t = ((x + y) / 126) * (len(stops) - 1)
            i = min(int(t), len(stops) - 2)
            small.putpixel((x, y), lerp(stops[i], stops[i + 1], t - i))
    return small.resize((w, h), Image.BICUBIC)


def rounded_mask(w, h, r):
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w - 1, h - 1), r, fill=255)
    return m


def fit_text(draw, text, max_w, sizes, weight):
    """Подбирает размер и переносит текст максимум в 2 строки."""
    words = text.split()
    for size in sizes:
        f = font(size, weight)
        lines, cur = [], ""
        for wd in words:
            t = (cur + " " + wd).strip()
            if draw.textlength(t, font=f) <= max_w:
                cur = t
            else:
                if cur:
                    lines.append(cur)
                cur = wd
        lines.append(cur)
        if len(lines) <= 2 and all(draw.textlength(l, font=f) <= max_w for l in lines):
            return f, lines
    f = font(sizes[-1], weight)
    return f, lines[:2]


def gem(draw, cx, cy, r, fill, edge):
    pts = [(cx, cy - r), (cx + r * 0.75, cy), (cx, cy + r), (cx - r * 0.75, cy)]
    draw.polygon(pts, fill=fill, outline=edge)
    draw.polygon([(cx, cy - r), (cx + r * 0.75, cy), (cx, cy)], fill=lerp(fill, (255, 255, 255), 0.45))


def render(skin, art: Image.Image) -> Image.Image:
    st = STYLE[skin["rarity"]]
    w, h, b = W * S, H * S, BORDER * S
    card = Image.new("RGBA", (w, h), (0, 0, 0, 0))

    # --- внешняя рамка ---
    frame = holo_gradient(w, h) if st.get("holo") else vertical_gradient(w, h, st["light"], st["dark"])
    card.paste(frame, (0, 0), rounded_mask(w, h, R_OUT * S))
    # тонкий светлый кант по краю рамки
    d = ImageDraw.Draw(card)
    d.rounded_rectangle((S, S, w - S - 1, h - S - 1), R_OUT * S, outline=(255, 255, 255, 110), width=S)

    # --- арт ---
    iw, ih = w - 2 * b, h - 2 * b
    src = art.convert("RGB")
    src = src.crop((3, 3, src.width - 3, src.height - 3))  # у портретов вики тонкая рамка
    scale = max(iw / src.width, ih / src.height)
    src = src.resize((math.ceil(src.width * scale), math.ceil(src.height * scale)), Image.LANCZOS)
    src = src.crop(((src.width - iw) // 2, 0, (src.width - iw) // 2 + iw, ih))
    inner = src.convert("RGBA")

    # затемнение сверху и снизу под текст
    shade = Image.new("RGBA", (iw, ih), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shade)
    top_h, bot_start = int(ih * 0.16), int(ih * 0.58)
    for y in range(top_h):
        a = int(170 * (1 - y / top_h) ** 1.4)
        sd.line([(0, y), (iw, y)], fill=(8, 10, 18, a))
    for y in range(bot_start, ih):
        t = (y - bot_start) / (ih - bot_start)
        sd.line([(0, y), (iw, y)], fill=(8, 10, 18, int(245 * min(1, t * 1.35) ** 1.2)))
    inner = Image.alpha_composite(inner, shade)
    card.paste(inner, (b, b), rounded_mask(iw, ih, R_IN * S))

    d = ImageDraw.Draw(card)
    # внутренний кант вокруг арта
    d.rounded_rectangle((b, b, w - b - 1, h - b - 1), R_IN * S, outline=st["accent"] + (255,), width=2 * S)

    pad = b + 18 * S
    white = (255, 255, 255, 255)

    # --- верх: редкость, кристаллы, номер ---
    f_r = font(17, "ExtraBold")
    d.text((pad, b + 16 * S), st["title"], font=f_r, fill=st["accent"] + (255,),
           stroke_width=S, stroke_fill=(0, 0, 0, 160))
    gy = b + 54 * S
    for i in range(st["gems"]):
        gem(d, pad + 10 * S + i * 24 * S, gy, 10 * S, st["light"], (20, 20, 30))
    num = f"#{skin['id']}"
    f_n = font(17, "Bold")
    tw = d.textlength(num, font=f_n)
    d.text((w - pad - tw, b + 15 * S), num, font=f_n, fill=white, stroke_width=S, stroke_fill=(0, 0, 0, 160))

    # --- низ: серия, название, герой ---
    max_w = w - 2 * pad
    y = h - b - 26 * S
    f_foot = font(10, "SemiBold")
    foot = "MLBB · SKIN COLLECTOR"
    d.text(((w - d.textlength(foot, font=f_foot)) / 2, y), foot, font=f_foot, fill=(255, 255, 255, 120))
    y -= 14 * S
    d.line([(pad, y), (w - pad, y)], fill=st["accent"] + (120,), width=S)

    f_hero = font(20, "SemiBold")
    y -= 32 * S
    d.text((pad, y), skin["hero"].upper(), font=f_hero, fill=st["accent"] + (255,))

    f_name, lines = fit_text(d, skin["name"], max_w, [34, 30, 27, 24, 21], "Black")
    lh = int(f_name.size * 1.12)
    y -= lh * len(lines) + 4 * S
    for i, line in enumerate(lines):
        d.text((pad, y + i * lh), line, font=f_name, fill=white, stroke_width=S, stroke_fill=(0, 0, 0, 200))

    if skin.get("series"):
        f_s = font(12, "Bold")
        label = skin["series"].upper()
        lw = d.textlength(label, font=f_s)
        y -= 32 * S
        d.rounded_rectangle((pad, y, pad + lw + 20 * S, y + 22 * S), 11 * S,
                            fill=st["dark"] + (230,), outline=st["accent"] + (255,), width=S)
        d.text((pad + 10 * S, y + 4 * S), label, font=f_s, fill=white)

    out = card.resize((W, H), Image.LANCZOS)
    bg = Image.new("RGB", (W, H), (14, 16, 24))  # фон под скруглёнными углами
    bg.paste(out, (0, 0), out)
    return bg


def load_art(skin, art_dir):
    if art_dir:
        for ext in ("webp", "png", "jpg"):
            p = os.path.join(art_dir, f"{skin['id']}.{ext}")
            if os.path.exists(p):
                return Image.open(p)
    req = urllib.request.Request(skin["art"], headers={"User-Agent": "mlbb-cards-bot/0.1 (fan project)"})
    for attempt in range(3):
        try:
            return Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=60).read()))
        except Exception:
            if attempt == 2:
                raise


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--ids")
    ap.add_argument("--art-dir")
    ap.add_argument("--skins", default="skins.json")
    a = ap.parse_args()
    skins = json.load(open(a.skins, encoding="utf-8"))
    if a.ids:
        want = {int(x) for x in a.ids.split(",")}
        skins = [s for s in skins if s["id"] in want]
    os.makedirs(a.out, exist_ok=True)

    def job(s):
        try:
            render(s, load_art(s, a.art_dir)).save(os.path.join(a.out, f"{s['id']}.jpg"), quality=88, optimize=False)
            return None
        except Exception as e:
            return f"#{s['id']}: {e!r}"

    with ThreadPoolExecutor(8) as ex:
        errors = [e for e in ex.map(job, skins) if e]
    print(f"rendered {len(skins) - len(errors)}/{len(skins)}")
    for e in errors:
        print("ERROR", e)
    sys.exit(1 if len(errors) > len(skins) * 0.05 else 0)


if __name__ == "__main__":
    main()
