import { describe, expect, it } from "vitest";
import { parseEvent, type NewPlant } from "../src/api/input.ts";
import { d1Db } from "@hub/web-kit/store";
import { migrate, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { Store } from "../src/store/store.ts";
import { ALICE, BOB, counter, fakeD1, memoryDb, memoryStore, NOW, TODAY } from "./helpers.ts";

const fern: NewPlant = {
  nom: "Fougère", espece: "Fougère de Boston", latin: "", piece: "Salon", lumiere: "moyenne",
  pot: { d: 14, mat: "plastique", drain: true }, arrosageJours: 7, toxique: false, conseil: "",
};

const ev = (e: Record<string, unknown>) => parseEvent(e);

describe("migrations", () => {
  it("apply once, then nothing is left to apply", () => {
    expect(migrate(memoryDb(), MIGRATIONS_DIR)).toEqual([]);
  });
});

describe("households", () => {
  it("are made on first use with the user as owner, Paris time and the examples", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE);
    expect(h).toMatchObject({ name: "Maison de Alice", timeZone: "Europe/Paris", role: "owner", reminderTime: "08:00" });
    expect((await s.householdFor(ALICE)).id).toBe(h.id);
    const plants = await s.listPlants(h);
    expect(plants.map((p) => p.nom).sort()).toEqual(["Gérard", "Lianne", "Lyra", "Sabre", "Zébra"]);
    expect(plants.every((p) => p.sample)).toBe(true);
  });

  it("seed the examples as the prototype had them: Gérard due today, weighed at 19 % of water", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE);
    const gerard = (await s.listPlants(h)).find((p) => p.nom === "Gérard")!;
    expect(gerard).toMatchObject({ interval: 8, lastWater: "2026-11-29", nextCheck: TODAY, due: true, ml: 1110, poidsSec: 2900, poidsPlein: 3650 });
    expect(gerard.eau.source).toBe("pesée");
    expect(gerard.eau.level).toBeCloseTo(140 / 750, 3);
    expect((await s.listPlants(h)).find((p) => p.nom === "Zébra")!.toxique).toBe(false);
  });

  it("are separate: one user never reads, changes or deletes another's plants", async () => {
    const s = await memoryStore();
    const a = await s.householdFor(ALICE, { samples: false });
    const b = await s.householdFor(BOB, { samples: false });
    const p = await s.createPlant(a, ALICE, fern);
    expect(await s.listPlants(b)).toEqual([]);
    expect(await s.getPlant(b, p.id)).toBeNull();
    expect(await s.updatePlant(b, p.id, { nom: "Volée" })).toBeNull();
    expect(await s.deletePlant(b, p.id)).toBe(false);
    expect(await s.listEvents(b, p.id)).toBeNull();
    const { results } = await s.applyEvents(b, BOB, [ev({ id: "evt-bob-001", plantId: p.id, date: TODAY, type: "check_wet" })]);
    expect(results).toEqual([{ id: "evt-bob-001", status: "refused", error: "plantId: no such plant" }]);
    expect((await s.getPlant(a, p.id))!.interval).toBe(7);
  });
});

describe("plants", () => {
  it("start with the interval from the identification and the pot, their first check today, a note in the history", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE, { samples: false });
    const p = await s.createPlant(h, ALICE, { ...fern, lumiere: "faible", pot: { d: 14, mat: "terre cuite", drain: false } });
    expect(p).toMatchObject({ interval: 9, nextCheck: TODAY, lastWater: null, due: true, ml: 330, sample: false });
    expect((await s.listEvents(h, p.id))!.map((e) => [e.type, e.texte])).toEqual([["note", "Ajoutée à la collection"]]);
  });

  it("take a hand-set interval from their last watering, and their card's fields", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE, { samples: false });
    const p = await s.createPlant(h, ALICE, fern);
    await s.applyEvents(h, ALICE, [ev({ id: "evt-0000001", plantId: p.id, date: "2026-12-05", type: "water", feedback: "ok" })]);
    const q = await s.updatePlant(h, p.id, { interval: 12, nom: "Fougère du salon", poidsSec: 900, poidsPlein: 1200, toxique: null });
    // a winter day: the 12 days set by hand are the learned interval, the next check 15 days after the watering
    expect(q).toMatchObject({ interval: 12, intervalSaison: 15, nextCheck: "2026-12-20", nom: "Fougère du salon", poidsSec: 900, poidsPlein: 1200, toxique: null });
  });

  it("lose their examples on « Effacer les exemples », and their history with them when deleted", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE);
    const mine = await s.createPlant(h, ALICE, fern);
    expect(await s.clearSamples(h)).toBe(5);
    expect((await s.listPlants(h)).map((p) => p.id)).toEqual([mine.id]);
    expect(await s.deletePlant(h, mine.id)).toBe(true);
    expect((await s.exportData(h)).events).toEqual([]);
  });
});

