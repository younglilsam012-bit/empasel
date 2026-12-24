import { DATA } from "./data.js";
import { normLang, relationLabel, t } from "./i18n.js";

export const BOT_NAME = "Empasel";
export const MIN_AGE = 18;
export const MAX_AGE = 80;
export const SUPPORT = "EmpaselSupport";

export function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "\u0026amp;")
    .replace(/</g, "\u0026lt;")
    .replace(/>/g, "\u0026gt;");
}

export function countryFlag(name) {
  const iso = DATA.COUNTRY_ISO[name] || "";
  if (!/^[A-Za-z]{2}$/.test(iso)) return "";
  return [...iso.toUpperCase()].map((ch) => String.fromCodePoint(0x1f1e6 + ch.charCodeAt(0) - 65)).join("");
}

export function kb(rows) {
  return {
    inline_keyboard: rows.map((row) => row.map(([text, data]) => (
      String(data).startsWith("http")
        ? { text, url: data }
        : { text, callback_data: data }
    ))),
  };
}

export function langOf(user) {
  return normLang(user?.lang);
}

export function navRow(back, lang = "en") {
  return back
    ? [[t(lang, "btn_back"), "wiz:back"], [t(lang, "btn_cancel"), "wiz:cancel"]]
    : [[t(lang, "btn_cancel"), "wiz:cancel"]];
}

export function activePlan(user) {
  if (!user) return "free";
  const plan = String(user.plan || "free").toLowerCase();
  if (!DATA.PLANS[plan] || !user.plan_until) return "free";
  const end = Date.parse(String(user.plan_until));
  if (Number.isNaN(end) || end < Date.now()) return "free";
  return plan;
}

export function hasFeature(user, feature) {
  const plan = activePlan(user);
  if (["unlimited", "near", "song", "gender"].includes(feature)) return plan === "elite" || plan === "premium";
  if (feature === "rooms" || feature === "filters") return plan === "premium";
  return false;
}

export function planStatusLine(user) {
  const lang = langOf(user);
  const plan = activePlan(user);
  if (plan === "free") return t(lang, "plan_free");
  const day = String(user?.plan_until || "").slice(0, 10);
  return t(lang, "plan_paid", {
    title: DATA.PLANS[plan].title,
    until: day ? ` until ${day}` : "",
  });
}

export function interestLine(raw, lang = "en") {
  let keys = [];
  try { keys = JSON.parse(raw || "[]"); } catch { keys = []; }
  const labels = keys.filter((key) => DATA.INTERESTS[key]).map((key) => DATA.INTERESTS[key]);
  return labels.length ? labels.join("  ") : t(lang, "no_interests");
}

function relationLine(userOrDraft, lang) {
  const key = userOrDraft?.relationship;
  if (!key) return "";
  return `\n${t(lang, "rel_line", { label: relationLabel(lang, key) })}`;
}

export function renderPublic(user, headline, lang) {
  const L = normLang(lang || user?.lang);
  const hidden = !!user.anonymous;
  const shown = hidden ? t(L, "someone") : (user.name || t(L, "someone"));
  const bio = user.bio ? esc(user.bio) : t(L, "bio_private");
  let place = esc(user.city || "");
  if (user.country) place = place ? `${place}, ${esc(user.country)}` : esc(user.country);
  const song = String(user.song || "").trim();
  return `${headline}\n\n<b>${esc(shown)}</b>  ·  ${Number(user.age)}${relationLine(user, L)}\n${place}\n\n${bio}\n\n${interestLine(user.interests, L)}${song ? `\n${t(L, "song")}: ${esc(song)}` : ""}`;
}

export function renderDraft(draft, lang = "en") {
  const L = normLang(lang);
  const shown = draft.anonymous ? t(L, "someone") : (draft.name || "—");
  let place = esc(draft.city || "—");
  if (draft.country) place = `${place}, ${esc(draft.country)}`;
  return `${t(L, "draft_title")}\n\n<b>${esc(shown)}</b>  ·  ${draft.age || "—"}${relationLine(draft, L)}\n${place}\n\n${esc(draft.bio || "").trim() || t(L, "skipped")}\n\n${interestLine(JSON.stringify(draft.interests || []), L)}\n\n${t(L, "draft_save")}`;
}

export function welcomeText(lang = "en") {
  return t(lang, "welcome");
}

export function helpText(lang = "en") {
  return t(lang, "help");
}

export function mainMenuText(user) {
  const lang = langOf(user);
  return t(lang, "menu", {
    name: esc(user.name || "there"),
    plan: planStatusLine(user),
    n: Number(user?.invites_count || 0),
  });
}

export function searchingText(lang = "en") {
  return t(lang, "searching");
}

