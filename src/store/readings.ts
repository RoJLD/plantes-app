// Plantes' soil sensor readings (SPEC §3.7): what the page read from a plant's Bluetooth sensor, kept per plant in its
// household. The last one gives the water left in place of the estimate (src/core/care.js waterLeft).
import type { NewReading } from "../api/input.ts";
import type { SqlDb } from "@hub/web-kit/store";

export interface Reading {
  id: string;
  plantId: string;
  date: string;
  humidite: number;
  lux: number | null;
  temp: number | null;
  ec: number | null;
  batterie: number | null;
  capteur: string;
  recordedAt: string;
}

interface ReadingRow {
  id: string;
  plant_id: string;
  date: string;
  humidite: number;
  lux: number | null;
  temp: number | null;
  ec: number | null;
  batterie: number | null;
  capteur: string;
  recorded_at: string;
}

const toReading = (r: ReadingRow): Reading => ({
  id: r.id,
  plantId: r.plant_id,
  date: r.date,
  humidite: r.humidite,
  lux: r.lux,
  temp: r.temp,
  ec: r.ec,
  batterie: r.batterie,
  capteur: r.capteur,
  recordedAt: r.recorded_at,
});

export class ReadingStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date,
    private readonly newId: () => string,
  ) {}

  /** Keeps a reading of the household's plant, taken on `day`; null when the plant is not the household's. */
  async add(householdId: string, userId: string, plantId: string, day: string, n: NewReading): Promise<Reading | null> {
    if (!(await this.db.first("SELECT 1 AS x FROM plants WHERE id = ? AND household_id = ?", [plantId, householdId]))) return null;
    const id = this.newId();
    await this.db.run(
      "INSERT INTO readings (id, plant_id, household_id, user_id, date, humidite, lux, temp, ec, batterie, capteur, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, plantId, householdId, userId, day, n.humidite, n.lux, n.temp, n.ec, n.batterie, n.capteur, this.now().toISOString()],
    );
    return toReading((await this.db.first<ReadingRow>("SELECT * FROM readings WHERE id = ?", [id]))!);
  }

  /** A plant's readings, the newest first (50); null when the plant is not the household's. */
  async list(householdId: string, plantId: string): Promise<Reading[] | null> {
    if (!(await this.db.first("SELECT 1 AS x FROM plants WHERE id = ? AND household_id = ?", [plantId, householdId]))) return null;
    const rows = await this.db.all<ReadingRow>(
      "SELECT * FROM readings WHERE plant_id = ? AND household_id = ? ORDER BY date DESC, recorded_at DESC, rowid DESC LIMIT 50",
      [plantId, householdId],
    );
    return rows.map(toReading);
  }

  /** Each plant's last reading (of one plant when given). */
  async last(householdId: string, plantId?: string): Promise<Map<string, Reading>> {
    const rows = await this.db.all<ReadingRow>(
      `SELECT * FROM readings WHERE household_id = ?${plantId ? " AND plant_id = ?" : ""} ORDER BY date, recorded_at, rowid`,
      plantId ? [householdId, plantId] : [householdId],
    );
    return new Map(rows.map((r) => [r.plant_id, toReading(r)]));
  }

  /** Every reading of the household, for the export. */
  async all(householdId: string): Promise<Reading[]> {
    return (await this.db.all<ReadingRow>("SELECT * FROM readings WHERE household_id = ? ORDER BY date, recorded_at, rowid", [householdId])).map(toReading);
  }
}