describe("events", () => {
  async function setup() {
    const clock = { now: NOW };
    const s = await memoryStore(clock);
    const h = await s.householdFor(ALICE, { samples: false });
    const p = await s.createPlant(h, ALICE, fern);
    return { s, h, p, clock };
  }

  it("apply the round's answers by the care rules and record them with the water given", async () => {
    const { s, h, p } = await setup();
    const { results, plants } = await s.applyEvents(h, ALICE, [ev({ id: "evt-0000001", plantId: p.id, date: TODAY, type: "water", feedback: "dry" })]);
    expect(results).toEqual([{ id: "evt-0000001", status: "applied" }]);
    expect(plants[0]).toMatchObject({ interval: 6, lastWater: TODAY, nextCheck: "2026-12-15", due: false }); // 6 × 1.25 in winter
    expect((await s.listEvents(h, p.id))![0]).toMatchObject({ type: "water", feedback: "dry", ml: 330, userId: ALICE });
  });

  it("apply each event once: a replayed queue changes nothing", async () => {
    const { s, h, p } = await setup();
    const queue = [ev({ id: "evt-0000001", plantId: p.id, date: TODAY, type: "check_wet" })];
    await s.applyEvents(h, ALICE, queue);
    const again = await s.applyEvents(h, ALICE, queue);
    expect(again.results).toEqual([{ id: "evt-0000001", status: "duplicate" }]);
    expect((await s.getPlant(h, p.id))).toMatchObject({ interval: 9, nextCheck: "2026-12-09" });
    expect((await s.listEvents(h, p.id))!.filter((e) => e.type === "check_wet")).toHaveLength(1);
  });

  it("apply in order, and keep an older check in the history without moving the plant", async () => {
    const { s, h, p } = await setup();
    await s.applyEvents(h, ALICE, [
      ev({ id: "evt-0000001", plantId: p.id, date: TODAY, type: "water", feedback: "ok" }),
      ev({ id: "evt-0000002", plantId: p.id, date: "2026-12-06", type: "check_wet" }),
    ]);
    expect(await s.getPlant(h, p.id)).toMatchObject({ interval: 7, lastWater: TODAY, lastCheck: TODAY, nextCheck: "2026-12-16" });
    expect((await s.listEvents(h, p.id))!.map((e) => e.type)).toEqual(["water", "note", "check_wet"]);
  });

  it("refuse a malformed event or one dated after tomorrow, and apply the rest", async () => {
    const { s, h, p } = await setup();
    const { results } = await s.applyEvents(h, ALICE, [
      ev({ id: "evt-0000001", plantId: p.id, date: "2026-12-09", type: "check_wet" }),
      ev({ id: "evt-0000002", plantId: p.id, date: TODAY, type: "water" }),
      ev({ id: "short", plantId: p.id, date: TODAY, type: "note", texte: "x" }),
      ev({ id: "evt-0000003", plantId: p.id, date: "2026-12-08", type: "note", texte: "Rempotée" }),
    ]);
    expect(results).toEqual([
      { id: "evt-0000001", status: "refused", error: "date: after today" },
      { id: "evt-0000002", status: "refused", error: "feedback: feedback must be one of dry, ok" },
      { id: null, status: "refused", error: "id: id must be 8 to 64 letters, digits, - or _" },
      { id: "evt-0000003", status: "applied" },
    ]);
  });

  it("give the water left from the last weighing after the last watering", async () => {
    const { s, h, p } = await setup();
    await s.updatePlant(h, p.id, { poidsSec: 1000, poidsPlein: 1400 });
    const { plants } = await s.applyEvents(h, ALICE, [ev({ id: "evt-0000001", plantId: p.id, date: TODAY, type: "weigh", poids: 1100 })]);
    expect(plants[0]!.eau).toEqual({ level: 0.25, source: "pesée" });
    expect(plants[0]!.lastWeighing).toEqual({ date: TODAY, poids: 1100 });
  });

  it("count the household's today in Paris, not the UTC date", async () => {
    const { s, h, p, clock } = await setup();
    clock.now = new Date("2026-12-07T23:30:00Z"); // 00:30 on the 8th in Paris
    const { results } = await s.applyEvents(h, ALICE, [ev({ id: "evt-0000001", plantId: p.id, date: "2026-12-09", type: "note", texte: "demain" })]);
    expect(results[0]!.status).toBe("applied");
  });
});

