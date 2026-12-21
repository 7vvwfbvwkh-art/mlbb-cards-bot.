# Бот на Cloudflare Workers

Та же игра, что и `bot.py`, но без своего сервера: Telegram присылает сообщения
на Worker (вебхук), данные хранятся в D1, случайные карточки в чатах раздаёт Cron.
Каталог общий — `../skins.json` (обновляется через `import_skins.py`).

## Деплой из GitHub (всё в браузере)
1. **Токен.** В Telegram у @BotFather: `/newbot` → получи токен.
2. **Worker.** dash.cloudflare.com → Workers & Pages → Create → *Import a repository* →
   выбери `mlbb-cards-bot.`.
   - Root directory: `cloudflare`
   - Остальное по умолчанию (deploy command `npx wrangler deploy`).
   База D1 `mlbb-cards` создастся сама при первом деплое.
3. **Секреты.** Worker → Settings → Variables and Secrets → Add, тип *Secret*:
   - `BOT_TOKEN` — токен от BotFather
   - `WEBHOOK_SECRET` — любая длинная строка из латиницы и цифр, например `mlbb2026x9qk3p`
   Ещё можно добавить обычную переменную `BOT_USERNAME` — имя бота без @.
4. **Подключить Telegram.** Открой в браузере один раз:
   `https://mlbb-cards-bot.<твой-поддомен>.workers.dev/setup?secret=<WEBHOOK_SECRET>`
   Должно показать `"ok": true`. Всё — пиши боту `/drop`.
5. **Группы.** Добавь бота в чат, админ пишет `/drops_on`.

Дальше каждый пуш в `main` автоматически передеплоит бота.

## Полезное
- Логи: Worker → Logs (или `npx wrangler tail`).
- Данные: Storage & Databases → D1 → `mlbb-cards` → Console.
- Если поменял домен Worker'а — снова открой `/setup`.
