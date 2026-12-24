// Plantes' store (SPEC §4): every read and write takes the household it acts in, so a user never reaches another
// household's rows. The care rules are the shared core's (src/core), applied here as the page applies them offline.
import {
  applyCheck,
  initialInterval,
  isDue,
  plantMl,
  setIntervalByHand,
  waterLeft,
  type CarePlant,
  type Light,
  type Pot,
  type PotMaterial,
  type WaterLeft,
  type Weighing,
} from "../core/care.js";
import { addDays, DEFAULT_TIME_ZONE, todayIn } from "../core/days.js";
import { afterRepotLine, intervalAfterRepot, intervalForStage, outgrown, repotAdvice, type RepotAdvice, type Stage } from "../core/growth.js";
import { resolveHemisphere, SEASON_FACTOR, seasonalInterval, seasonOf, type Hemisphere, type Season, type SeasonsSetting } from "../core/seasons.js";
import type { NewEvent, NewPlant, ParsedEvent, PlantPatch, SettingsPatch } from "../api/input.ts";
import type { CheckedPhoto } from "../api/image.ts";
import type { BlobStore, StoredBlob } from "./blobs.ts";
import type { SqlDb, SqlValue, Statement } from "@hub/web-kit/store";
import { SAMPLES } from "./samples.ts";
import { StockStore, type StockItem } from "./stock.ts";
import { HouseholdStore } from "./household.ts";
import { ReadingStore, type Reading } from "./readings.ts";
import { AiUsageStore } from "./ai-usage.ts";
import { HealthStore, type Episode } from "./health.ts";
import type { PlantHealth } from "../core/health.js";
import { matchZone, type Zone } from "../maison/zones.ts";

export interface Household {
  id: string;
  name: string;
  timeZone: string;
  role: "owner" | "member";
  reminderTime: string;
  /** The seasons' setting (SPEC §3.6): `auto` (the time zone's hemisphere), `nord`, `sud` or `off`. */
  seasons: SeasonsSetting;
}

/** The household's hemisphere for the seasons (`off`: none). */
export const hemisphereOfHousehold = (h: Pick<Household, "seasons" | "timeZone">): Hemisphere => resolveHemisphere(h.seasons, h.timeZone);

export interface Plant extends CarePlant {
  id: string;
  nom: string;
  espece: string;
  latin: string;
  piece: string;
  lumiere: Light;
  zoneId: string | null;
  pot: Pot;
  poidsSec: number | null;
  poidsPlein: number | null;
  toxique: boolean | null;
  conseil: string;
  sample: boolean;
  createdAt: string;
  updatedAt: string;
  /** Its stage (SPEC §3.8): bouture, jeune or adulte. */
  stade: Stage;
  /** Its height or spread, cm; null: unknown. */
  hauteur: number | null;
  /** The local day of its last repotting; null: unknown. */
  rempotage: string | null;
}

/** A plant as the API answers it: its fields, and what the rules derive on the household's today. */
export interface PlantView extends Plant {
  ml: number;
  eau: WaterLeft;
  due: boolean;
  lastWeighing: Weighing | null;
  /** The plant's last Bluetooth sensor reading (SPEC §3.7), or null. */
  lastReading: Reading | null;
  /** The interval of today's season (SPEC §3.6): the learned one stretched in winter, shortened in summer. */
  intervalSaison: number;
  /** The plant's latest follow-up photo, or null: the collection shows it instead of the drawn plant. */
  photoId: string | null;
  /** Who answered the plant's last check (SPEC §5.11), or null. */
  lastCheckBy: string | null;
  /** The repotting advice of today (SPEC §3.8), or null. */
  rempoter: RepotAdvice | null;
  /** Within 6 weeks of a repotting, its care line (no fertiliser yet), or null. */
  apresRempotage: string | null;
  /** Its health record's episodes in progress and their re-checks (SPEC §5.12). */
  sante: PlantHealth;
}

/** A follow-up photo (SPEC §4): its image is a blob, fetched at `url` by a member of its household. */
export interface Photo {
  id: string;
  plantId: string;
  date: string;
  contentType: string;
  bytes: number;
  width: number;
  height: number;
  createdAt: string;
  url: string;
}

export interface CareEvent {
  id: string;
  plantId: string;
  userId: string | null;
  date: string;
  type: "water" | "check_wet" | "weigh" | "photo" | "note";
  feedback: "dry" | "ok" | null;
  ml: number | null;
  poids: number | null;
  photoId: string | null;
  texte: string | null;
  /** The display name of who noted it (a shared household's history says who did the round). */
  userName?: string | null;
  recordedAt: string;
}

export type EventResult =
  | { id: string; status: "applied" }
  | { id: string; status: "duplicate" }
  | { id: string | null; status: "refused"; error: string };

/** A device that receives the reminder, as the page lists it (never its keys). */
export interface PushDevice {
  id: string;
  deviceLabel: string | null;
  createdAt: string;
  lastSentAt: string | null;
}

export interface NewPush {
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string | null;
}

