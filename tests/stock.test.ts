import { describe, expect, it } from "vitest";
import type { StockItem } from "../src/store/stock.ts";
import { ALICE, BOB, memoryStore, testApp } from "./helpers.ts";

// SPEC §5.10: the household's stock, and the shopping list of what is at or under its threshold.

const SOIL = { nom: "Terreau plantes vertes", categorie: "terreau", quantite: 10, unite: "L", seuil: 5 };

describe("the stock in the store", () => {
  it("keeps each item in its household, by category then name, and puts the low ones on the list", async () => {
    const s = await memoryStore();
    const a = (await s.householdFor(ALICE, { samples: false })).id;
    const b = (await s.householdFor(BOB, { samples: false })).id;
    const soil = await s.stock.add(a, { nom: "Terreau", categorie: "terreau", quantite: 10, unite: "L", seuil: 5, note: "" });
    await s.stock.add(a, { nom: "Engrais liquide", categorie: "engrais", quantite: 0.2, unite: "L", seuil: 0.25, note: "" });
    expect((await s.stock.list(a)).map((i) => [i.nom, i.bas])).toEqual([["Engrais liquide", true], ["Terreau", false]]);
    expect((await s.stock.shopping(a)).map((i) => i.nom)).toEqual(["Engrais liquide"]);
    expect(await s.stock.list(b)).toEqual([]);
    expect(await s.stock.update(b, soil.id, { delta: -1 })).toBeNull();
    expect(await s.stock.remove(b, soil.id)).toBe(false);
  });

  it("moves a quantity by a delta, never under 0, and goes on the list at its threshold", async () => {
    const s = await memoryStore();
    const h = (await s.householdFor(ALICE, { samples: false })).id;
    const soil = await s.stock.add(h, { nom: "Terreau", categorie: "terreau", quantite: 6, unite: "L", seuil: 5, note: "" });
    expect(await s.stock.update(h, soil.id, { delta: -1 })).toMatchObject({ quantite: 5, bas: true });
    expect(await s.stock.update(h, soil.id, { delta: -0.1 })).toMatchObject({ quantite: 4.9 });
    expect(await s.stock.update(h, soil.id, { delta: -50 })).toMatchObject({ quantite: 0, bas: true });
    expect(await s.stock.update(h, soil.id, { delta: 20 })).toMatchObject({ quantite: 20, bas: false });
    expect(await s.stock.update(h, soil.id, { quantite: 2, seuil: 1, nom: "Terreau cactus" })).toMatchObject({ quantite: 2, seuil: 1, nom: "Terreau cactus", bas: false });
  });

  it("leaves with its household when the account is erased, and is in the export", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE, { samples: false });
    await s.stock.add(h.id, { nom: "Pots 14 cm", categorie: "pot", quantite: 3, unite: "pièces", seuil: 1, note: "" });
    expect((await s.exportData(h)).stock.map((i) => i.nom)).toEqual(["Pots 14 cm"]);
    await s.deleteUser(ALICE);
    expect(await s.stock.list(h.id)).toEqual([]);
  });
});

describe("the stock's routes", () => {
  it("add, list with the shopping list, move and delete an item", async () => {
    const { json } = await testApp();
    const made = await json<StockItem>("POST", "/api/stock", ALICE, SOIL);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ nom: "Terreau plantes vertes", categorie: "terreau", quantite: 10, unite: "L", seuil: 5, bas: false });
    const used = await json<StockItem>("PATCH", `/api/stock/${made.body.id}`, ALICE, { delta: -6 });
    expect(used.body).toMatchObject({ quantite: 4, bas: true });
    const list = await json<{ items: StockItem[]; courses: StockItem[] }>("GET", "/api/stock");
    expect(list.body.courses.map((i) => i.id)).toEqual([made.body.id]);
    expect((await json("DELETE", `/api/stock/${made.body.id}`)).status).toBe(204);
    expect((await json("GET", "/api/stock")).body).toEqual({ items: [], courses: [] });
  });

  it("refuse a bad input with its field, and another household's item with 404", async () => {
    const { json } = await testApp();
    expect((await json("POST", "/api/stock", ALICE, { categorie: "terreau" })).body).toMatchObject({ field: "nom" });
    expect((await json("POST", "/api/stock", ALICE, { ...SOIL, categorie: "arrosoir" })).body).toMatchObject({ field: "categorie" });
    expect((await json("POST", "/api/stock", ALICE, { ...SOIL, quantite: -1 })).body).toMatchObject({ field: "quantite" });
    const id = (await json<StockItem>("POST", "/api/stock", ALICE, SOIL)).body.id;
    expect((await json("PATCH", `/api/stock/${id}`, ALICE, {})).body).toMatchObject({ field: "body" });
    expect((await json("PATCH", `/api/stock/${id}`, ALICE, { delta: "x" })).body).toMatchObject({ field: "delta" });
    expect((await json("PATCH", `/api/stock/${id}`, BOB, { delta: 1 })).status).toBe(404);
    expect((await json("DELETE", `/api/stock/${id}`, BOB)).status).toBe(404);
    expect((await json("GET", "/api/stock", null)).status).toBe(401);
  });
});
