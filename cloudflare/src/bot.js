// Команды и кнопки бота в чатах.
import {
  SKINS, SKIN, RARITIES, ORDER, BY_RARITY, PAGE_SIZE, cfg, now, isAdmin, roll,
  esc, mention, uname, short, cardText, fmtWait, parseId, kb, btn,
  tg, send, edit, first, all, run, touchUser, countCard, addCard, collection,
  drawCard, buyPack, sellCard, giveCard, createTrade, declineTrade, acceptTrade, getTrade, postTrade,
  profileStats, topList, bestOf,
} from "./core.js";

// Адрес мини-приложения (запоминается из запросов к Worker'у) и имя бота
export const appState = { origin: "", username: "" };

function appMarkup(chat) {
  if (!appState.origin) return undefined;
  if (chat.type === "private") {
    return kb([[{ text: "🎴 Открыть коллекцию", web_app: { url: appState.origin + "/" } }]]);
  }
  // В группах web_app-кнопки запрещены — ведём в личку с ботом
  return appState.username ? kb([[{ text: "🎴 Открыть приложение", url: `https://t.me/${appState.username}?start=app` }]]) : undefined;
}

function helpText(env) {
  const h = Math.round(cfg(env, "DROP_COOLDOWN") / 3600);
  return `<b>Карточки скинов MLBB</b> — собирай, дари и меняйся.
В каталоге ${SKINS.length} карточек.

🎴 Всё удобнее в приложении — кнопка ниже или /app

/drop — бесплатная карточка (раз в ${h} ч)
/cards — твоя коллекция
/card 123 — посмотреть карточку
/find Госсен — поиск по герою или скину
/give 123 — ответом на сообщение: подарить карточку
/trade 123 456 — ответом на сообщение: предложить обмен
   (твоя #123 на его #456)
/sell 123 — продать дубликат за BP
/pack — пак из ${cfg(env, "PACK_SIZE")} карт за ${cfg(env, "PACK_PRICE")} BP (выше шанс редких)
/profile — профиль
/top — рейтинг коллекционеров чата
/rarity — шансы редкостей

Для админов группы: /drops_on, /drops_off — случайные карточки в чате,
кто первый нажал — тот забрал.`;
}

function replyTarget(msg) {
  const r = msg.reply_to_message;
  if (!r || !r.from || r.from.is_bot || r.from.id === msg.from.id) return null;
  return r.from;
}

async function collectionPage(env, uid, page) {
  const items = [];
  for (const row of await collection(env, uid)) {
    const s = SKIN.get(row.skin_id);
    if (s) items.push({ s, c: row.c });
  }
  items.sort((a, b) => ORDER.indexOf(a.s.rarity) - ORDER.indexOf(b.s.rarity) || a.s.hero.localeCompare(b.s.hero));
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  page = Math.max(0, Math.min(page, pages - 1));
  const chunk = items.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const total = items.reduce((a, i) => a + i.c, 0);
  const lines = [`<b>Коллекция</b> · ${items.length}/${SKINS.length} уникальных · всего ${total} карт`];
  if (!chunk.length) lines.push("\nПока пусто — набери /drop");
  for (const { s, c } of chunk) lines.push(short(s) + (c > 1 ? ` ×${c}` : ""));
  let markup;
  if (pages > 1) {
    const row = [];
    if (page > 0) row.push(btn("◀️", `col:${uid}:${page - 1}`));
    row.push(btn(`${page + 1}/${pages}`, "noop"));
    if (page < pages - 1) row.push(btn("▶️", `col:${uid}:${page + 1}`));
    markup = kb([row]);
  }
  return { text: lines.join("\n"), markup };
}

const isGroup = (chat) => chat.type === "group" || chat.type === "supergroup";

function nextDropTime(env) {
  const j = cfg(env, "CHAT_DROP_JITTER");
  return now() + cfg(env, "CHAT_DROP_INTERVAL") + Math.floor(Math.random() * (2 * j + 1)) - j;
}

