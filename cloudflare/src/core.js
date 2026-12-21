// Общая часть бота и мини-приложения: каталог, редкости, Telegram API, база и игровая логика.
import SKINS from "../../skins.json" with { type: "json" };
export { SKINS };

// ---------- каталог и редкости ----------

// Редкости = тиры скинов в самой игре (Supreme … Common) + базовые скины героев.
export const RARITIES = {
  supreme:     { title: "Высший",         emoji: "🌈", weight: 0.5, value: 5000 },
  grand:       { title: "Великий",        emoji: "🔴", weight: 2.5, value: 2000 },
  exquisite:   { title: "Изысканный",     emoji: "💠", weight: 5,   value: 900 },
  deluxe:      { title: "Роскошный",      emoji: "🟣", weight: 10,  value: 400 },
  exceptional: { title: "Исключительный", emoji: "🔵", weight: 18,  value: 150 },
  common:      { title: "Обычный",        emoji: "🟢", weight: 28,  value: 60 },
  basic:       { title: "Базовый",        emoji: "⚪", weight: 36,  value: 20 },
};
export const ORDER = Object.keys(RARITIES);
export const SKIN = new Map(SKINS.map((s) => [Number(s.id), s]));
export const BY_RARITY = Object.fromEntries(ORDER.map((r) => [r, SKINS.filter((s) => s.rarity === r)]));

export const DEFAULTS = {
  DROP_COOLDOWN: 3 * 3600,
  CHAT_DROP_INTERVAL: 3600,
  CHAT_DROP_JITTER: 1200,
  PACK_PRICE: 600,
  PACK_SIZE: 3,
};
export const PAGE_SIZE = 15;

export function cfg(env, key) {
  const raw = env[key];
  const v = Number(raw);
  return raw !== undefined && raw !== "" && Number.isFinite(v) ? v : DEFAULTS[key];
}

export const now = () => Date.now() / 1000;

// Админы бота (ADMIN_IDS в wrangler.toml): без перезарядки /drop
export const isAdmin = (env, uid) => String(env.ADMIN_IDS || "").split(/[\s,]+/).filter(Boolean).includes(String(uid));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function roll(luck = 1) {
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

export const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const mention = (id, name) => `<a href="tg://user?id=${id}">${esc(name)}</a>`;
export const uname = (u) => [u.first_name, u.last_name].filter(Boolean).join(" ") || (u.username ? "@" + u.username : String(u.id));

export function short(s) {
  return `${RARITIES[s.rarity].emoji} <code>#${s.id}</code> ${esc(s.hero)} — ${esc(s.name)}`;
}

export function cardText(s, count) {
  const r = RARITIES[s.rarity];
  const lines = [`${r.emoji} <b>${r.title.toUpperCase()}</b>`, `<b>${esc(s.hero)}</b> — «${esc(s.name)}»`];
  if (s.name_en && s.name_en !== s.name) lines.push(`<i>${esc(s.hero_en || "")} — ${esc(s.name_en)}</i>`);
  if (s.series) lines.push(`Серия: ${esc(s.series)}`);
  lines.push(`Карточка <code>#${s.id}</code> · ценность ${r.value} BP`);
  if (count !== undefined) lines.push(`У тебя: ×${count}`);
  return lines.join("\n");
}

export function fmtWait(sec) {
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h ? `${h} ч ${m} мин` : `${Math.max(m, 1)} мин`;
}

export function parseId(s) {
  if (!s) return null;
  s = String(s).trim().replace(/^#/, "");
  return /^\d+$/.test(s) ? Number(s) : null;
}

export const kb = (rows) => ({ inline_keyboard: rows });
export const btn = (text, data) => ({ text, callback_data: data });

// ---------- Telegram API ----------

export async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.ok) console.log(`Telegram ${method}: ${json.description}`);
  return json;
}

