// Plantes' health record (SPEC §5.12): each plant's episodes, from the day an ailment is noticed to the day it is
// healed, with their follow-up and their next re-check. Opening, following and healing an episode also leave a note in
// the plant's history, which the diagnosis and the chat read. Every read and write takes the household it acts in, as
// the store's (src/store/store.ts) do.
import type { SqlDb, Statement } from "@hub/web-kit/store";
import { ailmentOf, episodeDays, plantHealth, type PlantHealth } from "../core/health.js";

export type EpisodeStatus = "en cours" | "guérie";
export type EpisodeSource = "manuel" | "diagnostic";

export interface EpisodeNote {
  id: string;
  date: string;
  texte: string;
  userName: string | null;
  recordedAt: string;
}

export interface Episode {
  id: string;
  plantId: string;
  /** The catalogue's ailment id, null when named freely. */
  mal: string | null;
  nom: string;
  statut: EpisodeStatus;
  debut: string;
  fin: string | null;
  revoir: string | null;
  source: EpisodeSource;
  photoId: string | null;
  createdAt: string;
  updatedAt: string;
  /** The follow-up, oldest first. */
  notes: EpisodeNote[];
}

/** What a new episode takes, checked (src/api/health.ts). */
export interface NewEpisode {
  mal: string | null;
  nom: string;
  debut: string;
  revoir: string | null;
  note: string;
  source: EpisodeSource;
  photoId: string | null;
}

/** What an episode's change takes, checked. */
export interface EpisodePatch {
  nom?: string;
  revoir?: string | null;
  statut?: EpisodeStatus;
  note?: string;
}

interface EpisodeRow {
  id: string;
  plant_id: string;
  mal: string | null;
  nom: string;
  statut: EpisodeStatus;
  debut: string;
  fin: string | null;
  revoir: string | null;
  source: EpisodeSource;
  photo_id: string | null;
  created_at: string;
  updated_at: string;
}

interface NoteRow {
  id: string;
  episode_id: string;
  date: string;
  texte: string;
  user_name: string | null;
  recorded_at: string;
}

const toEpisode = (r: EpisodeRow, notes: EpisodeNote[]): Episode => ({
  id: r.id,
  plantId: r.plant_id,
  mal: r.mal,
  nom: r.nom,
  statut: r.statut,
  debut: r.debut,
  fin: r.fin,
  revoir: r.revoir,
  source: r.source,
  photoId: r.photo_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  notes,
});

/** A note of the plant's history, written with the episode's change (the store's own event insert). */
export type HistoryNote = (householdId: string, userId: string | null, plantId: string, date: string, texte: string) => Statement;

/** The history's line of an episode's step (500 characters at most, as any note). */
export const historyText = {
  open: (nom: string, note: string) => `Soin ouvert : ${nom}${note ? `. ${note}` : ""}`.slice(0, 500),
  follow: (nom: string, note: string) => `Soin (${nom}) : ${note}`.slice(0, 500),
  healed: (nom: string, days: number) => `Guérie : ${nom} (${days} jour${days > 1 ? "s" : ""})`.slice(0, 500),
  reopened: (nom: string) => `Soin repris : ${nom}`.slice(0, 500),
};

