import { describe, expect, it } from "vitest";
import type { PlantView } from "../src/store/store.ts";
import { ALICE, BOB, FERN, localApp, testApp, TODAY } from "./helpers.ts";

describe("the user API", () => {
  it("answers its health without a user, and 401 to everything else when signed out", async () => {
    const { call } = await testApp();
    expect(await (await call("GET", "/api/health", null)).json()).toEqual({ ok: true });
    expect((await call("GET", "/api/plants", null)).status).toBe(401);
    expect((await call("POST", "/api/events", null, { events: [] })).status).toBe(401);
  });

  it("creates, reads, changes and deletes a plant", async () => {
    const { json } = await testApp();
    const made = await json<PlantView>("POST", "/api/plants", ALICE, FERN);
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ nom: "Fougère", interval: 7, nextCheck: TODAY, ml: 330, due: true, eau: { source: "estimé" } });
    const id = made.body.id;
    expect((await json<PlantView[]>("GET", "/api/plants")).body.map((p) => p.id)).toEqual([id]);
    expect((await json<PlantView>("PATCH", `/api/plants/${id}`, ALICE, { piece: "Chambre", interval: 10 })).body).toMatchObject({ piece: "Chambre", interval: 10 });
    expect((await json("DELETE", `/api/plants/${id}`)).status).toBe(204);
    expect((await json("GET", `/api/plants/${id}`)).status).toBe(404);
  });

  it("refuses a bad input with the field at fault", async () => {
    const { json } = await testApp();
    expect(await json("POST", "/api/plants", ALICE, { ...FERN, pot: { d: 3, mat: "plastique", drain: true } }))
      .toEqual({ status: 400, body: { error: "pot.d must be 5 to 80 cm", field: "pot.d" } });
    expect((await json("POST", "/api/plants", ALICE, { ...FERN, lumiere: "soleil" })).body).toMatchObject({ field: "lumiere" });
    expect((await json("POST", "/api/plants", ALICE, "not json")).body).toMatchObject({ field: "body" });
    const id = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    expect((await json("PATCH", `/api/plants/${id}`, ALICE, { interval: 90 })).body).toMatchObject({ field: "interval" });
    expect((await json("PATCH", `/api/plants/${id}`, ALICE, {})).body).toMatchObject({ field: "body" });
    expect((await json("PATCH", "/api/settings", ALICE, { timeZone: "Mars/Olympus" })).body).toMatchObject({ field: "timeZone" });
    expect((await json("PATCH", "/api/settings", ALICE, { reminderTime: "25:00" })).body).toMatchObject({ field: "reminderTime" });
  });

  it("names the plant after its species, or « Sans nom », when no nickname is given", async () => {
    const { json } = await testApp();
    expect((await json<PlantView>("POST", "/api/plants", ALICE, { ...FERN, nom: "" })).body.nom).toBe("Fougère de Boston");
    expect((await json<PlantView>("POST", "/api/plants", ALICE, { ...FERN, nom: undefined, espece: undefined })).body.nom).toBe("Sans nom");
  });

  it("applies the round's queue once and answers the plants changed", async () => {
    const { json } = await testApp();
    const id = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    const queue = { events: [{ id: "evt-0000001", plantId: id, date: TODAY, type: "water", feedback: "ok" }] };
    const first = await json<{ results: unknown[]; plants: PlantView[] }>("POST", "/api/events", ALICE, queue);
    expect(first.body.results).toEqual([{ id: "evt-0000001", status: "applied" }]);
    // December is winter in Paris: the 7 days learned are stretched to 9 (SPEC §3.6)
    expect(first.body.plants[0]).toMatchObject({ id, lastWater: TODAY, interval: 7, intervalSaison: 9, nextCheck: "2026-12-16", due: false });
    expect((await json<{ results: unknown[] }>("POST", "/api/events", ALICE, queue)).body.results).toEqual([{ id: "evt-0000001", status: "duplicate" }]);
    const history = await json<{ type: string }[]>("GET", `/api/plants/${id}/events`);
    expect(history.body.map((e) => e.type)).toEqual(["water", "note"]);
    expect((await json("POST", "/api/events", ALICE, { events: "x" })).body).toMatchObject({ field: "events" });
  });

  it("keeps each household to itself: another user's plant answers 404", async () => {
    const { json } = await testApp();
    const id = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    expect((await json("GET", `/api/plants/${id}`, BOB)).status).toBe(404);
    expect((await json("PATCH", `/api/plants/${id}`, BOB, { nom: "x" })).status).toBe(404);
    expect((await json("DELETE", `/api/plants/${id}`, BOB)).status).toBe(404);
    expect((await json("GET", `/api/plants/${id}/events`, BOB)).status).toBe(404);
    expect((await json<PlantView[]>("GET", "/api/plants", BOB)).body).toEqual([]);
  });

  it("gives a new household the examples, and clears them", async () => {
    const { json } = await testApp({ samples: true });
    expect((await json<PlantView[]>("GET", "/api/plants")).body).toHaveLength(5);
    expect((await json("POST", "/api/samples/clear")).body).toEqual({ removed: 5 });
    expect((await json<PlantView[]>("GET", "/api/plants")).body).toEqual([]);
  });

  it("reads and changes the settings", async () => {
    const { json } = await testApp();
    expect((await json("GET", "/api/settings")).body).toEqual({
      householdName: "Maison de Alice", timeZone: "Europe/Paris", reminderTime: "08:00", seasons: "auto", saison: { hemisphere: "nord", season: "hiver", factor: 1.25 }, role: "owner", members: 1,
    });
    expect((await json("PATCH", "/api/settings", ALICE, { seasons: "sud" })).body).toMatchObject({ seasons: "sud", saison: { hemisphere: "sud", season: "été", factor: 0.85 } });
    expect((await json("PATCH", "/api/settings", ALICE, { seasons: "winter" })).body).toMatchObject({ field: "seasons" });
    expect((await json("PATCH", "/api/settings", ALICE, { reminderTime: "18:45" })).body).toMatchObject({ reminderTime: "18:45" });
  });

  it("exports the household's data as plantes-export/1", async () => {
    const { call, json } = await testApp();
    await json("POST", "/api/plants", ALICE, FERN);
    const res = await call("GET", "/api/account/export");
    expect(res.headers.get("content-disposition")).toContain("plantes-export.json");
    const body = (await res.json()) as { format: string; user: unknown; plants: unknown[]; events: unknown[]; settings: unknown };
    expect(body).toMatchObject({ format: "plantes-export/1", user: { id: ALICE, displayName: "Alice" }, settings: { timeZone: "Europe/Paris" } });
    expect(body.plants).toHaveLength(1);
    expect(body.events).toHaveLength(1);
  });
});

describe("the local mode", () => {
  it("serves one local user with no sign-in, and 404 for an unknown API route", async () => {
    const app = localApp();
    expect(await (await app.request("/auth/me")).json()).toMatchObject({ mode: "local", user: { id: "local" } });
    expect((await app.request("/api/plants")).status).toBe(200);
    expect((await app.request("/api/nothing")).status).toBe(404);
  });
});
