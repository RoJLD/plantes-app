-- Plantes' follow-up photos (wi-plantes-photos, ADR « identification and photos »): the image itself is a blob (a file
-- under data/ on Node, an R2 object on Workers), never in the database; a row keeps its key, type, size and
-- dimensions. Every photo belongs to a household, like every row; its date is the local day it was taken (SPEC §3.5).

CREATE TABLE photos (
  id           TEXT PRIMARY KEY,
  plant_id     TEXT NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  date         TEXT NOT NULL,             -- local day YYYY-MM-DD in the household's zone
  blob_key     TEXT NOT NULL UNIQUE,      -- photos/<household id>/<photo id>.jpg|.webp
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/webp')),
  bytes        INTEGER NOT NULL CHECK (bytes > 0),
  width        INTEGER NOT NULL CHECK (width > 0),
  height       INTEGER NOT NULL CHECK (height > 0),
  created_at   TEXT NOT NULL
);
CREATE INDEX photos_plant ON photos(plant_id, date, created_at);
CREATE INDEX photos_household ON photos(household_id);
