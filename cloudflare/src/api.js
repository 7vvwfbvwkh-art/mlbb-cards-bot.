// API мини-приложения (/api/*) и прокси картинок карточек (/img/*).
import {
  SKINS, SKIN, RARITIES, ORDER, BY_RARITY, cfg, isAdmin, uname, short, mention, esc,
  send, first, all, run, touchUser, collection, countCard,
  drawCard, nextDropIn, buyPack, sellCard, giveCard, createTrade, declineTrade, acceptTrade, getTrade, postTrade,
  profileStats, topList,
} from "./core.js";

const enc = new TextEncoder();
const CARD_V = (String(SKINS[0]?.image || "").match(/[?&]v=(\d+)/) || [])[1] || "1";
const CARDS_BASE = String(SKINS[0]?.image || "").replace(/\/[^/]*$/, ""); // .../cards

// ---------- проверка initData от Telegram ----------

async function hmac(key, data) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, typeof data === "string" ? enc.encode(data) : data));
}
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function verifyInitData(initData, botToken, maxAgeSec = 7 * 86400) {
  if (!initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash) return null;
  const secret = await hmac(enc.encode("WebAppData"), botToken);
  const entries = [...params].filter(([k]) => k !== "hash").sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  // с поля signature (Bot API 8.0) разные клиенты считают подпись по-разному — проверяем оба варианта
  for (const list of [entries, entries.filter(([k]) => k !== "signature")]) {
    const check = list.map(([k, v]) => `${k}=${v}`).join("\n");
    if (hex(await hmac(secret, check)) === hash) {
      const authDate = Number(params.get("auth_date") || 0);
      if (Date.now() / 1000 - authDate > maxAgeSec) return null;
      try { return JSON.parse(params.get("user")); } catch { return null; }
    }
  }
  return null;
}

// ---------- помощники ----------

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", ...headers } });
const fail = (error, status = 400) => json({ ok: false, error }, status);

async function body(req) {
  try { return await req.json(); } catch { return {}; }
}

const slim = (s) => ({ id: s.id, h: s.hero, n: s.name, r: s.rarity, s: s.series || "", he: s.hero_en || "", ne: s.name_en || "" });

async function itemsOf(env, uid) {
  return (await collection(env, uid)).filter((r) => SKIN.has(r.skin_id)).map((r) => [r.skin_id, r.c]);
}

async function tradeView(env, t) {
  const names = await all(env, "SELECT user_id, name FROM users WHERE user_id IN (?, ?)", t.from_id, t.to_id);
  const name = (id) => (names.find((n) => n.user_id === id) || {}).name || String(id);
  return { id: t.id, from: { id: t.from_id, name: name(t.from_id) }, to: { id: t.to_id, name: name(t.to_id) },
    give: t.offer_skin, want: t.want_skin, status: t.status, at: t.created_at };
}

// ---------- маршруты ----------

