-- Plantes' shared household (wi-plantes-household, SPEC §5.11): an owner invites someone by a link that holds a
-- one-use token (only its SHA-256 is kept), valid 7 days. Whoever accepts it joins the household with the role the
-- invitation gives; their own plants come with them (the owner, 2026-12-07). The members and their roles are the
-- existing members rows.

CREATE TABLE invitations (
  id           TEXT PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  created_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  role         TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  created_at   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  used_at      TEXT,
  used_by      TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX invitations_household ON invitations(household_id);
