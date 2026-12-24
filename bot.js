import { DATA } from "./data.js";
import * as db from "./db.js";
import { GROUP_URL, GROUP_USERNAME, LANGS, RELATIONS, t } from "./i18n.js";
import { botUsername, tg } from "./telegram.js";
import {
  BOT_NAME, ageKeyboard, chatKeyboard, cleanText, countryKeyboard, esc,
  genderKeyboard, hasFeature, helpText, homeKeyboard, interestsKeyboard, inviteText, kb,
  langOf, languageKeyboard, mainMenuKeyboard, mainMenuText, navRow, panelText, plansKeyboard, plansText,
  relationKeyboard, renderDraft, renderPublic, rewardText, searchingKeyboard, searchingText,
  seekKeyboard, welcomeKeyboard, welcomeText,
} from "./logic.js";

const ADMIN_NOTIFY = "Empasel_Admin";
const PHOTO_UNLOCK_STARS = 5;
const MEMBER_OK = new Set(["creator", "administrator", "member", "restricted"]);

async function send(env, chatId, text, markup, extra = {}) {
  return tg(env, "sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    reply_markup: markup,
    ...extra,
  });
}

async function ack(env, query, text, alert = false) {
  await tg(env, "answerCallbackQuery", {
    callback_query_id: query.id,
    text: text || undefined,
    show_alert: alert,
  });
}

async function show(env, chatId, text, markup, editId) {
  if (editId) {
    const edited = await tg(env, "editMessageText", {
      chat_id: chatId,
      message_id: editId,
      text,
      parse_mode: "HTML",
      reply_markup: markup,
    });
    if (edited.ok) return;
  }
  await send(env, chatId, text, markup);
}

function menuOf(env, user) {
  return mainMenuKeyboard({ admin: isAdmin(env, user) }, langOf(user));
}

function homeOf(user) {
  return homeKeyboard(langOf(user));
}

function selfKb(lang) {
  return kb([
    [[t(lang, "btn_search"), "menu:search"]],
    [[t(lang, "my_gender"), "menu:mygender"], [t(lang, "song"), "menu:song"]],
    [[t(lang, "btn_invite"), "menu:invite"]],
    [[t(lang, "btn_edit"), "menu:edit"], [t(lang, "btn_menu"), "menu:home"]],
    [[t(lang, "delete_profile"), "profile:delete"]],
  ]);
}

async function routeHome(env, chatId, user) {
  const lang = langOf(user);
  if (!user || !user.profile_complete) {
    await send(env, chatId, welcomeText(lang), welcomeKeyboard(lang));
    return;
  }
  await send(env, chatId, mainMenuText(user), menuOf(env, user));
}

function isAdmin(env, user) {
  if (!user) return false;
  const id = user.id ?? user.user_id;
  if (env.ADMIN_ID && Number(env.ADMIN_ID) === Number(id)) return true;
  return String(user.username || "").toLowerCase() === ADMIN_NOTIFY.toLowerCase();
}

async function isMember(env, userId) {
  const res = await tg(env, "getChatMember", { chat_id: `@${GROUP_USERNAME}`, user_id: userId });
  return MEMBER_OK.has(res?.result?.status);
}

async function sendJoin(env, chatId, lang, knownLang) {
  const body = knownLang
    ? t(lang, "join_body")
    : ["en", "de", "ru", "ar"].map((code) => t(code, "join_body")).join("\n\n");
  await send(env, chatId, body, kb([
    [[knownLang ? t(lang, "join_btn") : "Empasel", GROUP_URL]],
    [[knownLang ? t(lang, "joined_btn") : "I joined · ✓", "gate:check"]],
  ]));
}

async function sendLanguage(env, chatId) {
  await send(env, chatId, t("en", "lang_ask"), languageKeyboard());
}

async function ensureAccess(env, chatId, fromUser, opts = {}) {
  const row = opts.row !== undefined ? opts.row : await db.getUser(env, fromUser.id);
  const lang = langOf(row);
  if (!isAdmin(env, fromUser) && !(await isMember(env, fromUser.id))) {
    await sendJoin(env, chatId, lang, !!row?.lang);
    return { ok: false, user: row, lang, blocked: "join" };
  }
  if (!row?.lang) {
    await sendLanguage(env, chatId);
    return { ok: false, user: row, lang, blocked: "lang" };
  }
  return { ok: true, user: row, lang };
}

async function sendUserTable(env, chatId, offset = 0) {
  const limit = 12;
  const page = Math.max(0, offset);
  const { total, rows } = await db.listUsers(env, page, limit);
  const end = Math.min(total, page + rows.length);
  const lines = rows.map((row) => {
    const who = row.username ? `@${row.username}` : "—";
    const name = row.name || "—";
    const plan = row.plan && row.plan !== "free" ? row.plan : "free";
    const prof = row.profile_complete ? "yes" : "no";
    const gender = row.gender === "female" || row.gender === "male" ? row.gender : "—";
    return `${row.user_id} · ${name} · ${who} · ${plan} · ${gender} · profile ${prof}`;
  });
  const body = total
    ? `<b>Users</b>\n${page + 1}–${end} of ${total}\n\n${lines.map((line) => esc(line)).join("\n")}`
    : "<b>Users</b>\n\nNobody has opened the bot yet.";
  const nav = [];
  if (page > 0) nav.push(["Prev", `admin:users:${Math.max(0, page - limit)}`]);
  if (page + limit < total) nav.push(["Next", `admin:users:${page + limit}`]);
  const rowsKb = [];
  if (nav.length) rowsKb.push(nav);
  rowsKb.push([["Main menu", "menu:home"]]);
  await send(env, chatId, body, kb(rowsKb));
}

async function profileCard(env, chatId, user, headline, markup, options = {}) {
  const lang = options.lang || langOf(user);
  const caption = renderPublic(user, headline, lang);
  const viewerId = options.viewerId != null ? Number(options.viewerId) : Number(chatId);
  const showPhoto = options.showPhoto === true;
  const lockPhoto = options.lockPhoto === true;
  const hasPhoto = !!(user.photo_file_id && !user.anonymous);

  if (hasPhoto && showPhoto) {
    const sent = await tg(env, "sendPhoto", {
      chat_id: chatId,
      photo: user.photo_file_id,
      caption,
      parse_mode: "HTML",
      reply_markup: markup,
    });
    if (sent.ok) return;
  }

  if (hasPhoto && lockPhoto) {
    const unlocked = await db.hasPhotoUnlock(env, viewerId, user.user_id);
    if (unlocked) {
      const sent = await tg(env, "sendPhoto", {
        chat_id: chatId,
        photo: user.photo_file_id,
        caption,
        parse_mode: "HTML",
        reply_markup: markup,
      });
      if (sent.ok) return;
    }
    const locked = `${caption}\n\n${t(lang, "photo_locked", { n: PHOTO_UNLOCK_STARS })}`;
    const rows = (markup?.inline_keyboard || []).map((row) => row.slice());
    rows.unshift([{ text: t(lang, "unlock_btn", { n: PHOTO_UNLOCK_STARS }), callback_data: `photo:unlock:${user.user_id}` }]);
    await send(env, chatId, locked, { inline_keyboard: rows });
    return;
  }

  await send(env, chatId, caption, markup);
}

