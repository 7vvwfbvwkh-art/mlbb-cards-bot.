"""Импорт полного списка скинов из CSV в skins.json.

CSV (с заголовком, разделитель , или ;):
    hero,name,rarity,series,image
    Gusion,Cosmic Gleam,legend,,https://.../gusion_cosmic.jpg
    Alucard,Lightborn - Striker,lightborn,Lightborn,

rarity можно писать по-английски или по-русски (см. RARITY_ALIASES в cards.py).
Номера уже существующих скинов сохраняются (сопоставление по hero+name),
чтобы не сломать карточки, которые уже лежат у игроков.

Запуск:  python import_skins.py skins.csv [skins.json]
"""
import csv
import json
import os
import sys

from cards import RARITY_ALIASES


def main(csv_path: str, json_path: str = "skins.json"):
    old = []
    if os.path.exists(json_path):
        with open(json_path, encoding="utf-8") as f:
            old = json.load(f)
    ids = {(s["hero"].lower(), s["name"].lower()): s["id"] for s in old}
    next_id = max(ids.values(), default=0) + 1

    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        sample = f.read(4096)
        f.seek(0)
        dialect = csv.Sniffer().sniff(sample, delimiters=",;")
        rows = list(csv.DictReader(f, dialect=dialect))

    out, errors, seen = [], [], set()
    for n, row in enumerate(rows, start=2):
        hero = (row.get("hero") or "").strip()
        name = (row.get("name") or "").strip()
        rar = RARITY_ALIASES.get((row.get("rarity") or "").strip().lower())
        if not hero or not name:
            errors.append(f"строка {n}: нет героя или названия")
            continue
        if not rar:
            errors.append(f"строка {n}: неизвестная редкость {row.get('rarity')!r}")
            continue
        key = (hero.lower(), name.lower())
        if key in seen:
            errors.append(f"строка {n}: дубликат {hero} — {name}")
            continue
        seen.add(key)
        sid = ids.get(key)
        if sid is None:
            sid, next_id = next_id, next_id + 1
        item = {"id": sid, "hero": hero, "name": name, "rarity": rar}
        if (row.get("series") or "").strip():
            item["series"] = row["series"].strip()
        if (row.get("image") or "").strip():
            item["image"] = row["image"].strip()
        out.append(item)

    removed = set(ids.values()) - {s["id"] for s in out}
    out.sort(key=lambda s: s["id"])
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)

    print(f"Записано {len(out)} скинов в {json_path}")
    if removed:
        print(f"⚠️ Из каталога пропали номера: {sorted(removed)} — "
              "такие карточки у игроков перестанут отображаться")
    for e in errors:
        print("Ошибка:", e)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    main(*sys.argv[1:3])
