-- Plantes' Claude features (wi-plantes-identify, SPEC §6): how many calls each user made each local day, per feature,
-- so a daily cap protects the key's budget. A call is counted before it is made: a failed one counts too.

CREATE TABLE ai_usage (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day     TEXT NOT NULL,                       -- local day YYYY-MM-DD in the user's household's zone
  feature TEXT NOT NULL CHECK (feature IN ('identify', 'diagnosis', 'chat')),
  count   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, feature)
);
