# Empasel on Cloudflare Workers

Python long-polling does not run on Cloudflare. This project is the same bot as a Worker: Telegram calls `POST /webhook`, and profiles, matches, rooms, and plans live in D1 (Cloudflare's SQLite).

The bot token is **not** in the code. Cloudflare stores it as a secret.

## What you do

You need a free Cloudflare account and Node.js 20+.

```bash
cd empasel-worker
npm install
npx wrangler login
npx wrangler d1 create empasel
```

Copy the `database_id` from that command into `wrangler.toml` (replace `REPLACE_WITH_D1_ID`).

```bash
npx wrangler d1 execute empasel --remote --file=schema.sql
npx wrangler secret put BOT_TOKEN
npx wrangler secret put WEBHOOK_SECRET
npx wrangler secret put ADMIN_ID
npx wrangler deploy
```

- `BOT_TOKEN`: the normal API token from BotFather (API Token). Not a Serverless CLI token.
- `WEBHOOK_SECRET`: any password you invent, letters, numbers, `_` and `-` only, 1–256 characters. Example: `empasel_hook_91k`.
- `ADMIN_ID`: your numeric Telegram user id. Reports, mutual blocks, and support notes are sent there. Get it from @userinfobot.

After deploy, Wrangler prints a URL like `https://empasel-bot.<account>.workers.dev`.

Open this once in the browser (use the same secret you just set):

```text
https://empasel-bot.<account>.workers.dev/setup?key=YOUR_WEBHOOK_SECRET
```

You should see `"ok": true`. Then open @Empaselbot and send `/start`.

Stop any Python copy of this bot first. Telegram allows one delivery method: either polling or webhook, not both.

## Plans

| Plan | Stars | 30 days includes |
|---|---|---|
| Free | 0 | First 7 days: up to 20 chats. After that: 5 chats and 50 messages every 7 days. |
| Elite | 200 | Unlimited chats and messages, people near you, search women or men, a song on the profile. |
| Premium | 600 | Everything in Elite, plus group rooms. |

Unlocking someone else's profile photo is 5 Stars. It is not a plan. Your own photo is never locked for you.

Buying Elite or Premium sends a message to `@Empasel_Admin` (and to `ADMIN_ID` if that secret is set) with the buyer id, username, plan, star amount, and end date. `@Empasel_Admin` must open this bot once with `/start` or Telegram will not deliver that message.

`/users` (or the Users button on the admin's menu) lists people who have opened the bot: id, name, username, plan, gender if they set one, and whether they finished a profile. Only the admin sees it.

## GitHub

Do not put `BOT_TOKEN`, `WEBHOOK_SECRET`, or `ADMIN_ID` in any file. This repo does not contain them. Set them with `wrangler secret put` (production) or `.dev.vars` (local only). `.dev.vars` is gitignored.

`database_id` in `wrangler.toml` is the D1 database id, not a bot token. Keep the one Cloudflare printed for this project.

## Invite, language, group, support, discount

Each person gets their own link: `https://t.me/<bot>?start=inv_<code>`.

A friend counts only after they save a profile the first time. Opening the bot is not enough, and deleting a profile does not count again. The Invite screen shows that personal link and the people who finished a profile from it.

- 3 finished invites: 1 day of Elite
- 10 finished invites: 3 more days of Elite

If Premium is still active, those days are added to Premium. The plan is not dropped down to Elite.

On `/start` the bot checks membership in the Empasel group: [https://t.me/Empasel](https://t.me/Empasel). If they are not in the group, nothing else opens. The bot must itself be a member of that group (admin is safest) or Telegram will refuse the membership check and nobody can start.

After they join, the bot asks for a language: English, German, Russian, or Arabic. Menus, signup, invite, support, and the discount screen follow that choice.

Signup asks relationship status before age: looking for a boyfriend, looking for a girlfriend, married, or widowed. It is shown on the profile.

Support is a private conversation inside this bot. Notes go to `ADMIN_ID` (and to `@Empasel_Admin`). The user is not sent to another account. The admin taps Reply and the answer comes back in the user's chat with the bot. Set `ADMIN_ID` or replies have nowhere to land.

Discount code: `EMPASEL10`. It turns on 30 days of Elite, works for 10 different people, and only once per account.

Databases that already exist pick up the new columns the first time the worker handles an update. You do not need a new D1 database. Deploy again, then send `/start`. If you apply `schema.sql` on a database that already has `users`, run it only on a new database, or rely on the worker's migrate step for the new columns and the promo code.

## Stars

In BotFather: your bot → Payments, and turn on Telegram Stars. Elite is 200 Stars / 30 days. Premium is 600 Stars / 30 days. Invoices use currency `XTR`, which is what Telegram expects. No payment provider token.

## If the webhook stays red

Some accounts cannot receive Telegram webhooks on `*.workers.dev`. If `/setup` returns ok but the bot stays silent, add a custom domain on the Worker (Workers → your worker → Settings → Domains), then open `/setup` on that domain instead.

## Local test

```bash
npx wrangler d1 execute empasel --local --file=schema.sql
npx wrangler dev
```

Put secrets in `.dev.vars` (this file is gitignored):

```text
BOT_TOKEN=...
WEBHOOK_SECRET=local_secret
ADMIN_ID=123
```
