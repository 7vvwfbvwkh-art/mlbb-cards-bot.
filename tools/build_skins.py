"""Собирает skins.json из данных вики (data/raw) и русских переводов (data/ru_*.tsv).

Запуск из корня репозитория:  python tools/build_skins.py
Номера карточек стабильны: уже выданные номера сохраняются по ключу вики (wiki_key).
"""
import json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from lua import parse

TIER_TO_RARITY = {"": "basic", "Common": "common", "Exceptional": "exceptional",
                  "Deluxe": "deluxe", "Exquisite": "exquisite", "Grand": "grand", "Supreme": "supreme"}
TAG_RU = {"StarLight": "Starlight", "Annual StarLight": "Годовой Starlight", "Annual Starlight": "Годовой Starlight",
          "Elite": "Элитный", "Special": "Особый", "Epic": "Эпический", "Collector": "Коллекционный",
          "Legend": "Легендарный", "Luckybox": "Лаки-бокс", "Valentine": "День святого Валентина",
          "Summer": "Лето", "Zodiac": "Зодиак", "Halloween": "Хэллоуин", "Christmas": "Рождество",
          "Lunar Festival": "Лунный фестиваль", "Limited": "Лимитированный", "Champion": "Чемпионский"}

def tsv(path):
    with open(path, encoding="utf-8") as f:
        return dict(line.rstrip("\n").split("\t", 1) for line in f if "\t" in line)

data = parse(open("data/raw/Module_Skin__data.lua", encoding="utf-8").read())
images = json.load(open("data/raw/images.json", encoding="utf-8"))
ru_skin, ru_hero = tsv("data/ru_skins.tsv"), tsv("data/ru_heroes.tsv")

# Готовые карточки рисует tools/render_cards.py (GitHub Actions) в ветку `cards`.
CARDS_URL = "https://raw.githubusercontent.com/7vvwfbvwkh-art/mlbb-cards-bot./cards/{id}.jpg?v={v}"
CARDS_VERSION = 2  # увеличь, если поменялся дизайн карточек: Telegram заново скачает картинки

old_ids = {}
if os.path.exists("skins.json"):
    for s in json.load(open("skins.json", encoding="utf-8")):
        if s.get("wiki_key"):
            old_ids[s["wiki_key"]] = s["id"]
next_id = max(old_ids.values(), default=0) + 1

out, skipped = [], []
for hero, h in data.items():
    for part in ("skins", "painted-skins"):
        for key, s in h.get(part, {}).items():
            name = (s.get("name") or "").strip()
            img = images.get(f"File:Hero{key}-portrait.png")
            if s.get("availability") == "Upcoming" or not name or not img:
                skipped.append(f"{hero} {key} {name!r}")
                continue
            wiki_key = f"{hero}|{key}"
            sid = old_ids.get(wiki_key)
            if sid is None:
                sid, next_id = next_id, next_id + 1
            tag = s.get("tag") or ""
            out.append({
                "id": sid,
                "hero": ru_hero.get(hero, hero),
                "name": ru_skin.get(name, name),
                "rarity": TIER_TO_RARITY[s.get("tier") or ""],
                "series": TAG_RU.get(tag, tag),
                "image": CARDS_URL.format(id=sid, v=CARDS_VERSION),
                "art": img["url"],
                "hero_en": hero,
                "name_en": name,
                "wiki_key": wiki_key,
            })

out.sort(key=lambda s: s["id"])
json.dump(out, open("skins.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
from collections import Counter
print(len(out), "skins;", Counter(s["rarity"] for s in out))
print("skipped:", len(skipped))
untranslated = sorted({s["name_en"] for s in out if s["name"] == s["name_en"]})
print("untranslated names:", untranslated)