export function panelText(code, lang = "en") {
  let body = t(lang, "panel");
  if (code) body += `\n\nChat code: <code>${esc(code)}</code>`;
  return body;
}

export function plansText(user) {
  const lang = langOf(user);
  const plan = activePlan(user);
  const head = plan === "free"
    ? t(lang, "plans_head_free")
    : t(lang, "plans_head_paid", { plan: planStatusLine(user) });
  const elite = DATA.PLANS.elite;
  const premium = DATA.PLANS.premium;
  return `${head}\n\n<b>${elite.title}</b> — ${elite.stars} Stars for ${elite.days} days\n${elite.pitch}\n\n<b>${premium.title}</b> — ${premium.stars} Stars for ${premium.days} days\n${premium.pitch}\n\n${t(lang, "plans_foot")}`;
}

export function inviteText(user, link, people = []) {
  const lang = langOf(user);
  const n = Number(user?.invites_count || 0);
  const plan = activePlan(user);
  let next = t(lang, "invite_both");
  if (n < 3) next = t(lang, "invite_more3", { n: 3 - n });
  else if (n < 10) next = t(lang, "invite_more10", { n: 10 - n });
  const hold = plan === "premium" ? t(lang, "invite_hold") : "";
  let peopleBlock = t(lang, "invite_none");
  if (people.length) {
    const list = people.map((person) => {
      const name = person.anonymous ? t(lang, "someone") : (person.name || t(lang, "someone"));
      return `• ${esc(name)}`;
    }).join("\n");
    peopleBlock = t(lang, "invite_people", { list });
  }
  return t(lang, "invite", { n, next, hold, link: esc(link), people: peopleBlock });
}

export function rewardText(reward, lang = "en") {
  const L = normLang(lang);
  const count = Number(reward?.count || 0);
  const noun = count === 1 ? t(L, "reward_noun1") : t(L, "reward_noun2");
  let body = t(L, "reward", { count, noun });
  if (reward?.days > 0 && reward.grant) {
    const name = reward.grant.plan === "premium" ? "Premium" : "Elite";
    const day = String(reward.grant.until || "").slice(0, 10);
    const unit = reward.days === 1 ? t(L, "reward_day") : t(L, "reward_days");
    body += t(L, "reward_on", { name, days: reward.days, unit, day: esc(day) });
    if (reward.grant.plan === "premium") body += t(L, "reward_premium");
  } else if (count < 3) {
    body += t(L, "reward_left3", { n: 3 - count });
  } else if (count < 10) {
    body += t(L, "reward_left10", { n: 10 - count });
  }
  return body;
}

export function cleanText(value, limit) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text || text.length > limit) return null;
  const lowered = text.toLowerCase();
  if (lowered.includes("http://") || lowered.includes("https://") || lowered.includes("t.me/") || lowered.includes("www.")) return null;
  return text;
}

export function mainMenuKeyboard(opts = {}, lang = "en") {
  const L = normLang(lang);
  const rows = [
    [[t(L, "btn_search"), "menu:search"]],
    [[t(L, "btn_near"), "menu:near"]],
    [[t(L, "btn_invite"), "menu:invite"]],
    [[t(L, "btn_rooms"), "menu:rooms"]],
    [[t(L, "btn_plans"), "menu:plans"]],
    [[t(L, "btn_promo"), "menu:promo"]],
    [[t(L, "btn_support"), "menu:support"]],
    [[t(L, "btn_profile"), "menu:profile"], [t(L, "btn_edit"), "menu:edit"]],
    [[t(L, "btn_stats"), "menu:stats"], [t(L, "btn_help"), "menu:help"]],
  ];
  if (opts.admin) rows.push([[t(L, "btn_users"), "admin:users"]]);
  return kb(rows);
}

export function welcomeKeyboard(lang = "en") {
  const L = normLang(lang);
  return kb([
    [[t(L, "btn_create"), "onboard:go"]],
    [[t(L, "btn_invite"), "menu:invite"]],
    [[t(L, "btn_how"), "onboard:help"]],
  ]);
}

export function searchingKeyboard(lang = "en") {
  return kb([[[t(lang, "btn_cancel_search"), "search:cancel"]]]);
}

export function chatKeyboard(lang = "en") {
  const L = normLang(lang);
  return kb([
    [[t(L, "btn_end"), "chat:end"], [t(L, "btn_nextp"), "chat:next"]],
    [[t(L, "btn_their"), "chat:profile"], [t(L, "btn_spark"), "chat:spark"]],
    [[t(L, "btn_report"), "chat:report"], [t(L, "btn_block"), "chat:block"]],
  ]);
}