const COMMANDS = {
  async start(env, m) { await send(env, m.chat.id, helpText(env), { markup: appMarkup(m.chat) }); },
  async help(env, m) { await send(env, m.chat.id, helpText(env), { markup: appMarkup(m.chat) }); },
  async app(env, m) {
    const markup = appMarkup(m.chat);
    await send(env, m.chat.id, markup ? "🎴 Коллекция, паки, обмены и рейтинг — в приложении:" : "Приложение ещё запускается, попробуй через минуту.", { markup });
  },

  async myid(env, m) {
    await send(env, m.chat.id, `Твой Telegram ID: <code>${m.from.id}</code>` +
      (isAdmin(env, m.from.id) ? "\n👑 Ты админ бота: /drop без перезарядки." : ""), { replyTo: m.message_id });
  },

  async rarity(env, m) {
    const pool = ORDER.filter((r) => BY_RARITY[r].length);
    const total = pool.reduce((a, r) => a + RARITIES[r].weight, 0);
    const lines = ["<b>Шансы выпадения</b>"];
    for (const r of pool) {
      const i = RARITIES[r];
      lines.push(`${i.emoji} ${i.title}: ${(i.weight / total * 100).toFixed(1)}% · ${BY_RARITY[r].length} карт · ${i.value} BP`);
    }
    await send(env, m.chat.id, lines.join("\n"));
  },

  async drop(env, m) {
    const r = await drawCard(env, m.from.id);
    if (!r.ok) return send(env, m.chat.id, `⏳ Следующая карточка через ${fmtWait(r.wait)}.`, { replyTo: m.message_id });
    const head = `🎴 ${mention(m.from.id, uname(m.from))} получает карточку!\n\n`;
    await send(env, m.chat.id, head + cardText(r.skin, r.count), { skin: r.skin });
  },

  async card(env, m, args) {
    const s = SKIN.get(parseId(args[0]));
    if (!s) return send(env, m.chat.id, "Укажи номер: /card 123 (номера видно в /cards и /find)", { replyTo: m.message_id });
    await send(env, m.chat.id, cardText(s, await countCard(env, m.from.id, s.id)), { skin: s });
  },

  async find(env, m, args) {
    const q = args.join(" ").trim().toLowerCase();
    if (q.length < 2) return send(env, m.chat.id, "Пример: /find Госсен", { replyTo: m.message_id });
    const found = SKINS.filter((s) => [s.hero, s.name, s.hero_en, s.name_en]
      .some((x) => x && x.toLowerCase().includes(q))).slice(0, 20);
    await send(env, m.chat.id, found.length ? found.map(short).join("\n") : "Ничего не нашлось.");
  },

  async cards(env, m) {
    const r = m.reply_to_message;
    const target = r && r.from && !r.from.is_bot ? r.from : m.from;
    const { text, markup } = await collectionPage(env, target.id, 0);
    const head = target.id !== m.from.id ? `${mention(target.id, uname(target))}\n` : "";
    await send(env, m.chat.id, head + text, { markup });
  },

  async give(env, m, args) {
    const target = replyTarget(m), sid = parseId(args[0]);
    if (!target || !sid) return send(env, m.chat.id, "Ответь на сообщение получателя: /give 123", { replyTo: m.message_id });
    await touchUser(env, target, m.chat.id);
    if (!await giveCard(env, m.from.id, target.id, sid)) return send(env, m.chat.id, "У тебя нет такой карточки.", { replyTo: m.message_id });
    await send(env, m.chat.id, `🎁 ${mention(m.from.id, uname(m.from))} дарит ${mention(target.id, uname(target))} карточку\n${short(SKIN.get(sid))}`);
  },

  async trade(env, m, args) {
    const target = replyTarget(m);
    if (!target || args.length !== 2) {
      return send(env, m.chat.id, "Ответь на сообщение игрока: /trade <твоя #> <его #>\nНапример: /trade 123 456", { replyTo: m.message_id });
    }
    await touchUser(env, target, m.chat.id);
    const r = await createTrade(env, m.from.id, target.id, parseId(args[0]), parseId(args[1]));
    if (!r.ok) return send(env, m.chat.id, r.error, { replyTo: m.message_id });
    await postTrade(env, m.chat.id, r.trade);
  },

  async sell(env, m, args) {
    const sid = parseId(args[0]);
    if (!SKIN.get(sid)) return send(env, m.chat.id, "Пример: /sell 123", { replyTo: m.message_id });
    const r = await sellCard(env, m.from.id, sid, args[1] === "!");
    if (!r.ok && r.reason === "last") {
      return send(env, m.chat.id, `Это твой единственный экземпляр. Если точно продать — /sell ${sid} !`, { replyTo: m.message_id });
    }
    if (!r.ok) return send(env, m.chat.id, "У тебя нет такой карточки.", { replyTo: m.message_id });
    await send(env, m.chat.id, `💰 Продано: ${short(r.skin)}\n+${r.price} BP (баланс ${r.bp} BP)`, { replyTo: m.message_id });
  },

  async pack(env, m) {
    const r = await buyPack(env, m.from.id);
    if (!r.ok) return send(env, m.chat.id, `Пак стоит ${r.price} BP, у тебя ${r.bp} BP. Продавай дубликаты через /sell.`, { replyTo: m.message_id });
    await send(env, m.chat.id, "📦 <b>Пак открыт!</b>\n" + r.skins.map(short).join("\n"), { skin: bestOf(r.skins) });
  },

  async profile(env, m) {
    const target = replyTarget(m) || m.from;
    const p = await profileStats(env, target.id);
    const lines = [
      `👤 ${mention(target.id, uname(target))}`,
      `Уникальных: ${p.unique}/${p.total} (${(p.unique / p.total * 100).toFixed(1)}%)`,
      `Ценность коллекции: ${p.value} BP`,
      `Баланс: ${p.bp} BP`, "",
    ];
    for (const r of ORDER) if (p.byRarity[r].total) lines.push(`${RARITIES[r].emoji} ${RARITIES[r].title}: ${p.byRarity[r].have}/${p.byRarity[r].total}`);
    await send(env, m.chat.id, lines.join("\n"));
  },

  async top(env, m) {
    const group = isGroup(m.chat);
    const list = await topList(env, group ? m.chat.id : null, 10);
    if (!list.length) return send(env, m.chat.id, "Пока никто ничего не собрал. /drop!");
    const medals = ["🥇", "🥈", "🥉"];
    const lines = [`<b>Топ коллекционеров${group ? " чата" : ""}</b>`];
    list.forEach((e, i) => lines.push(`${medals[i] || `${i + 1}.`} ${esc(e.name)} — ${e.value} BP · ${e.unique} уник.`));
    await send(env, m.chat.id, lines.join("\n"));
  },

  async drops_on(env, m) { await toggleDrops(env, m, true); },
  async drops_off(env, m) { await toggleDrops(env, m, false); },
};