describe("settings", () => {
  it("keep the member's reminder time and the household's zone and name", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE, { samples: false });
    expect(await s.updateSettings(h, ALICE, { reminderTime: "19:30", timeZone: "America/Montreal", householdName: "Appart" }))
      .toEqual({ reminderTime: "19:30", timeZone: "America/Montreal", householdName: "Appart", seasons: "auto", saison: { hemisphere: "nord", season: "hiver", factor: 1.25 }, role: "owner", members: 1 });
  });

  it("take the seasons from the time zone, or from the household's setting", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE, { samples: false });
    expect((await s.updateSettings(h, ALICE, { timeZone: "Australia/Sydney" })).saison).toEqual({ hemisphere: "sud", season: "été", factor: 0.85 });
    const off = await s.updateSettings(h, ALICE, { seasons: "off" });
    expect(off).toMatchObject({ seasons: "off", saison: { hemisphere: "off", season: null, factor: 1 } });
    // without seasons, a watering sets the next check after the learned interval itself
    const h2 = (await s.householdOf(ALICE))!;
    const p = await s.createPlant(h2, ALICE, fern);
    const { plants } = await s.applyEvents(h2, ALICE, [ev({ id: "evt-0000001", plantId: p.id, date: TODAY, type: "water", feedback: "ok" })]);
    expect(plants[0]).toMatchObject({ interval: 7, intervalSaison: 7, nextCheck: "2026-12-14" });
  });
});

describe("erasure", () => {
  it("removes the user, their household and all its rows", async () => {
    const s = await memoryStore();
    const h = await s.householdFor(ALICE);
    await s.deleteUser(ALICE);
    expect(await s.householdOf(ALICE)).toBeNull();
    expect(await s.exportData(h)).toEqual({ plants: [], events: [], photos: [], stock: [], readings: [], episodes: [] });
    expect(await s.householdOf(BOB)).toBeNull();
  });
});

describe("the D1 adapter", () => {
  it("runs the same store, its batch all or nothing", async () => {
    const raw = memoryDb();
    const s = new Store(d1Db(fakeD1(raw)), () => NOW, counter());
    await s.ensureUser(ALICE, "Alice");
    const h = await s.householdFor(ALICE);
    expect(await s.listPlants(h)).toHaveLength(5);
    const db = d1Db(fakeD1(raw));
    await expect(db.batch([
      { sql: "UPDATE households SET name = 'X' WHERE id = ?", params: [h.id] },
      { sql: "INSERT INTO nowhere VALUES (1)" },
    ])).rejects.toThrow();
    expect((await s.householdOf(ALICE))!.name).toBe("Maison de Alice");
  });

  it("and the SQLite batch rolls back alike", async () => {
    const raw = memoryDb();
    const db = sqliteDb(raw);
    await db.run("INSERT INTO users (id, display_name, created_at) VALUES ('u1', 'A', 'now')");
    await expect(db.batch([
      { sql: "UPDATE users SET display_name = 'B' WHERE id = 'u1'" },
      { sql: "INSERT INTO users (id, display_name, created_at) VALUES ('u1', 'dup', 'now')" },
    ])).rejects.toThrow();
    expect(await db.first("SELECT display_name FROM users WHERE id = 'u1'")).toEqual({ display_name: "A" });
  });
});
