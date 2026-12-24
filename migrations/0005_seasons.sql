-- Plantes' seasons (wi-plantes-seasons, SPEC §3.6): each household's setting, `auto` (the hemisphere of its time
-- zone), `nord`, `sud` or `off` (no seasons). The interval a plant learns stays the season's neutral one; the season
-- of the local day stretches it in winter and shortens it in summer when the next check is set.

ALTER TABLE households ADD COLUMN seasons TEXT NOT NULL DEFAULT 'auto' CHECK (seasons IN ('auto', 'nord', 'sud', 'off'));
