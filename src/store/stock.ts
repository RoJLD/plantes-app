// Plantes' stock (SPEC §5.10): what a household keeps for its plants, potting soil, fertiliser, pots and the rest,
// each with its quantity and the threshold under which it goes on the shopping list. Every read and write takes the
// household it acts in, as the store's (src/store/store.ts) do.
import type { NewStock, StockPatch } from "../api/input.ts";
import type { SqlDb } from "@hub/web-kit/store";

export type StockCategory = "terreau" | "engrais" | "pot" | "autre";

export interface StockItem {
  id: string;
  nom: string;
  categorie: StockCategory;
  quantite: number;
  unite: string;
  seuil: number;
  note: string;
  /** At or under its threshold: on the shopping list. */
  bas: boolean;
  createdAt: string;
  updatedAt: string;
}

interface StockRow {
  id: string;
  nom: string;
  categorie: StockCategory;
  quantite: number;
  unite: string;
  seuil: number;
  note: string;
  created_at: string;
  updated_at: string;
}

/** Whether an item goes on the shopping list: its quantity at or under its threshold. */
export const isLow = (quantite: number, seuil: number): boolean => quantite <= seuil;

const toItem = (r: StockRow): StockItem => ({
  id: r.id,
  nom: r.nom,
  categorie: r.categorie,
  quantite: r.quantite,
  unite: r.unite,
  seuil: r.seuil,
  note: r.note,
  bas: isLow(r.quantite, r.seuil),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** A quantity kept to three decimals (0.1 + 0.2 stays 0.3), never under 0. */
const qty = (n: number): number => Math.max(0, Math.round(n * 1000) / 1000);

export class StockStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date,
    private readonly newId: () => string,
  ) {}

  /** The household's stock, by category then name. */
  async list(householdId: string): Promise<StockItem[]> {
    const rows = await this.db.all<StockRow>("SELECT * FROM stock WHERE household_id = ? ORDER BY categorie, nom COLLATE NOCASE, id", [householdId]);
    return rows.map(toItem);
  }

  /** The shopping list: the items at or under their threshold. */
  async shopping(householdId: string): Promise<StockItem[]> {
    return (await this.list(householdId)).filter((i) => i.bas);
  }

  async get(householdId: string, id: string): Promise<StockItem | null> {
    const r = await this.db.first<StockRow>("SELECT * FROM stock WHERE id = ? AND household_id = ?", [id, householdId]);
    return r ? toItem(r) : null;
  }

  async add(householdId: string, n: NewStock): Promise<StockItem> {
    const id = this.newId();
    const at = this.now().toISOString();
    await this.db.run(
      "INSERT INTO stock (id, household_id, nom, categorie, quantite, unite, seuil, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, householdId, n.nom, n.categorie, qty(n.quantite), n.unite, qty(n.seuil), n.note, at, at],
    );
    return (await this.get(householdId, id))!;
  }

  /**
   * Changes an item: its fields, its quantity set, or moved by `delta` (« − 1 » used, « + 5 » bought: two devices
   * moving it at once both count), never under 0. Null when it is not the household's.
   */
  async update(householdId: string, id: string, p: StockPatch): Promise<StockItem | null> {
    const before = await this.get(householdId, id);
    if (!before) return null;
    const next = { ...before, ...p, seuil: qty(p.seuil ?? before.seuil) };
    const at = this.now().toISOString();
    // a quantity given is set; a delta alone moves the row's own quantity in SQL, so two moves at once both count
    const [setQty, qtyParam] = p.quantite !== undefined ? ["?", qty(p.quantite + (p.delta ?? 0))] : ["MAX(0, ROUND(quantite + ?, 3))", p.delta ?? 0];
    await this.db.run(
      `UPDATE stock SET nom = ?, categorie = ?, quantite = ${setQty}, unite = ?, seuil = ?, note = ?, updated_at = ? WHERE id = ? AND household_id = ?`,
      [next.nom, next.categorie, qtyParam, next.unite, next.seuil, next.note, at, id, householdId],
    );
    return this.get(householdId, id);
  }

  async remove(householdId: string, id: string): Promise<boolean> {
    return (await this.db.run("DELETE FROM stock WHERE id = ? AND household_id = ?", [id, householdId])).changes > 0;
  }
}