export interface PushRow {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface Settings {
  householdName: string;
  timeZone: string;
  reminderTime: string;
  /** The seasons' setting (SPEC §3.6). */
  seasons: SeasonsSetting;
  /** Today's season as the rules apply it: the hemisphere, the season (null: off) and its factor. */
  saison: { hemisphere: Hemisphere; season: Season | null; factor: number };
  /** The caller's role in the household, and how many members it has (SPEC §5.11). */
  role: Household["role"];
  members: number;
}

type HouseholdRow = { id: string; name: string; time_zone: string; role: Household["role"]; reminder_time: string; seasons: SeasonsSetting };
const toHousehold = (r: HouseholdRow): Household => ({ id: r.id, name: r.name, timeZone: r.time_zone, role: r.role, reminderTime: r.reminder_time, seasons: r.seasons });

interface PlantRow {
  id: string;
  nom: string;
  espece: string;
  latin: string;
  piece: string;
  lumiere: Light;
  zone_id: string | null;
  pot_d: number;
  pot_mat: PotMaterial;
  pot_drain: number;
  interval: number;
  last_water: string | null;
  last_check: string | null;
  next_check: string;
  poids_sec: number | null;
  poids_plein: number | null;
  toxique: number | null;
  conseil: string;
  sample: number;
  created_at: string;
  updated_at: string;
  stade: Stage;
  hauteur: number | null;
  rempotage: string | null;
}

interface EventRow {
  id: string;
  plant_id: string;
  user_id: string | null;
  date: string;
  type: CareEvent["type"];
  feedback: "dry" | "ok" | null;
  ml: number | null;
  poids: number | null;
  photo_id: string | null;
  texte: string | null;
  recorded_at: string;
}

interface PhotoRow {
  id: string;
  plant_id: string;
  date: string;
  blob_key: string;
  content_type: string;
  bytes: number;
  width: number;
  height: number;
  created_at: string;
}

const toPhoto = (r: PhotoRow): Photo => ({
  id: r.id,
  plantId: r.plant_id,
  date: r.date,
  contentType: r.content_type,
  bytes: r.bytes,
  width: r.width,
  height: r.height,
  createdAt: r.created_at,
  url: `/api/photos/${encodeURIComponent(r.id)}`,
});

const toPlant = (r: PlantRow): Plant => ({
  id: r.id,
  nom: r.nom,
  espece: r.espece,
  latin: r.latin,
  piece: r.piece,
  lumiere: r.lumiere,
  zoneId: r.zone_id,
  pot: { d: r.pot_d, mat: r.pot_mat, drain: r.pot_drain === 1 },
  interval: r.interval,
  lastWater: r.last_water,
  lastCheck: r.last_check,
  nextCheck: r.next_check,
  poidsSec: r.poids_sec,
  poidsPlein: r.poids_plein,
  toxique: r.toxique === null ? null : r.toxique === 1,
  conseil: r.conseil,
  sample: r.sample === 1,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  stade: r.stade,
  hauteur: r.hauteur,
  rempotage: r.rempotage,
});

const toEvent = (r: EventRow): CareEvent => ({
  id: r.id,
  plantId: r.plant_id,
  userId: r.user_id,
  date: r.date,
  type: r.type,
  feedback: r.feedback,
  ml: r.ml,
  poids: r.poids,
  photoId: r.photo_id,
  texte: r.texte,
  recordedAt: r.recorded_at,
});

const bool = (b: boolean | null): number | null => (b === null ? null : b ? 1 : 0);

/** The columns a plant's care state and card write: one UPDATE for both. */
function plantUpdate(householdId: string, p: Plant, at: string): Statement {
  return {
    sql:
      "UPDATE plants SET nom = ?, espece = ?, latin = ?, piece = ?, lumiere = ?, zone_id = ?, pot_d = ?, pot_mat = ?, pot_drain = ?, interval = ?, " +
      "last_water = ?, last_check = ?, next_check = ?, poids_sec = ?, poids_plein = ?, toxique = ?, conseil = ?, stade = ?, hauteur = ?, rempotage = ?, updated_at = ? " +
      "WHERE id = ? AND household_id = ?",
    params: [p.nom, p.espece, p.latin, p.piece, p.lumiere, p.zoneId, p.pot.d, p.pot.mat, p.pot.drain ? 1 : 0, p.interval, p.lastWater, p.lastCheck,
      p.nextCheck, p.poidsSec, p.poidsPlein, bool(p.toxique), p.conseil, p.stade, p.hauteur, p.rempotage, at, p.id, householdId],
  };
}

export class Store {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => crypto.randomUUID(),
    /** Where the photos' images go (files on Node, R2 on Workers); none: the photo routes refuse. */
    private readonly blobs: BlobStore | null = null,
  ) {
    this.stock = new StockStore(db, now, newId);
    this.household = new HouseholdStore(db, now, newId, (keys) => this.dropBlobs(keys));
    this.readings = new ReadingStore(db, now, newId);
    this.aiUsage = new AiUsageStore(db);
    this.health = new HealthStore(db, now, newId, (householdId, userId, plantId, date, texte) =>
      this.eventInsert(householdId, userId, this.iso(), { id: this.newId(), plantId, date, type: "note", texte }),
    );
  }

  /** The plants' health record: episodes, their follow-up and re-checks (SPEC §5.12). */
  readonly health: HealthStore;

