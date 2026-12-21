"""Скачивает несколько портретов (по одному на редкость) для дизайна карточек."""
import json, os, urllib.request
os.makedirs("data/sample", exist_ok=True)
skins = json.load(open("skins.json", encoding="utf-8"))
seen = {}
for s in skins:
    seen.setdefault(s["rarity"], []).append(s)
for r, lst in seen.items():
    for s in lst[:2]:
        req = urllib.request.Request(s["image"], headers={"User-Agent": "mlbb-cards-bot/0.1"})
        data = urllib.request.urlopen(req, timeout=60).read()
        ext = "webp" if data[:4] == b"RIFF" else "png" if data[:4] == b"\x89PNG" else "jpg"
        open(f"data/sample/{s['id']}.{ext}", "wb").write(data)
        print(s["id"], r, len(data), ext)
