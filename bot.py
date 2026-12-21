"""Бот коллекционных карточек скинов MLBB для Telegram (aiogram 3)."""
import asyncio
import html
import logging
import random
import time

from aiogram import Bot, Dispatcher, F, Router
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ChatType, ParseMode
from aiogram.filters import Command, CommandObject, CommandStart
from aiogram.types import (BotCommand, CallbackQuery, InlineKeyboardButton,
                           InlineKeyboardMarkup, Message, User)

import config
from cards import RARITIES, RARITY_ORDER, Catalog, Skin, card_text
from db import DB

log = logging.getLogger("mlbb")
router = Router()
db = DB(config.DB_PATH)
catalog = Catalog(config.SKINS_PATH)


# ---------- утилиты ----------

def uname(u: User) -> str:
    return u.full_name or (u.username and "@" + u.username) or str(u.id)


def mention(user_id: int, name: str) -> str:
    return f'<a href="tg://user?id={user_id}">{html.escape(name)}</a>'


def fmt_wait(sec: float) -> str:
    sec = int(sec)
    h, m = sec // 3600, sec % 3600 // 60
    return f"{h} ч {m} мин" if h else f"{max(m, 1)} мин"


def parse_id(arg: str | None) -> int | None:
    if not arg:
        return None
    arg = arg.strip().lstrip("#")
    return int(arg) if arg.isdigit() else None


async def send_card(msg: Message, skin: Skin, text: str, reply_markup=None):
    """Карточка с картинкой, если она есть в каталоге, иначе текстом."""
    if skin.image:
        try:
            await msg.answer_photo(skin.image, caption=text, reply_markup=reply_markup)
            return
        except Exception as e:  # битая ссылка не должна ломать дроп
            log.warning("image failed for #%s: %s", skin.id, e)
    await msg.answer(text, reply_markup=reply_markup)


@router.message.outer_middleware()
async def remember_user(handler, event: Message, data):
    if event.from_user and not event.from_user.is_bot:
        db.touch_user(event.from_user.id, uname(event.from_user), event.chat.id)
    return await handler(event, data)


@router.callback_query.outer_middleware()
async def remember_user_cb(handler, event: CallbackQuery, data):
    db.touch_user(event.from_user.id, uname(event.from_user),
                  event.message.chat.id if event.message else None)
    return await handler(event, data)


# ---------- основные команды ----------

HELP = f"""<b>Карточки скинов MLBB</b> — собирай, дари и меняйся.
В каталоге {{n}} карточек.

/drop — бесплатная карточка (раз в {config.DROP_COOLDOWN // 3600} ч)
/cards — твоя коллекция
/card 123 — посмотреть карточку
/find Госсен — поиск по герою или скину
/give 123 — ответом на сообщение: подарить карточку
/trade 123 456 — ответом на сообщение: предложить обмен
   (твоя #123 на его #456)
/sell 123 — продать дубликат за BP
/pack — пак из {config.PACK_SIZE} карт за {config.PACK_PRICE} BP (выше шанс редких)
/profile — профиль
/top — рейтинг коллекционеров чата
/rarity — шансы редкостей

Для админов группы: /drops_on, /drops_off — случайные карточки в чате,
кто первый нажал — тот забрал."""


@router.message(CommandStart())
@router.message(Command("help"))
async def cmd_help(msg: Message):
    await msg.answer(HELP.format(n=len(catalog)))


@router.message(Command("myid"))
async def cmd_myid(msg: Message):
    admin = "\n👑 Ты админ бота: /drop без перезарядки." if msg.from_user.id in config.ADMIN_IDS else ""
    await msg.reply(f"Твой Telegram ID: <code>{msg.from_user.id}</code>{admin}")


@router.message(Command("rarity"))
async def cmd_rarity(msg: Message):
    pool = [r for r in RARITY_ORDER if catalog.by_rarity[r]]
    total = sum(RARITIES[r]["weight"] for r in pool)
    lines = ["<b>Шансы выпадения</b>"]
    for r in pool:
        info = RARITIES[r]
        lines.append(f"{info['emoji']} {info['title']}: {info['weight'] / total * 100:.1f}% "
                     f"· {len(catalog.by_rarity[r])} карт · {info['value']} BP")
    await msg.answer("\n".join(lines))


@router.message(Command("drop"))
async def cmd_drop(msg: Message):
    uid = msg.from_user.id
    cooldown = 0 if uid in config.ADMIN_IDS else config.DROP_COOLDOWN
    wait = db.try_claim_daily(uid, cooldown)
    if wait:
        await msg.reply(f"⏳ Следующая карточка через {fmt_wait(wait)}.")
        return
    skin = catalog.roll()
    db.add_card(uid, skin.id)
    head = f"🎴 {mention(uid, uname(msg.from_user))} получает карточку!\n\n"
    await send_card(msg, skin, head + card_text(skin, db.count(uid, skin.id)))


