# Бот карточек скинов MLBB (Telegram)

## Запуск
1. Создай бота у @BotFather и получи токен.
2. Python 3.10+:
   ```
   pip install -r requirements.txt
   export BOT_TOKEN="123:ABC..."      # Windows: set BOT_TOKEN=...
   python bot.py
   ```
3. Добавь бота в группу. Чтобы включить случайные карточки в чате, админ пишет `/drops_on`.

## Каталог скинов
Сейчас `skins.json` — демо на 19 скинов. Полный список (1179) загружается из CSV:
```
python import_skins.py all_skins.csv skins.json
```
Колонки: `hero,name,rarity,series,image`. Редкости: legend, limited, lightborn,
collector, starlight, epic, special, elite, basic (или по-русски).
`image` — ссылка на картинку или Telegram file_id; без неё карточка показывается текстом.
При повторном импорте номера старых скинов сохраняются.

## Настройки (переменные окружения)
| Переменная | По умолчанию | Что делает |
|---|---|---|
| DROP_COOLDOWN | 10800 | пауза между /drop, сек |
| CHAT_DROP_INTERVAL | 3600 | как часто карточка появляется в чате |
| CHAT_DROP_JITTER | 1200 | случайный разброс этого интервала |
| PACK_PRICE / PACK_SIZE | 600 / 3 | цена и размер пака |
| DB_PATH | cards.db | файл базы |

Шансы редкостей и цена карточек — словарь `RARITIES` в `cards.py`.
Сначала выбирается редкость по весу, потом случайный скин внутри неё,
поэтому количество скинов в редкости не влияет на её шанс.

## Команды
/drop, /cards (ответом — чужая коллекция), /card N, /find текст,
/give N и /trade N M (ответом на сообщение), /sell N, /pack, /profile, /top, /rarity,
/drops_on, /drops_off (админы группы).

## Без своего сервера
Версия для Cloudflare Workers (бесплатно, вебхук + D1) — в папке `cloudflare/`, инструкция в `cloudflare/README.md`.
