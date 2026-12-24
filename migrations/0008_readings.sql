-- Plantes' Bluetooth soil sensors (wi-plantes-sensors, SPEC §3.7): each reading the page takes from a plant's sensor
-- (Web Bluetooth on the phone). The soil's moisture gives the water left in place of the estimate; light,
-- temperature, conductivity and the battery are kept as read. Its date is the local day it was taken (SPEC §3.5).

CREATE TABLE readings (
  id           TEXT PRIMARY KEY,
  plant_id     TEXT NOT NULL REFERENCES plants(id) ON DELETE CASCADE,
  household_id TEXT NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  date         TEXT NOT NULL,                     -- local day YYYY-MM-DD
  humidite     INTEGER NOT NULL CHECK (humidite BETWEEN 0 AND 100),
  lux          INTEGER CHECK (lux >= 0),
  temp         REAL,
  ec           INTEGER CHECK (ec >= 0),
  batterie     INTEGER CHECK (batterie BETWEEN 0 AND 100),
  capteur      TEXT NOT NULL DEFAULT '',          -- the sensor's name as Bluetooth gives it
  recorded_at  TEXT NOT NULL
);
CREATE INDEX readings_plant ON readings(plant_id, date, recorded_at);
CREATE INDEX readings_household ON readings(household_id, date);