@router.message(Command("card"))
async def cmd_card(msg: Message, command: CommandObject):
    sid = parse_id(command.args)
    skin = catalog.get(sid) if sid else None
    if not skin:
        await msg.reply("Укажи номер: /card 123 (номера видно в /cards и /find)")
        return
    await send_card(msg, skin, card_text(skin, db.count(msg.from_user.id, skin.id)))


@router.message(Command("find"))
async def cmd_find(msg: Message, command: CommandObject):
    if not command.args or len(command.args.strip()) < 2:
        await msg.reply("Пример: /find Госсен")
        return
    found = catalog.search(command.args.strip())
    if not found:
        await msg.reply("Ничего не нашлось.")
        return
    await msg.answer("\n".join(s.short() for s in found))


# ---------- коллекция с листанием ----------

def collection_page(user_id: int, page: int):
    items = []
    for sid, cnt in db.collection(user_id):
        s = catalog.get(sid)
        if s:
            items.append((RARITY_ORDER.index(s.rarity), s.hero, s, cnt))
    items.sort(key=lambda x: (x[0], x[1]))
    pages = max(1, -(-len(items) // config.PAGE_SIZE))
    page = max(0, min(page, pages - 1))
    chunk = items[page * config.PAGE_SIZE:(page + 1) * config.PAGE_SIZE]
    unique = len(items)
    lines = [f"<b>Коллекция</b> · {unique}/{len(catalog)} уникальных · "
             f"всего {sum(i[3] for i in items)} карт"]
    if not chunk:
        lines.append("\nПока пусто — набери /drop")
    for _, _, s, cnt in chunk:
        lines.append(s.short() + (f" ×{cnt}" if cnt > 1 else ""))
    kb = None
    if pages > 1:
        row = []
        if page > 0:
            row.append(InlineKeyboardButton(text="◀️", callback_data=f"col:{user_id}:{page - 1}"))
        row.append(InlineKeyboardButton(text=f"{page + 1}/{pages}", callback_data="noop"))
        if page < pages - 1:
            row.append(InlineKeyboardButton(text="▶️", callback_data=f"col:{user_id}:{page + 1}"))
        kb = InlineKeyboardMarkup(inline_keyboard=[row])
    return "\n".join(lines), kb


@router.message(Command("cards"))
async def cmd_cards(msg: Message):
    target = msg.from_user
    if msg.reply_to_message and msg.reply_to_message.from_user \
            and not msg.reply_to_message.from_user.is_bot:
        target = msg.reply_to_message.from_user  # можно смотреть чужую коллекцию
    text, kb = collection_page(target.id, 0)
    if target.id != msg.from_user.id:
        text = f"{mention(target.id, uname(target))}\n" + text
    await msg.answer(text, reply_markup=kb)


@router.callback_query(F.data.startswith("col:"))
async def cb_collection(cb: CallbackQuery):
    _, uid, page = cb.data.split(":")
    text, kb = collection_page(int(uid), int(page))
    await cb.message.edit_text(text, reply_markup=kb)
    await cb.answer()


@router.callback_query(F.data == "noop")
async def cb_noop(cb: CallbackQuery):
    await cb.answer()


# ---------- подарки и обмен ----------

def reply_target(msg: Message) -> User | None:
    r = msg.reply_to_message
    if not r or not r.from_user or r.from_user.is_bot or r.from_user.id == msg.from_user.id:
        return None
    return r.from_user


@router.message(Command("give"))
async def cmd_give(msg: Message, command: CommandObject):
    target = reply_target(msg)
    sid = parse_id(command.args)
    if not target or not sid:
        await msg.reply("Ответь на сообщение получателя: /give 123")
        return
    skin = catalog.get(sid)
    if not skin or not db.transfer(msg.from_user.id, target.id, sid):
        await msg.reply("У тебя нет такой карточки.")
        return
    db.touch_user(target.id, uname(target), msg.chat.id)
    await msg.answer(f"🎁 {mention(msg.from_user.id, uname(msg.from_user))} дарит "
                     f"{mention(target.id, uname(target))} карточку\n{skin.short()}")


@router.message(Command("trade"))
async def cmd_trade(msg: Message, command: CommandObject):
    target = reply_target(msg)
    args = (command.args or "").split()
    if not target or len(args) != 2:
        await msg.reply("Ответь на сообщение игрока: /trade <твоя #> <его #>\n"
                        "Например: /trade 123 456")
        return
    mine, theirs = parse_id(args[0]), parse_id(args[1])
    s_mine, s_theirs = catalog.get(mine or 0), catalog.get(theirs or 0)
    if not s_mine or not s_theirs:
        await msg.reply("Неверные номера карточек.")
        return
    if db.count(msg.from_user.id, mine) < 1:
        await msg.reply("У тебя нет карточки " + s_mine.short())
        return
    db.touch_user(target.id, uname(target), msg.chat.id)
    if db.count(target.id, theirs) < 1:
        await msg.reply("У этого игрока нет карточки " + s_theirs.short())
        return
    tid = db.create_trade(msg.from_user.id, target.id, mine, theirs)
    kb = InlineKeyboardMarkup(inline_keyboard=[[
        InlineKeyboardButton(text="✅ Принять", callback_data=f"tr:a:{tid}"),
        InlineKeyboardButton(text="❌ Отклонить", callback_data=f"tr:d:{tid}"),
    ]])
    await msg.answer(
        f"🔄 <b>Предложение обмена</b>\n"
        f"{mention(msg.from_user.id, uname(msg.from_user))} отдаёт:\n{s_mine.short()}\n\n"
        f"{mention(target.id, uname(target))} отдаёт:\n{s_theirs.short()}",
        reply_markup=kb)


@router.callback_query(F.data.startswith("tr:"))
async def cb_trade(cb: CallbackQuery):
    _, action, tid = cb.data.split(":")
    t = db.trade(int(tid))
    if not t or t["status"] != "pending":
        await cb.answer("Обмен уже закрыт.", show_alert=True)
        return
    uid = cb.from_user.id
    if action == "d":
        if uid not in (t["from_id"], t["to_id"]):
            await cb.answer("Это не твой обмен.", show_alert=True)
            return
        db.set_trade_status(t["id"], "declined")
        who = "отменён" if uid == t["from_id"] else "отклонён"
        await cb.message.edit_text(cb.message.html_text + f"\n\n❌ Обмен {who}.")
        await cb.answer()
        return
    if uid != t["to_id"]:
        await cb.answer("Принять может только тот, кому предложили.", show_alert=True)
        return
    res = db.execute_trade(t["id"])
    if res == "ok":
        await cb.message.edit_text(cb.message.html_text + "\n\n✅ Обмен состоялся!")
        await cb.answer("Готово!")
    else:
        await cb.message.edit_text(cb.message.html_text + f"\n\n⚠️ {res}")
        await cb.answer(res, show_alert=True)


# ---------- экономика ----------

@router.message(Command("sell"))
async def cmd_sell(msg: Message, command: CommandObject):
    sid = parse_id((command.args or "").split()[0] if command.args else None)
    skin = catalog.get(sid or 0)
    if not skin:
        await msg.reply("Пример: /sell 123")
        return
    uid = msg.from_user.id
    have = db.count(uid, sid)
    if have < 1:
        await msg.reply("У тебя нет такой карточки.")
        return
    if have == 1 and (command.args or "").split()[-1] != "!":
        await msg.reply("Это твой единственный экземпляр. Если точно продать — "
                        f"/sell {sid} !")
        return
    price = skin.r["value"] // 2
    if db.take_card(uid, sid):
        db.add_bp(uid, price)
        await msg.reply(f"💰 Продано: {skin.short()}\n+{price} BP "
                        f"(баланс {db.user(uid)['bp']} BP)")


@router.message(Command("pack"))
async def cmd_pack(msg: Message):
    uid = msg.from_user.id
    if not db.spend_bp(uid, config.PACK_PRICE):
        await msg.reply(f"Пак стоит {config.PACK_PRICE} BP, у тебя "
                        f"{db.user(uid)['bp']} BP. Продавай дубликаты через /sell.")
        return
    got = [catalog.roll(luck=2.0) for _ in range(config.PACK_SIZE)]
    for s in got:
        db.add_card(uid, s.id)
    best = min(got, key=lambda s: RARITY_ORDER.index(s.rarity))
    text = "📦 <b>Пак открыт!</b>\n" + "\n".join(s.short() for s in got)
    await send_card(msg, best, text)


@router.message(Command("profile"))
async def cmd_profile(msg: Message):
    target = reply_target(msg) or msg.from_user
    u = db.user(target.id)
    coll = db.collection(target.id)
    by_r = {r: 0 for r in RARITY_ORDER}
    value = 0
    for sid, cnt in coll:
        s = catalog.get(sid)
        if s:
            by_r[s.rarity] += 1
            value += s.r["value"] * cnt
    lines = [f"👤 {mention(target.id, uname(target))}",
             f"Уникальных: {len(coll)}/{len(catalog)} "
             f"({len(coll) / len(catalog) * 100:.1f}%)",
             f"Ценность коллекции: {value} BP",
             f"Баланс: {u['bp'] if u else 0} BP", ""]
    for r in RARITY_ORDER:
        if catalog.by_rarity[r]:
            info = RARITIES[r]
            lines.append(f"{info['emoji']} {info['title']}: {by_r[r]}/{len(catalog.by_rarity[r])}")
    await msg.answer("\n".join(lines))


@router.message(Command("top"))
async def cmd_top(msg: Message):
    in_group = msg.chat.type in (ChatType.GROUP, ChatType.SUPERGROUP)
    owners = db.owners(msg.chat.id if in_group else None)
    scored = []
    for uid, (name, skins) in owners.items():
        val = sum(catalog.get(s).r["value"] for s in skins if catalog.get(s))
        scored.append((val, len(set(skins)), uid, name))
    scored.sort(reverse=True)
    if not scored:
        await msg.answer("Пока никто ничего не собрал. /drop!")
        return
    medals = ["🥇", "🥈", "🥉"]
    lines = ["<b>Топ коллекционеров " + ("чата" if in_group else "") + "</b>"]
    for i, (val, uniq, uid, name) in enumerate(scored[:10]):
        lines.append(f"{medals[i] if i < 3 else f'{i + 1}.'} {html.escape(name)} — "
                     f"{val} BP · {uniq} уник.")
    await msg.answer("\n".join(lines))


# ---------- дропы в группах ----------

async def is_admin(bot: Bot, chat_id: int, user_id: int) -> bool:
    m = await bot.get_chat_member(chat_id, user_id)
    return m.status in ("creator", "administrator")


def next_drop_time() -> float:
    return time.time() + config.CHAT_DROP_INTERVAL + random.randint(
        -config.CHAT_DROP_JITTER, config.CHAT_DROP_JITTER)


@router.message(Command("drops_on", "drops_off"),
                F.chat.type.in_({ChatType.GROUP, ChatType.SUPERGROUP}))
async def cmd_drops_toggle(msg: Message, command: CommandObject, bot: Bot):
    if not await is_admin(bot, msg.chat.id, msg.from_user.id):
        await msg.reply("Только для админов чата.")
        return
    on = command.command == "drops_on"
    db.set_chat_drops(msg.chat.id, on, next_drop_time())
    await msg.answer("🎴 Случайные карточки в чате включены!" if on
                     else "Случайные карточки в чате выключены.")


async def chat_drop_loop(bot: Bot):
    while True:
        await asyncio.sleep(30)
        for chat_id in db.due_chats(time.time()):
            db.set_next_drop(chat_id, next_drop_time())
            skin = catalog.roll()
            drop_id = db.create_chat_drop(chat_id, skin.id)
            kb = InlineKeyboardMarkup(inline_keyboard=[[
                InlineKeyboardButton(text="🖐 Забрать!", callback_data=f"claim:{drop_id}")]])
            text = "✨ <b>В чате появилась карточка!</b> Кто первый — того и скин.\n\n" \
                   + card_text(skin)
            try:
                if skin.image:
                    await bot.send_photo(chat_id, skin.image, caption=text, reply_markup=kb)
                else:
                    await bot.send_message(chat_id, text, reply_markup=kb)
            except Exception as e:  # бота удалили из чата и т.п.
                log.warning("drop to %s failed: %s", chat_id, e)
                db.set_chat_drops(chat_id, False, 0)


@router.callback_query(F.data.startswith("claim:"))
async def cb_claim(cb: CallbackQuery):
    sid = db.claim_chat_drop(int(cb.data.split(":")[1]), cb.from_user.id)
    if sid is None:
        await cb.answer("Не успел — карточку уже забрали 😔", show_alert=True)
        return
    skin = catalog.get(sid)
    note = f"\n\n🏆 Забрал(а) {mention(cb.from_user.id, uname(cb.from_user))}"
    if cb.message.photo:
        await cb.message.edit_caption(caption=cb.message.html_text + note)
    else:
        await cb.message.edit_text(cb.message.html_text + note)
    await cb.answer(f"Твоя! {skin.hero} — {skin.name}")


# ---------- запуск ----------

async def main():
    logging.basicConfig(level=logging.INFO)
    if not config.BOT_TOKEN:
        raise SystemExit("Задай переменную окружения BOT_TOKEN")
    bot = Bot(config.BOT_TOKEN, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
    dp = Dispatcher()
    dp.include_router(router)
    await bot.set_my_commands([
        BotCommand(command="drop", description="Получить карточку"),
        BotCommand(command="cards", description="Моя коллекция"),
        BotCommand(command="find", description="Поиск карточки"),
        BotCommand(command="trade", description="Обмен (ответом на сообщение)"),
        BotCommand(command="give", description="Подарить (ответом на сообщение)"),
        BotCommand(command="pack", description="Купить пак"),
        BotCommand(command="profile", description="Профиль"),
        BotCommand(command="top", description="Рейтинг"),
        BotCommand(command="help", description="Помощь"),
    ])
    log.info("Каталог: %d карточек", len(catalog))
    asyncio.create_task(chat_drop_loop(bot))
    await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