export function homeKeyboard(lang = "en") {
  return kb([[[t(lang, "btn_menu"), "menu:home"]]]);
}

export function languageKeyboard() {
  return kb([
    [[t("en", "lang_en"), "lang:en"], [t("de", "lang_de"), "lang:de"]],
    [[t("ru", "lang_ru"), "lang:ru"], [t("ar", "lang_ar"), "lang:ar"]],
  ]);
}

export function plansKeyboard(lang = "en") {
  const elite = DATA.PLANS.elite;
  const premium = DATA.PLANS.premium;
  const L = normLang(lang);
  return kb([
    [[`Elite, ${elite.stars} Stars`, "plan:buy:elite"]],
    [[`Premium, ${premium.stars} Stars`, "plan:buy:premium"]],
    [[t(L, "btn_invite"), "menu:invite"]],
    [[t(L, "btn_menu"), "menu:home"]],
  ]);
}

export function ageKeyboard(page = 0, lang = "en") {
  const ages = [];
  for (let age = MIN_AGE; age <= MAX_AGE; age += 1) ages.push(age);
  const pageSize = 20;
  const start = Math.max(0, page) * pageSize;
  const chunk = ages.slice(start, start + pageSize);
  const rows = [];
  let row = [];
  for (const age of chunk) {
    row.push([String(age), `age:${age}`]);
    if (row.length === 5) { rows.push(row); row = []; }
  }
  if (row.length) rows.push(row);
  const nav = [];
  if (start > 0) nav.push([t(lang, "btn_prev"), `agep:${page - 1}`]);
  if (start + pageSize < ages.length) nav.push([t(lang, "btn_next"), `agep:${page + 1}`]);
  if (nav.length) rows.push(nav);
  rows.push(navRow(true, lang));
  return kb(rows);
}

export function countryKeyboard(page, draft, editing, lang = "en") {
  const pageSize = 6;
  const start = Math.max(0, page) * pageSize;
  const rows = DATA.COUNTRIES.slice(start, start + pageSize).map((name, offset) => {
    const flag = countryFlag(name);
    return [[flag ? `${flag} ${name}` : name, `cc:${start + offset}`]];
  });
  const nav = [];
  if (start > 0) nav.push([t(lang, "btn_prev"), `cp:${page - 1}`]);
  if (start + pageSize < DATA.COUNTRIES.length) nav.push([t(lang, "btn_next"), `cp:${page + 1}`]);
  if (nav.length) rows.push(nav);
  if (editing && draft.country) rows.push([[t(lang, "btn_keep"), "keep:country"]]);
  rows.push(navRow(true, lang));
  return kb(rows);
}

export function genderKeyboard(draft, editing, lang = "en") {
  const rows = Object.entries(DATA.GENDERS).map(([key, label]) => [[label, `gender:${key}`]]);
  if (editing && draft.gender) rows.push([[t(lang, "btn_keep"), "keep:gender"]]);
  rows.push(navRow(false, lang));
  return kb(rows);
}

export function seekKeyboard(draft, editing, lang = "en") {
  const rows = Object.entries(DATA.SEEKS).map(([key, label]) => [[label, `seek:${key}`]]);
  if (editing && draft.looking_for) rows.push([[t(lang, "btn_keep"), "keep:looking_for"]]);
  rows.push(navRow(true, lang));
  return kb(rows);
}

export function relationKeyboard(draft, editing, lang = "en") {
  const L = normLang(lang);
  const rows = [
    [[t(L, "rel_seeking_bf"), "rel:seeking_bf"]],
    [[t(L, "rel_seeking_gf"), "rel:seeking_gf"]],
    [[t(L, "rel_married"), "rel:married"]],
    [[t(L, "rel_widowed"), "rel:widowed"]],
  ];
  if (editing && draft.relationship) rows.push([[t(L, "btn_keep"), "keep:relationship"]]);
  rows.push(navRow(false, L));
  return kb(rows);
}

export function interestsKeyboard(selected, editing, draft, lang = "en") {
  const rows = [];
  let pair = [];
  for (const [key, label] of Object.entries(DATA.INTERESTS)) {
    pair.push([selected.includes(key) ? `[on] ${label}` : label, `int:${key}`]);
    if (pair.length === 2) { rows.push(pair); pair = []; }
  }
  if (pair.length) rows.push(pair);
  rows.push([[t(lang, "btn_done"), "int:done"]]);
  if (editing && (draft.interests || []).length) rows.push([[t(lang, "btn_keep"), "keep:interests"]]);
  rows.push(navRow(true, lang));
  return kb(rows);
}

export function pickSpark() {
  const list = DATA.SPARKS;
  return list[Math.floor(Math.random() * list.length)];
}
