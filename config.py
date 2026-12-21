import os

BOT_TOKEN = os.getenv("BOT_TOKEN", "")
DB_PATH = os.getenv("DB_PATH", "cards.db")
SKINS_PATH = os.getenv("SKINS_PATH", "skins.json")

# Бесплатная карточка раз в N секунд (по умолчанию 3 часа)
DROP_COOLDOWN = int(os.getenv("DROP_COOLDOWN", 3 * 60 * 60))

# Случайные дропы в группах: средний интервал и разброс (секунды)
CHAT_DROP_INTERVAL = int(os.getenv("CHAT_DROP_INTERVAL", 60 * 60))
CHAT_DROP_JITTER = int(os.getenv("CHAT_DROP_JITTER", 20 * 60))

# Пак из нескольких карточек за Battle Points
PACK_PRICE = int(os.getenv("PACK_PRICE", 600))
PACK_SIZE = int(os.getenv("PACK_SIZE", 3))

PAGE_SIZE = 15

# Telegram ID админов через запятую: у них /drop без перезарядки
ADMIN_IDS = {int(x) for x in os.getenv("ADMIN_IDS", "").replace(",", " ").split()}