export class HealthStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date,
    private readonly newId: () => string,
    private readonly historyNote: HistoryNote,
  ) {}

  private async plantOf(householdId: string, plantId: string): Promise<boolean> {
    return (await this.db.first("SELECT 1 AS x FROM plants WHERE id = ? AND household_id = ?", [plantId, householdId])) !== null;
  }

  private async notesOf(householdId: string, ids: string[]): Promise<Map<string, EpisodeNote[]>> {
    const by = new Map<string, EpisodeNote[]>();
    if (!ids.length) return by;
    const rows = await this.db.all<NoteRow>(
      `SELECT n.id, n.episode_id, n.date, n.texte, n.recorded_at, u.display_name AS user_name FROM episode_notes n LEFT JOIN users u ON u.id = n.user_id
       WHERE n.household_id = ? AND n.episode_id IN (${ids.map(() => "?").join(", ")}) ORDER BY n.date, n.recorded_at, n.rowid`,
      [householdId, ...ids],
    );
    for (const r of rows) {
      const list = by.get(r.episode_id) ?? [];
      list.push({ id: r.id, date: r.date, texte: r.texte, userName: r.user_name, recordedAt: r.recorded_at });
      by.set(r.episode_id, list);
    }
    return by;
  }

  private async withNotes(householdId: string, rows: EpisodeRow[]): Promise<Episode[]> {
    const notes = await this.notesOf(householdId, rows.map((r) => r.id));
    return rows.map((r) => toEpisode(r, notes.get(r.id) ?? []));
  }

  async get(householdId: string, id: string): Promise<Episode | null> {
    const r = await this.db.first<EpisodeRow>("SELECT * FROM episodes WHERE id = ? AND household_id = ?", [id, householdId]);
    return r ? (await this.withNotes(householdId, [r]))[0]! : null;
  }

  /** A plant's record: the episodes in progress first, then the healed ones, the latest first; null: not the household's plant. */
  async list(householdId: string, plantId: string): Promise<Episode[] | null> {
    if (!(await this.plantOf(householdId, plantId))) return null;
    const rows = await this.db.all<EpisodeRow>(
      "SELECT * FROM episodes WHERE plant_id = ? AND household_id = ? ORDER BY statut = 'guérie', debut DESC, created_at DESC, rowid DESC",
      [plantId, householdId],
    );
    return this.withNotes(householdId, rows);
  }

  /** The household's episodes in progress, the earliest re-check first (none last), with their plant's name. */
  async open(householdId: string): Promise<(Episode & { plante: string })[]> {
    const rows = await this.db.all<EpisodeRow & { plante: string }>(
      `SELECT e.*, p.nom AS plante FROM episodes e JOIN plants p ON p.id = e.plant_id
       WHERE e.household_id = ? AND e.statut = 'en cours' ORDER BY e.revoir IS NULL, e.revoir, e.debut, e.rowid`,
      [householdId],
    );
    const episodes = await this.withNotes(householdId, rows);
    return episodes.map((e, i) => ({ ...e, plante: rows[i]!.plante }));
  }

  /** Each plant's health on `today` (of one plant when given): its episodes in progress and their re-checks. */
  async health(householdId: string, today: string, plantId?: string): Promise<Map<string, PlantHealth>> {
    const rows = await this.db.all<Pick<EpisodeRow, "plant_id" | "nom" | "statut" | "debut" | "fin" | "revoir">>(
      `SELECT plant_id, nom, statut, debut, fin, revoir FROM episodes WHERE household_id = ? AND statut = 'en cours'${plantId ? " AND plant_id = ?" : ""} ORDER BY debut, rowid`,
      plantId ? [householdId, plantId] : [householdId],
    );
    const by = new Map<string, typeof rows>();
    for (const r of rows) by.set(r.plant_id, [...(by.get(r.plant_id) ?? []), r]);
    return new Map([...by].map(([id, list]) => [id, plantHealth(list, today)]));
  }

  /** How many of the household's episodes are to re-check on `today` (the daily reminder's line). */
  async dueCount(householdId: string, today: string): Promise<number> {
    const r = await this.db.first<{ n: number }>(
      "SELECT COUNT(*) AS n FROM episodes WHERE household_id = ? AND statut = 'en cours' AND revoir IS NOT NULL AND revoir <= ?",
      [householdId, today],
    );
    return r?.n ?? 0;
  }

  /** Opens an episode on a plant, its first note and a line in the plant's history; null: not the household's plant. */
  async add(householdId: string, userId: string | null, plantId: string, today: string, n: NewEpisode): Promise<Episode | null> {
    if (!(await this.plantOf(householdId, plantId))) return null;
    const id = this.newId();
    const at = this.now().toISOString();
    const photoId = n.photoId && (await this.db.first("SELECT 1 AS x FROM photos WHERE id = ? AND plant_id = ? AND household_id = ?", [n.photoId, plantId, householdId])) ? n.photoId : null;
    const statements: Statement[] = [
      {
        sql: "INSERT INTO episodes (id, plant_id, household_id, user_id, mal, nom, statut, debut, fin, revoir, source, photo_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'en cours', ?, NULL, ?, ?, ?, ?, ?)",
        params: [id, plantId, householdId, userId, n.mal, n.nom, n.debut, n.revoir, n.source, photoId, at, at],
      },
      this.historyNote(householdId, userId, plantId, today, historyText.open(n.nom, n.note)),
    ];
    if (n.note) statements.push(this.noteInsert(householdId, userId, id, today, n.note, at));
    await this.db.batch(statements);
    return this.get(householdId, id);
  }

  private noteInsert(householdId: string, userId: string | null, episodeId: string, date: string, texte: string, at: string): Statement {
    return {
      sql: "INSERT INTO episode_notes (id, episode_id, household_id, user_id, date, texte, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      params: [this.newId(), episodeId, householdId, userId, date, texte, at],
    };
  }

  /**
   * Follows an episode on `today`: a note (also in the plant's history), the next re-check, a new name; healed, it ends
   * today and has no re-check; taken up again, it is in progress with no end. Null: not the household's.
   */
  async update(householdId: string, userId: string | null, id: string, today: string, p: EpisodePatch): Promise<Episode | null> {
    const before = await this.get(householdId, id);
    if (!before) return null;
    const at = this.now().toISOString();
    const nom = p.nom ?? before.nom;
    let { statut, fin, revoir } = before;
    if (p.revoir !== undefined) revoir = p.revoir;
    const statements: Statement[] = [];
    if (p.note) {
      statements.push(this.noteInsert(householdId, userId, id, today, p.note, at));
      statements.push(this.historyNote(householdId, userId, before.plantId, today, historyText.follow(nom, p.note)));
    }
    if (p.statut === "guérie" && before.statut !== "guérie") {
      statut = "guérie";
      fin = today < before.debut ? before.debut : today;
      revoir = null;
      statements.push(this.historyNote(householdId, userId, before.plantId, today, historyText.healed(nom, episodeDays({ statut, debut: before.debut, fin, revoir }, today))));
    } else if (p.statut === "en cours" && before.statut !== "en cours") {
      statut = "en cours";
      fin = null;
      statements.push(this.historyNote(householdId, userId, before.plantId, today, historyText.reopened(nom)));
    }
    if (statut === "guérie") revoir = null;
    statements.push({
      sql: "UPDATE episodes SET nom = ?, statut = ?, fin = ?, revoir = ?, updated_at = ? WHERE id = ? AND household_id = ?",
      params: [nom, statut, fin, revoir, at, id, householdId],
    });
    await this.db.batch(statements);
    return this.get(householdId, id);
  }

  /** Deletes an episode and its follow-up (the history's lines stay, as any note). */
  async remove(householdId: string, id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM episodes WHERE id = ? AND household_id = ?", [id, householdId])).changes > 0;
  }

  /** Every episode of the household with its follow-up, for the export. */
  async all(householdId: string): Promise<Episode[]> {
    const rows = await this.db.all<EpisodeRow>("SELECT * FROM episodes WHERE household_id = ? ORDER BY debut, created_at, rowid", [householdId]);
    return this.withNotes(householdId, rows);
  }
}

/** The catalogue's name of an ailment id, else the name given. */
export const episodeName = (mal: string | null, nom: string | undefined): string => (nom || ailmentOf(mal)?.nom || "").trim();
