// Бот карточек скинов MLBB для Telegram на Cloudflare Workers + D1.
// Telegram присылает обновления на /webhook, случайные карточки в чатах
// раздаёт Cron Trigger (scheduled), данные лежат в базе D1 (binding DB).
import SKINS from "../../skins.json" with { type: "json" };

// ---------- каталог и редкости ----------

// Редкости = тиры скинов в самой игре (Supreme … Common) + базовые скины героев.
const RARITIES = {
  supreme:     { title: "Высший",         emoji: "🌈", weight: 0.5, value: 5000 },
  grand:       { title: "Великий",        emoji: "🔴", weight: 2.5, value: 2000 },
  exquisite:   { title: "Изысканный",     emoji: "💠", weight: 5,   value: 900 },
  deluxe:      { title: "Роскошный",      emoji: "🟣", weight: 10,  value: 400 },
  exceptional: { title: "Исключительный", emoji: "🔵", weight: 18,  value: 150 },
  common:      { title: "Обычный",        emoji: "🟢", weight: 28,  value: 60 },
  basic:       { title: "Базовый",        emoji: "⚪", weight: 36,  value: 20 },
};
const ORDER = Object.keys(RARITIES);
const SKIN = new Map(SKINS.map((s) => [Number(s.id), s]));
const BY_RARITY = Object.fromEntries(ORDER.map((r) => [r, SKINS.filter((s) => s.rarity === r)]));

const DEFAULTS = {
  DROP_COOLDOWN: 3 * 3600,
  CHAT_DROP_INTERVAL: 3600,
  CHAT_DROP_JITTER: 1200,
  PACK_PRICE: 600,
  PACK_SIZE: 3,
};
const PAGE_SIZE = 15;

function cfg(env, key) {
  const raw = env[key];
  const v = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(v) ? v : DEFAULTS[key];
}

const now = () => Date.now() / 1000;

// Админы бота (ADMIN_IDS в wrangler.toml): без перезарядки /drop
const isAdmin = (env, uid) => String(env.ADMIN_IDS || "").split(/[\s,]+/).filter(Boolean).includes(String(uid));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function roll(luck = 1) {
  const pool = ORDER.filter((r) => BY_RARITY[r].length);
  const weights = pool.map((r) => RARITIES[r].weight * (RARITIES[r].value >= 400 ? luck : 1));
  let x = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < pool.length; i++) {
    x -= weights[i];
    if (x <= 0) return pick(BY_RARITY[pool[i]]);
  }
  return pick(BY_RARITY[pool[pool.length - 1]]);
}

// ---------- форматирование ----------

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const mention = (id, name) => `<a href="tg://user?id=${id}">${esc(name)}</a>`;
const uname = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ") || (u.username ? "@" + u.username : String(u.id));

function short(s) {
  return `${RARITIES[s.rarity].emoji} <code>#${s.id}</code> ${esc(s.hero)} — ${esc(s.name)}`;
}

function cardText(s, count) {
  const r = RARITIES[s.rarity];
  const lines = [`${r.emoji} <b>${r.title.toUpperCase()}</b>`, `<b>${esc(s.hero)}</b> — «${esc(s.name)}»`];
  if (s.name_en && s.name_en !== s.name) lines.push(`<i>${esc(s.hero_en || "")} — ${esc(s.name_en)}</i>`);
  if (s.series) lines.push(`Серия: ${esc(s.series)}`);
  lines.push(`Карточка <code>#${s.id}</code> · ценность ${r.value} BP`);
  if (count !== undefined) lines.push(`У тебя: ×${count}`);
  return lines.join("\n");
}