async function notifyAdminPurchase(env, buyer, planKey, plan, until) {
  const uname = buyer.username ? `@${buyer.username}` : "—";
  const day = String(until || "").slice(0, 10);
  const text =
    `Empasel purchase\n` +
    `Buyer id: ${buyer.id}\n` +
    `Username: ${uname}\n` +
    `Plan: ${plan.title} (${planKey})\n` +
    `Stars: ${plan.stars}\n` +
    `Until: ${day || "—"}`;
  try {
    await tg(env, "sendMessage", { chat_id: `@${ADMIN_NOTIFY}`, text });
  } catch (error) {
    console.log("admin notify failed", error?.message || error);
  }
  if (env.ADMIN_ID) {
    try { await notify(env, Number(env.ADMIN_ID), esc(text)); } catch { /* ignore */ }
  }
}

async function notify(env, chatId, text, markup) {
  try { await send(env, chatId, text, markup); } catch { /* unreachable */ }
}

async function support(env, text, replyTo) {
  const markup = replyTo
    ? { inline_keyboard: [[{ text: "Reply", callback_data: `sreply:${replyTo}` }]] }
    : undefined;
  const safe = esc(text);
  if (env.ADMIN_ID) await notify(env, Number(env.ADMIN_ID), safe, markup);
  try {
    await tg(env, "sendMessage", {
      chat_id: `@${ADMIN_NOTIFY}`,
      text,
      reply_markup: markup,
    });
  } catch (error) {
    console.log("support notify failed", error?.message || error);
  }
}

async function beginSearch(env, chatId, userId, clearAvoid, mode = "world", opts = {}) {
  const user = await db.getUser(env, userId);
  const lang = langOf(user);
  const gate = await db.canStartChat(env, userId);
  if (!gate.ok) {
    await send(env, chatId, esc(gate.reason), plansKeyboard(lang));
    return;
  }
  if (mode === "near" && !hasFeature(user, "near")) {
    await send(env, chatId, t(lang, "near_locked"), plansKeyboard(lang));
    return;
  }
  if (!hasFeature(user, "gender")) {
    await db.setLookingFor(env, userId, "any");
  } else if (!opts.genderChosen) {
    await send(env, chatId, t(lang, "gender_ask"), kb([
      [[t(lang, "btn_women"), `gfilt:${mode}:female`], [t(lang, "btn_men"), `gfilt:${mode}:male`]],
      [[t(lang, "btn_anyone"), `gfilt:${mode}:any`]],
      [[t(lang, "btn_menu"), "menu:home"]],
    ]));
    return;
  }
  const { outcome, pair } = await db.startAndClaim(env, userId, clearAvoid, mode);
  if (outcome === "need_profile") return routeHome(env, chatId, null);
  if (outcome === "need_location") {
    const state = await db.getWizard(env, userId);
    state.step = "location";
    await db.saveWizard(env, userId, state);
    await send(env, chatId, t(lang, "loc_ask"), homeKeyboard(lang));
    return;
  }
  if (outcome === "in_chat") {
    await send(env, chatId, t(lang, "already_chat"), chatKeyboard(lang));
    return;
  }
  if (outcome === "matched" && pair) return announce(env, pair[0], pair[1]);
  if (outcome === "already_waiting") {
    await send(env, chatId, t(lang, "still_waiting"), searchingKeyboard(lang));
    return;
  }
  await send(env, chatId, searchingText(lang), searchingKeyboard(lang));
}

async function announce(env, first, second) {
  const line = DATA.SPARKS[Math.floor(Math.random() * DATA.SPARKS.length)];
  for (const [viewer, other] of [[first, second], [second, first]]) {
    const lang = langOf(viewer);
    await profileCard(env, viewer.user_id, other, t(lang, "match_title"), chatKeyboard(lang), {
      viewerId: viewer.user_id,
      lockPhoto: true,
      lang,
    });
    await send(env, viewer.user_id, `${panelText(viewer.session_code, lang)}\n\n${t(lang, "way_in")}\n${esc(line)}`, chatKeyboard(lang));
  }
}

async function endChat(env, userId, avoid, note) {
  const partnerId = await db.splitChat(env, userId, avoid);
  if (partnerId) {
    const partner = await db.getUser(env, partnerId);
    await notify(env, partnerId, note, menuOf(env, partner));
  }
  return partnerId;
}

async function askRelation(env, chatId, userId, state, editId) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "relation";
  await db.saveWizard(env, userId, state);
  await show(env, chatId, t(lang, "rel_ask"), relationKeyboard(state.draft, state.editing, lang), editId);
}

async function askGender(env, chatId, userId, state, editId) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "gender";
  await db.saveWizard(env, userId, state);
  await show(env, chatId, t(lang, "q_who"), genderKeyboard(state.draft, state.editing, lang), editId);
}

async function askSeek(env, chatId, userId, state, editId) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "seek";
  await db.saveWizard(env, userId, state);
  await show(env, chatId, t(lang, "q_seek"), seekKeyboard(state.draft, state.editing, lang), editId);
}

async function askAge(env, chatId, userId, state, editId, page = 0) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "age";
  state.draft.age_page = page;
  await db.saveWizard(env, userId, state);
  await show(env, chatId, t(lang, "q_age"), ageKeyboard(page, lang), editId);
}

async function askName(env, chatId, userId, state, editId) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "name";
  await db.saveWizard(env, userId, state);
  const rows = [[[t(lang, "btn_anon"), "name:anon"]]];
  if (state.editing && state.draft.name) rows.push([[t(lang, "btn_keep"), "keep:name"]]);
  rows.push(navRow(true, lang));
  await show(env, chatId, t(lang, "q_name"), kb(rows), editId);
}

async function askCountry(env, chatId, userId, state, editId, page = 0) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "country";
  await db.saveWizard(env, userId, state);
  await show(env, chatId, t(lang, "q_country"), countryKeyboard(page, state.draft, state.editing, lang), editId);
}

async function askCity(env, chatId, userId, state, editId) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "city";
  await db.saveWizard(env, userId, state);
  const rows = [];
  if (state.editing && state.draft.city) rows.push([[t(lang, "btn_keep"), "keep:city"]]);
  rows.push(navRow(true, lang));
  const country = esc(state.draft.country || "—");
  await show(env, chatId, t(lang, "q_city", { country }), kb(rows), editId);
}

async function askBio(env, chatId, userId, state, editId) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "bio";
  await db.saveWizard(env, userId, state);
  const rows = [[[t(lang, "btn_skip"), "bio:skip"]]];
  if (state.editing && state.draft.bio) rows.push([[t(lang, "btn_keep"), "keep:bio"]]);
  rows.push(navRow(true, lang));
  await show(env, chatId, t(lang, "q_bio"), kb(rows), editId);
}

