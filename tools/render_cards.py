"""Рисует коллекционные карточки в едином стиле из портретов скинов.

python tools/render_cards.py OUT_DIR [--ids 1,2,3] [--art-dir DIR]
Портреты берутся из --art-dir/<id>.* (если есть), иначе скачиваются по полю "art" в skins.json.
"""
import argparse, io, json, math, os, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONT = os.path.join(HERE, "fonts", "Montserrat.ttf")
# Макет задаётся в «точках» для карточки 480×600 (пропорция 4:5 — Telegram показывает её
# без размытых полос по бокам), затем всё масштабируется до OUT_W×OUT_H.
BASE_W, BASE_H = 480, 600
OUT_W, OUT_H = 1600, 2000
SS = 2                                   # суперсэмплинг для гладких краёв
S = OUT_W * SS / BASE_W                  # точек → пикселей рабочего холста
W, H = OUT_W, OUT_H
BORDER = 12                              # толщина внешней рамки, точек
R_OUT, R_IN = 30, 20                     # радиусы скругления, точек


def px(v):
    return int(round(v * S))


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
    f = ImageFont.truetype(FONT, px(size))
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
    w, h, b = px(BASE_W), px(BASE_H), px(BORDER)
    card = Image.new("RGBA", (w, h), (0, 0, 0, 0))

    # --- внешняя рамка ---
    frame = holo_gradient(w, h) if st.get("holo") else vertical_gradient(w, h, st["light"], st["dark"])
    card.paste(frame, (0, 0), rounded_mask(w, h, px(R_OUT)))
    d = ImageDraw.Draw(card)
    d.rounded_rectangle((px(1), px(1), w - px(1) - 1, h - px(1) - 1), px(R_OUT),
                        outline=(255, 255, 255, 110), width=px(1))

    # --- арт: заполняет окно по ширине, обрезается снизу ---
    iw, ih = w - 2 * b, h - 2 * b
    src = art.convert("RGB")
    e = max(3, round(src.width / 80))  # у портретов вики тонкая рамка (3 px на 240 px)
    src = src.crop((e, e, src.width - e, src.height - e))
    scale = max(iw / src.width, ih / src.height)
    src = src.resize((math.ceil(src.width * scale), math.ceil(src.height * scale)), Image.LANCZOS)
    if scale / SS > 2:  # сильно растянутый (не увеличенный нейросетью) арт слегка повышаем в резкости
        src = src.filter(ImageFilter.UnsharpMask(radius=px(1.2), percent=60, threshold=2))
    top = int((src.height - ih) * 0.12)
    src = src.crop(((src.width - iw) // 2, top, (src.width - iw) // 2 + iw, top + ih))
    inner = src.convert("RGBA")

    # затемнение сверху и снизу под текст (рисуем узкую полосу и растягиваем)
    strip = Image.new("RGBA", (1, ih), (0, 0, 0, 0))
    top_h, bot_start = int(ih * 0.16), int(ih * 0.52)
    for y in range(ih):
        a = 0
        if y < top_h:
            a = int(170 * (1 - y / top_h) ** 1.4)
        elif y >= bot_start:
            t_ = (y - bot_start) / (ih - bot_start)
            a = int(245 * min(1, t_ * 1.35) ** 1.2)
        strip.putpixel((0, y), (8, 10, 18, a))
    inner = Image.alpha_composite(inner, strip.resize((iw, ih)))
    card.paste(inner, (b, b), rounded_mask(iw, ih, px(R_IN)))

    d = ImageDraw.Draw(card)
    d.rounded_rectangle((b, b, w - b - 1, h - b - 1), px(R_IN), outline=st["accent"] + (255,), width=px(2))

    pad = b + px(18)
    white = (255, 255, 255, 255)
    shadow = dict(stroke_width=px(1), stroke_fill=(0, 0, 0, 170))

    # --- верх: редкость, кристаллы, номер ---
    d.text((pad, b + px(16)), st["title"], font=font(17, "ExtraBold"), fill=st["accent"] + (255,), **shadow)
    gy = b + px(54)
    for i in range(st["gems"]):
        gem(d, pad + px(10) + i * px(24), gy, px(10), st["light"], (20, 20, 30))
    num, f_n = f"#{skin['id']}", font(17, "Bold")
    d.text((w - pad - d.textlength(num, font=f_n), b + px(15)), num, font=f_n, fill=white, **shadow)

    # --- низ: серия, название, герой ---
    max_w = w - 2 * pad
    y = h - b - px(26)
    f_foot, foot = font(10, "SemiBold"), "MLBB · SKIN COLLECTOR"
    d.text(((w - d.textlength(foot, font=f_foot)) / 2, y), foot, font=f_foot, fill=(255, 255, 255, 120))
    y -= px(14)
    d.line([(pad, y), (w - pad, y)], fill=st["accent"] + (120,), width=px(1))

    y -= px(32)
    d.text((pad, y), skin["hero"].upper(), font=font(20, "SemiBold"), fill=st["accent"] + (255,))

    f_name, lines = fit_text(d, skin["name"], max_w, [34, 30, 27, 24, 21], "Black")
    lh = int(f_name.size * 1.12)
    y -= lh * len(lines) + px(4)
    for i, line in enumerate(lines):
        d.text((pad, y + i * lh), line, font=f_name, fill=white, stroke_width=px(1), stroke_fill=(0, 0, 0, 200))

    if skin.get("series"):
        f_s, label = font(12, "Bold"), skin["series"].upper()
        lw = d.textlength(label, font=f_s)
        y -= px(32)
        d.rounded_rectangle((pad, y, pad + lw + px(20), y + px(22)), px(11),
                            fill=st["dark"] + (230,), outline=st["accent"] + (255,), width=px(1))
        d.text((pad + px(10), y + px(4)), label, font=f_s, fill=white)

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

    os.makedirs(os.path.join(a.out, "t"), exist_ok=True)

    def job(s):
        try:
            card = render(s, load_art(s, a.art_dir))
            card.save(os.path.join(a.out, f"{s['id']}.jpg"), quality=86, optimize=False)
            # миниатюра для сетки в мини-приложении
            card.resize((400, 500), Image.LANCZOS).save(os.path.join(a.out, "t", f"{s['id']}.jpg"), quality=82, optimize=False)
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
