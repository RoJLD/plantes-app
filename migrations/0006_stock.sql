-- Plantes' stock (wi-plantes-stock, SPEC §5.10): what the household keeps for its plants (potting soil, fertiliser,
-- pots, anything else), each with its quantity, unit and the threshold under which it goes on the shopping list.
-- Every row belongs to a household, like every row.

CREATE TABLE stock (
  id           TEXT PRIMARY KEY,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  nom          TEXT NOT NULL,
  categorie    TEXT NOT NULL CHECK (categorie IN ('terreau', 'engrais', 'pot', 'autre')),
  quantite     REAL NOT NULL CHECK (quantite >= 0),
  unite        TEXT NOT NULL DEFAULT '',          -- L, kg, ml, pièces… as typed
  seuil        REAL NOT NULL DEFAULT 0 CHECK (seuil >= 0),   -- at or under it: on the shopping list
  note         TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);
CREATE INDEX stock_household ON stock(household_id, categorie, nom);