async function askInterests(env, chatId, userId, state, editId) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "interests";
  state.draft.interests = state.draft.interests || [];
  await db.saveWizard(env, userId, state);
  await show(env, chatId, t(lang, "q_interests"), interestsKeyboard(state.draft.interests, state.editing, state.draft, lang), editId);
}

async function askPhoto(env, chatId, userId, state, editId) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "photo";
  await db.saveWizard(env, userId, state);
  const rows = [[[t(lang, "btn_nophoto"), "photo:skip"]]];
  if (state.editing && state.draft.photo_file_id) rows.push([[t(lang, "btn_keep"), "keep:photo_file_id"]]);
  rows.push(navRow(true, lang));
  await show(env, chatId, t(lang, "q_photo"), kb(rows), editId);
}

async function askConfirm(env, chatId, userId, state) {
  const lang = langOf(await db.getUser(env, userId));
  state.step = "confirm";
  await db.saveWizard(env, userId, state);
  const caption = renderDraft(state.draft, lang);
  const markup = kb([
    [[t(lang, "btn_save"), "profile:save"]],
    [[t(lang, "btn_restart"), "profile:restart"]],
    [[t(lang, "btn_cancel"), "wiz:cancel"]],
  ]);
  if (state.draft.photo_file_id) {
    const sent = await tg(env, "sendPhoto", {
      chat_id: chatId, photo: state.draft.photo_file_id, caption, parse_mode: "HTML", reply_markup: markup,
    });
    if (sent.ok) return;
  }
  await send(env, chatId, caption, markup);
}

const ORDER = ["relation", "age", "name", "country", "city", "bio", "interests", "photo"];

async function goBack(env, chatId, userId, state, editId) {
  const idx = ORDER.indexOf(state.step);
  const prev = ORDER[Math.max(0, idx - 1)] || "relation";
  const jump = {
    relation: () => askRelation(env, chatId, userId, state, editId),
    age: () => askAge(env, chatId, userId, state, editId, 0),
    name: () => askName(env, chatId, userId, state, editId),
    country: () => askCountry(env, chatId, userId, state, editId, 0),
    city: () => askCity(env, chatId, userId, state, editId),
    bio: () => askBio(env, chatId, userId, state, editId),
    interests: () => askInterests(env, chatId, userId, state, editId),
    photo: () => askPhoto(env, chatId, userId, state, editId),
  };
  await (jump[prev] || jump.relation)();
}

async function keepField(env, chatId, userId, state, field, editId) {
  const next = {
    relationship: () => askAge(env, chatId, userId, state, editId, 0),
    gender: () => askSeek(env, chatId, userId, state, editId),
    looking_for: () => askAge(env, chatId, userId, state, editId, 0),
    name: () => askCountry(env, chatId, userId, state, editId, 0),
    country: () => askCity(env, chatId, userId, state, editId),
    city: () => askBio(env, chatId, userId, state, editId),
    bio: () => askInterests(env, chatId, userId, state, editId),
    interests: () => askPhoto(env, chatId, userId, state, editId),
    photo_file_id: () => askConfirm(env, chatId, userId, state),
  };
  if (next[field]) await next[field]();
}

function editIdOf(query) {
  return query.message?.message_id;
}

async function enterRoom(env, userId, code) {
  const room = await db.joinRoom(env, userId, code);
  const user = await db.getUser(env, userId);
  const lang = langOf(user);
  if (!room) {
    await send(env, userId, "That room link is not real anymore.", menuOf(env, user));
    return;
  }
  const link = `https://t.me/${await botUsername(env)}?start=room_${code}`;
  const extra = user?.status === "chatting"
    ? "\nYou're in a private chat right now. Room messages wait until that one ends."
    : "";
  await send(
    env,
    userId,
    `You are in <b>${esc(room.title)}</b>.\nSay hi. Friends can join with this link:\n${esc(link)}${extra}`,
    kb([
      [["Invite link", "room:link"]],
      [["Leave room", "room:leave"]],
      [[t(lang, "btn_menu"), "menu:home"]],
    ]),
  );
}

export async function onUpdate(env, update) {
  if (update.pre_checkout_query) return onPrecheckout(env, update.pre_checkout_query);
  if (update.callback_query) return onCallback(env, update.callback_query);
  if (update.message) return onMessage(env, update.message);
}

async function onPrecheckout(env, query) {
  const payload = String(query.invoice_payload || "");
  let ok = false;
  if (payload.startsWith("plan:")) {
    ok = !!DATA.PLANS[payload.slice(5)];
  } else if (payload.startsWith("photo:")) {
    const ownerId = Number(payload.slice(6));
    ok = Number.isFinite(ownerId) && ownerId > 0;
  }
  await tg(env, "answerPreCheckoutQuery", {
    pre_checkout_query_id: query.id,
    ok,
    error_message: ok ? undefined : "That payment is not available.",
  });
}

async function onMessage(env, message) {
  const user = message.from;
  const chat = message.chat;
  if (!user || !chat || chat.type !== "private") return;
  if (message.successful_payment) return onPaid(env, message);
  const text = message.text || "";
  if (text.startsWith("/")) return onCommand(env, message);
  await db.touch(env, user.id, user.username);
  const record = await db.getUser(env, user.id);
  const state = await db.getWizard(env, user.id);
  if (record?.status === "chatting" && record.partner_id && !state.step) return relay(env, message, record);
  const access = await ensureAccess(env, chat.id, user, { row: record });
  if (!access.ok) return;
  if (state.step) return wizardMessage(env, message, state);
  if (message.location && record?.profile_complete) {
    await db.setLocation(env, user.id, message.location.latitude, message.location.longitude);
    await send(env, chat.id, t(access.lang, "loc_saved"), menuOf(env, record));
    return;
  }
  if (record?.active_room && record.status !== "chatting") return relayRoom(env, message, record);
  if (record?.status === "searching") {
    await send(env, chat.id, searchingText(access.lang), searchingKeyboard(access.lang));
    return;
  }
  if (!record?.profile_complete) return routeHome(env, chat.id, record);
  await send(env, chat.id, t(access.lang, "tap_ready"), menuOf(env, record));
}

