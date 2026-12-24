import { onUpdate } from "./bot.js";
import { migrate } from "./db.js";
import { tg } from "./telegram.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health")) {
      // Report presence only; never expose secret values.
      return Response.json({
        ok: true,
        worker: "Empasel",
        runtime: {
          botTokenConfigured: Boolean(String(env.BOT_TOKEN || "").trim()),
          webhookSecretConfigured: Boolean(String(env.WEBHOOK_SECRET || "").trim()),
          d1Configured: Boolean(env.DB),
        },
      });
    }
    if (request.method === "GET" && url.pathname === "/setup") {
      return setup(request, env, url);
    }
    if (request.method !== "POST" || url.pathname !== "/webhook") {
      return new Response("ok", { status: 200 });
    }
    if (!String(env.WEBHOOK_SECRET || "").trim()) {
      console.log("webhook rejected: WEBHOOK_SECRET is missing from the Production runtime");
      return new Response("WEBHOOK_SECRET secret is missing from the Production runtime", { status: 503 });
    }
    const header = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
    if (header !== String(env.WEBHOOK_SECRET).trim()) {
      return new Response("forbidden: webhook secret mismatch", { status: 403 });
    }
    if (!String(env.BOT_TOKEN || "").trim()) {
      console.log("webhook rejected: BOT_TOKEN is missing from the Production runtime");
      return new Response("BOT_TOKEN secret is missing from the Production runtime", { status: 503 });
    }
    let update;
    try {
      update = await request.json();
    } catch {
      return new Response("bad json", { status: 400 });
    }
    try {
      await migrate(env);
      await onUpdate(env, update);
    } catch (error) {
      console.log("update failed", error?.stack || error);
    }
    return new Response("ok");
  },
};

async function setup(request, env, url) {
  const configuredSecret = String(env.WEBHOOK_SECRET || "").trim();
  const key = String(url.searchParams.get("key") || "").trim();

  if (!configuredSecret) {
    return Response.json({
      ok: false,
      error: "WEBHOOK_SECRET_MISSING",
      message: "WEBHOOK_SECRET is not available in this Worker's Production runtime. Add it under the Worker's runtime Variables and Secrets, then deploy again.",
    }, { status: 503 });
  }
  if (!key || key !== configuredSecret) {
    return Response.json({
      ok: false,
      error: "SETUP_KEY_MISMATCH",
      message: "The key in the setup URL does not exactly match the WEBHOOK_SECRET stored in the Production runtime.",
    }, { status: 401 });
  }
  if (!String(env.BOT_TOKEN || "").trim()) {
    return Response.json({
      ok: false,
      error: "BOT_TOKEN_MISSING",
      message: "BOT_TOKEN is not available in this Worker's Production runtime.",
    }, { status: 503 });
  }

  // Validate the token before changing Telegram's webhook.
  const me = await tg(env, "getMe", {});
  if (!me?.ok) {
    return Response.json({
      ok: false,
      stage: "getMe",
      error: "TELEGRAM_TOKEN_REJECTED",
      telegram: me,
      message: "Telegram rejected BOT_TOKEN. Replace it with the current API token from BotFather.",
    }, { status: 502 });
  }

  const hook = `${url.origin}/webhook`;
  const webhook = await tg(env, "setWebhook", {
    url: hook,
    secret_token: configuredSecret,
    drop_pending_updates: true,
    allowed_updates: ["message", "callback_query", "pre_checkout_query"],
  });
  if (!webhook?.ok) {
    return Response.json({ ok: false, stage: "setWebhook", telegram: webhook }, { status: 502 });
  }

  const commands = await tg(env, "setMyCommands", {
    commands: [
      { command: "start", description: "Home" },
      { command: "search", description: "Start searching" },
      { command: "stop", description: "End a chat or cancel search" },
      { command: "profile", description: "See my profile" },
      { command: "menu", description: "Chat buttons" },
      { command: "help", description: "How Empasel works" },
    ],
  });
  if (!commands?.ok) {
    return Response.json({ ok: false, stage: "setMyCommands", telegram: commands }, { status: 502 });
  }

  return Response.json({
    ok: true,
    bot: me.result?.username || null,
    webhook: hook,
    telegram: webhook,
    commands,
  });
}
