import { describe, expect, it } from "vitest";
import { runReminders } from "../src/push/reminders.ts";
import { newVapidKeys, vapidFrom } from "../src/push/webpush.ts";
import { fakePush, subscription } from "./push-helpers.ts";
import type { Episode } from "../src/store/health.ts";
import type { CareEvent, PlantView } from "../src/store/store.ts";
import { ALICE, BOB, FERN, testApp, TODAY } from "./helpers.ts";

// SPEC §5.12: each plant's health record through the API: an episode opened from the catalogue or by name, followed,
// re-checked and healed, with lines in the plant's history; the household's episodes in progress; the daily reminder.

type Opened = { episode: Episode; plant: PlantView };

async function withPlant() {
  const t = await testApp();
  const plant = (await t.json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
  return { ...t, plant };
}

describe("GET /api/maux", () => {
  it("answers the catalogue, its symptoms and kinds", async () => {
    const { json } = await testApp();
    const r = await json<{ maux: { id: string }[]; symptomes: Record<string, string>; genres: Record<string, string> }>("GET", "/api/maux");
    expect(r.status).toBe(200);
    expect(r.body.maux.map((m) => m.id)).toContain("thrips");
    expect(r.body.symptomes.coton).toMatch(/cotonneux/);
    expect(r.body.genres.culture).toBe("Erreur de culture");
  });
});

describe("a plant's episodes", () => {
  it("opens one from the catalogue: its name, today, its first re-check, a note in the history and the plant's health", async () => {
    const { json, plant } = await withPlant();
    const r = await json<Opened>("POST", `/api/plants/${plant.id}/episodes`, ALICE, { mal: "araignees-rouges", note: "Toiles sous trois feuilles" });
    expect(r.status).toBe(201);
    expect(r.body.episode).toMatchObject({
      plantId: plant.id, mal: "araignees-rouges", nom: "Araignées rouges (tétranyques)", statut: "en cours", debut: TODAY, fin: null, revoir: "2026-12-12", source: "manuel",
    });
    expect(r.body.episode.notes).toMatchObject([{ date: TODAY, texte: "Toiles sous trois feuilles", userName: "Alice" }]);
    expect(r.body.plant.sante).toEqual({ enCours: 1, aRevoir: 0, revoir: "2026-12-12", maux: ["Araignées rouges (tétranyques)"] });
    const history = (await json<CareEvent[]>("GET", `/api/plants/${plant.id}/events`)).body;
    expect(history[0]).toMatchObject({ type: "note", texte: "Soin ouvert : Araignées rouges (tétranyques). Toiles sous trois feuilles" });
  });

  it("opens one by name, started earlier, with its own re-check or none", async () => {
    const { json, plant } = await withPlant();
    const r = await json<Opened>("POST", `/api/plants/${plant.id}/episodes`, ALICE, { nom: "Feuille mordue", debut: "2026-12-01", revoir: null });
    expect(r.body.episode).toMatchObject({ mal: null, nom: "Feuille mordue", debut: "2026-12-01", revoir: null });
    expect(r.body.plant.sante).toMatchObject({ enCours: 1, revoir: null });
    const own = await json<Opened>("POST", `/api/plants/${plant.id}/episodes`, ALICE, { mal: "oidium", nom: "Blanc sur la feuille du haut", revoir: "2026-12-09" });
    expect(own.body.episode).toMatchObject({ mal: "oidium", nom: "Blanc sur la feuille du haut", revoir: "2026-12-09" });
  });

  it("refuses a bad episode with its field, another household's plant with 404", async () => {
    const { json, plant } = await withPlant();
    const bad = async (body: unknown) => (await json<{ field: string }>("POST", `/api/plants/${plant.id}/episodes`, ALICE, body)).body.field;
    expect(await bad({})).toBe("nom");
    expect(await bad({ mal: "grippe" })).toBe("mal");
    expect(await bad({ nom: "x", debut: "2026-12-08" })).toBe("debut");
    expect(await bad({ nom: "x", debut: "2025-01-01" })).toBe("debut");
    expect(await bad({ nom: "x", revoir: "2026-12-06" })).toBe("revoir");
    expect(await bad({ nom: "x", revoir: "2027-03-01" })).toBe("revoir");
    expect(await bad({ nom: "x", source: "radio" })).toBe("source");
    expect(await bad({ nom: "x".repeat(81) })).toBe("nom");
    expect((await json("POST", `/api/plants/${plant.id}/episodes`, BOB, { nom: "x" })).status).toBe(404);
    expect((await json("GET", `/api/plants/${plant.id}/episodes`, BOB)).status).toBe(404);
  });

  it("is followed: a note, the next re-check, then healed with its length, and taken up again", async () => {
    const { json, plant, clock } = await withPlant();
    const { episode } = (await json<Opened>("POST", `/api/plants/${plant.id}/episodes`, ALICE, { mal: "cochenilles-farineuses" })).body;
    clock.now = new Date("2026-12-14T10:00:00Z");
    expect((await json<PlantView>("GET", `/api/plants/${plant.id}`)).body.sante).toMatchObject({ enCours: 1, aRevoir: 1 });
    const followed = await json<Opened>("PATCH", `/api/episodes/${episode.id}`, ALICE, { note: "Alcool et savon noir", revoir: "2026-12-21" });
    expect(followed.status).toBe(200);
    expect(followed.body.episode).toMatchObject({ revoir: "2026-12-21", notes: [{ date: "2026-12-14", texte: "Alcool et savon noir" }] });
    expect(followed.body.plant.sante).toMatchObject({ aRevoir: 0, revoir: "2026-12-21" });
    clock.now = new Date("2026-12-21T10:00:00Z");
    const healed = await json<Opened>("PATCH", `/api/episodes/${episode.id}`, ALICE, { statut: "guérie" });
    expect(healed.body.episode).toMatchObject({ statut: "guérie", fin: "2026-12-21", revoir: null });
    expect(healed.body.plant.sante).toEqual({ enCours: 0, aRevoir: 0, revoir: null, maux: [] });
    const reopened = await json<Opened>("PATCH", `/api/episodes/${episode.id}`, ALICE, { statut: "en cours", revoir: "2026-12-28" });
    expect(reopened.body.episode).toMatchObject({ statut: "en cours", fin: null, revoir: "2026-12-28" });
    const texts = (await json<CareEvent[]>("GET", `/api/plants/${plant.id}/events`)).body.map((e) => e.texte);
    expect(texts.slice(0, 4)).toEqual(["Soin repris : Cochenilles farineuses", "Guérie : Cochenilles farineuses (14 jours)", "Soin (Cochenilles farineuses) : Alcool et savon noir", "Soin ouvert : Cochenilles farineuses"]);
    expect((await json<{ field: string }>("PATCH", `/api/episodes/${episode.id}`, ALICE, {})).body.field).toBe("body");
    expect((await json<{ field: string }>("PATCH", `/api/episodes/${episode.id}`, ALICE, { statut: "morte" })).body.field).toBe("statut");
    expect((await json("PATCH", `/api/episodes/${episode.id}`, BOB, { note: "x" })).status).toBe(404);
  });

  it("lists the record in progress first, the household's episodes in progress, and deletes one", async () => {
    const { json, plant, store } = await withPlant();
    const old = (await json<Opened>("POST", `/api/plants/${plant.id}/episodes`, ALICE, { mal: "choc", debut: "2026-11-01" })).body.episode;
    await json("PATCH", `/api/episodes/${old.id}`, ALICE, { statut: "guérie" });
    const now = (await json<Opened>("POST", `/api/plants/${plant.id}/episodes`, ALICE, { mal: "thrips", debut: "2026-11-20" })).body.episode;
    expect((await json<{ episodes: Episode[] }>("GET", `/api/plants/${plant.id}/episodes`)).body.episodes.map((e) => e.id)).toEqual([now.id, old.id]);
    const open = (await json<{ episodes: (Episode & { plante: string })[] }>("GET", "/api/episodes")).body.episodes;
    expect(open).toMatchObject([{ id: now.id, plante: "Fougère" }]);
    expect((await json<{ episodes: Episode[] }>("GET", "/api/episodes", BOB)).body.episodes).toEqual([]);
    expect((await json("DELETE", `/api/episodes/${now.id}`, BOB)).status).toBe(404);
    expect((await json("DELETE", `/api/episodes/${now.id}`)).status).toBe(204);
    expect((await json("DELETE", `/api/episodes/${now.id}`)).status).toBe(404);
    // in the export, and gone with their plant
    const exported = (await json<{ episodes: Episode[] }>("GET", "/api/account/export")).body;
    expect(exported.episodes.map((e) => e.id)).toEqual([old.id]);
    expect((await json("DELETE", `/api/plants/${plant.id}`)).status).toBe(204);
    expect(await store.health.all((await store.householdFor(ALICE)).id)).toEqual([]);
  });

  it("keeps the photo it was seen on, the household's own only, and a diagnosis's source", async () => {
    const { json, plant } = await withPlant();
    const r = await json<Opened>("POST", `/api/plants/${plant.id}/episodes`, ALICE, { mal: "thrips", source: "diagnostic", photoId: "not-a-photo" });
    expect(r.body.episode).toMatchObject({ source: "diagnostic", photoId: null });
  });
});

describe("the daily reminder with the health record", () => {
  it("says the re-checks that have come, even with no plant to check", async () => {
    const keys = newVapidKeys();
    const vapid = vapidFrom(keys.publicKey, keys.privateKey, "https://plantes.example");
    const t = await testApp({ push: { publicKey: vapid.publicKey } });
    const plant = (await t.json<PlantView>("POST", "/api/plants", ALICE, { ...FERN, arrosageJours: 20 })).body;
    await t.json("POST", "/api/events", ALICE, { events: [{ id: "evt-health-0001", plantId: plant.id, date: TODAY, type: "water", feedback: "ok" }] });
    await t.json("POST", `/api/plants/${plant.id}/episodes`, ALICE, { mal: "araignees-rouges" });
    await t.json("POST", "/api/push", ALICE, subscription("https://fcm.googleapis.com/fcm/send/device-one"));
    const h = await t.store.householdFor(ALICE);
    expect(await t.store.health.dueCount(h.id, TODAY)).toBe(0);
    expect(await t.store.health.dueCount(h.id, "2026-12-12")).toBe(1);
    const push = fakePush();
    // 08:10 in Paris on the re-check's day; the plant's next check is later
    await runReminders({ store: t.store, vapid, fetch: push.fetch, now: () => new Date("2026-12-12T07:10:00Z") });
    expect(push.calls.map((c) => c.message.body)).toEqual(["1 soin à revoir"]);
  });
});
