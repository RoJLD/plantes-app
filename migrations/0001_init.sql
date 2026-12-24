-- Plantes' store, schema v1 (ADRs « architecture » and « data »): one set of migrations for SQLite on Node and D1 on
-- Cloudflare Workers. Every plant row belongs to a household; a user reaches a household through a membership.
-- Care dates (last_water, last_check, next_check, events.date) are local days YYYY-MM-DD in the household's zone;
-- the *_at columns are UTC instants.

CREATE TABLE users (
  id           TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  created_at   TEXT NOT NULL
);

CREATE TABLE households (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  time_zone  TEXT NOT NULL DEFAULT 'Europe/Paris',
  created_at TEXT NOT NULL
);

CREATE TABLE members (
  household_id  TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role          TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'member')),
  reminder_time TEXT NOT NULL DEFAULT '08:00',
  created_at    TEXT NOT NULL,
  PRIMARY KEY (household_id, user_id)
);
CREATE INDEX members_user ON members(user_id);

CREATE TABLE plants (
  id           TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  nom          TEXT NOT NULL,
  espece       TEXT NOT NULL DEFAULT '',
  latin        TEXT NOT NULL DEFAULT '',
  piece        TEXT NOT NULL DEFAULT '',
  lumiere      TEXT NOT NULL CHECK (lumiere IN ('faible', 'moyenne', 'forte')),
  zone_id      TEXT,                       -- the « Maison » app's zone, later (SPEC §4)
  pot_d        INTEGER NOT NULL CHECK (pot_d BETWEEN 5 AND 80),
  pot_mat      TEXT NOT NULL CHECK (pot_mat IN ('plastique', 'terre cuite', 'céramique')),
  pot_drain    INTEGER NOT NULL CHECK (pot_drain IN (0, 1)),
  interval     INTEGER NOT NULL CHECK (interval BETWEEN 1 AND 60),
  last_water   TEXT,
  last_check   TEXT,
  next_check   TEXT NOT NULL,
  poids_sec    INTEGER,
  poids_plein  INTEGER,
  toxique      INTEGER CHECK (toxique IN (0, 1)),   -- null: unknown
  conseil      TEXT NOT NULL DEFAULT '',
  sample       INTEGER NOT NULL DEFAULT 0 CHECK (sample IN (0, 1)),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX plants_household ON plants(household_id, next_check);

-- The care history. An event's id is made by the client, so a replayed offline queue applies it once.
CREATE TABLE events (
  id           TEXT PRIMARY KEY,
  plant_id     TEXT NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  date         TEXT NOT NULL,
  type         TEXT NOT NULL CHECK (type IN ('water', 'check_wet', 'weigh', 'photo', 'note')),
  feedback     TEXT CHECK (feedback IN ('dry', 'ok')),
  ml           INTEGER,
  poids        INTEGER,
  photo_id     TEXT,
  texte        TEXT,
  recorded_at  TEXT NOT NULL
);
CREATE INDEX events_plant ON events(plant_id, date, recorded_at);
CREATE INDEX events_weigh ON events(household_id, type, date);