const ROUTES = {
  "GET /api/catalog": async (env) => json({
    v: CARD_V,
    rarities: ORDER.map((r) => ({ id: r, ...RARITIES[r], count: BY_RARITY[r].length })),
    skins: SKINS.map(slim),
  }, 200, { "cache-control": "public, max-age=3600" }),

  "GET /api/me": async (env, user) => {
    const p = await profileStats(env, user.id);
    const pending = await first(env, "SELECT COUNT(*) AS c FROM trades WHERE to_id=? AND status='pending'", user.id);
    return json({
      ok: true, id: user.id, admin: isAdmin(env, user.id), ...p,
      nextDropIn: Math.ceil(await nextDropIn(env, user.id)), dropCooldown: cfg(env, "DROP_COOLDOWN"),
      packPrice: cfg(env, "PACK_PRICE"), packSize: cfg(env, "PACK_SIZE"),
      incomingTrades: pending ? pending.c : 0,
      items: await itemsOf(env, user.id),
    });
  },

  "GET /api/collection": async (env, user, req, url) => {
    const uid = Number(url.searchParams.get("user") || user.id);
    const u = await first(env, "SELECT user_id, name FROM users WHERE user_id=?", uid);
    if (!u) return fail("Игрок не найден", 404);
    return json({ ok: true, user: { id: u.user_id, name: u.name }, items: await itemsOf(env, uid) });
  },

  "POST /api/drop": async (env, user) => {
    const r = await drawCard(env, user.id);
    if (!r.ok) return json({ ok: false, wait: Math.ceil(r.wait) });
    return json({ ok: true, cards: [r.skin.id], nextDropIn: Math.ceil(await nextDropIn(env, user.id)) });
  },

  "POST /api/pack": async (env, user) => {
    const r = await buyPack(env, user.id);
    if (!r.ok) return json({ ok: false, error: `Пак стоит ${r.price} BP, у тебя ${r.bp} BP`, bp: r.bp });
    return json({ ok: true, cards: r.skins.map((s) => s.id), bp: r.bp });
  },

  "POST /api/sell": async (env, user, req) => {
    const b = await body(req);
    const r = await sellCard(env, user.id, Number(b.id), !!b.force);
    if (!r.ok) return json({ ok: false, reason: r.reason, error: r.reason === "last" ? "Это последний экземпляр" : "Нет такой карточки" });
    return json({ ok: true, price: r.price, bp: r.bp, left: r.left });
  },

  "GET /api/players": async (env, user, req, url) => {
    const q = (url.searchParams.get("q") || "").trim().replace(/^@/, "");
    const rows = q
      ? await all(env, `SELECT user_id, name, username FROM users WHERE user_id<>? AND (name LIKE ? OR username LIKE ? OR CAST(user_id AS TEXT)=?) LIMIT 30`,
          user.id, `%${q}%`, `%${q}%`, q)
      : await all(env, `SELECT DISTINCT u.user_id, u.name, u.username FROM chat_users a JOIN chat_users b ON a.chat_id=b.chat_id
          JOIN users u ON u.user_id=b.user_id WHERE a.user_id=? AND b.user_id<>? LIMIT 50`, user.id, user.id);
    const ids = rows.map((r) => r.user_id);
    const counts = ids.length
      ? await all(env, `SELECT owner_id, COUNT(DISTINCT skin_id) AS u FROM inventory WHERE owner_id IN (${ids.map(() => "?").join(",")}) GROUP BY owner_id`, ...ids)
      : [];
    return json({ ok: true, players: rows.map((r) => ({ id: r.user_id, name: r.name, username: r.username,
      unique: (counts.find((c) => c.owner_id === r.user_id) || {}).u || 0 })) });
  },

  "POST /api/gift": async (env, user, req) => {
    const b = await body(req);
    const to = await first(env, "SELECT user_id, name FROM users WHERE user_id=?", Number(b.to));
    if (!to) return fail("Игрок не найден", 404);
    if (!await giveCard(env, user.id, to.user_id, Number(b.id))) return fail("Нет такой карточки");
    const s = SKIN.get(Number(b.id));
    await send(env, to.user_id, `🎁 ${mention(user.id, uname(user))} дарит тебе карточку!\n${short(s)}`, { skin: s });
    return json({ ok: true });
  },

  "POST /api/trade": async (env, user, req) => {
    const b = await body(req);
    const to = await first(env, "SELECT user_id FROM users WHERE user_id=?", Number(b.to));
    if (!to) return fail("Игрок не найден", 404);
    const r = await createTrade(env, user.id, to.user_id, Number(b.give), Number(b.want));
    if (!r.ok) return fail(r.error.replace(/<[^>]+>/g, ""));
    await postTrade(env, to.user_id, r.trade); // сообщение с кнопками в личку получателю (если он запускал бота)
    return json({ ok: true, trade: await tradeView(env, r.trade) });
  },

  "GET /api/trades": async (env, user) => {
    const rows = await all(env, `SELECT * FROM trades WHERE (from_id=?1 OR to_id=?1)
      ORDER BY status='pending' DESC, created_at DESC LIMIT 40`, user.id);
    const out = [];
    for (const t of rows) out.push(await tradeView(env, t));
    return json({ ok: true, trades: out });
  },

  "GET /api/top": async (env, user) => {
    const list = await topList(env, null, 100);
    const me = list.findIndex((e) => e.id === user.id);
    return json({ ok: true, top: list.slice(0, 50), myRank: me >= 0 ? me + 1 : null });
  },
};

async function tradeAction(env, user, id, action) {
  const t = await getTrade(env, id);
  if (!t || t.status !== "pending") return fail("Обмен уже закрыт");
  const r = action === "accept" ? await acceptTrade(env, user.id, t) : await declineTrade(env, user.id, t);
  return r.ok ? json({ ok: true }) : fail(r.error);
}

export async function handleApi(request, env) {
  const url = new URL(request.url);
  const key = `${request.method} ${url.pathname}`;
  if (key === "GET /api/catalog") return ROUTES[key](env);

  const auth = request.headers.get("authorization") || "";
  const user = await verifyInitData(auth.replace(/^tma\s+/i, ""), env.BOT_TOKEN);
  if (!user || !user.id) return fail("Открой приложение из Telegram", 401);
  await touchUser(env, user);

  const m = url.pathname.match(/^\/api\/trades\/(\d+)\/(accept|decline)$/);
  if (m && request.method === "POST") return tradeAction(env, user, m[1], m[2]);
  const fn = ROUTES[key];
  return fn ? fn(env, user, request, url) : fail("Not found", 404);
}

// ---------- картинки карточек через кэш Cloudflare ----------

export async function handleImage(request, env, ctx) {
  const m = new URL(request.url).pathname.match(/^\/img\/(c|t)\/(\d+)\.jpg$/);
  if (!m || !SKIN.has(Number(m[2]))) return new Response("not found", { status: 404 });
  const cache = caches.default;
  const cacheKey = new Request(new URL(request.url).origin + `/img/${m[1]}/${m[2]}.jpg?v=${CARD_V}`);
  let res = await cache.match(cacheKey);
  if (res) return res;
  const src = m[1] === "t" ? `${CARDS_BASE}/t/${m[2]}.jpg?v=${CARD_V}` : `${CARDS_BASE}/${m[2]}.jpg?v=${CARD_V}`;
  let up = await fetch(src);
  if (!up.ok && m[1] === "t") up = await fetch(`${CARDS_BASE}/${m[2]}.jpg?v=${CARD_V}`); // миниатюры ещё не готовы
  if (!up.ok) return new Response("not found", { status: 404 });
  res = new Response(up.body, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=604800, immutable" } });
  ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}