  /** The plants' Bluetooth soil sensor readings (SPEC §3.7). */
  readonly readings: ReadingStore;
  /** The Claude features' daily cap (SPEC §6). */
  readonly aiUsage: AiUsageStore;

  /** The household's stock and shopping list (SPEC §5.10). */
  readonly stock: StockStore;
  /** The shared household: members, roles, invitations (SPEC §5.11). */
  readonly household: HouseholdStore;

  /** Whether photos can be stored (a blob store was given). */
  get photosEnabled(): boolean {
    return this.blobs !== null;
  }

  /** Removes the images of rows already deleted; a failure leaves a file behind, never a row without its image. */
  private async dropBlobs(keys: string[]): Promise<void> {
    if (!keys.length || !this.blobs) return;
    try {
      await this.blobs.delete(keys);
    } catch (e) {
      console.error("plantes: blobs left behind", keys, e);
    }
  }

  private async blobKeys(sql: string, params: SqlValue[]): Promise<string[]> {
    return (await this.db.all<{ blob_key: string }>(sql, params)).map((r) => r.blob_key);
  }

  private iso(): string {
    return this.now().toISOString();
  }

  /** The household's today: the day it is in its time zone (never the UTC date). */
  today(h: Pick<Household, "timeZone">): string {
    return todayIn(h.timeZone, this.now());
  }

  // --- users and households ---

  async ensureUser(id: string, displayName: string): Promise<void> {
    await this.db.run("INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?, ?, ?)", [id, displayName, this.iso()]);
  }

  async displayName(userId: string): Promise<string | null> {
    return (await this.db.first<{ display_name: string }>("SELECT display_name FROM users WHERE id = ?", [userId]))?.display_name ?? null;
  }

  /** The user's household (v1: their first membership), or null. */
  async householdOf(userId: string): Promise<Household | null> {
    const r = await this.db.first<HouseholdRow>(
      "SELECT h.id, h.name, h.time_zone, h.seasons, m.role, m.reminder_time FROM members m JOIN households h ON h.id = m.household_id " +
        "WHERE m.user_id = ? ORDER BY m.created_at, h.id LIMIT 1",
      [userId],
    );
    return r ? toHousehold(r) : null;
  }

  /**
   * The user's household, made on first use with the user as its owner (ADR « data »), the prototype's examples in it
   * unless `samples` is false. With `adoptFrom` (the network profile: the PC's local user), a user without a household
   * takes that user's household instead, once: the plants noted on the PC before sign-in go to the first account.
   */
  async householdFor(userId: string, { samples = true, adoptFrom }: { samples?: boolean; adoptFrom?: string } = {}): Promise<Household> {
    const found = await this.householdOf(userId);
    if (found) return found;
    if (adoptFrom && adoptFrom !== userId && (await this.adoptHousehold(adoptFrom, userId))) return (await this.householdOf(userId))!;
    const id = this.newId();
    const name = `Maison de ${(await this.displayName(userId)) ?? "moi"}`;
    await this.db.batch([
      { sql: "INSERT INTO households (id, name, time_zone, created_at) VALUES (?, ?, ?, ?)", params: [id, name, DEFAULT_TIME_ZONE, this.iso()] },
      { sql: "INSERT INTO members (household_id, user_id, role, created_at) VALUES (?, ?, 'owner', ?)", params: [id, userId, this.iso()] },
    ]);
    const h = (await this.householdOf(userId))!;
    if (samples) await this.seedSamples(h, userId);
    return h;
  }

  /**
   * The home's household, the one the hub's bus speaks of (SPEC §5.8): the first one made, which on the PC is the local
   * user's (and, on the network profile, the first account's, which takes it over); null before any.
   */
  async homeHousehold(): Promise<Pick<Household, "id" | "timeZone"> | null> {
    const r = await this.db.first<{ id: string; time_zone: string }>("SELECT id, time_zone FROM households ORDER BY created_at, id LIMIT 1");
    return r ? { id: r.id, timeZone: r.time_zone } : null;
  }

  /** The round of the household's today: the plants whose check is due (SPEC §2 #2), the next check first. */
  async round(h: Pick<Household, "id" | "timeZone">): Promise<{ date: string; plants: { id: string; nom: string; piece: string; zoneId: string | null }[] }> {
    const date = this.today(h);
    const rows = await this.db.all<{ id: string; nom: string; piece: string; zone_id: string | null; next_check: string }>(
      "SELECT id, nom, piece, zone_id, next_check FROM plants WHERE household_id = ? ORDER BY next_check, nom, id",
      [h.id],
    );
    const plants = rows
      .filter((r) => isDue({ nextCheck: r.next_check } as CarePlant, date))
      .map((r) => ({ id: r.id, nom: r.nom, piece: r.piece, zoneId: r.zone_id }));
    return { date, plants };
  }