function fmtWait(sec) {
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h} ч ${m} мин` : `${Math.max(m, 1)} мин`;
}

function parseId(s) {
  if (!s) return null;
  s = String(s).trim().replace(/^#/, "");
  return /^\d+$/.test(s) ? Number(s) : null;
}

const kb = (rows) => ({ inline_keyboard: rows });
const btn = (text, data) => ({ text, callback_data: data });

// ---------- Telegram API ----------

async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.ok) console.log(`Telegram ${method}: ${json.description}`);
  return json;
}

async function send(env, chatId, text, { markup, skin, replyTo } = {}) {
  const base = { chat_id: chatId, parse_mode: "HTML", reply_markup: markup };
  if (replyTo) base.reply_parameters = { message_id: replyTo, allow_sending_without_reply: true };
  if (skin && skin.image) {
    // Картинку, которую Telegram уже скачивал, отправляем по file_id — быстрее и надёжнее
    const cached = await first(env, "SELECT file_id FROM card_files WHERE url=?", skin.image);
    for (const photo of cached ? [cached.file_id, skin.image] : [skin.image]) {
      const r = await tg(env, "sendPhoto", { ...base, photo, caption: text });
      if (r.ok) {
        const sizes = r.result.photo || [];
        if (photo === skin.image && sizes.length) {
          await run(env, "INSERT OR REPLACE INTO card_files(url, file_id) VALUES(?, ?)", skin.image, sizes[sizes.length - 1].file_id);
        }
        return r;
      }
    }
  }
  return tg(env, "sendMessage", { ...base, text, link_preview_options: { is_disabled: true } });
}

async function edit(env, message, text, markup) {
  const base = { chat_id: message.chat.id, message_id: message.message_id, parse_mode: "HTML", reply_markup: markup };
  return message.photo
    ? tg(env, "editMessageCaption", { ...base, caption: text })
    : tg(env, "editMessageText", { ...base, text, link_preview_options: { is_disabled: true } });
}

// ---------- база D1 ----------

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (user_id INTEGER PRIMARY KEY, name TEXT, bp INTEGER NOT NULL DEFAULT 0, last_drop REAL NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS inventory (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL, skin_id INTEGER NOT NULL, obtained_at REAL NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS inv_owner ON inventory(owner_id, skin_id)`,
  `CREATE TABLE IF NOT EXISTS chat_users (chat_id INTEGER, user_id INTEGER, PRIMARY KEY (chat_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS chats (chat_id INTEGER PRIMARY KEY, drops_enabled INTEGER NOT NULL DEFAULT 0, next_drop REAL NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS chat_drops (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, skin_id INTEGER NOT NULL, claimed_by INTEGER)`,
  `CREATE TABLE IF NOT EXISTS card_files (url TEXT PRIMARY KEY, file_id TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS trades (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, offer_skin INTEGER NOT NULL, want_skin INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at REAL NOT NULL)`,
];

let schemaReady = false;
async function init(env) {
  if (schemaReady) return;
  await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
  schemaReady = true;
}

const stmt = (env, sql, args) => env.DB.prepare(sql).bind(...args);
const first = (env, sql, ...a) => stmt(env, sql, a).first();
const all = async (env, sql, ...a) => (await stmt(env, sql, a).all()).results;
const run = async (env, sql, ...a) => (await stmt(env, sql, a).run()).meta;

async function touchUser(env, user, chatId) {
  const ops = [stmt(env,
    "INSERT INTO users(user_id, name) VALUES(?, ?) ON CONFLICT(user_id) DO UPDATE SET name=excluded.name",
    [user.id, uname(user)])];
  if (chatId !== undefined && chatId < 0) {
    ops.push(stmt(env, "INSERT OR IGNORE INTO chat_users VALUES(?, ?)", [chatId, user.id]));
  }
  await env.DB.batch(ops);
}

const countCard = async (env, uid, sid) =>
  (await first(env, "SELECT COUNT(*) AS c FROM inventory WHERE owner_id=? AND skin_id=?", uid, sid)).c;

const addCard = (env, uid, sid) =>
  run(env, "INSERT INTO inventory(owner_id, skin_id, obtained_at) VALUES(?,?,?)", uid, sid, now());

const collection = (env, uid) =>
  all(env, "SELECT skin_id, COUNT(*) AS c FROM inventory WHERE owner_id=? GROUP BY skin_id", uid);

async function userName(env, uid) {
  const u = await first(env, "SELECT name FROM users WHERE user_id=?", uid);
  return u ? u.name : String(uid);
}

// ---------- команды ----------