async function onCommand(env, message) {
  const user = message.from;
  const text = message.text || "";
  const [cmd, arg] = text.split(/\s+/, 2);
  const name = cmd.split("@")[0];
  await db.touch(env, user.id, user.username);
  if (name === "/start") {
    await db.clearWizard(env, user.id);
    if (arg && arg.startsWith("inv_")) await db.attachInviter(env, user.id, arg.slice(4));
    const access = await ensureAccess(env, user.id, user);
    if (!access.ok) return;
    if (arg && arg.startsWith("room_")) return enterRoom(env, user.id, arg.slice(5).trim().toLowerCase());
    const row = await db.getUser(env, user.id);
    if (arg && arg.startsWith("inv_") && !row?.profile_complete) {
      const lang = langOf(row);
      await send(env, user.id, `${welcomeText(lang)}\n\n${t(lang, "welcome_invited")}`, welcomeKeyboard(lang));
      return;
    }
    return routeHome(env, user.id, row);
  }
  const row = await db.getUser(env, user.id);
  const live = row?.status === "chatting" && (name === "/stop" || name === "/menu");
  if (!live) {
    const access = await ensureAccess(env, user.id, user, { row });
    if (!access.ok) return;
  }
  const lang = langOf(row);
  if (name === "/help") return send(env, user.id, helpText(lang), homeKeyboard(lang));
  if (name === "/users") {
    if (!isAdmin(env, user)) return send(env, user.id, "That command is only for the admin.", homeKeyboard(lang));
    return sendUserTable(env, user.id, 0);
  }
  if (name === "/menu" || name === "/profile") {
    await db.clearWizard(env, user.id);
    if (name === "/menu" && row?.status === "chatting") return send(env, user.id, panelText(row.session_code, lang), chatKeyboard(lang));
    if (name === "/profile" && row?.profile_complete) {
      return profileCard(env, user.id, row, t(lang, "profile_you"), selfKb(lang), { viewerId: user.id, showPhoto: true, lang });
    }
    return routeHome(env, user.id, row);
  }
  if (name === "/search") return beginSearch(env, user.id, user.id, true);
  if (name === "/stop") {
    await db.clearWizard(env, user.id);
    if (row?.status === "chatting") {
      await endChat(env, user.id, false, "They ended the chat.");
      return send(env, user.id, "Chat closed. Hope it was a good one.", menuOf(env, row));
    }
    if (row?.status === "searching") {
      await db.leaveSearch(env, user.id);
      return send(env, user.id, "Search cancelled. Come back whenever.", menuOf(env, row));
    }
    return send(env, user.id, "Nothing open to close.", row?.profile_complete ? menuOf(env, row) : welcomeKeyboard(lang));
  }
}

async function wizardMessage(env, message, state) {
  const user = message.from;
  const chatId = message.chat.id;
  const row = await db.getUser(env, user.id);
  const lang = langOf(row);
  if (state.step === "support_reply") {
    if (!isAdmin(env, user)) {
      await db.clearWizard(env, user.id);
      return;
    }
    const target = Number(state.draft?.target);
    const note = (message.text || "").trim();
    if (!target || !note || note.length > 1000) {
      await send(env, chatId, t(lang, "support_admin_ask"), homeKeyboard(lang));
      return;
    }
    const who = await db.getUser(env, target);
    await notify(env, target, t(langOf(who), "support_from_admin", { text: esc(note) }));
    await send(env, chatId, "Sent. Write another reply, or open the menu.", homeKeyboard(lang));
    return;
  }
  if (state.step === "support") {
    const note = (message.text || "").trim();
    if (!note || note.length > 1000) {
      await send(env, chatId, t(lang, "support_prompt"), homeKeyboard(lang));
      return;
    }
    await support(env, `Empasel support\nFrom id: ${user.id}\nUsername: @${user.username || "—"}\n\n${note}`, user.id);
    await send(env, chatId, t(lang, "support_sent"), homeKeyboard(lang));
    return;
  }
  if (state.step === "promo") {
    const result = await db.redeemPromo(env, user.id, message.text || "");
    if (!result.ok) {
      const key = result.reason === "full" ? "promo_full" : result.reason === "once" ? "promo_once" : "promo_bad";
      await send(env, chatId, t(lang, key), homeKeyboard(lang));
      return;
    }
    await db.clearWizard(env, user.id);
    const day = String(result.grant?.until || "").slice(0, 10);
    const fresh = await db.getUser(env, user.id);
    await send(env, chatId, t(lang, "promo_ok", { day: esc(day) }), menuOf(env, fresh));
    return;
  }
  if (state.step === "room_title") {
    const title = cleanText(message.text || "", 40);
    if (!title) return send(env, chatId, "Give the room a short name, no links.");
    const code = await db.createRoom(env, user.id, title);
    await db.clearWizard(env, user.id);
    const link = `https://t.me/${await botUsername(env)}?start=room_${code}`;
    await send(env, chatId, `<b>${esc(title)}</b> is open.\nShare this link:\n${esc(link)}`, kb([[["Invite link", "room:link"]], [["Leave room", "room:leave"]], [[t(lang, "btn_menu"), "menu:home"]]]));
    return;
  }
  if (state.step === "location") {
    if (!message.location) return send(env, chatId, t(lang, "loc_ask"));
    await db.setLocation(env, user.id, message.location.latitude, message.location.longitude);
    await db.clearWizard(env, user.id);
    return beginSearch(env, chatId, user.id, true, "near");
  }
  if (state.step === "name") {
    const name = cleanText(message.text || "", 32);
    if (!name || name.length < 2 || name.includes("@")) return send(env, chatId, "Send a name, 2 to 32 characters. No links and no @.");
    state.draft.name = name;
    state.draft.anonymous = false;
    return askCountry(env, chatId, user.id, state, null, 0);
  }
  if (state.step === "city") {
    const city = cleanText(message.text || "", 40);
    if (!city || city.length < 2) return send(env, chatId, "Type a short city name. No links.");
    state.draft.city = city;
    return askBio(env, chatId, user.id, state, null);
  }
  if (state.step === "bio") {
    const bio = cleanText(message.text || "", 280);
    if (!message.text || bio == null) return send(env, chatId, t(lang, "q_bio"), homeKeyboard(lang));
    state.draft.bio = bio;
    return askInterests(env, chatId, user.id, state, null);
  }
  if (state.step === "song") {
    const song = cleanText(message.text || "", 80);
    if (!song) return send(env, chatId, "Send a short song name, no links.");
    await env.DB.prepare("UPDATE users SET song=?, updated_at=? WHERE user_id=?").bind(song, new Date().toISOString(), user.id).run();
    await db.clearWizard(env, user.id);
    return send(env, chatId, `${t(lang, "song")}: ${esc(song)}`, menuOf(env, row));
  }
  if (state.step === "photo") {
    const file = message.photo?.at(-1)?.file_id
      || (message.document?.mime_type || "").startsWith("image/") && message.document.file_id;
    if (!file) return send(env, chatId, t(lang, "q_photo"));
    state.draft.photo_file_id = file;
    return askConfirm(env, chatId, user.id, state);
  }
  await send(env, chatId, "Use the buttons for this step.");
}