  /**
   * Links the household's plants to Maison's zones (SPEC §5.9): a plant without a zone takes its room's (matchZone),
   * and a linked plant whose zone is known takes the zone's light. A zone Maison no longer lists leaves its plants as
   * they are. Answers how many plants changed.
   */
  async linkZones(h: Pick<Household, "id">, zones: Zone[]): Promise<number> {
    const rows = await this.db.all<{ id: string; piece: string; lumiere: Light; zone_id: string | null }>(
      "SELECT id, piece, lumiere, zone_id FROM plants WHERE household_id = ?",
      [h.id],
    );
    const byId = new Map(zones.map((z) => [z.zoneId, z]));
    const at = this.iso();
    const statements: Statement[] = [];
    for (const r of rows) {
      const zone = r.zone_id ? byId.get(r.zone_id) : matchZone(r.piece, zones);
      if (!zone || (zone.zoneId === r.zone_id && zone.lumiere === r.lumiere)) continue;
      statements.push({
        sql: "UPDATE plants SET zone_id = ?, lumiere = ?, updated_at = ? WHERE id = ? AND household_id = ?",
        params: [zone.zoneId, zone.lumiere, at, r.id, h.id],
      });
    }
    await this.db.batch(statements);
    return statements.length;
  }

  /** Moves `from`'s household to `to` (its owner from now on, with `from`'s reminder time); false when `from` has none. */
  async adoptHousehold(from: string, to: string): Promise<boolean> {
    const h = await this.householdOf(from);
    if (!h) return false;
    await this.db.batch([
      { sql: "INSERT INTO members (household_id, user_id, role, reminder_time, created_at) VALUES (?, ?, 'owner', ?, ?)", params: [h.id, to, h.reminderTime, this.iso()] },
      { sql: "DELETE FROM members WHERE household_id = ? AND user_id = ?", params: [h.id, from] },
      { sql: "UPDATE events SET user_id = ? WHERE household_id = ? AND user_id = ?", params: [to, h.id, from] },
      { sql: "UPDATE photos SET user_id = ? WHERE household_id = ? AND user_id = ?", params: [to, h.id, from] },
      // the PC's devices subscribed as the local user subscribe again under the account (their sign-in is the account's)
      { sql: "DELETE FROM push_subscriptions WHERE user_id = ?", params: [from] },
    ]);
    return true;
  }

  private async seedSamples(h: Household, userId: string): Promise<void> {
    const today = this.today(h);
    const at = this.iso();
    const hemisphere = hemisphereOfHousehold(h);
    const statements: Statement[] = [];
    for (const s of SAMPLES) {
      const id = this.newId();
      const watered = addDays(today, -s.ago);
      statements.push({
        sql:
          "INSERT INTO plants (id, household_id, nom, espece, latin, piece, lumiere, pot_d, pot_mat, pot_drain, interval, last_water, last_check, " +
          "next_check, poids_sec, poids_plein, toxique, conseil, stade, hauteur, rempotage, sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
        params: [id, h.id, s.nom, s.espece, s.latin, s.piece, s.lumiere, s.pot.d, s.pot.mat, s.pot.drain ? 1 : 0, s.interval, watered, watered,
          addDays(watered, seasonalInterval(s.interval, watered, hemisphere)), s.calibration?.poidsSec ?? null, s.calibration?.poidsPlein ?? null, bool(s.toxique), s.conseil,
          s.stade, s.hauteur, s.rempoteAgo === undefined ? null : addDays(today, -s.rempoteAgo), at, at],
      });
      statements.push(this.eventInsert(h.id, userId, at, { id: this.newId(), plantId: id, date: watered, type: "water", feedback: "ok" }, plantMl({ pot: s.pot, stade: s.stade })));
      if (s.calibration) {
        statements.push(this.eventInsert(h.id, userId, at, { id: this.newId(), plantId: id, date: today, type: "weigh", poids: s.calibration.pesee }));
      }
    }
    await this.db.batch(statements);
  }

  // --- plants ---

  private async plantRow(h: Household, id: string): Promise<Plant | null> {
    const r = await this.db.first<PlantRow>("SELECT * FROM plants WHERE id = ? AND household_id = ?", [id, h.id]);
    return r ? toPlant(r) : null;
  }

  /** Each plant's last weighing, from the history. */
  private async lastWeighings(h: Household, plantId?: string): Promise<Map<string, Weighing>> {
    const rows = await this.db.all<{ plant_id: string; date: string; poids: number }>(
      `SELECT plant_id, date, poids FROM events WHERE household_id = ? AND type = 'weigh'${plantId ? " AND plant_id = ?" : ""} ORDER BY date, recorded_at, rowid`,
      plantId ? [h.id, plantId] : [h.id],
    );
    return new Map(rows.map((r) => [r.plant_id, { date: r.date, poids: r.poids }]));
  }

  /** Each plant's latest photo id. */
  private async lastPhotos(h: Household, plantId?: string): Promise<Map<string, string>> {
    const rows = await this.db.all<{ plant_id: string; id: string }>(
      `SELECT plant_id, id FROM photos WHERE household_id = ?${plantId ? " AND plant_id = ?" : ""} ORDER BY date, created_at, rowid`,
      plantId ? [h.id, plantId] : [h.id],
    );
    return new Map(rows.map((r) => [r.plant_id, r.id]));
  }

