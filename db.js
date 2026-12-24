import { activePlan, nowIso } from "./logic.js";

const INVITE_ALTERS = [
  "ALTER TABLE users ADD COLUMN invite_code TEXT",
  "ALTER TABLE users ADD COLUMN invited_by INTEGER",
  "ALTER TABLE users ADD COLUMN invite_credited INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE users ADD COLUMN invites_count INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE users ADD COLUMN reward_3 INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE users ADD COLUMN reward_10 INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE users ADD COLUMN lang TEXT",
  "ALTER TABLE users ADD COLUMN relationship TEXT",
  "ALTER TABLE users ADD COLUMN promo_used INTEGER NOT NULL DEFAULT 0",
];

let migrated = false;

export async function migrate(env) {
  if (migrated || !env?.DB) return;
  for (const sql of INVITE_ALTERS) {
    try {
      await env.DB.prepare(sql).run();
    } catch (error) {
      const msg = String(error?.message || error).toLowerCase();
      if (!msg.includes("duplicate column")) throw error;
    }
  }
  await env.DB.prepare(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_code ON users(invite_code)"
  ).run();
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS photo_unlocks (
         viewer_id INTEGER NOT NULL,
         owner_id INTEGER NOT NULL,
         created_at TEXT NOT NULL,
         PRIMARY KEY (viewer_id, owner_id)
       )`
    ).run();
  } catch (error) {
    const msg = String(error?.message || error).toLowerCase();
    if (!msg.includes("already exists")) throw error;
  }
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS promo_codes (
         code TEXT PRIMARY KEY,
         plan TEXT NOT NULL,
         days INTEGER NOT NULL,
         max_uses INTEGER NOT NULL,
         uses INTEGER NOT NULL DEFAULT 0
       )`
    ).run();
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS promo_redemptions (
         code TEXT NOT NULL,
         user_id INTEGER NOT NULL,
         created_at TEXT NOT NULL,
         PRIMARY KEY (code, user_id)
       )`
    ).run();
    await env.DB.prepare(
      `INSERT INTO promo_codes (code, plan, days, max_uses, uses)
       VALUES ('EMPASEL10', 'elite', 30, 10, 0)
       ON CONFLICT(code) DO NOTHING`
    ).run();
  } catch (error) {
    const msg = String(error?.message || error).toLowerCase();
    if (!msg.includes("already exists")) throw error;
  }
  migrated = true;
}

export async function getUser(env, id) {
  return env.DB.prepare("SELECT * FROM users WHERE user_id = ?").bind(id).first();
}

export async function touch(env, id, username) {
  const stamp = nowIso();
  await env.DB.prepare(
    `INSERT INTO users (user_id, username, created_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET username = excluded.username, updated_at = excluded.updated_at`
  ).bind(id, username || null, stamp, stamp).run();
  return getUser(env, id);
}

export async function getWizard(env, id) {
  const row = await env.DB.prepare("SELECT step, editing, draft FROM wizard WHERE user_id = ?").bind(id).first();
  if (!row) return { step: null, editing: false, draft: {} };
  let draft = {};
  try { draft = JSON.parse(row.draft || "{}"); } catch { draft = {}; }
  return { step: row.step, editing: !!row.editing, draft };
}

export async function saveWizard(env, id, state) {
  await env.DB.prepare(
    `INSERT INTO wizard (user_id, step, editing, draft) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET step = excluded.step, editing = excluded.editing, draft = excluded.draft`
  ).bind(id, state.step, state.editing ? 1 : 0, JSON.stringify(state.draft || {})).run();
}

export async function clearWizard(env, id) {
  await env.DB.prepare("DELETE FROM wizard WHERE user_id = ?").bind(id).run();
}

export async function saveProfile(env, id, draft) {
  const before = await getUser(env, id);
  const keepGender = draft.gender === "female" || draft.gender === "male"
    ? draft.gender
    : (before?.gender === "female" || before?.gender === "male" ? before.gender : null);
  const keepSeek = before?.looking_for === "female" || before?.looking_for === "male"
    ? before.looking_for
    : "any";
  await env.DB.prepare(
    `UPDATE users SET name=?, age=?, gender=?, looking_for=?, relationship=?, city=?, country=?, bio=?,
      photo_file_id=?, interests=?, anonymous=?, song=?, profile_complete=1, updated_at=?
     WHERE user_id=?`
  ).bind(
    draft.name,
    Number(draft.age),
    keepGender,
    keepSeek,
    draft.relationship || before?.relationship || null,
    draft.city,
    draft.country || "",
    draft.bio || "",
    draft.photo_file_id || "",
    JSON.stringify(draft.interests || []),
    draft.anonymous ? 1 : 0,
    draft.song || "",
    nowIso(),
    id
  ).run();
  if (before?.profile_complete) return { first: false, reward: null };
  return { first: true, reward: await creditIfFirstProfile(env, id) };
}

export async function setLocation(env, id, lat, lon) {
  await env.DB.prepare("UPDATE users SET latitude=?, longitude=?, updated_at=? WHERE user_id=?")
    .bind(lat, lon, nowIso(), id).run();
}

export async function leaveSearch(env, id) {
  await env.DB.prepare(
    "UPDATE users SET status='idle', searching_since=NULL, updated_at=? WHERE user_id=? AND status='searching'"
  ).bind(nowIso(), id).run();
}

export async function splitChat(env, id, avoid) {
  const me = await getUser(env, id);
  if (!me || me.status !== "chatting" || !me.partner_id) return null;
  const partnerId = Number(me.partner_id);
  const stamp = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE users SET status='idle', partner_id=NULL, searching_since=NULL, updated_at=?,
         avoid_id=CASE WHEN ? = 1 THEN ? ELSE avoid_id END
       WHERE user_id=?`
    ).bind(stamp, avoid ? 1 : 0, partnerId, id),
    env.DB.prepare(
      `UPDATE users SET status='idle', partner_id=NULL, searching_since=NULL, updated_at=?
       WHERE user_id=? AND partner_id=?`
    ).bind(stamp, partnerId, id),
  ]);
  return partnerId;
}