async function relay(env, message, record) {
  const partnerId = Number(record.partner_id);
  const partner = await db.getUser(env, partnerId);
  const lang = langOf(record);
  if (!partner || partner.status !== "chatting" || Number(partner.partner_id) !== Number(record.user_id)) {
    await db.forceIdle(env, record.user_id, partnerId);
    await send(env, message.chat.id, "This chat isn't open anymore.", menuOf(env, record));
    return;
  }
  const ok = message.text || message.photo || message.voice || message.video || message.video_note || message.sticker || message.animation || message.audio || message.document;
  if (!ok) return send(env, message.chat.id, "I cannot pass that along. Send text, a photo, a voice note, a video, or a sticker.");
  const gate = await db.canSendMessage(env, record.user_id);
  if (!gate.ok) return send(env, message.chat.id, esc(gate.reason), plansKeyboard(lang));
  const copied = await tg(env, "copyMessage", {
    chat_id: partnerId,
    from_chat_id: message.chat.id,
    message_id: message.message_id,
  });
  if (!copied.ok) {
    await send(env, message.chat.id, "That didn't go through. Send it once more.");
    return;
  }
  await db.noteMessageSent(env, record.user_id);
}

async function relayRoom(env, message, record) {
  const members = await db.roomMembers(env, record.active_room);
  let delivered = 0;
  for (const member of members) {
    if (member === message.from.id) continue;
    const person = await db.getUser(env, member);
    if (person?.status === "chatting") continue;
    const copied = await tg(env, "copyMessage", {
      chat_id: member, from_chat_id: message.chat.id, message_id: message.message_id,
    });
    if (copied.ok) delivered += 1;
  }
  if (!delivered) await send(env, message.chat.id, "You're the only one here so far, or the others are in a private chat. Share the invite link.");
}

async function onPaid(env, message) {
  const payload = String(message.successful_payment?.invoice_payload || "");
  const buyer = await db.getUser(env, message.from.id);
  const lang = langOf(buyer);
  if (payload.startsWith("photo:")) {
    const ownerId = Number(payload.slice(6));
    if (!Number.isFinite(ownerId) || ownerId <= 0) {
      return send(env, message.chat.id, "Payment received, but the photo unlock failed. Write to Support.");
    }
    await db.grantPhotoUnlock(env, message.from.id, ownerId);
    const owner = await db.getUser(env, ownerId);
    if (!owner?.photo_file_id || owner.anonymous) {
      return send(env, message.chat.id, "Unlocked. That person has no public photo right now.", menuOf(env, buyer));
    }
    await send(env, message.chat.id, "Photo unlocked.");
    await profileCard(env, message.chat.id, owner, "<b>Unlocked photo</b>", chatKeyboard(lang), {
      viewerId: message.from.id,
      showPhoto: true,
      lang,
    });
    return;
  }
  const key = payload.replace(/^plan:/, "");
  const plan = DATA.PLANS[key];
  if (!plan) return send(env, message.chat.id, "Payment received, but that plan key is unknown. Write to Support.");
  const grant = await db.grantPlan(env, message.from.id, key, plan.days);
  const day = String(grant?.until || "").slice(0, 10);
  const perks = key === "premium"
    ? "Unlimited chats, people near you, and group rooms are open."
    : "Unlimited chats and people near you are open.";
  const fresh = await db.getUser(env, message.from.id);
  await send(env, message.chat.id, `<b>${esc(plan.title)} is on</b>\nActive until ${esc(day)}.\n\n${perks}`, menuOf(env, fresh));
  await notifyAdminPurchase(env, message.from, key, plan, grant?.until);
}