  /** Who answered each plant's last check (a watering or « Encore humide »): a shared household's « who did the round ». */
  private async lastCheckers(h: Household, plantId?: string): Promise<Map<string, string>> {
    const rows = await this.db.all<{ plant_id: string; name: string | null }>(
      `SELECT e.plant_id, u.display_name AS name FROM events e LEFT JOIN users u ON u.id = e.user_id
       WHERE e.household_id = ? AND e.type IN ('water', 'check_wet')${plantId ? " AND e.plant_id = ?" : ""} ORDER BY e.date, e.recorded_at, e.rowid`,
      plantId ? [h.id, plantId] : [h.id],
    );
    const by = new Map<string, string>();
    for (const r of rows) {
      if (r.name) by.set(r.plant_id, r.name);
      else by.delete(r.plant_id);
    }
    return by;
  }

  private async views(h: Household, rows: Plant[], plantId?: string): Promise<PlantView[]> {
    const [w, ph, by, rd, sa] = await Promise.all([
      this.lastWeighings(h, plantId), this.lastPhotos(h, plantId), this.lastCheckers(h, plantId), this.readings.last(h.id, plantId),
      this.health.health(h.id, this.today(h), plantId),
    ]);
    return rows.map((p) => ({
      ...this.view(h, p, w, ph, rd.get(p.id) ?? null),
      lastCheckBy: by.get(p.id) ?? null,
      sante: sa.get(p.id) ?? { enCours: 0, aRevoir: 0, revoir: null, maux: [] },
    }));
  }

  private view(h: Household, p: Plant, weighings: Map<string, Weighing>, photos: Map<string, string>, lastReading: Reading | null): Omit<PlantView, "lastCheckBy" | "sante"> {
    const today = this.today(h);
    const hemisphere = hemisphereOfHousehold(h);
    const lastWeighing = weighings.get(p.id) ?? null;
    return {
      ...p,
      ml: plantMl(p),
      rempoter: repotAdvice(p, today, hemisphere),
      apresRempotage: afterRepotLine(p, today),
      eau: waterLeft(p, today, lastWeighing, hemisphere, lastReading),
      lastReading,
      due: isDue(p, today),
      lastWeighing,
      intervalSaison: seasonalInterval(p.interval, today, hemisphere),
      photoId: photos.get(p.id) ?? null,
    };
  }

  /** The household's plants, the next check first. */
  async listPlants(h: Household): Promise<PlantView[]> {
    const rows = await this.db.all<PlantRow>("SELECT * FROM plants WHERE household_id = ? ORDER BY next_check, nom", [h.id]);
    return this.views(h, rows.map(toPlant));
  }

  async getPlant(h: Household, id: string): Promise<PlantView | null> {
    const p = await this.plantRow(h, id);
    return p ? (await this.views(h, [p], id))[0]! : null;
  }

  /** A new plant: its interval from the identification and its pot (SPEC §3.3), its first check today. */
  async createPlant(h: Household, userId: string, n: NewPlant): Promise<PlantView> {
    const id = this.newId();
    const at = this.iso();
    const today = this.today(h);
    const stade = n.stade ?? "adulte";
    const hauteur = n.hauteur ?? null;
    const interval = initialInterval({
      arrosageJours: n.arrosageJours, lumiere: n.lumiere, mat: n.pot.mat, drain: n.pot.drain, stade,
      outgrown: outgrown({ ...n, stade, hauteur, interval: 0 }),
    });
    await this.db.batch([
      {
        sql:
          "INSERT INTO plants (id, household_id, nom, espece, latin, piece, lumiere, pot_d, pot_mat, pot_drain, interval, next_check, toxique, conseil, stade, hauteur, rempotage, created_at, updated_at) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params: [id, h.id, n.nom, n.espece, n.latin, n.piece, n.lumiere, n.pot.d, n.pot.mat, n.pot.drain ? 1 : 0, interval, today, bool(n.toxique), n.conseil, stade, hauteur, n.rempotage ?? null, at, at],
      },
      this.eventInsert(h.id, userId, at, { id: this.newId(), plantId: id, date: today, type: "note", texte: "Ajoutée à la collection" }),
    ]);
    return (await this.getPlant(h, id))!;
  }

  /**
   * A change of the plant's card. Another stage moves the learned interval by the stages' factors (SPEC §3.8) unless
   * an interval is given by hand; a repotting (a later `rempotage`) adds a note to the history with the pots' sizes.
   */
  async updatePlant(h: Household, id: string, patch: PlantPatch, userId: string | null = null): Promise<PlantView | null> {
    const before = await this.plantRow(h, id);
    if (!before) return null;
    const { interval, ...fields } = patch;
    let p: Plant = { ...before, ...fields };
    // another room: its zone is found again from the new room at the next link (SPEC §5.9), unless one is given
    if (patch.piece !== undefined && patch.piece !== before.piece && patch.zoneId === undefined) p.zoneId = null;
    if (interval === undefined && patch.stade !== undefined && patch.stade !== before.stade) {
      p = { ...p, interval: intervalForStage(before.interval, before.stade, patch.stade) };
    }
    // A repotting (a later day than the last one): the interval follows the new pot's size, and the plant is watered
    // that day (the next check after its interval), unless a later watering is already noted (SPEC §3.8).
    const repot = p.rempotage && p.rempotage !== before.rempotage && (!before.rempotage || p.rempotage > before.rempotage) ? p.rempotage : null;
    let watered = false;
    if (repot) {
      if (interval === undefined) p = { ...p, interval: intervalAfterRepot(p.interval, before.pot.d, p.pot.d) };
      if (!before.lastWater || repot >= before.lastWater) {
        watered = true;
        const lastCheck = before.lastCheck && before.lastCheck > repot ? before.lastCheck : repot;
        p = { ...p, lastWater: repot, lastCheck, nextCheck: addDays(repot, seasonalInterval(p.interval, repot, hemisphereOfHousehold(h))) };
      }
    }
    if (interval !== undefined) p = setIntervalByHand(p, interval, this.today(h), hemisphereOfHousehold(h));
    const at = this.iso();
    const statements: Statement[] = [plantUpdate(h.id, p, at)];
    if (repot) {
      const pots = p.pot.d !== before.pot.d ? ` : pot de ${before.pot.d} → ${p.pot.d} cm` : ` : pot de ${p.pot.d} cm`;
      statements.push(this.eventInsert(h.id, userId, at, { id: this.newId(), plantId: id, date: repot, type: "note", texte: `Rempotée${pots}${watered ? `, arrosée (${plantMl(p)} ml)` : ""}` }));
    }
    await this.db.batch(statements);
    return this.getPlant(h, id);
  }

