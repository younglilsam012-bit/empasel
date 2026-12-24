CREATE TABLE IF NOT EXISTS users (
  user_id INTEGER PRIMARY KEY,
  username TEXT,
  name TEXT,
  age INTEGER,
  gender TEXT,
  looking_for TEXT,
  city TEXT,
  country TEXT,
  bio TEXT,
  photo_file_id TEXT,
  interests TEXT,
  profile_complete INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'idle',
  partner_id INTEGER,
  avoid_id INTEGER,
  searching_since TEXT,
  chats_count INTEGER NOT NULL DEFAULT 0,
  seen_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  anonymous INTEGER NOT NULL DEFAULT 0,
  latitude REAL,
  longitude REAL,
  session_code TEXT,
  active_room TEXT,
  search_mode TEXT,
  plan TEXT NOT NULL DEFAULT 'free',
  plan_until TEXT,
  week_started TEXT,
  week_chats INTEGER NOT NULL DEFAULT 0,
  week_messages INTEGER NOT NULL DEFAULT 0,
  song TEXT,
  invite_code TEXT,
  invited_by INTEGER,
  invite_credited INTEGER NOT NULL DEFAULT 0,
  invites_count INTEGER NOT NULL DEFAULT 0,
  reward_3 INTEGER NOT NULL DEFAULT 0,
  reward_10 INTEGER NOT NULL DEFAULT 0,
  lang TEXT,
  relationship TEXT,
  promo_used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id INTEGER NOT NULL,
  blocked_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL,
  reported_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  code TEXT PRIMARY KEY,
  owner_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS room_members (
  code TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (code, user_id)
);

CREATE TABLE IF NOT EXISTS wizard (
  user_id INTEGER PRIMARY KEY,
  step TEXT,
  editing INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_users_status ON users(status, searching_since);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_invite_code ON users(invite_code);

CREATE TABLE IF NOT EXISTS photo_unlocks (
  viewer_id INTEGER NOT NULL,
  owner_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (viewer_id, owner_id)
);

CREATE TABLE IF NOT EXISTS promo_codes (
  code TEXT PRIMARY KEY,
  plan TEXT NOT NULL,
  days INTEGER NOT NULL,
  max_uses INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS promo_redemptions (
  code TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (code, user_id)
);

INSERT INTO promo_codes (code, plan, days, max_uses, uses)
VALUES ('EMPASEL10', 'elite', 30, 10, 0)
ON CONFLICT(code) DO NOTHING;