async function onCallback(env, query) {
  const data = query.data || "";
  const user = query.from;
  const chatId = query.message?.chat?.id || user.id;
  const editId = editIdOf(query);
  await db.touch(env, user.id, user.username);
  let state = await db.getWizard(env, user.id);

  if (data === "gate:check") {
    const row = await db.getUser(env, user.id);
    if (!isAdmin(env, user) && !(await isMember(env, user.id))) {
      await ack(env, query, t(langOf(row), "join_still"), true);
      return;
    }
    await ack(env, query);
    if (!row?.lang) return sendLanguage(env, chatId);
    return routeHome(env, chatId, row);
  }
  if (data.startsWith("lang:") && LANGS.includes(data.slice(5))) {
    if (!isAdmin(env, user) && !(await isMember(env, user.id))) {
      await ack(env, query, t("en", "join_still"), true);
      await sendJoin(env, chatId, "en", false);
      return;
    }
    await db.setLang(env, user.id, data.slice(5));
    await db.clearWizard(env, user.id);
    await ack(env, query);
    return routeHome(env, chatId, await db.getUser(env, user.id));
  }

  const rowEarly = await db.getUser(env, user.id);
  const liveChat = rowEarly?.status === "chatting" && (
    data.startsWith("chat:") || data.startsWith("report:") || data.startsWith("bb:") || data.startsWith("photo:")
  );
  if (!liveChat) {
    const access = await ensureAccess(env, chatId, user, { row: rowEarly });
    if (!access.ok) {
      await ack(env, query);
      return;
    }
  }
  if (["support", "promo", "support_reply"].includes(state.step)) {
    const keep = data === "menu:support" || data === "menu:promo" || data.startsWith("sreply:") || data === "menu:home" || data === "wiz:cancel";
    if (!keep) {
      await db.clearWizard(env, user.id);
      state = { step: null, editing: false, draft: {} };
    }
  }

  if (data.startsWith("sreply:")) {
    if (!isAdmin(env, user)) return ack(env, query, "Admin only", true);
    const target = Number(data.slice(7));
    if (!target) return ack(env, query, "Nobody to reply to.", true);
    await ack(env, query);
    state.step = "support_reply";
    state.draft = { target };
    state.editing = false;
    await db.saveWizard(env, user.id, state);
    const lang = langOf(await db.getUser(env, user.id));
    return send(env, user.id, t(lang, "support_admin_ask"), homeKeyboard(lang));
  }

  if (data === "onboard:help" || data === "menu:help") {
    await ack(env, query);
    await db.clearWizard(env, user.id);
    const row = await db.getUser(env, user.id);
    return send(env, chatId, helpText(langOf(row)), homeOf(row));
  }
  if (data === "onboard:go" || data === "profile:restart" || data === "menu:edit") {
    const row = await db.getUser(env, user.id);
    if (row?.status === "chatting") return ack(env, query, "End your open chat first.", true);
    if (data === "menu:edit" && !row?.profile_complete) return ack(env, query, "You don't have a profile yet.", true);
    await ack(env, query);
    state = {
      step: "relation",
      editing: data === "menu:edit",
      draft: data === "menu:edit" ? preload(row) : {},
    };
    return askRelation(env, chatId, user.id, state, editId);
  }
  if (data === "wiz:cancel" || data === "menu:home") {
    await ack(env, query, data === "wiz:cancel" ? "Okay, never mind." : undefined);
    await db.clearWizard(env, user.id);
    return routeHome(env, chatId, await db.getUser(env, user.id));
  }
  if (data === "wiz:back") {
    await ack(env, query);
    return goBack(env, chatId, user.id, state, editId);
  }
  if (data.startsWith("keep:")) {
    await ack(env, query);
    return keepField(env, chatId, user.id, state, data.slice(5), editId);
  }
  if (data.startsWith("rel:") && state.step === "relation" && RELATIONS.includes(data.slice(4))) {
    await ack(env, query);
    state.draft.relationship = data.slice(4);
    return askAge(env, chatId, user.id, state, editId, 0);
  }
  if (data.startsWith("gender:") && state.step === "gender" && DATA.GENDERS[data.slice(7)]) {
    await ack(env, query);
    state.draft.gender = data.slice(7);
    return askSeek(env, chatId, user.id, state, editId);
  }
  if (data.startsWith("seek:") && state.step === "seek" && DATA.SEEKS[data.slice(5)]) {
    await ack(env, query);
    state.draft.looking_for = data.slice(5);
    return askAge(env, chatId, user.id, state, editId, 0);
  }
  if (data.startsWith("agep:") && state.step === "age") {
    await ack(env, query);
    return askAge(env, chatId, user.id, state, editId, Number(data.slice(5)) || 0);
  }
  if (data.startsWith("age:") && state.step === "age") {
    const age = Number(data.slice(4));
    if (age < 18 || age > 80) return ack(env, query, "Pick an age from the buttons.", true);
    await ack(env, query);
    state.draft.age = age;
    return askName(env, chatId, user.id, state, editId);
  }
  if (data === "name:anon" && state.step === "name") {
    await ack(env, query);
    state.draft.anonymous = true;
    state.draft.name = "Someone";
    state.draft.photo_file_id = "";
    return askCountry(env, chatId, user.id, state, editId, 0);
  }
  if (data.startsWith("cp:") && state.step === "country") {
    await ack(env, query);
    return askCountry(env, chatId, user.id, state, editId, Number(data.slice(3)) || 0);
  }
  if (data.startsWith("cc:") && state.step === "country") {
    const index = Number(data.slice(3));
    if (!DATA.COUNTRIES[index]) return ack(env, query);
    await ack(env, query);
    state.draft.country = DATA.COUNTRIES[index];
    return askCity(env, chatId, user.id, state, editId);
  }
  if (data === "bio:skip" && state.step === "bio") {
    await ack(env, query);
    state.draft.bio = "";
    return askInterests(env, chatId, user.id, state, editId);
  }
  if (data.startsWith("int:") && state.step === "interests") {
    const key = data.slice(4);
    state.draft.interests = state.draft.interests || [];
    if (key === "done") {
      if (!state.draft.interests.length) return ack(env, query, "Pick at least one.", true);
      await ack(env, query);
      return askPhoto(env, chatId, user.id, state, editId);
    }
    if (!DATA.INTERESTS[key]) return ack(env, query);
    if (state.draft.interests.includes(key)) state.draft.interests = state.draft.interests.filter((item) => item !== key);
    else state.draft.interests.push(key);
    await db.saveWizard(env, user.id, state);
    await ack(env, query);
    const lang = langOf(await db.getUser(env, user.id));
    await tg(env, "editMessageReplyMarkup", {
      chat_id: chatId,
      message_id: editId,
      reply_markup: interestsKeyboard(state.draft.interests, state.editing, state.draft, lang),
    });
    return;
  }
  if (data === "photo:skip" && state.step === "photo") {
    await ack(env, query);
    state.draft.photo_file_id = "";
    return askConfirm(env, chatId, user.id, state);
  }
  if (data === "profile:save") {
    const draft = state.draft || {};
    if (!draft.relationship || !RELATIONS.includes(draft.relationship)) {
      await ack(env, query);
      return askRelation(env, chatId, user.id, state, editId);
    }
    if (!draft.name || !draft.age || !draft.city || !draft.country || !(draft.interests || []).length) {
      return ack(env, query, "Profile is incomplete. Start over.", true);
    }
    draft.gender = draft.gender || "any";
    draft.looking_for = draft.looking_for || "any";
    const result = await db.saveProfile(env, user.id, draft);
    await db.clearWizard(env, user.id);
    await ack(env, query, "Saved");
    const fresh = await db.getUser(env, user.id);
    const lang = langOf(fresh);
    await profileCard(env, chatId, fresh, t(lang, "profile_self"), null, { viewerId: user.id, showPhoto: true, lang });
    await send(env, chatId, t(lang, "saved_line"), menuOf(env, fresh));
    if (result?.reward) {
      const inviter = await db.getUser(env, result.reward.inviterId);
      await notify(env, result.reward.inviterId, rewardText(result.reward, langOf(inviter)), menuOf(env, inviter));
    }
    return;
  }
  if (data === "menu:profile") {
    await ack(env, query);
    const row = await db.getUser(env, user.id);
    if (!row?.profile_complete) return routeHome(env, chatId, row);
    const lang = langOf(row);
    return profileCard(env, chatId, row, t(lang, "profile_you"), selfKb(lang), { viewerId: user.id, showPhoto: true, lang });
  }
  if (data === "menu:stats") {
    await ack(env, query);
    const row = await db.getUser(env, user.id);
    if (!row) return;
    const lang = langOf(row);
    const statusKey = { idle: "status_idle", searching: "status_searching", chatting: "status_chatting" }[row.status] || "status_idle";
    return send(env, chatId, t(lang, "stats", {
      chats: row.chats_count,
      seen: row.seen_count,
      invites: Number(row.invites_count || 0),
      status: t(lang, statusKey),
    }), homeKeyboard(lang));
  }
  if (data === "menu:support") {
    if (ORDER.includes(state.step) || state.step === "confirm" || state.step === "photo") {
      return ack(env, query, "Finish this step or cancel first.", true);
    }
    await ack(env, query);
    const lang = langOf(await db.getUser(env, user.id));
    state.step = "support";
    state.draft = {};
    await db.saveWizard(env, user.id, state);
    return send(env, chatId, t(lang, "support_prompt"), homeKeyboard(lang));
  }
  if (data === "menu:promo") {
    if (ORDER.includes(state.step) || state.step === "confirm" || state.step === "photo") {
      return ack(env, query, "Finish this step or cancel first.", true);
    }
    await ack(env, query);
    const lang = langOf(await db.getUser(env, user.id));
    state.step = "promo";
    state.draft = {};
    await db.saveWizard(env, user.id, state);
    return send(env, chatId, t(lang, "promo_ask"), homeKeyboard(lang));
  }
  if (data === "menu:invite") {
    await ack(env, query);
    const row = await db.getUser(env, user.id);
    if (!row) return;
    const lang = langOf(row);
    const code = await db.ensureInviteCode(env, user.id);
    const username = await botUsername(env);
    if (!username) return send(env, chatId, t(lang, "invite_retry"), homeKeyboard(lang));
    const link = `https://t.me/${username}?start=inv_${code}`;
    const share = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(t(lang, "share_blurb"))}`;
    const fresh = await db.getUser(env, user.id);
    const people = await db.listInvitees(env, user.id);
    return send(env, chatId, inviteText(fresh, link, people), kb([
      [[t(lang, "btn_share"), share]],
      [[t(lang, "btn_plans"), "menu:plans"], [t(lang, "btn_menu"), "menu:home"]],
    ]));
  }
  if (data === "menu:plans") {
    await ack(env, query);
    await db.clearWizard(env, user.id);
    const row = await db.getUser(env, user.id);
    if (!row?.profile_complete) return routeHome(env, chatId, row);
    return send(env, chatId, plansText(row), plansKeyboard(langOf(row)));
  }
  if (data.startsWith("plan:buy:")) {
    const key = data.split(":").pop();
    const plan = DATA.PLANS[key];
    if (!plan) return ack(env, query);
    await ack(env, query);
    const invoice = await tg(env, "sendInvoice", {
      chat_id: chatId,
      title: `${BOT_NAME} ${plan.title}`,
      description: String(plan.pitch).replace(/\n/g, " ").slice(0, 255),
      payload: `plan:${key}`,
      currency: "XTR",
      prices: [{ label: plan.title, amount: plan.stars }],
    });
    if (!invoice.ok) await send(env, chatId, "I could not open the Stars payment just then. In BotFather turn on Payments for Stars, then try again.", plansKeyboard(langOf(await db.getUser(env, user.id))));
    return;
  }
  if (data === "menu:song") {
    const row = await db.getUser(env, user.id);
    if (!hasFeature(row, "song")) return ack(env, query, "Elite or Premium", true);
    await ack(env, query);
    state.step = "song";
    await db.saveWizard(env, user.id, state);
    return send(env, chatId, "Send the song name that should sit on your profile.");
  }
  if (data === "profile:delete") {
    await ack(env, query);
    return send(env, chatId, "Delete your profile? This clears your name, photo, and bio.", kb([[["Yes, delete my profile", "profile:delete:yes"]], [["Keep my profile", "menu:profile"]]]));
  }
  if (data === "profile:delete:yes") {
    const row = await db.getUser(env, user.id);
    if (row?.status === "chatting") await endChat(env, user.id, false, "They left. The chat is closed.");
    if (row?.status === "searching") await db.leaveSearch(env, user.id);
    await db.deleteProfile(env, user.id);
    await db.clearWizard(env, user.id);
    await ack(env, query, "Deleted");
    return send(env, chatId, "Your profile is gone. When you feel like it, you can create a new one.", welcomeKeyboard(langOf(row)));
  }
  if (data.startsWith("gfilt:")) {
    const [, mode, gender] = data.split(":");
    if (!["world", "near"].includes(mode) || !["female", "male", "any"].includes(gender)) {
      return ack(env, query, "Pick one of the buttons.", true);
    }
    const row = await db.getUser(env, user.id);
    if (!hasFeature(row, "gender")) return ack(env, query, "Elite or Premium", true);
    await ack(env, query);
    await db.setLookingFor(env, user.id, gender);
    return beginSearch(env, chatId, user.id, true, mode, { genderChosen: true });
  }
  if (data === "menu:mygender") {
    await ack(env, query);
    const row = await db.getUser(env, user.id);
    const now = row?.gender === "female" ? "Woman" : row?.gender === "male" ? "Man" : "not set";
    return send(env, chatId, `How Elite search can see you. Right now: ${now}.\nYou can skip this. It is not asked when you make a profile.`, kb([
      [["Woman", "mygender:female"], ["Man", "mygender:male"]],
      [["Clear", "mygender:clear"]],
      [[t(langOf(row), "btn_menu"), "menu:home"]],
    ]));
  }
  if (data.startsWith("mygender:")) {
    const pick = data.slice("mygender:".length);
    await db.setGender(env, user.id, pick === "clear" ? null : pick);
    await ack(env, query, "Saved");
    return routeHome(env, chatId, await db.getUser(env, user.id));
  }
  if (data === "admin:users" || data.startsWith("admin:users:")) {
    if (!isAdmin(env, user)) return ack(env, query, "Admin only", true);
    await ack(env, query);
    const offset = data === "admin:users" ? 0 : Number(data.slice("admin:users:".length)) || 0;
    return sendUserTable(env, chatId, offset);
  }
  if (data === "menu:search") {
    if (state.step && state.step !== "support" && state.step !== "promo") return ack(env, query, "Finish your profile first.", true);
    await ack(env, query);
    await db.clearWizard(env, user.id);
    return beginSearch(env, chatId, user.id, true, "world");
  }
  if (data === "menu:near") {
    await ack(env, query);
    await db.clearWizard(env, user.id);
    const row = await db.getUser(env, user.id);
    if (!row?.profile_complete) return routeHome(env, chatId, row);
    if (row.latitude == null) {
      state.step = "location";
      await db.saveWizard(env, user.id, state);
      return send(env, chatId, t(langOf(row), "loc_ask"), homeKeyboard(langOf(row)));
    }
    return beginSearch(env, chatId, user.id, true, "near");
  }
  if (data === "menu:rooms") {
    await ack(env, query);
    await db.clearWizard(env, user.id);
    const row = await db.getUser(env, user.id);
    if (!row?.profile_complete) return routeHome(env, chatId, row);
    const lang = langOf(row);
    if (!hasFeature(row, "rooms")) return send(env, chatId, t(lang, "rooms_locked"), plansKeyboard(lang));
    if (row.active_room) {
      const title = await db.roomTitle(env, row.active_room);
      const link = `https://t.me/${await botUsername(env)}?start=room_${row.active_room}`;
      return send(env, chatId, `You are in <b>${esc(title || "your room")}</b>.\nInvite: ${esc(link)}`, kb([[["Invite link", "room:link"]], [["Leave room", "room:leave"]], [[t(lang, "btn_menu"), "menu:home"]]]));
    }
    return send(env, chatId, "<b>Group rooms</b>\n\nMake a small room, then share the link.", kb([[["Create a room", "room:new"]], [[t(lang, "btn_menu"), "menu:home"]]]));
  }
  if (data === "room:new") {
    const row = await db.getUser(env, user.id);
    if (!hasFeature(row, "rooms")) return ack(env, query, "Premium only", true);
    await ack(env, query);
    state.step = "room_title";
    await db.saveWizard(env, user.id, state);
    return send(env, chatId, "What should the room be called? Keep it short and kind.");
  }
  if (data === "room:link") {
    await ack(env, query);
    const row = await db.getUser(env, user.id);
    if (!row?.active_room) return;
    const link = `https://t.me/${await botUsername(env)}?start=room_${row.active_room}`;
    return send(env, chatId, `Share this with friends:\n${esc(link)}`, kb([[["Leave room", "room:leave"]], [[t(langOf(row), "btn_menu"), "menu:home"]]]));
  }
  if (data === "room:leave") {
    await ack(env, query);
    await db.leaveRoom(env, user.id);
    const row = await db.getUser(env, user.id);
    return send(env, chatId, "You left the room.", menuOf(env, row));
  }
  if (data === "search:cancel") {
    await ack(env, query, "Search cancelled");
    await db.leaveSearch(env, user.id);
    const row = await db.getUser(env, user.id);
    return send(env, chatId, "Search cancelled. Come back whenever.", menuOf(env, row));
  }
  if (data === "chat:end") {
    const row = await db.getUser(env, user.id);
    if (row?.status !== "chatting") return ack(env, query, "No chat open.", true);
    await ack(env, query);
    await endChat(env, user.id, false, "They ended the chat.\nSearch again whenever you want.");
    return send(env, chatId, "Chat's closed. Be good to yourself.", menuOf(env, row));
  }
  if (data === "chat:next") {
    await ack(env, query);
    const partnerId = await db.splitChat(env, user.id, true);
    if (partnerId) {
      const partner = await db.getUser(env, partnerId);
      await notify(env, partnerId, "They went to meet someone else.\nHit search if you want the next one too.", menuOf(env, partner));
    }
    return beginSearch(env, chatId, user.id, false, "world");
  }
  if (data === "chat:profile") {
    await ack(env, query);
    const row = await db.getUser(env, user.id);
    if (row?.status !== "chatting" || !row.partner_id) return;
    const partner = await db.getUser(env, row.partner_id);
    if (partner) {
      const lang = langOf(row);
      await profileCard(env, chatId, partner, t(lang, "partner_title"), chatKeyboard(lang), {
        viewerId: user.id,
        lockPhoto: true,
        lang,
      });
    }
    return;
  }
  if (data === "chat:spark") {
    const row = await db.getUser(env, user.id);
    if (row?.status !== "chatting" || !row.partner_id) return ack(env, query, "You're not in a chat right now.", true);
    const line = `<b>A small question for both of you</b>\n\n${esc(DATA.SPARKS[Math.floor(Math.random() * DATA.SPARKS.length)])}\n\nAnswer if you want. No pressure.`;
    await ack(env, query, "Sent");
    const meLang = langOf(row);
    const partner = await db.getUser(env, Number(row.partner_id));
    await send(env, chatId, line, chatKeyboard(meLang));
    await notify(env, Number(row.partner_id), line, chatKeyboard(langOf(partner)));
    return;
  }
  if (data === "chat:report") {
    const row = await db.getUser(env, user.id);
    if (row?.status !== "chatting") return ack(env, query, "You can only report someone during a chat.", true);
    await ack(env, query);
    const rows = Object.entries(DATA.REPORTS).map(([key, label]) => [[label, `report:${key}`]]);
    rows.push([["Back to chat", "report:cancel"]]);
    return send(env, chatId, "What happened?\nThe chat closes, and support is told the ids, the reason, and the session code.", kb(rows));
  }
  if (data.startsWith("report:")) {
    const reason = data.slice(7);
    if (reason === "cancel") {
      await ack(env, query);
      const row = await db.getUser(env, user.id);
      if (row?.status === "chatting") return send(env, chatId, panelText(row.session_code, langOf(row)), chatKeyboard(langOf(row)));
      return routeHome(env, chatId, row);
    }
    if (!DATA.REPORTS[reason]) return ack(env, query);
    const row = await db.getUser(env, user.id);
    if (!row?.partner_id) return ack(env, query, "That chat isn't open anymore.", true);
    const reported = Number(row.partner_id);
    await db.reportUser(env, user.id, reported, reason);
    await ack(env, query, "Noted");
    await support(env, `Empasel safety report\nReason: ${DATA.REPORTS[reason]}\nReporter id: ${user.id}\nReported id: ${reported}\nSession: ${row.session_code || "—"}`);
    await endChat(env, user.id, true, "The chat was closed on their side.");
    return send(env, chatId, "Thanks for telling me. The chat is closed.", menuOf(env, row));
  }
  if (data === "chat:block") {
    await ack(env, query);
    return send(env, chatId, "Blocking means you two will never be matched again.", kb([[["Yes, block them", "chat:block:yes"]], [["Never mind", "report:cancel"]]]));
  }
  if (data === "chat:block:yes") {
    const row = await db.getUser(env, user.id);
    if (row?.status !== "chatting" || !row.partner_id) return ack(env, query, "That chat isn't open anymore.", true);
    const blocked = Number(row.partner_id);
    await ack(env, query, "Blocked");
    await db.blockUser(env, user.id, blocked);
    if (await db.bothBlocked(env, user.id, blocked)) {
      await support(env, `Empasel mutual block\nIds: ${user.id} and ${blocked}\nSession: ${row.session_code || "—"}`);
    }
    await notify(env, blocked, "The chat was closed on their side.", kb([[["Block them too", `bb:${user.id}`]], [["Main menu", "menu:home"]]]));
    return send(env, chatId, "Blocked. You won't be matched again.", menuOf(env, row));
  }
  if (data.startsWith("photo:unlock:")) {
    const ownerId = Number(data.slice("photo:unlock:".length));
    if (!Number.isFinite(ownerId) || ownerId <= 0 || ownerId === user.id) {
      return ack(env, query, "That photo is not available.", true);
    }
    if (await db.hasPhotoUnlock(env, user.id, ownerId)) {
      await ack(env, query, "Already unlocked");
      const owner = await db.getUser(env, ownerId);
      const lang = langOf(await db.getUser(env, user.id));
      if (owner?.photo_file_id && !owner.anonymous) {
        await profileCard(env, chatId, owner, "<b>Unlocked photo</b>", chatKeyboard(lang), {
          viewerId: user.id,
          showPhoto: true,
          lang,
        });
      }
      return;
    }
    await ack(env, query);
    const invoice = await tg(env, "sendInvoice", {
      chat_id: chatId,
      title: `${BOT_NAME} photo unlock`,
      description: "Unlock this profile photo for this chat.",
      payload: `photo:${ownerId}`,
      currency: "XTR",
      prices: [{ label: "Unlock photo", amount: PHOTO_UNLOCK_STARS }],
    });
    if (!invoice.ok) {
      await send(env, chatId, "I could not open the Stars payment just then. In BotFather turn on Payments for Stars, then try again.");
    }
    return;
  }
  if (data.startsWith("bb:")) {
    const other = Number(data.slice(3));
    if (!other || other === user.id) return ack(env, query, "That isn't someone you can block.", true);
    await ack(env, query, "Blocked");
    await db.blockUser(env, user.id, other);
    if (await db.bothBlocked(env, user.id, other)) {
      await support(env, `Empasel mutual block\nIds: ${user.id} and ${other}`);
    }
    const row = await db.getUser(env, user.id);
    return send(env, chatId, "Blocked. You won't be matched again.", menuOf(env, row));
  }
  await ack(env, query);
}

function preload(user) {
  let interests = [];
  try { interests = JSON.parse(user.interests || "[]"); } catch { interests = []; }
  return {
    name: user.name,
    age: user.age,
    gender: user.gender,
    looking_for: user.looking_for,
    relationship: user.relationship || "",
    city: user.city,
    country: user.country,
    bio: user.bio || "",
    photo_file_id: user.photo_file_id || "",
    interests,
    anonymous: !!user.anonymous,
    song: user.song || "",
  };
}