function helpText(env) {
  const h = Math.round(cfg(env, "DROP_COOLDOWN") / 3600);
  return `<b>Карточки скинов MLBB</b> — собирай, дари и меняйся.
В каталоге ${SKINS.length} карточек.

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

async function tradeText(env, t, footer = "") {
  const a = await userName(env, t.from_id), b = await userName(env, t.to_id);
  const sa = SKIN.get(t.offer_skin), sb = SKIN.get(t.want_skin);
  return `🔄 <b>Предложение обмена</b>\n${mention(t.from_id, a)} отдаёт:\n${sa ? short(sa) : "#" + t.offer_skin}\n\n` +
    `${mention(t.to_id, b)} отдаёт:\n${sb ? short(sb) : "#" + t.want_skin}` + (footer ? `\n\n${footer}` : "");
}

const isGroup = (chat) => chat.type === "group" || chat.type === "supergroup";

function nextDropTime(env) {
  const j = cfg(env, "CHAT_DROP_JITTER");
  return now() + cfg(env, "CHAT_DROP_INTERVAL") + Math.floor(Math.random() * (2 * j + 1)) - j;
}

const COMMANDS = {
  async start(env, m) { await send(env, m.chat.id, helpText(env)); },
  async help(env, m) { await send(env, m.chat.id, helpText(env)); },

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
    const uid = m.from.id, t = now(), cd = isAdmin(env, uid) ? 0 : cfg(env, "DROP_COOLDOWN");
    // атомарно: обновится только если кулдаун прошёл
    const meta = await run(env, "UPDATE users SET last_drop=? WHERE user_id=? AND last_drop<=?", t, uid, t - cd);
    if (!meta.changes) {
      const u = await first(env, "SELECT last_drop FROM users WHERE user_id=?", uid);
      await send(env, m.chat.id, `⏳ Следующая карточка через ${fmtWait(u.last_drop + cd - t)}.`, { replyTo: m.message_id });
      return;
    }
    const s = roll();
    await addCard(env, uid, s.id);
    const head = `🎴 ${mention(uid, uname(m.from))} получает карточку!\n\n`;
    await send(env, m.chat.id, head + cardText(s, await countCard(env, uid, s.id)), { skin: s });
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
    const s = SKIN.get(sid);
    await touchUser(env, target, m.chat.id);
    const meta = s && await run(env,
      "UPDATE inventory SET owner_id=?, obtained_at=? WHERE id=(SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1)",
      target.id, now(), m.from.id, sid);
    if (!meta || !meta.changes) return send(env, m.chat.id, "У тебя нет такой карточки.", { replyTo: m.message_id });
    await send(env, m.chat.id, `🎁 ${mention(m.from.id, uname(m.from))} дарит ${mention(target.id, uname(target))} карточку\n${short(s)}`);
  },

  async trade(env, m, args) {
    const target = replyTarget(m);
    if (!target || args.length !== 2) {
      return send(env, m.chat.id, "Ответь на сообщение игрока: /trade <твоя #> <его #>\nНапример: /trade 123 456", { replyTo: m.message_id });
    }
    const mine = SKIN.get(parseId(args[0])), theirs = SKIN.get(parseId(args[1]));
    if (!mine || !theirs) return send(env, m.chat.id, "Неверные номера карточек.", { replyTo: m.message_id });
    if (await countCard(env, m.from.id, mine.id) < 1) return send(env, m.chat.id, "У тебя нет карточки " + short(mine), { replyTo: m.message_id });
    await touchUser(env, target, m.chat.id);
    if (await countCard(env, target.id, theirs.id) < 1) return send(env, m.chat.id, "У этого игрока нет карточки " + short(theirs), { replyTo: m.message_id });
    const meta = await run(env,
      "INSERT INTO trades(from_id, to_id, offer_skin, want_skin, created_at) VALUES(?,?,?,?,?)",
      m.from.id, target.id, mine.id, theirs.id, now());
    const t = { id: meta.last_row_id, from_id: m.from.id, to_id: target.id, offer_skin: mine.id, want_skin: theirs.id };
    await send(env, m.chat.id, await tradeText(env, t), {
      markup: kb([[btn("✅ Принять", `tr:a:${t.id}`), btn("❌ Отклонить", `tr:d:${t.id}`)]]),
    });
  },

  async sell(env, m, args) {
    const s = SKIN.get(parseId(args[0]));
    if (!s) return send(env, m.chat.id, "Пример: /sell 123", { replyTo: m.message_id });
    const uid = m.from.id, have = await countCard(env, uid, s.id);
    if (have < 1) return send(env, m.chat.id, "У тебя нет такой карточки.", { replyTo: m.message_id });
    if (have === 1 && args[1] !== "!") {
      return send(env, m.chat.id, `Это твой единственный экземпляр. Если точно продать — /sell ${s.id} !`, { replyTo: m.message_id });
    }
    const price = Math.floor(RARITIES[s.rarity].value / 2);
    const del = await run(env, "DELETE FROM inventory WHERE id=(SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1)", uid, s.id);
    if (!del.changes) return;
    await run(env, "UPDATE users SET bp=bp+? WHERE user_id=?", price, uid);
    const u = await first(env, "SELECT bp FROM users WHERE user_id=?", uid);
    await send(env, m.chat.id, `💰 Продано: ${short(s)}\n+${price} BP (баланс ${u.bp} BP)`, { replyTo: m.message_id });
  },

  async pack(env, m) {
    const uid = m.from.id, price = cfg(env, "PACK_PRICE");
    const meta = await run(env, "UPDATE users SET bp=bp-? WHERE user_id=? AND bp>=?", price, uid, price);
    if (!meta.changes) {
      const u = await first(env, "SELECT bp FROM users WHERE user_id=?", uid);
      return send(env, m.chat.id, `Пак стоит ${price} BP, у тебя ${u ? u.bp : 0} BP. Продавай дубликаты через /sell.`, { replyTo: m.message_id });
    }
    const got = Array.from({ length: cfg(env, "PACK_SIZE") }, () => roll(2));
    await env.DB.batch(got.map((s) => stmt(env, "INSERT INTO inventory(owner_id, skin_id, obtained_at) VALUES(?,?,?)", [uid, s.id, now()])));
    const best = got.reduce((a, b) => (ORDER.indexOf(b.rarity) < ORDER.indexOf(a.rarity) ? b : a));
    await send(env, m.chat.id, "📦 <b>Пак открыт!</b>\n" + got.map(short).join("\n"), { skin: best });
  },

  async profile(env, m) {
    const target = replyTarget(m) || m.from;
    const u = await first(env, "SELECT bp FROM users WHERE user_id=?", target.id);
    const coll = await collection(env, target.id);
    const byR = Object.fromEntries(ORDER.map((r) => [r, 0]));
    let value = 0;
    for (const row of coll) {
      const s = SKIN.get(row.skin_id);
      if (!s) continue;
      byR[s.rarity] += 1;
      value += RARITIES[s.rarity].value * row.c;
    }
    const lines = [
      `👤 ${mention(target.id, uname(target))}`,
      `Уникальных: ${coll.length}/${SKINS.length} (${(coll.length / SKINS.length * 100).toFixed(1)}%)`,
      `Ценность коллекции: ${value} BP`,
      `Баланс: ${u ? u.bp : 0} BP`, "",
    ];
    for (const r of ORDER) if (BY_RARITY[r].length) lines.push(`${RARITIES[r].emoji} ${RARITIES[r].title}: ${byR[r]}/${BY_RARITY[r].length}`);
    await send(env, m.chat.id, lines.join("\n"));
  },

  async top(env, m) {
    const group = isGroup(m.chat);
    const rows = group
      ? await all(env, "SELECT u.user_id, u.name, i.skin_id, COUNT(*) AS c FROM chat_users cu JOIN users u ON u.user_id=cu.user_id JOIN inventory i ON i.owner_id=u.user_id WHERE cu.chat_id=? GROUP BY u.user_id, i.skin_id", m.chat.id)
      : await all(env, "SELECT u.user_id, u.name, i.skin_id, COUNT(*) AS c FROM users u JOIN inventory i ON i.owner_id=u.user_id GROUP BY u.user_id, i.skin_id");
    const score = new Map();
    for (const r of rows) {
      const s = SKIN.get(r.skin_id);
      if (!s) continue;
      const e = score.get(r.user_id) || { name: r.name, val: 0, uniq: 0 };
      e.val += RARITIES[s.rarity].value * r.c;
      e.uniq += 1;
      score.set(r.user_id, e);
    }
    const list = [...score.values()].sort((a, b) => b.val - a.val).slice(0, 10);
    if (!list.length) return send(env, m.chat.id, "Пока никто ничего не собрал. /drop!");
    const medals = ["🥇", "🥈", "🥉"];
    const lines = [`<b>Топ коллекционеров${group ? " чата" : ""}</b>`];
    list.forEach((e, i) => lines.push(`${medals[i] || `${i + 1}.`} ${esc(e.name)} — ${e.val} BP · ${e.uniq} уник.`));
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
    const t = await first(env, "SELECT * FROM trades WHERE id=?", Number(id));
    if (!t || t.status !== "pending") return answer("Обмен уже закрыт.", true);
    const uid = cb.from.id;
    if (action === "d") {
      if (uid !== t.from_id && uid !== t.to_id) return answer("Это не твой обмен.", true);
      const meta = await run(env, "UPDATE trades SET status='declined' WHERE id=? AND status='pending'", t.id);
      if (!meta.changes) return answer("Обмен уже закрыт.", true);
      await edit(env, msg, await tradeText(env, t, `❌ Обмен ${uid === t.from_id ? "отменён" : "отклонён"}.`));
      return answer();
    }
    if (uid !== t.to_id) return answer("Принять может только тот, кому предложили.", true);
    // блокируем обмен от двойного нажатия
    const lock = await run(env, "UPDATE trades SET status='processing' WHERE id=? AND status='pending'", t.id);
    if (!lock.changes) return answer("Обмен уже закрыт.", true);
    const a = await first(env, "SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1", t.from_id, t.offer_skin);
    const b = await first(env, "SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1", t.to_id, t.want_skin);
    let ok = false;
    if (a && b) {
      // одна инструкция = атомарно: меняет владельцев, только если обе карточки на месте
      const swap = await run(env,
        `UPDATE inventory SET owner_id = CASE id WHEN ?1 THEN ?4 ELSE ?3 END, obtained_at = ?5
         WHERE id IN (?1, ?2)
           AND (SELECT COUNT(*) FROM inventory WHERE (id=?1 AND owner_id=?3) OR (id=?2 AND owner_id=?4)) = 2`,
        a.id, b.id, t.from_id, t.to_id, now());
      ok = swap.changes === 2;
    }
    await run(env, "UPDATE trades SET status=? WHERE id=?", ok ? "done" : "failed", t.id);
    const footer = ok ? "✅ Обмен состоялся!" : "⚠️ У кого-то из участников уже нет нужной карточки.";
    await edit(env, msg, await tradeText(env, t, footer));
    return answer(ok ? "Готово!" : "Обмен не удался.", !ok);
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

async function handleUpdate(env, update) {
  if (update.callback_query) return onCallback(env, update.callback_query);
  const m = update.message;
  if (!m || !m.from || m.from.is_bot) return;
  await touchUser(env, m.from, m.chat.id);
  const text = m.text || "";
  if (!text.startsWith("/")) return;
  const [head, ...args] = text.trim().split(/\s+/);
  const [cmd, botName] = head.slice(1).split("@");
  // в группах команда может быть адресована другому боту: /drop@OtherBot
  if (botName && env.BOT_USERNAME && botName.toLowerCase() !== env.BOT_USERNAME.toLowerCase()) return;
  const fn = Object.hasOwn(COMMANDS, cmd.toLowerCase()) && COMMANDS[cmd.toLowerCase()];
  if (fn) await fn(env, m, args);
}

// ---------- случайные карточки в чатах (Cron) ----------

async function chatDrops(env) {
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

// ---------- точка входа ----------

const BOT_COMMANDS = [
  ["drop", "Получить карточку"], ["cards", "Моя коллекция"], ["find", "Поиск карточки"],
  ["trade", "Обмен (ответом на сообщение)"], ["give", "Подарить (ответом на сообщение)"],
  ["pack", "Купить пак"], ["profile", "Профиль"], ["top", "Рейтинг"], ["help", "Помощь"],
].map(([command, description]) => ({ command, description }));

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET) {
      return new Response("Задай секреты BOT_TOKEN и WEBHOOK_SECRET в настройках Worker'а", { status: 500 });
    }

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      try {
        await init(env);
        await handleUpdate(env, await request.json());
      } catch (e) {
        console.error(e); // отвечаем 200, иначе Telegram будет слать то же обновление снова
      }
      return new Response("ok");
    }

    // Один раз открыть в браузере: https://<worker>/setup?secret=<WEBHOOK_SECRET>
    if (url.pathname === "/setup") {
      if (url.searchParams.get("secret") !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
      await init(env);
      const hook = await tg(env, "setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: true,
      });
      const cmds = await tg(env, "setMyCommands", { commands: BOT_COMMANDS });
      const me = await tg(env, "getMe", {});
      return Response.json({ webhook: hook, commands: cmds.ok, bot: me.result, skins: SKINS.length });
    }

    return new Response(`MLBB cards bot: ${SKINS.length} карточек в каталоге`);
  },

  async scheduled(event, env, ctx) {
    await init(env);
    await chatDrops(env);
  },
};
