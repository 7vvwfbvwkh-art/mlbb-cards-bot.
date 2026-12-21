// Бот карточек скинов MLBB для Telegram на Cloudflare Workers + D1.
// /webhook — обновления от Telegram, /api/* — мини-приложение, /img/* — картинки карточек,
// остальное — файлы приложения из папки public. Cron раздаёт случайные карточки в чатах.
import { SKINS, init, tg, first, run } from "./core.js";
import { handleUpdate, chatDrops, appState, BOT_COMMANDS } from "./bot.js";
import { handleApi, handleImage } from "./api.js";

const APP_TEXT = "🎴 Коллекция";
const AVATAR_VERSION = "1"; // увеличь, если поменял public/avatar.jpg — бот поставит новую аватарку

// Тексты профиля бота. Поменял текст — увеличь TEXTS_VERSION, и бот обновит их сам.
const TEXTS_VERSION = "1";
const DESCRIPTION = `Собирай скины Mobile Legends в виде коллекционных карт.

🎴 1134 карты — от базовых до Высших
⏳ Бесплатная карта каждые 3 часа и паки за BP
🔄 Обмены и подарки с друзьями
✨ Добавь бота в групповой чат — там будут выпадать карты: кто первый нажал, тот забрал
🏆 Рейтинг коллекционеров

Нажми «Старт», а потом «🎴 Коллекция».

Фанатский проект, не связан с Moonton.`;
const SHORT_DESCRIPTION = "Коллекционные карты скинов MLBB: собирай, меняйся, дари. Добавь в чат — карты будут выпадать прямо там.";

async function ensureTexts(env) {
  const row = await first(env, "SELECT v FROM meta WHERE k='texts'");
  if (row && row.v === TEXTS_VERSION) return;
  const a = await tg(env, "setMyDescription", { description: DESCRIPTION });
  const b = await tg(env, "setMyShortDescription", { short_description: SHORT_DESCRIPTION });
  if (a.ok && b.ok) await run(env, "INSERT OR REPLACE INTO meta(k, v) VALUES('texts', ?)", TEXTS_VERSION);
}

/** Ставит боту аватарку из public/avatar.jpg (один раз на версию). */
async function ensureAvatar(env, origin) {
  const row = await first(env, "SELECT v FROM meta WHERE k='avatar'");
  if ((row && row.v === AVATAR_VERSION) || !env.ASSETS) return;
  const img = await env.ASSETS.fetch(new Request(origin + "/avatar.jpg"));
  if (!img.ok) return;
  const form = new FormData();
  form.append("photo", JSON.stringify({ type: "static", photo: "attach://avatar" }));
  form.append("avatar", new Blob([await img.arrayBuffer()], { type: "image/jpeg" }), "avatar.jpg");
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/setMyProfilePhoto`, { method: "POST", body: form });
  const j = await res.json();
  if (!j.ok) console.log("setMyProfilePhoto:", j.description);
  // запоминаем и при ошибке, чтобы не повторять загрузку на каждое сообщение
  await run(env, "INSERT OR REPLACE INTO meta(k, v) VALUES('avatar', ?)", AVATAR_VERSION);
}

/** Запоминаем адрес Worker'а и один раз ставим кнопку приложения в меню бота. */
async function ensureApp(env, origin) {
  appState.origin = origin;
  if (!appState.username) {
    const me = await tg(env, "getMe", {});
    if (me.ok) appState.username = me.result.username;
  }
  const url = origin + "/";
  const row = await first(env, "SELECT v FROM meta WHERE k='menu_url'");
  if (!row || row.v !== url) {
    const r = await tg(env, "setChatMenuButton", { menu_button: { type: "web_app", text: APP_TEXT, web_app: { url } } });
    await tg(env, "setMyCommands", { commands: BOT_COMMANDS });
    if (r.ok) await run(env, "INSERT OR REPLACE INTO meta(k, v) VALUES('menu_url', ?)", url);
  }
  await ensureAvatar(env, origin);
  await ensureTexts(env);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!env.BOT_TOKEN || !env.WEBHOOK_SECRET) {
      return new Response("Задай секреты BOT_TOKEN и WEBHOOK_SECRET в настройках Worker'а", { status: 500 });
    }

    if (url.pathname.startsWith("/api/")) {
      try {
        await init(env);
        return await handleApi(request, env);
      } catch (e) {
        console.error(e);
        return Response.json({ ok: false, error: "Ошибка сервера" }, { status: 500 });
      }
    }

    if (url.pathname.startsWith("/img/")) return handleImage(request, env, ctx);

    if (url.pathname === "/webhook" && request.method === "POST") {
      if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      try {
        await init(env);
        await ensureApp(env, url.origin);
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
      await run(env, "DELETE FROM meta WHERE k='menu_url'");
      await ensureApp(env, url.origin);
      return Response.json({ webhook: hook, bot: appState.username, app: url.origin + "/", skins: SKINS.length });
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response(`MLBB cards bot: ${SKINS.length} карточек в каталоге`);
  },

  async scheduled(event, env, ctx) {
    await init(env);
    await chatDrops(env);
  },
};
