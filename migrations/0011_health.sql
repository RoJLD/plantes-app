-- Plantes' health record (wi-plantes-health-record, SPEC §5.12): each plant's episodes, from the day an ailment is
-- noticed to the day it is healed, and their follow-up. `mal` is an ailment of the catalogue written in the app
-- (src/core/health.js), or null for one named freely; `nom` keeps the name shown. Days are local days (SPEC §3.5).
-- (0010 is the growth stage's migration; the runner applies each file once, by name.)

CREATE TABLE episodes (
  id           TEXT PRIMARY KEY,
  plant_id     TEXT NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  mal          TEXT,                                -- the catalogue's id, null: named freely
  nom          TEXT NOT NULL,
  statut       TEXT NOT NULL DEFAULT 'en cours' CHECK (statut IN ('en cours', 'guérie')),
  debut        TEXT NOT NULL,                       -- local day YYYY-MM-DD
  fin          TEXT,                                -- the day it was healed
  revoir       TEXT,                                -- the next re-check, while in progress
  source       TEXT NOT NULL DEFAULT 'manuel' CHECK (source IN ('manuel', 'diagnostic')),
  photo_id     TEXT REFERENCES photos(id) ON DELETE SET NULL,   -- the photo it was seen on
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX episodes_plant ON episodes(plant_id, statut, debut);
CREATE INDEX episodes_household ON episodes(household_id, statut, revoir);

-- An episode's follow-up: what was seen and done, one line a day or more.
CREATE TABLE episode_notes (
  id           TEXT PRIMARY KEY,
  episode_id   TEXT NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  date         TEXT NOT NULL,                       -- local day
  texte        TEXT NOT NULL,
  recorded_at  TEXT NOT NULL
);
CREATE INDEX episode_notes_episode ON episode_notes(episode_id, date, recorded_at);