async function toggleDrops(env, m, on) {
  if (!isGroup(m.chat)) return send(env, m.chat.id, "Эта команда работает в группах.");
  const member = await tg(env, "getChatMember", { chat_id: m.chat.id, user_id: m.from.id });
  const status = member.ok ? member.result.status : "";
  if (status !== "creator" && status !== "administrator") {
    return send(env, m.chat.id, "Только для админов чата.", { replyTo: m.message_id });
  }
  await run(env,
    "INSERT INTO chats(chat_id, drops_enabled, next_drop) VALUES(?,?,?) ON CONFLICT(chat_id) DO UPDATE SET drops_enabled=excluded.drops_enabled, next_drop=excluded.next_drop",
    m.chat.id, on ? 1 : 0, nextDropTime(env));
  await send(env, m.chat.id, on ? "🎴 Случайные карточки в чате включены!" : "Случайные карточки в чате выключены.");
}

// ---------- кнопки ----------

async function onCallback(env, cb) {
  const data = cb.data || "", msg = cb.message;
  const answer = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });
  await touchUser(env, cb.from, msg && msg.chat.id);

  if (data === "noop" || !msg) return answer();

  if (data.startsWith("col:")) {
    const [, uid, page] = data.split(":");
    const { text, markup } = await collectionPage(env, Number(uid), Number(page));
    await edit(env, msg, text, markup);
    return answer();
  }

  if (data.startsWith("tr:")) {
    const [, action, id] = data.split(":");
    const t = await getTrade(env, id);
    if (!t || t.status !== "pending") return answer("Обмен уже закрыт.", true);
    // старые обмены без запомненного сообщения: запоминаем то, где нажали кнопку
    if (!t.msg_chat) await run(env, "UPDATE trades SET msg_chat=?, msg_id=? WHERE id=?", msg.chat.id, msg.message_id, t.id);
    const r = action === "d" ? await declineTrade(env, cb.from.id, t) : await acceptTrade(env, cb.from.id, t);
    if (!r.ok) return answer(r.error, true);
    return answer(action === "d" ? undefined : "Готово!");
  }

  if (data.startsWith("claim:")) {
    const dropId = Number(data.split(":")[1]);
    const meta = await run(env, "UPDATE chat_drops SET claimed_by=? WHERE id=? AND claimed_by IS NULL", cb.from.id, dropId);
    if (!meta.changes) return answer("Не успел — карточку уже забрали 😔", true);
    const d = await first(env, "SELECT skin_id FROM chat_drops WHERE id=?", dropId);
    await addCard(env, cb.from.id, d.skin_id);
    const s = SKIN.get(d.skin_id);
    await edit(env, msg, dropText(s) + `\n\n🏆 Забрал(а) ${mention(cb.from.id, uname(cb.from))}`);
    return answer(s ? `Твоя! ${s.hero} — ${s.name}` : "Твоя!");
  }

  return answer();
}