  /** Deletes a plant; its events and photos (rows and images) leave with it. */
  async deletePlant(h: Household, id: string): Promise<boolean> {
    const keys = await this.blobKeys("SELECT blob_key FROM photos WHERE plant_id = ? AND household_id = ?", [id, h.id]);
    const gone = (await this.db.run("DELETE FROM plants WHERE id = ? AND household_id = ?", [id, h.id])).changes > 0;
    await this.dropBlobs(keys);
    return gone;
  }

  /** Removes the prototype's examples (with any photo taken of them); answers how many left. */
  async clearSamples(h: Household): Promise<number> {
    const keys = await this.blobKeys(
      "SELECT ph.blob_key FROM photos ph JOIN plants p ON p.id = ph.plant_id WHERE ph.household_id = ? AND p.sample = 1",
      [h.id],
    );
    const n = (await this.db.run("DELETE FROM plants WHERE household_id = ? AND sample = 1", [h.id])).changes;
    await this.dropBlobs(keys);
    return n;
  }

  // --- follow-up photos (SPEC §2 #6): rows here, images in the blob store ---

  private requireBlobs(): BlobStore {
    if (!this.blobs) throw new Error("photos are not configured on this host");
    return this.blobs;
  }

  /**
   * Stores a checked photo of a plant, taken on the household's today: its image as a blob
   * (`photos/<household>/<photo>.<ext>`), then its row and a `photo` event in one batch. Null when the plant is not
   * the household's.
   */
  async addPhoto(h: Household, userId: string, plantId: string, image: CheckedPhoto, bytes: Uint8Array): Promise<Photo | null> {
    const blobs = this.requireBlobs();
    if (!(await this.plantRow(h, plantId))) return null;
    const id = this.newId();
    const key = `photos/${h.id}/${id}.${image.ext}`;
    const at = this.iso();
    const day = this.today(h);
    await blobs.put(key, bytes, image.contentType);
    try {
      await this.db.batch([
        {
          sql: "INSERT INTO photos (id, plant_id, household_id, user_id, date, blob_key, content_type, bytes, width, height, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          params: [id, plantId, h.id, userId, day, key, image.contentType, bytes.length, image.width, image.height, at],
        },
        {
          sql: "INSERT INTO events (id, plant_id, household_id, user_id, date, type, photo_id, recorded_at) VALUES (?, ?, ?, ?, ?, 'photo', ?, ?)",
          params: [this.newId(), plantId, h.id, userId, day, id, at],
        },
      ]);
    } catch (e) {
      await this.dropBlobs([key]);
      throw e;
    }
    return toPhoto((await this.db.first<PhotoRow>("SELECT * FROM photos WHERE id = ?", [id]))!);
  }

  /** A plant's photos, the newest first; null when the plant is not the household's. */
  async listPhotos(h: Household, plantId: string): Promise<Photo[] | null> {
    if (!(await this.plantRow(h, plantId))) return null;
    const rows = await this.db.all<PhotoRow>(
      "SELECT * FROM photos WHERE plant_id = ? AND household_id = ? ORDER BY date DESC, created_at DESC, rowid DESC",
      [plantId, h.id],
    );
    return rows.map(toPhoto);
  }

  /** A photo of the household's and its image; null when it is not the household's or its image is missing. */
  async getPhoto(h: Household, id: string): Promise<{ photo: Photo; image: StoredBlob } | null> {
    const blobs = this.requireBlobs();
    const r = await this.db.first<PhotoRow>("SELECT * FROM photos WHERE id = ? AND household_id = ?", [id, h.id]);
    if (!r) return null;
    const image = await blobs.get(r.blob_key);
    return image ? { photo: toPhoto(r), image: { bytes: image.bytes, contentType: r.content_type } } : null;
  }

  /** Deletes a photo of the household's: its row and its `photo` event in one batch, then its image. */
  async deletePhoto(h: Household, id: string): Promise<boolean> {
    const r = await this.db.first<{ blob_key: string }>("SELECT blob_key FROM photos WHERE id = ? AND household_id = ?", [id, h.id]);
    if (!r) return false;
    await this.db.batch([
      { sql: "DELETE FROM events WHERE household_id = ? AND type = 'photo' AND photo_id = ?", params: [h.id, id] },
      { sql: "DELETE FROM photos WHERE id = ? AND household_id = ?", params: [id, h.id] },
    ]);
    await this.dropBlobs([r.blob_key]);
    return true;
  }