export async function forceIdle(env, a, b) {
  const stamp = nowIso();
  await env.DB.prepare(
    `UPDATE users SET status='idle', partner_id=NULL, searching_since=NULL, updated_at=? WHERE user_id IN (?, ?)`
  ).bind(stamp, a, b).run();
}

function hex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))]
    .map((n) => n.toString(16).padStart(2, "0")).join("");
}

export async function startAndClaim(env, userId, clearAvoid, mode) {
  let me = await getUser(env, userId);
  if (!me || !me.profile_complete) return { outcome: "need_profile" };
  if (me.status === "chatting") return { outcome: "in_chat" };
  if (mode === "near" && (me.latitude == null || me.longitude == null)) return { outcome: "need_location" };
  const stamp = nowIso();
  const already = me.status === "searching";
  if (!already) {
    await env.DB.prepare(
      `UPDATE users SET status='searching', partner_id=NULL, searching_since=?, updated_at=?, search_mode=?,
         avoid_id=CASE WHEN ? = 1 THEN NULL ELSE avoid_id END
       WHERE user_id=? AND status != 'chatting'`
    ).bind(stamp, stamp, mode, clearAvoid ? 1 : 0, userId).run();
  } else if (clearAvoid) {
    await env.DB.prepare(
      "UPDATE users SET avoid_id=NULL, search_mode=?, updated_at=? WHERE user_id=? AND status='searching'"
    ).bind(mode, stamp, userId).run();
  }
  me = await getUser(env, userId);
  if (!me || me.status !== "searching") return { outcome: "in_chat" };
  const partner = mode === "near" ? await findNear(env, me) : await findWorld(env, me);
  if (!partner) return { outcome: already ? "already_waiting" : "waiting" };
  const ok = await commitPair(env, me.user_id, partner.user_id);
  if (!ok) return { outcome: "waiting" };
  await noteChatStarted(env, me.user_id, partner.user_id);
  return { outcome: "matched", pair: [await getUser(env, me.user_id), await getUser(env, partner.user_id)] };
}

async function findWorld(env, me) {
  return env.DB.prepare(
    `SELECT * FROM users
     WHERE status='searching' AND profile_complete=1 AND user_id != ?
       AND (avoid_id IS NULL OR avoid_id != ?)
       AND (? IS NULL OR user_id != ?)
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = users.user_id AND b.blocked_id = ?)
            OR (b.blocker_id = ? AND b.blocked_id = users.user_id)
       )
       AND COALESCE(search_mode, 'world') = 'world'
       AND (COALESCE(?, 'any') = 'any' OR gender = ?)
       AND (COALESCE(looking_for, 'any') = 'any' OR looking_for = ?)
     ORDER BY CASE WHEN lower(city) = lower(?) THEN 0 ELSE 1 END, searching_since ASC
     LIMIT 1`
  ).bind(
    me.user_id, me.user_id, me.avoid_id, me.avoid_id, me.user_id, me.user_id,
    me.looking_for, me.looking_for, me.gender, me.city
  ).first();
}

