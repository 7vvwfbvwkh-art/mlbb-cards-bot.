// Бот карточек скинов MLBB для Telegram на Cloudflare Workers + D1.
// /webhook — обновления от Telegram, /api/* — мини-приложение, /img/* — картинки карточек,
// остальное — файлы приложения из папки public. Cron раздаёт случайные карточки в чатах.
import { SKINS, init, tg, first, run } from "./core.js";
import { handleUpdate, chatDrops, appState, BOT_COMMANDS } from "./bot.js";
import { handleApi, handleImage } from "./api.js";

const APP_TEXT = "🎴 Коллекция";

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