const dropText = (s) => "✨ <b>В чате появилась карточка!</b> Кто первый — того и скин.\n\n" + (s ? cardText(s) : "");

// ---------- обработка обновления ----------

export async function handleUpdate(env, update) {
  if (update.callback_query) return onCallback(env, update.callback_query);
  const m = update.message;
  if (!m || !m.from || m.from.is_bot) return;
  await touchUser(env, m.from, m.chat.id);
  const text = m.text || "";
  if (!text.startsWith("/")) return;
  const [head, ...args] = text.trim().split(/\s+/);
  const [cmd, botName] = head.slice(1).split("@");
  // в группах команда может быть адресована другому боту: /drop@OtherBot
  const me = env.BOT_USERNAME || appState.username;
  if (botName && me && botName.toLowerCase() !== me.toLowerCase()) return;
  const fn = Object.hasOwn(COMMANDS, cmd.toLowerCase()) && COMMANDS[cmd.toLowerCase()];
  if (fn) await fn(env, m, args);
}

// ---------- случайные карточки в чатах (Cron) ----------

export async function chatDrops(env) {
  const t = now();
  const due = await all(env, "SELECT chat_id FROM chats WHERE drops_enabled=1 AND next_drop<=?", t);
  for (const { chat_id } of due) {
    // занимаем слот, чтобы два запуска крона не выдали две карточки
    const meta = await run(env, "UPDATE chats SET next_drop=? WHERE chat_id=? AND next_drop<=?", nextDropTime(env), chat_id, t);
    if (!meta.changes) continue;
    const s = roll();
    const ins = await run(env, "INSERT INTO chat_drops(chat_id, skin_id) VALUES(?,?)", chat_id, s.id);
    const r = await send(env, chat_id, dropText(s), { skin: s, markup: kb([[btn("🖐 Забрать!", `claim:${ins.last_row_id}`)]]) });
    if (!r.ok && [400, 403].includes(r.error_code)) {
      // бота удалили из чата или чат пропал — выключаем дропы
      await run(env, "UPDATE chats SET drops_enabled=0 WHERE chat_id=?", chat_id);
    }
  }
}

export const BOT_COMMANDS = [
  ["app", "Открыть приложение"], ["drop", "Получить карточку"], ["cards", "Моя коллекция"], ["find", "Поиск карточки"],
  ["trade", "Обмен (ответом на сообщение)"], ["give", "Подарить (ответом на сообщение)"],
  ["pack", "Купить пак"], ["profile", "Профиль"], ["top", "Рейтинг"], ["help", "Помощь"],
].map(([command, description]) => ({ command, description }));