  // --- events: the round, weighings, notes ---

  private eventInsert(householdId: string, userId: string | null, at: string, e: NewEvent, ml: number | null = null): Statement {
    const params: SqlValue[] = [
      e.id, e.plantId, householdId, userId, e.date, e.type,
      e.type === "water" ? e.feedback : null,
      ml,
      e.type === "weigh" ? e.poids : null,
      e.type === "note" ? e.texte : null,
      at,
    ];
    return {
      sql: "INSERT INTO events (id, plant_id, household_id, user_id, date, type, feedback, ml, poids, texte, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      params,
    };
  }

  /**
   * Applies a batch of events in order (the page's offline queue, SPEC §5.3). Each is applied once: an id already
   * stored answers « duplicate » and changes nothing. A check moves the plant by the care rules, the event and the
   * plant's new state written together; a check dated before the plant's last check is kept in the history but does
   * not move the plant (the later check already decided). A date more than a day ahead of the household's today is
   * refused. Answers each event's result and the plants changed.
   */
  async applyEvents(h: Household, userId: string, batch: ParsedEvent[]): Promise<{ results: EventResult[]; plants: PlantView[] }> {
    const results: EventResult[] = [];
    const changed = new Set<string>();
    const latest = addDays(this.today(h), 1);
    for (const item of batch) {
      if (!item.ok) {
        results.push({ id: item.id, status: "refused", error: item.error });
        continue;
      }
      const e = item.event;
      if (await this.db.first("SELECT 1 AS x FROM events WHERE id = ?", [e.id])) {
        results.push({ id: e.id, status: "duplicate" });
        continue;
      }
      const plant = await this.plantRow(h, e.plantId);
      if (!plant) {
        results.push({ id: e.id, status: "refused", error: "plantId: no such plant" });
        continue;
      }
      if (e.date > latest) {
        results.push({ id: e.id, status: "refused", error: "date: after today" });
        continue;
      }
      const at = this.iso();
      const statements: Statement[] = [];
      if (e.type === "water" || e.type === "check_wet") {
        const answer = e.type === "water" ? e.feedback : "wet";
        const { plant: next, event } = applyCheck(plant, answer, e.date, hemisphereOfHousehold(h));
        statements.push(this.eventInsert(h.id, userId, at, e, event.type === "water" ? event.ml : null));
        if (!plant.lastCheck || e.date >= plant.lastCheck) {
          statements.push(plantUpdate(h.id, next, at));
          changed.add(plant.id);
        }
      } else {
        statements.push(this.eventInsert(h.id, userId, at, e));
        if (e.type === "weigh") changed.add(plant.id);
      }
      try {
        await this.db.batch(statements);
        results.push({ id: e.id, status: "applied" });
      } catch (err) {
        // Two copies of one queue sent at once: the second insert of the id fails, and nothing of it is written.
        if (await this.db.first("SELECT 1 AS x FROM events WHERE id = ?", [e.id])) results.push({ id: e.id, status: "duplicate" });
        else throw err;
      }
    }
    const plants: PlantView[] = [];
    for (const id of changed) {
      const p = await this.getPlant(h, id);
      if (p) plants.push(p);
    }
    return { results, plants };
  }

  /** A plant's history, newest first; null when the plant is not the household's. */
  async listEvents(h: Household, plantId: string, limit = 100): Promise<CareEvent[] | null> {
    if (!(await this.plantRow(h, plantId))) return null;
    const rows = await this.db.all<EventRow & { user_name: string | null }>(
      "SELECT e.*, u.display_name AS user_name FROM events e LEFT JOIN users u ON u.id = e.user_id " +
        "WHERE e.plant_id = ? AND e.household_id = ? ORDER BY e.date DESC, e.recorded_at DESC, e.rowid DESC LIMIT ?",
      [plantId, h.id, limit],
    );
    return rows.map((r) => ({ ...toEvent(r), userName: r.user_name }));
  }

  // --- the daily reminder: each device's push subscription (SPEC §5.6) ---

  /** The user's devices that receive the reminder, without their keys. */
  async pushDevices(userId: string): Promise<PushDevice[]> {
    return this.db.all<PushDevice>(
      "SELECT id, device_label AS deviceLabel, created_at AS createdAt, last_sent_at AS lastSentAt FROM push_subscriptions WHERE user_id = ? ORDER BY created_at",
      [userId],
    );
  }

  /** A device's subscription; one already known (the same endpoint) is taken over, keys and owner renewed. */
  async addPush(userId: string, s: NewPush): Promise<PushDevice[]> {
    await this.db.run(
      `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, device_label, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
         device_label = excluded.device_label, created_at = excluded.created_at, last_sent_at = NULL`,
      [this.newId(), userId, s.endpoint, s.p256dh, s.auth, s.deviceLabel, this.iso()],
    );
    return this.pushDevices(userId);
  }