function kmBetween(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

async function findNear(env, me) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM users
     WHERE status='searching' AND profile_complete=1 AND search_mode='near'
       AND latitude IS NOT NULL AND longitude IS NOT NULL AND user_id != ?
       AND (avoid_id IS NULL OR avoid_id != ?)
       AND (? IS NULL OR user_id != ?)
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = users.user_id AND b.blocked_id = ?)
            OR (b.blocker_id = ? AND b.blocked_id = users.user_id)
       )
       AND (COALESCE(?, 'any') = 'any' OR gender = ?)
       AND (COALESCE(looking_for, 'any') = 'any' OR looking_for = ?)
     ORDER BY searching_since ASC LIMIT 40`
  ).bind(
    me.user_id, me.user_id, me.avoid_id, me.avoid_id, me.user_id, me.user_id,
    me.looking_for, me.looking_for, me.gender
  ).all();
  let best = null;
  let bestKm = 50;
  for (const person of results || []) {
    const dist = kmBetween(me.latitude, me.longitude, person.latitude, person.longitude);
    if (dist <= bestKm) {
      best = person;
      bestKm = dist;
    }
  }
  return best;
}

async function commitPair(env, first, second) {
  const stamp = nowIso();
  const code = hex(3);
  const results = await env.DB.batch([
    env.DB.prepare(
      `UPDATE users SET status='chatting', partner_id=?, avoid_id=NULL, session_code=?, updated_at=?
       WHERE user_id=? AND status='searching'`
    ).bind(second, code, stamp, first),
    env.DB.prepare(
      `UPDATE users SET status='chatting', partner_id=?, avoid_id=NULL, session_code=?, updated_at=?
       WHERE user_id=? AND status='searching'`
    ).bind(first, code, stamp, second),
  ]);
  const a = results[0]?.meta?.changes || 0;
  const b = results[1]?.meta?.changes || 0;
  if (a === 1 && b === 1) return true;
  await env.DB.prepare(
    `UPDATE users SET status='searching', partner_id=NULL, session_code=NULL, updated_at=?
     WHERE user_id IN (?, ?) AND status='chatting' AND session_code=?`
  ).bind(stamp, first, second, code).run();
  return false;
}

async function rollWeek(env, user) {
  const stamp = nowIso();
  let need = !user.week_started;
  if (!need) {
    const start = Date.parse(String(user.week_started));
    if (Number.isNaN(start) || Date.now() - start >= 7 * 86400000) need = true;
  }
  if (!need) return user;
  await env.DB.prepare(
    "UPDATE users SET week_started=?, week_chats=0, week_messages=0, updated_at=? WHERE user_id=?"
  ).bind(stamp, stamp, user.user_id).run();
  return (await getUser(env, user.user_id)) || user;
}

function inFirstWeek(user) {
  const born = Date.parse(String(user.created_at || ""));
  if (Number.isNaN(born)) return true;
  return Date.now() - born < 7 * 86400000;
}

export async function canStartChat(env, userId) {
  let user = await getUser(env, userId);
  if (!user) return { ok: false, reason: "Profile first." };
  if (activePlan(user) !== "free") return { ok: true, reason: "" };
  user = await rollWeek(env, user);
  const limit = inFirstWeek(user) ? 20 : 5;
  const used = Number(user.week_chats || 0);
  if (used >= limit) {
    return {
      ok: false,
      reason: `You have used your free chats for this period (${used}/${limit}). Open Plans if you want unlimited chats.`,
    };
  }
  return { ok: true, reason: "" };
}

async function noteChatStarted(env, first, second) {
  await env.DB.prepare(
    "UPDATE users SET chats_count = chats_count + 1, seen_count = seen_count + 1 WHERE user_id IN (?, ?)"
  ).bind(first, second).run();
  for (const uid of [first, second]) {
    let user = await getUser(env, uid);
    if (!user || activePlan(user) !== "free") continue;
    user = await rollWeek(env, user);
    await env.DB.prepare("UPDATE users SET week_chats = week_chats + 1, updated_at=? WHERE user_id=?")
      .bind(nowIso(), uid).run();
  }
}

export async function canSendMessage(env, userId) {
  let user = await getUser(env, userId);
  if (!user) return { ok: false, reason: "Profile first." };
  if (activePlan(user) !== "free") return { ok: true, reason: "" };
  if (inFirstWeek(user)) return { ok: true, reason: "" };
  user = await rollWeek(env, user);
  const used = Number(user.week_messages || 0);
  if (used >= 50) {
    return {
      ok: false,
      reason: `You have reached the free message limit this week (${used}/50). Plans unlock unlimited messages.`,
    };
  }
  return { ok: true, reason: "" };
}

export async function noteMessageSent(env, userId) {
  let user = await getUser(env, userId);
  if (!user || activePlan(user) !== "free" || inFirstWeek(user)) return;
  user = await rollWeek(env, user);
  await env.DB.prepare("UPDATE users SET week_messages = week_messages + 1, updated_at=? WHERE user_id=?")
    .bind(nowIso(), userId).run();
}

export async function grantPlan(env, userId, plan, days) {
  const end = new Date(Date.now() + days * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");
  await env.DB.prepare("UPDATE users SET plan=?, plan_until=?, updated_at=? WHERE user_id=?")
    .bind(plan, end, nowIso(), userId).run();
  return { plan, until: end, days, userId };
}

export async function extendPlan(env, userId, days, prefer = "elite") {
  const user = await getUser(env, userId);
  if (!user) return null;
  const current = activePlan(user);
  const plan = current === "premium" || current === "elite" ? current : prefer;
  const existingEnd = Date.parse(String(user.plan_until || ""));
  const base = current === "free" || Number.isNaN(existingEnd) ? Date.now() : Math.max(existingEnd, Date.now());
  const end = new Date(base + days * 86400000).toISOString().replace(/\.\d{3}Z$/, "Z");
  await env.DB.prepare("UPDATE users SET plan=?, plan_until=?, updated_at=? WHERE user_id=?")
    .bind(plan, end, nowIso(), userId).run();
  return { plan, until: end, days, userId };
}

export async function ensureInviteCode(env, userId) {
  const user = await getUser(env, userId);
  if (!user) return "";
  if (user.invite_code) return String(user.invite_code);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = hex(4);
    try {
      const res = await env.DB.prepare(
        "UPDATE users SET invite_code=?, updated_at=? WHERE user_id=? AND (invite_code IS NULL OR invite_code='')"
      ).bind(code, nowIso(), userId).run();
      if ((res.meta?.changes || 0) === 1) return code;
      const again = await getUser(env, userId);
      if (again?.invite_code) return String(again.invite_code);
    } catch (error) {
      const msg = String(error?.message || error).toLowerCase();
      if (!msg.includes("unique")) throw error;
    }
  }
  const fallback = `${Number(userId).toString(16)}${hex(2)}`;
  await env.DB.prepare(
    "UPDATE users SET invite_code=?, updated_at=? WHERE user_id=? AND (invite_code IS NULL OR invite_code='')"
  ).bind(fallback, nowIso(), userId).run();
  const finalUser = await getUser(env, userId);
  return String(finalUser?.invite_code || fallback);
}

export async function attachInviter(env, userId, code) {
  const clean = String(code || "").trim().toLowerCase();
  if (!/^[a-f0-9]{6,32}$/.test(clean)) return { ok: false, reason: "bad" };
  const inviter = await env.DB.prepare("SELECT user_id FROM users WHERE invite_code=?").bind(clean).first();
  if (!inviter) return { ok: false, reason: "missing" };
  if (Number(inviter.user_id) === Number(userId)) return { ok: false, reason: "self" };
  const me = await getUser(env, userId);
  if (!me) return { ok: false, reason: "missing" };
  if (me.profile_complete) return { ok: false, reason: "late" };
  if (me.invited_by) return { ok: false, reason: "already" };
  const res = await env.DB.prepare(
    "UPDATE users SET invited_by=?, updated_at=? WHERE user_id=? AND invited_by IS NULL AND profile_complete=0"
  ).bind(Number(inviter.user_id), nowIso(), userId).run();
  return { ok: (res.meta?.changes || 0) === 1, reason: (res.meta?.changes || 0) === 1 ? "ok" : "already", inviterId: Number(inviter.user_id) };
}

async function creditIfFirstProfile(env, userId) {
  const me = await getUser(env, userId);
  if (!me?.invited_by || Number(me.invite_credited)) return null;
  const claimed = await env.DB.prepare(
    "UPDATE users SET invite_credited=1, updated_at=? WHERE user_id=? AND invite_credited=0 AND invited_by IS NOT NULL"
  ).bind(nowIso(), userId).run();
  if ((claimed.meta?.changes || 0) !== 1) return null;
  const inviterId = Number(me.invited_by);
  if (!inviterId || inviterId === Number(userId)) return null;
  await env.DB.prepare(
    "UPDATE users SET invites_count = COALESCE(invites_count, 0) + 1, updated_at=? WHERE user_id=?"
  ).bind(nowIso(), inviterId).run();
  const inviter = await getUser(env, inviterId);
  if (!inviter) return null;
  const count = Number(inviter.invites_count || 0);
  let days = 0;
  if (count >= 3) {
    const marked = await env.DB.prepare(
      "UPDATE users SET reward_3=1, updated_at=? WHERE user_id=? AND reward_3=0 AND invites_count>=3"
    ).bind(nowIso(), inviterId).run();
    if ((marked.meta?.changes || 0) === 1) days += 1;
  }
  if (count >= 10) {
    const marked = await env.DB.prepare(
      "UPDATE users SET reward_10=1, updated_at=? WHERE user_id=? AND reward_10=0 AND invites_count>=10"
    ).bind(nowIso(), inviterId).run();
    if ((marked.meta?.changes || 0) === 1) days += 3;
  }
  let grant = null;
  if (days > 0) grant = await extendPlan(env, inviterId, days, "elite");
  return { inviterId, count, days, grant };
}


export async function hasPhotoUnlock(env, viewerId, ownerId) {
  if (Number(viewerId) === Number(ownerId)) return true;
  const row = await env.DB.prepare(
    "SELECT 1 AS ok FROM photo_unlocks WHERE viewer_id=? AND owner_id=?"
  ).bind(viewerId, ownerId).first();
  return !!row;
}

export async function grantPhotoUnlock(env, viewerId, ownerId) {
  await env.DB.prepare(
    `INSERT INTO photo_unlocks (viewer_id, owner_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(viewer_id, owner_id) DO NOTHING`
  ).bind(viewerId, ownerId, nowIso()).run();
}

export async function setGender(env, id, gender) {
  const value = gender === "female" || gender === "male" ? gender : null;
  await env.DB.prepare("UPDATE users SET gender=?, updated_at=? WHERE user_id=?")
    .bind(value, nowIso(), id).run();
}

export async function setLookingFor(env, id, gender) {
  const value = gender === "female" || gender === "male" ? gender : "any";
  await env.DB.prepare("UPDATE users SET looking_for=?, updated_at=? WHERE user_id=?")
    .bind(value, nowIso(), id).run();
}

export async function listUsers(env, offset = 0, limit = 12) {
  const totalRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first();
  const { results } = await env.DB.prepare(
    `SELECT user_id, username, name, age, plan, profile_complete, gender, city, country
     FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?`
  ).bind(limit, offset).all();
  return { total: Number(totalRow?.n || 0), rows: results || [] };
}

export async function blockUser(env, blocker, blocked) {
  await env.DB.prepare(
    `INSERT INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)
     ON CONFLICT(blocker_id, blocked_id) DO NOTHING`
  ).bind(blocker, blocked, nowIso()).run();
  return splitChat(env, blocker, true);
}

export async function bothBlocked(env, a, b) {
  const row = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM blocks WHERE blocker_id=? AND blocked_id=?) +
       (SELECT COUNT(*) FROM blocks WHERE blocker_id=? AND blocked_id=?) AS n`
  ).bind(a, b, b, a).first();
  return Number(row?.n || 0) >= 2;
}

