"""Каталог скинов и логика редкостей."""
import json
import random
from dataclasses import dataclass

# Порядок — от самых редких к обычным. weight — шанс выпадения редкости
# (сначала выбирается редкость, потом случайный скин внутри неё, поэтому
# количество скинов в редкости не влияет на её шанс).
RARITIES = {
    "legend":    {"title": "Легендарный",     "emoji": "🌈", "weight": 0.5,  "value": 5000},
    "limited":   {"title": "Лимитированный",  "emoji": "💠", "weight": 1.5,  "value": 2500},
    "lightborn": {"title": "Lightborn",       "emoji": "☀️", "weight": 1.5,  "value": 2000},
    "collector": {"title": "Коллекционный",   "emoji": "🔴", "weight": 2.5,  "value": 1500},
    "starlight": {"title": "Starlight",       "emoji": "⭐", "weight": 4,    "value": 800},
    "epic":      {"title": "Эпический",       "emoji": "🟣", "weight": 10,   "value": 400},
    "special":   {"title": "Особый",          "emoji": "🔵", "weight": 15,   "value": 150},
    "elite":     {"title": "Элитный",         "emoji": "🟢", "weight": 25,   "value": 60},
    "basic":     {"title": "Обычный",         "emoji": "⚪", "weight": 40,   "value": 20},
}
RARITY_ORDER = list(RARITIES)

# Синонимы для импорта из CSV
RARITY_ALIASES = {
    "legend": "legend", "legendary": "legend", "легендарный": "legend", "легенда": "legend",
    "limited": "limited", "exclusive": "limited", "zodiac": "limited", "collab": "limited",
    "лимитированный": "limited", "эксклюзивный": "limited", "зодиак": "limited",
    "lightborn": "lightborn",
    "collector": "collector", "коллекционный": "collector",
    "starlight": "starlight", "старлайт": "starlight",
    "epic": "epic", "эпический": "epic", "эпик": "epic",
    "special": "special", "особый": "special", "спешл": "special",
    "elite": "elite", "элитный": "elite",
    "basic": "basic", "normal": "basic", "обычный": "basic", "базовый": "basic",
}


@dataclass(frozen=True)
class Skin:
    id: int
    hero: str
    name: str
    rarity: str
    series: str = ""
    image: str = ""  # URL или Telegram file_id

    @property
    def r(self) -> dict:
        return RARITIES[self.rarity]

    def short(self) -> str:
        return f"{self.r['emoji']} <code>#{self.id}</code> {self.hero} — {self.name}"


class Catalog:
    def __init__(self, path: str):
        with open(path, encoding="utf-8") as f:
            raw = json.load(f)
        self.skins: dict[int, Skin] = {}
        self.by_rarity: dict[str, list[Skin]] = {r: [] for r in RARITY_ORDER}
        for item in raw:
            s = Skin(
                id=int(item["id"]), hero=item["hero"], name=item["name"],
                rarity=item["rarity"], series=item.get("series", ""),
                image=item.get("image", ""),
            )
            if s.rarity not in RARITIES:
                raise ValueError(f"Неизвестная редкость {s.rarity!r} у скина #{s.id}")
            self.skins[s.id] = s
            self.by_rarity[s.rarity].append(s)
        if not self.skins:
            raise ValueError("Каталог скинов пуст")

    def __len__(self):
        return len(self.skins)

    def get(self, skin_id: int) -> Skin | None:
        return self.skins.get(skin_id)

    def roll(self, luck: float = 1.0) -> Skin:
        """Случайный скин. luck > 1 увеличивает шанс редких (для паков)."""
        pool = [r for r in RARITY_ORDER if self.by_rarity[r]]
        weights = []
        for r in pool:
            w = RARITIES[r]["weight"]
            if RARITIES[r]["value"] >= 400:  # epic и выше
                w *= luck
            weights.append(w)
        rarity = random.choices(pool, weights=weights, k=1)[0]
        return random.choice(self.by_rarity[rarity])

    def search(self, query: str, limit: int = 20) -> list[Skin]:
        q = query.lower()
        return [s for s in self.skins.values()
                if q in s.hero.lower() or q in s.name.lower()][:limit]


def card_text(skin: Skin, count: int | None = None) -> str:
    r = skin.r
    lines = [
        f"{r['emoji']} <b>{r['title'].upper()}</b>",
        f"<b>{skin.hero}</b> — «{skin.name}»",
    ]
    if skin.series:
        lines.append(f"Серия: {skin.series}")
    lines.append(f"Карточка <code>#{skin.id}</code> · ценность {r['value']} BP")
    if count is not None:
        lines.append(f"У тебя: ×{count}")
    return "\n".join(lines)