  /** The device stops receiving the reminder (its endpoint, the caller's only). */
  async removePush(userId: string, endpoint: string): Promise<PushDevice[]> {
    await this.db.run("DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?", [userId, endpoint]);
    return this.pushDevices(userId);
  }

  /** The user's subscriptions with their keys, for sending. */
  async pushTargets(userId: string): Promise<PushRow[]> {
    return this.db.all<PushRow>("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ? ORDER BY created_at", [userId]);
  }

  /** A push service's answer for one subscription: sent (its date kept), or gone (404, 410: the row removed). */
  async pushResult(id: string, gone: boolean): Promise<void> {
    if (gone) await this.db.run("DELETE FROM push_subscriptions WHERE id = ?", [id]);
    else await this.db.run("UPDATE push_subscriptions SET last_sent_at = ? WHERE id = ?", [this.iso(), id]);
  }

  /** Every member with at least one device subscribed: their household, hour and the day last handled. */
  async reminderMembers(): Promise<{ userId: string; household: Household; lastReminded: string | null }[]> {
    const rows = await this.db.all<HouseholdRow & { user_id: string; last_reminded: string | null }>(
      `SELECT m.user_id, h.id, h.name, h.time_zone, h.seasons, m.role, m.reminder_time, m.last_reminded FROM members m JOIN households h ON h.id = m.household_id
       WHERE EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = m.user_id) ORDER BY h.created_at, m.created_at`,
    );
    return rows.map((r) => ({ userId: r.user_id, household: toHousehold(r), lastReminded: r.last_reminded }));
  }

  /** The member's reminder of `day` is handled: sent, or nothing to say. */
  async reminded(h: Pick<Household, "id">, userId: string, day: string): Promise<void> {
    await this.db.run("UPDATE members SET last_reminded = ? WHERE household_id = ? AND user_id = ?", [day, h.id, userId]);
  }

  // --- settings ---

  async getSettings(h: Household): Promise<Settings> {
    const hemisphere = hemisphereOfHousehold(h);
    const season = seasonOf(this.today(h), hemisphere);
    const members = (await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM members WHERE household_id = ?", [h.id]))!.n;
    return {
      householdName: h.name, timeZone: h.timeZone, reminderTime: h.reminderTime, seasons: h.seasons,
      saison: { hemisphere, season, factor: season ? SEASON_FACTOR[season] : 1 },
      role: h.role, members,
    };
  }

  async updateSettings(h: Household, userId: string, p: SettingsPatch): Promise<Settings> {
    const statements: Statement[] = [];
    if (p.reminderTime !== undefined) {
      statements.push({ sql: "UPDATE members SET reminder_time = ? WHERE household_id = ? AND user_id = ?", params: [p.reminderTime, h.id, userId] });
    }
    if (p.timeZone !== undefined) statements.push({ sql: "UPDATE households SET time_zone = ? WHERE id = ?", params: [p.timeZone, h.id] });
    if (p.householdName !== undefined) statements.push({ sql: "UPDATE households SET name = ? WHERE id = ?", params: [p.householdName, h.id] });
    if (p.seasons !== undefined) statements.push({ sql: "UPDATE households SET seasons = ? WHERE id = ?", params: [p.seasons, h.id] });
    await this.db.batch(statements);
    return this.getSettings((await this.householdOf(userId))!);
  }

  // --- the account's data ---

  /** Everything of the user's household, for the export (`plantes-export/1`). */
  async exportData(h: Household): Promise<{ plants: Plant[]; events: CareEvent[]; photos: Photo[]; stock: StockItem[]; readings: Reading[]; episodes: Episode[] }> {
    const plants = (await this.db.all<PlantRow>("SELECT * FROM plants WHERE household_id = ? ORDER BY created_at", [h.id])).map(toPlant);
    const events = (await this.db.all<EventRow>("SELECT * FROM events WHERE household_id = ? ORDER BY date, recorded_at, rowid", [h.id])).map(toEvent);
    // The photos' rows; their images stay at their url (the export is one JSON file).
    const photos = (await this.db.all<PhotoRow>("SELECT * FROM photos WHERE household_id = ? ORDER BY date, created_at, rowid", [h.id])).map(toPhoto);
    return { plants, events, photos, stock: await this.stock.list(h.id), readings: await this.readings.all(h.id), episodes: await this.health.all(h.id) };
  }

  /** Erases the user: the households they alone belong to go with them (plants, events, photos); their memberships too. */
  async deleteUser(userId: string): Promise<void> {
    const keys = await this.blobKeys(
      "SELECT blob_key FROM photos WHERE household_id IN (SELECT household_id FROM members WHERE user_id = ?) " +
        "AND household_id NOT IN (SELECT household_id FROM members WHERE user_id <> ?)",
      [userId, userId],
    );
    await this.db.batch([
      // a household they share keeps an owner (SPEC §5.11)
      ...(await this.household.handOver(userId)),
      {
        sql: "DELETE FROM households WHERE id IN (SELECT household_id FROM members WHERE user_id = ?) AND id NOT IN (SELECT household_id FROM members WHERE user_id <> ?)",
        params: [userId, userId],
      },
      { sql: "DELETE FROM users WHERE id = ?", params: [userId] },
    ]);
    await this.dropBlobs(keys);
  }
}