export async function reportUser(env, reporter, reported, reason) {
  await env.DB.prepare(
    "INSERT INTO reports (reporter_id, reported_id, reason, created_at) VALUES (?, ?, ?, ?)"
  ).bind(reporter, reported, reason, nowIso()).run();
}

export async function deleteProfile(env, id) {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE users SET name=NULL, age=NULL, gender=NULL, looking_for=NULL, relationship=NULL, city=NULL, country=NULL,
         bio=NULL, photo_file_id=NULL, interests=NULL, anonymous=0, profile_complete=0,
         status='idle', partner_id=NULL, avoid_id=NULL, searching_since=NULL,
         active_room=NULL, search_mode=NULL, session_code=NULL, song=NULL, updated_at=?
       WHERE user_id=?`
    ).bind(nowIso(), id),
    env.DB.prepare("DELETE FROM room_members WHERE user_id=?").bind(id),
  ]);
}

export async function setLang(env, id, lang) {
  await env.DB.prepare("UPDATE users SET lang=?, updated_at=? WHERE user_id=?")
    .bind(lang, nowIso(), id).run();
}

export async function listInvitees(env, inviterId) {
  const { results } = await env.DB.prepare(
    `SELECT name, anonymous FROM users
     WHERE invited_by=? AND invite_credited=1
     ORDER BY updated_at DESC LIMIT 10`
  ).bind(inviterId).all();
  return results || [];
}

export async function redeemPromo(env, userId, raw) {
  const code = String(raw || "").trim().toUpperCase();
  if (!/^[A-Z0-9]{4,20}$/.test(code)) return { ok: false, reason: "bad" };
  const me = await getUser(env, userId);
  if (!me) return { ok: false, reason: "bad" };
  if (Number(me.promo_used)) return { ok: false, reason: "once" };
  const promo = await env.DB.prepare("SELECT * FROM promo_codes WHERE code=?").bind(code).first();
  if (!promo) return { ok: false, reason: "bad" };
  if (Number(promo.uses) >= Number(promo.max_uses)) return { ok: false, reason: "full" };
  const already = await env.DB.prepare(
    "SELECT 1 AS ok FROM promo_redemptions WHERE code=? AND user_id=?"
  ).bind(code, userId).first();
  if (already) return { ok: false, reason: "once" };
  const stamp = nowIso();
  const taken = await env.DB.prepare(
    "UPDATE promo_codes SET uses = uses + 1 WHERE code=? AND uses < max_uses"
  ).bind(code).run();
  if ((taken.meta?.changes || 0) !== 1) return { ok: false, reason: "full" };
  await env.DB.prepare(
    "INSERT INTO promo_redemptions (code, user_id, created_at) VALUES (?, ?, ?)"
  ).bind(code, userId, stamp).run();
  await env.DB.prepare("UPDATE users SET promo_used=1, updated_at=? WHERE user_id=?")
    .bind(stamp, userId).run();
  const grant = await extendPlan(env, userId, Number(promo.days), String(promo.plan || "elite"));
  return { ok: true, reason: "ok", grant };
}

export async function createRoom(env, ownerId, title) {
  const code = hex(3);
  const stamp = nowIso();
  await env.DB.batch([
    env.DB.prepare("INSERT INTO rooms (code, owner_id, title, created_at) VALUES (?, ?, ?, ?)")
      .bind(code, ownerId, title, stamp),
    env.DB.prepare("INSERT INTO room_members (code, user_id, joined_at) VALUES (?, ?, ?)")
      .bind(code, ownerId, stamp),
    env.DB.prepare(
      `UPDATE users SET active_room=?, status='idle', searching_since=NULL, updated_at=?
       WHERE user_id=? AND status != 'chatting'`
    ).bind(code, stamp, ownerId),
  ]);
  return code;
}

export async function joinRoom(env, userId, code) {
  const room = await env.DB.prepare("SELECT * FROM rooms WHERE code=?").bind(code).first();
  if (!room) return null;
  const stamp = nowIso();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO room_members (code, user_id, joined_at) VALUES (?, ?, ?) ON CONFLICT(code, user_id) DO NOTHING"
    ).bind(code, userId, stamp),
    env.DB.prepare(
      `UPDATE users SET active_room=?, updated_at=?,
         status=CASE WHEN status='searching' THEN 'idle' ELSE status END,
         searching_since=CASE WHEN status='searching' THEN NULL ELSE searching_since END
       WHERE user_id=?`
    ).bind(code, stamp, userId),
  ]);
  return room;
}

export async function leaveRoom(env, userId) {
  const me = await getUser(env, userId);
  if (!me?.active_room) return null;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM room_members WHERE code=? AND user_id=?").bind(me.active_room, userId),
    env.DB.prepare("UPDATE users SET active_room=NULL, updated_at=? WHERE user_id=?").bind(nowIso(), userId),
  ]);
  return me.active_room;
}

export async function roomMembers(env, code) {
  const { results } = await env.DB.prepare("SELECT user_id FROM room_members WHERE code=?").bind(code).all();
  return (results || []).map((row) => Number(row.user_id));
}

export async function roomTitle(env, code) {
  const row = await env.DB.prepare("SELECT title FROM rooms WHERE code=?").bind(code).first();
  return row?.title || null;
}