export async function send(env, chatId, text, { markup, skin, replyTo } = {}) {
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

export async function edit(env, message, text, markup) {
  const base = { chat_id: message.chat.id, message_id: message.message_id, parse_mode: "HTML", reply_markup: markup };
  return message.photo
    ? tg(env, "editMessageCaption", { ...base, caption: text })
    : tg(env, "editMessageText", { ...base, text, link_preview_options: { is_disabled: true } });
}

// ---------- база D1 ----------

export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (user_id INTEGER PRIMARY KEY, name TEXT, bp INTEGER NOT NULL DEFAULT 0, last_drop REAL NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS inventory (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER NOT NULL, skin_id INTEGER NOT NULL, obtained_at REAL NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS inv_owner ON inventory(owner_id, skin_id)`,
  `CREATE TABLE IF NOT EXISTS chat_users (chat_id INTEGER, user_id INTEGER, PRIMARY KEY (chat_id, user_id))`,
  `CREATE TABLE IF NOT EXISTS chats (chat_id INTEGER PRIMARY KEY, drops_enabled INTEGER NOT NULL DEFAULT 0, next_drop REAL NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS chat_drops (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER NOT NULL, skin_id INTEGER NOT NULL, claimed_by INTEGER)`,
  `CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`,
  `CREATE TABLE IF NOT EXISTS card_files (url TEXT PRIMARY KEY, file_id TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS trades (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, offer_skin INTEGER NOT NULL, want_skin INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at REAL NOT NULL)`,
];

// Колонки, добавленные позже: ALTER TABLE падает, если колонка уже есть — это нормально
const MIGRATIONS = [
  "ALTER TABLE trades ADD COLUMN msg_chat INTEGER",
  "ALTER TABLE trades ADD COLUMN msg_id INTEGER",
  "ALTER TABLE users ADD COLUMN username TEXT",
];

let schemaReady = false;
export async function init(env) {
  if (schemaReady) return;
  await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
  for (const sql of MIGRATIONS) {
    try { await env.DB.prepare(sql).run(); } catch { /* уже есть */ }
  }
  schemaReady = true;
}

export const stmt = (env, sql, args) => env.DB.prepare(sql).bind(...args);
export const first = (env, sql, ...a) => stmt(env, sql, a).first();
export const all = async (env, sql, ...a) => (await stmt(env, sql, a).all()).results;
export const run = async (env, sql, ...a) => (await stmt(env, sql, a).run()).meta;

export async function touchUser(env, user, chatId) {
  const ops = [stmt(env,
    "INSERT INTO users(user_id, name, username) VALUES(?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET name=excluded.name, username=excluded.username",
    [user.id, uname(user), user.username || null])];
  if (chatId !== undefined && chatId < 0) {
    ops.push(stmt(env, "INSERT OR IGNORE INTO chat_users VALUES(?, ?)", [chatId, user.id]));
  }
  await env.DB.batch(ops);
}

export const countCard = async (env, uid, sid) =>
  (await first(env, "SELECT COUNT(*) AS c FROM inventory WHERE owner_id=? AND skin_id=?", uid, sid)).c;

export const addCard = (env, uid, sid) =>
  run(env, "INSERT INTO inventory(owner_id, skin_id, obtained_at) VALUES(?,?,?)", uid, sid, now());

export const collection = (env, uid) =>
  all(env, "SELECT skin_id, COUNT(*) AS c FROM inventory WHERE owner_id=? GROUP BY skin_id", uid);

export async function userName(env, uid) {
  const u = await first(env, "SELECT name FROM users WHERE user_id=?", uid);
  return u ? u.name : String(uid);
}


// ---------- игровая логика (общая для бота и приложения) ----------

export const rarityRank = (s) => ORDER.indexOf(s.rarity);
export const bestOf = (skins) => skins.reduce((a, b) => (rarityRank(b) < rarityRank(a) ? b : a));
export const sellPrice = (s) => Math.floor(RARITIES[s.rarity].value / 2);

/** Бесплатная карточка с перезарядкой. */
export async function drawCard(env, uid) {
  const t = now(), cd = isAdmin(env, uid) ? 0 : cfg(env, "DROP_COOLDOWN");
  // атомарно: обновится только если перезарядка прошла
  const meta = await run(env, "UPDATE users SET last_drop=? WHERE user_id=? AND last_drop<=?", t, uid, t - cd);
  if (!meta.changes) {
    const u = await first(env, "SELECT last_drop FROM users WHERE user_id=?", uid);
    return { ok: false, wait: u ? u.last_drop + cd - t : cd };
  }
  const skin = roll();
  await addCard(env, uid, skin.id);
  return { ok: true, skin, count: await countCard(env, uid, skin.id) };
}

export async function nextDropIn(env, uid) {
  if (isAdmin(env, uid)) return 0;
  const u = await first(env, "SELECT last_drop FROM users WHERE user_id=?", uid);
  return Math.max(0, (u ? u.last_drop : 0) + cfg(env, "DROP_COOLDOWN") - now());
}

/** Пак за BP: несколько карт с повышенным шансом редких. */
export async function buyPack(env, uid) {
  const price = cfg(env, "PACK_PRICE");
  const meta = await run(env, "UPDATE users SET bp=bp-? WHERE user_id=? AND bp>=?", price, uid, price);
  if (!meta.changes) {
    const u = await first(env, "SELECT bp FROM users WHERE user_id=?", uid);
    return { ok: false, price, bp: u ? u.bp : 0 };
  }
  const skins = Array.from({ length: cfg(env, "PACK_SIZE") }, () => roll(2));
  await env.DB.batch(skins.map((s) => stmt(env, "INSERT INTO inventory(owner_id, skin_id, obtained_at) VALUES(?,?,?)", [uid, s.id, now()])));
  const u = await first(env, "SELECT bp FROM users WHERE user_id=?", uid);
  return { ok: true, skins, price, bp: u.bp };
}

/** Продать одну карточку. Последний экземпляр — только с force. */
export async function sellCard(env, uid, sid, force = false) {
  const s = SKIN.get(sid);
  if (!s) return { ok: false, reason: "unknown" };
  const have = await countCard(env, uid, sid);
  if (have < 1) return { ok: false, reason: "none" };
  if (have === 1 && !force) return { ok: false, reason: "last" };
  const del = await run(env, "DELETE FROM inventory WHERE id=(SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1)", uid, sid);
  if (!del.changes) return { ok: false, reason: "none" };
  const price = sellPrice(s);
  await run(env, "UPDATE users SET bp=bp+? WHERE user_id=?", price, uid);
  const u = await first(env, "SELECT bp FROM users WHERE user_id=?", uid);
  return { ok: true, skin: s, price, bp: u.bp, left: have - 1 };
}

/** Подарить одну карточку. */
export async function giveCard(env, fromId, toId, sid) {
  if (!SKIN.get(sid) || fromId === toId) return false;
  const meta = await run(env,
    "UPDATE inventory SET owner_id=?, obtained_at=? WHERE id=(SELECT id FROM inventory WHERE owner_id=? AND skin_id=? LIMIT 1)",
    toId, now(), fromId, sid);
  return meta.changes === 1;
}

/** Предложить обмен «моя карточка на твою». */
export async function createTrade(env, fromId, toId, mine, theirs) {
  const a = SKIN.get(mine), b = SKIN.get(theirs);
  if (!a || !b) return { ok: false, error: "Неверные номера карточек." };
  if (fromId === toId) return { ok: false, error: "Нельзя меняться с самим собой." };
  if (await countCard(env, fromId, mine) < 1) return { ok: false, error: "У тебя нет карточки " + short(a) };
  if (await countCard(env, toId, theirs) < 1) return { ok: false, error: "У этого игрока нет карточки " + short(b) };
  const meta = await run(env,
    "INSERT INTO trades(from_id, to_id, offer_skin, want_skin, created_at) VALUES(?,?,?,?,?)",
    fromId, toId, mine, theirs, now());
  return { ok: true, trade: { id: meta.last_row_id, from_id: fromId, to_id: toId, offer_skin: mine, want_skin: theirs, status: "pending" } };
}

/** Отклонить (получатель) или отменить (автор) обмен. */
export async function declineTrade(env, uid, t) {
  if (uid !== t.from_id && uid !== t.to_id) return { ok: false, error: "Это не твой обмен." };
  const status = uid === t.from_id ? "cancelled" : "declined";
  const meta = await run(env, "UPDATE trades SET status=? WHERE id=? AND status='pending'", status, t.id);
  if (!meta.changes) return { ok: false, error: "Обмен уже закрыт." };
  await refreshTradeMessage(env, t, `❌ Обмен ${status === "cancelled" ? "отменён" : "отклонён"}.`);
  return { ok: true, status };
}

/** Принять обмен (только получатель). Атомарно меняет владельцев. */
export async function acceptTrade(env, uid, t) {
  if (uid !== t.to_id) return { ok: false, error: "Принять может только тот, кому предложили." };
  const lock = await run(env, "UPDATE trades SET status='processing' WHERE id=? AND status='pending'", t.id);
  if (!lock.changes) return { ok: false, error: "Обмен уже закрыт." };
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
  await refreshTradeMessage(env, t, ok ? "✅ Обмен состоялся!" : "⚠️ У кого-то из участников уже нет нужной карточки.");
  return ok ? { ok: true } : { ok: false, error: "У кого-то из участников уже нет нужной карточки." };
}

export const getTrade = (env, id) => first(env, "SELECT * FROM trades WHERE id=?", Number(id));

export async function tradeText(env, t, footer = "") {
  const a = await userName(env, t.from_id), b = await userName(env, t.to_id);
  const sa = SKIN.get(t.offer_skin), sb = SKIN.get(t.want_skin);
  return `🔄 <b>Предложение обмена</b>\n${mention(t.from_id, a)} отдаёт:\n${sa ? short(sa) : "#" + t.offer_skin}\n\n` +
    `${mention(t.to_id, b)} отдаёт:\n${sb ? short(sb) : "#" + t.want_skin}` + (footer ? `\n\n${footer}` : "");
}

export const tradeButtons = (id) => kb([[btn("✅ Принять", `tr:a:${id}`), btn("❌ Отклонить", `tr:d:${id}`)]]);

/** Отправить предложение обмена в чат и запомнить сообщение, чтобы потом его обновлять. */
export async function postTrade(env, chatId, t) {
  const r = await send(env, chatId, await tradeText(env, t), { markup: tradeButtons(t.id) });
  if (r.ok) await run(env, "UPDATE trades SET msg_chat=?, msg_id=? WHERE id=?", chatId, r.result.message_id, t.id);
  return r;
}

export async function refreshTradeMessage(env, t, footer) {
  const row = await first(env, "SELECT msg_chat, msg_id FROM trades WHERE id=?", t.id);
  if (!row || !row.msg_chat) return;
  await edit(env, { chat: { id: row.msg_chat }, message_id: row.msg_id }, await tradeText(env, t, footer));
}

export async function profileStats(env, uid) {
  const u = await first(env, "SELECT name, bp FROM users WHERE user_id=?", uid);
  const coll = await collection(env, uid);
  const byRarity = Object.fromEntries(ORDER.map((r) => [r, { have: 0, total: BY_RARITY[r].length }]));
  let value = 0, cards = 0;
  for (const row of coll) {
    const s = SKIN.get(row.skin_id);
    if (!s) continue;
    byRarity[s.rarity].have += 1;
    value += RARITIES[s.rarity].value * row.c;
    cards += row.c;
  }
  return { name: u ? u.name : String(uid), bp: u ? u.bp : 0, unique: coll.length, total: SKINS.length, cards, value, byRarity };
}

export async function topList(env, chatId = null, limit = 10) {
  const rows = chatId
    ? await all(env, "SELECT u.user_id, u.name, i.skin_id, COUNT(*) AS c FROM chat_users cu JOIN users u ON u.user_id=cu.user_id JOIN inventory i ON i.owner_id=u.user_id WHERE cu.chat_id=? GROUP BY u.user_id, i.skin_id", chatId)
    : await all(env, "SELECT u.user_id, u.name, i.skin_id, COUNT(*) AS c FROM users u JOIN inventory i ON i.owner_id=u.user_id GROUP BY u.user_id, i.skin_id");
  const score = new Map();
  for (const r of rows) {
    const s = SKIN.get(r.skin_id);
    if (!s) continue;
    const e = score.get(r.user_id) || { id: r.user_id, name: r.name, value: 0, unique: 0 };
    e.value += RARITIES[s.rarity].value * r.c;
    e.unique += 1;
    score.set(r.user_id, e);
  }
  return [...score.values()].sort((a, b) => b.value - a.value).slice(0, limit);
}
