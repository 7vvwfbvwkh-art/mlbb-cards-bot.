"""Аватарка бота Skin Collector (640×640, Telegram обрезает по кругу).

python tools/render_avatar.py cloudflare/public/avatar.jpg
"""
import math, random, sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops

FONT = "tools/fonts/Montserrat.ttf"
SS = 3
N = 640 * SS


def radial(size, inner, outer, center=(0.5, 0.46), radius=0.75):
    g = Image.new("RGB", (256, 256))
    cx, cy = center[0] * 255, center[1] * 255
    for y in range(256):
        for x in range(256):
            t = min(1, math.hypot(x - cx, y - cy) / (255 * radius))
            g.putpixel((x, y), tuple(int(inner[i] + (outer[i] - inner[i]) * t ** 1.3) for i in range(3)))
    return g.resize((size, size), Image.BICUBIC)


def card_layer(w, h, rim, fill, rim_w, radius):
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, w - 1, h - 1), radius, fill=rim)
    d.rounded_rectangle((rim_w, rim_w, w - 1 - rim_w, h - 1 - rim_w), radius - rim_w, fill=fill)
    return im


def holo(w, h):
    stops = [(255, 214, 102), (255, 140, 180), (170, 140, 255), (110, 220, 255), (150, 255, 170), (255, 214, 102)]
    g = Image.new("RGB", (64, 64))
    for y in range(64):
        for x in range(64):
            t = ((x + y) / 126) * (len(stops) - 1)
            i = min(int(t), len(stops) - 2)
            a, b = stops[i], stops[i + 1]
            g.putpixel((x, y), tuple(int(a[k] + (b[k] - a[k]) * (t - i)) for k in range(3)))
    return g.resize((w, h), Image.BICUBIC)


def paste_rotated(base, layer, angle, center):
    r = layer.rotate(angle, resample=Image.BICUBIC, expand=True)
    base.alpha_composite(r, (int(center[0] - r.width / 2), int(center[1] - r.height / 2)))


def main(out):
    img = radial(N, (58, 62, 160), (10, 13, 38)).convert("RGBA")

    # звёзды
    rnd = random.Random(7)
    stars = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    sd = ImageDraw.Draw(stars)
    for _ in range(140):
        x, y, r = rnd.uniform(0, N), rnd.uniform(0, N), rnd.uniform(1, 3.2) * SS
        sd.ellipse((x - r, y - r, x + r, y + r), fill=(255, 240, 200, rnd.randint(40, 150)))
    img.alpha_composite(stars)

    cw, ch = int(N * 0.44), int(N * 0.55)
    rad = int(cw * 0.09)
    cx, cy = N / 2, N * 0.52

    # веер: задние карты в цветах редкостей
    for angle, dx, rim, glow in ((24, -0.17, (200, 140, 255), (160, 90, 255)), (-24, 0.17, (110, 245, 240), (40, 200, 210))):
        glow_l = Image.new("RGBA", (N, N), (0, 0, 0, 0))
        paste_rotated(glow_l, card_layer(cw, ch, glow + (200,), glow + (200,), 1, rad), angle, (cx + dx * N, cy + 0.02 * N))
        img.alpha_composite(glow_l.filter(ImageFilter.GaussianBlur(14 * SS)))
        c = card_layer(cw, ch, rim + (255,), (30, 26, 70, 255), int(cw * 0.05), rad)
        dd = ImageDraw.Draw(c)
        inset = int(cw * 0.12)
        dd.rounded_rectangle((inset, inset, cw - inset, ch - inset), rad // 2, outline=rim + (120,), width=SS * 2)
        paste_rotated(img, c, angle, (cx + dx * N, cy + 0.02 * N))

    # золотое свечение под передней картой
    glow = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    ImageDraw.Draw(glow).rounded_rectangle((cx - cw / 2, cy - ch / 2, cx + cw / 2, cy + ch / 2), rad, fill=(232, 193, 112, 170))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(26 * SS)))

    # передняя карта — рубашка с эмблемой (как в приложении)
    front = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    mask = Image.new("L", (cw, ch), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, cw - 1, ch - 1), rad, fill=255)
    rim = holo(cw, ch).convert("RGBA")
    front.paste(rim, (0, 0), mask)
    b = int(cw * 0.045)
    inner = radial(max(cw, ch), (62, 66, 168), (16, 20, 60), center=(0.5, 0.45), radius=0.62).crop((0, 0, cw - 2 * b, ch - 2 * b)).convert("RGBA")
    imask = Image.new("L", inner.size, 0)
    ImageDraw.Draw(imask).rounded_rectangle((0, 0, inner.width - 1, inner.height - 1), rad - b, fill=255)
    front.paste(inner, (b, b), imask)
    d = ImageDraw.Draw(front)
    gold, gold_deep = (232, 193, 112), (169, 121, 43)
    d.rounded_rectangle((b + 3 * SS, b + 3 * SS, cw - b - 3 * SS, ch - b - 3 * SS), rad - b, outline=gold_deep + (255,), width=2 * SS)

    # эмблема: ромб со свечением и буквой S
    ex, ey, er = cw / 2, ch * 0.48, cw * 0.36
    em = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    ed = ImageDraw.Draw(em)
    dia = [(ex, ey - er), (ex + er, ey), (ex, ey + er), (ex - er, ey)]
    ed.polygon(dia, outline=gold + (255,), width=int(5 * SS))
    front.alpha_composite(em.filter(ImageFilter.GaussianBlur(9 * SS)))
    front.alpha_composite(em)
    ring = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    ImageDraw.Draw(ring).ellipse((ex - er * 0.72, ey - er * 0.72, ex + er * 0.72, ey + er * 0.72), outline=gold + (130,), width=int(2 * SS))
    front.alpha_composite(ring)
    f = ImageFont.truetype(FONT, int(er * 1.05)); f.set_variation_by_name("Black")
    tw = d.textlength("S", font=f)
    bbox = d.textbbox((0, 0), "S", font=f)
    tx, ty = ex - tw / 2, ey - (bbox[1] + bbox[3]) / 2
    shine = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    ImageDraw.Draw(shine).text((tx, ty), "S", font=f, fill=(255, 225, 150, 255))
    front.alpha_composite(shine.filter(ImageFilter.GaussianBlur(6 * SS)))
    grad = Image.new("RGBA", (cw, ch))
    gd = ImageDraw.Draw(grad)
    for y in range(ch):
        t = max(0, min(1, (y - (ey - er * 0.5)) / (er)))
        gd.line([(0, y), (cw, y)], fill=(int(255 - 40 * t), int(238 - 80 * t), int(190 - 120 * t), 255))
    smask = Image.new("L", (cw, ch), 0)
    ImageDraw.Draw(smask).text((tx, ty), "S", font=f, fill=255)
    front.paste(grad, (0, 0), smask)

    paste_rotated(img, front, 0, (cx, cy))

    out_img = img.convert("RGB").resize((640, 640), Image.LANCZOS)
    out_img.save(out, quality=92)
    # превью в круге, как в Telegram
    prev = Image.new("RGB", (640, 640), (255, 255, 255))
    m = Image.new("L", (640, 640), 0); ImageDraw.Draw(m).ellipse((0, 0, 639, 639), fill=255)
    prev.paste(out_img, (0, 0), m)
    prev.save("/tmp/avatar_circle.png")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "avatar.jpg")
