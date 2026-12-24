-- Plantes' growth (wi-plantes-growth-stage, SPEC §3.8): each plant's stage (a cutting, a young plant, an adult), its
-- size (height or spread, cm, unknown by default) and the local day of its last repotting (unknown by default). The
-- stage moves its interval and a cutting's quantity; the size against the pot, the years since the repotting and how
-- fast it drinks give the repotting advice. Every plant already noted is an adult of unknown size.

ALTER TABLE plants ADD COLUMN stade TEXT NOT NULL DEFAULT 'adulte' CHECK (stade IN ('bouture', 'jeune', 'adulte'));
ALTER TABLE plants ADD COLUMN hauteur INTEGER CHECK (hauteur BETWEEN 1 AND 500);
ALTER TABLE plants ADD COLUMN rempotage TEXT;
