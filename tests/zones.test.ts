// Plantes reads Maison's zones (SPEC §5.9): the contract's shape, the room-to-zone match, the read with Plantes' token
// over HTTP against a stand-in of Maison's zones API, the plants linked in the store and on the card.
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/api/app.ts";
import { roundData } from "../src/bus/link.ts";
import { connectMaisonZones, DEFAULT_MAISON_URL, maisonFrom, matchZone, offZones, roomKey, startZonesSync, zoneOf, type Zone, type ZonesLink } from "../src/maison/zones.ts";
import { zoneView } from "../web/logic.js";
import { ALICE, FERN, memoryStore, NOW, testApp, TODAY } from "./helpers.ts";

/** A zone as Maison's GET /api/zones answers it (its ZoneSummary). */
const zone = (zoneId: string, nom: string, piece: string, extra: Partial<Zone> = {}): Zone => ({
  zoneId, nom, piece, lumiere: "forte", heuresSoleil: 6.5, source: "estimation", mesures: {}, maj: TODAY, ...extra,
});
const SALON = zone("z-salon", "Salon", "Salon", {
  temp: 21.5, humidite: 45,
  mesures: { temp: { valeur: 21.5, source: "manuel", date: "2026-12-05" }, humidite: { valeur: 45, source: "manuel", date: "2026-12-05" } },
});
const CH_FEN = zone("z-ch-fen", "Fenêtre", "Chambre", { lumiere: "moyenne", heuresSoleil: 3 });
const CH_FOND = zone("z-ch-fond", "Fond", "Chambre", { lumiere: "faible", heuresSoleil: 0.5 });
const ZONES = [SALON, CH_FEN, CH_FOND];

/** An invented read token, for the stand-in only. */
const TOKEN = "tok-test-0000-plantes"; // gitleaks:allow

let cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup = [];
});

/** A stand-in of Maison's zones API on 127.0.0.1: the zones for the bearer token, 401 for any other. */
async function fakeMaison(zones: unknown = ZONES) {
  const seen: (string | undefined)[] = [];
  const server: Server = createServer((req, res) => {
    seen.push(req.headers.authorization);
    if (req.url !== "/api/zones") return void res.writeHead(404).end();
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return void res.writeHead(401, { "content-type": "application/json" }).end('{"error":"unknown read token"}');
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(zones));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  cleanup.push(() => new Promise<void>((ok) => server.close(() => ok())));
  return { url, seen };
}

describe("Maison's zones, read", () => {
  it("is off without MAISON_ZONES_URL and MAISON_ZONES_TOKEN; the default address with a token alone", () => {
    expect(maisonFrom({})).toBeNull();
    expect(maisonFrom({ MAISON_ZONES_TOKEN: TOKEN })).toEqual({ url: DEFAULT_MAISON_URL, token: TOKEN });
    expect(maisonFrom({ MAISON_ZONES_URL: "http://127.0.0.1:8810/" })).toEqual({ url: "http://127.0.0.1:8810", token: null });
    expect(() => maisonFrom({ MAISON_ZONES_URL: "127.0.0.1:8810" })).toThrow(/MAISON_ZONES_URL/);
    expect(connectMaisonZones({ env: {} }).status()).toEqual({ enabled: false, ok: false, why: "MAISON_ZONES_URL and MAISON_ZONES_TOKEN are not set", at: null });
  });

  it("reads the zones with Plantes' token over HTTP, keeps the last ones when Maison refuses or is away", async () => {
    const m = await fakeMaison();
    const lines: string[] = [];
    const link = connectMaisonZones({ env: { MAISON_ZONES_URL: m.url, MAISON_ZONES_TOKEN: TOKEN }, now: () => NOW, log: (l) => lines.push(l) });
    expect(link.status()).toMatchObject({ enabled: true, ok: false, at: null });
    expect(await link.refresh()).toBe(true);
    expect(m.seen).toEqual([`Bearer ${TOKEN}`]);
    expect(link.zones()).toEqual(ZONES);
    expect(link.status()).toEqual({ enabled: true, ok: true, why: "", at: NOW.toISOString() });

    const wrong = connectMaisonZones({ env: { MAISON_ZONES_URL: m.url, MAISON_ZONES_TOKEN: "not-the-token" } });
    expect(await wrong.refresh()).toBe(false);
    expect(wrong.status()).toMatchObject({ ok: false, why: "Maison refused the read token (401)" });

    // Maison away: the last zones kept, the cause said once
    const away = connectMaisonZones({ env: { MAISON_ZONES_URL: "http://127.0.0.1:9", MAISON_ZONES_TOKEN: TOKEN }, log: (l) => lines.push(l) });
    expect(await away.refresh()).toBe(false);
    expect(await away.refresh()).toBe(false);
    expect(away.status()).toMatchObject({ enabled: true, ok: false, why: "Maison does not answer" });
    expect(lines.filter((l) => l.includes("Maison does not answer"))).toHaveLength(1);
  });

  it("sets aside an entry that is not a zone, and refuses an answer that is not a list", async () => {
    const m = await fakeMaison([SALON, { zoneId: "x" }, { ...CH_FEN, lumiere: "éblouissante" }]);
    const lines: string[] = [];
    const link = connectMaisonZones({ env: { MAISON_ZONES_URL: m.url, MAISON_ZONES_TOKEN: TOKEN }, log: (l) => lines.push(l) });
    expect(await link.refresh()).toBe(true);
    expect(link.zones().map((z) => z.zoneId)).toEqual(["z-salon"]);
    expect(lines).toEqual(["plantes maison: 2 zone(s) set aside (not the contract's shape)"]);
    const notList = await fakeMaison({ zones: [] });
    const l2 = connectMaisonZones({ env: { MAISON_ZONES_URL: notList.url, MAISON_ZONES_TOKEN: TOKEN } });
    expect(await l2.refresh()).toBe(false);
    expect(l2.status().why).toBe("Maison's answer is not a list of zones");
  });

  it("keeps the contract's fields of a zone, and its readings when well formed", () => {
    expect(zoneOf(SALON)).toEqual(SALON);
    expect(zoneOf({ ...CH_FEN, mesures: { temp: { valeur: "chaud" } }, extra: 1 })).toEqual({ ...CH_FEN, mesures: {} });
    for (const bad of [null, [], { ...SALON, maj: "05/12" }, { ...SALON, heuresSoleil: "6" }, { ...SALON, zoneId: "a b" }]) expect(zoneOf(bad)).toBeNull();
  });
});

describe("a plant's zone from its room", () => {
  it("is the zone of that name, else the room's only zone; none when the room has several", () => {
    expect(roomKey("  Salle  à MANGER ")).toBe("salle a manger");
    expect(matchZone("salon", ZONES)).toBe(SALON);
    expect(matchZone("Chambre", ZONES)).toBeNull();
    expect(matchZone("fenetre", ZONES)).toBe(CH_FEN);
    expect(matchZone("Bureau", ZONES)).toBeNull();
    expect(matchZone("", ZONES)).toBeNull();
  });

  it("links the home's plants: the room's zone and its light, a chosen zone kept, a new room found again", async () => {
    const { json, store } = await testApp();
    const fern = (await json<{ id: string }>("POST", "/api/plants", ALICE, FERN)).body; // Salon, moyenne
    const lyre = (await json<{ id: string }>("POST", "/api/plants", ALICE, { ...FERN, nom: "Lyre", piece: "Chambre" })).body;
    const home = (await store.homeHousehold())!;
    expect(await store.linkZones(home, ZONES)).toBe(1);
    const p1 = (await json<{ zoneId: string; lumiere: string }>("GET", `/api/plants/${fern.id}`)).body;
    expect(p1).toMatchObject({ zoneId: "z-salon", lumiere: "forte" });
    expect((await json<{ zoneId: string | null }>("GET", `/api/plants/${lyre.id}`)).body.zoneId).toBeNull();
    expect(await store.linkZones(home, ZONES)).toBe(0);

    // the card chooses the Chambre's far end; Maison's light follows at the next link
    expect((await json("PATCH", `/api/plants/${lyre.id}`, ALICE, { zoneId: "z-ch-fond" })).status).toBe(200);
    expect(await store.linkZones(home, ZONES)).toBe(1);
    expect((await json("GET", `/api/plants/${lyre.id}`)).body).toMatchObject({ zoneId: "z-ch-fond", lumiere: "faible" });
    // a zone Maison no longer lists leaves the plant as it is
    expect(await store.linkZones(home, [SALON])).toBe(0);
    expect((await json("GET", `/api/plants/${lyre.id}`)).body).toMatchObject({ zoneId: "z-ch-fond" });

    // another room: the zone is found again from it
    await json("PATCH", `/api/plants/${fern.id}`, ALICE, { piece: "Bureau" });
    expect((await json("GET", `/api/plants/${fern.id}`)).body).toMatchObject({ zoneId: null, piece: "Bureau" });
    // null: back to the room's
    await json("PATCH", `/api/plants/${fern.id}`, ALICE, { piece: "Salon", zoneId: null });
    expect(await store.linkZones(home, ZONES)).toBe(1);
    expect((await json("GET", `/api/plants/${fern.id}`)).body).toMatchObject({ zoneId: "z-salon" });

    const bad = await json<{ field: string }>("PATCH", `/api/plants/${fern.id}`, ALICE, { zoneId: "a zone" });
    expect(bad).toMatchObject({ status: 400, body: { field: "zoneId" } });
    // the round on the bus carries the zone
    expect(roundData(await store.round(home)).plantes).toEqual([
      { plantId: fern.id, nom: "Fougère", zoneId: "z-salon" },
      { plantId: lyre.id, nom: "Lyre", zoneId: "z-ch-fond" },
    ]);
  });

  it("links after each read and each write, and says when plants changed", async () => {
    const store = await memoryStore();
    const h = await store.householdFor(ALICE, { samples: false });
    await store.createPlant(h, ALICE, { nom: "Fougère", espece: "", latin: "", piece: "Salon", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true }, arrosageJours: 7, toxique: null, conseil: "" });
    let zones: Zone[] = [];
    let reads = 0;
    const link: ZonesLink = {
      status: () => ({ enabled: true, ok: reads > 0, why: "", at: null }),
      zones: () => zones,
      refresh: async () => ((reads += 1), true),
    };
    let linked = 0;
    const sync = startZonesSync({ store, link, everyMs: 3_600_000, onLinked: () => (linked += 1) });
    cleanup.push(() => sync.stop());
    await sync.poke();
    expect(reads).toBe(1);
    expect(linked).toBe(0);
    zones = ZONES;
    await sync.poke(); // a write: no new read, the zones known now
    expect(reads).toBe(1);
    expect(linked).toBe(1);
    await sync.read();
    expect(reads).toBe(2);
    expect(linked).toBe(1);
  });
});

describe("the zones on the API and the card", () => {
  it("answers the link's state and zones, or that it is off", async () => {
    const off = await testApp();
    expect((await off.json("GET", "/api/maison/zones")).body).toEqual({ enabled: false, ok: false, why: "MAISON_ZONES_URL and MAISON_ZONES_TOKEN are not set", at: null, zones: [] });
    const store = await memoryStore();
    const link: ZonesLink = { ...offZones(), status: () => ({ enabled: true, ok: true, why: "", at: NOW.toISOString() }), zones: () => ZONES };
    const app = createApp({ store, auth: async () => ALICE, samples: false, maison: link });
    expect(await (await app.request("/api/maison/zones")).json()).toEqual({ enabled: true, ok: true, why: "", at: NOW.toISOString(), zones: ZONES });
  });

  it("shows the plant's zone, its light, temperature and humidity, or offers the choice", () => {
    const m = { enabled: true, zones: ZONES };
    expect(zoneView({ zoneId: null }, null)).toBeNull();
    expect(zoneView({ zoneId: null }, { enabled: true, zones: [] })).toBeNull();
    const linked = zoneView({ zoneId: "z-salon" }, m)!;
    expect(linked.linked).toBe(true);
    expect(linked.line).toBe("Lumière forte d’après Maison (6,5 h de soleil par jour ce mois), 21,5 °C, 45 % d’humidité (relevé du sam. 5 déc.).");
    expect(linked.options.map((o) => [o.value, o.label, o.selected])).toEqual([
      ["", "D’après la pièce", false],
      ["z-salon", "Salon", true],
      ["z-ch-fen", "Chambre · Fenêtre", false],
      ["z-ch-fond", "Chambre · Fond", false],
    ]);
    expect(zoneView({ zoneId: "z-ch-fond" }, m)!.line).toBe("Lumière faible d’après Maison (0,5 h de soleil par jour ce mois).");
    expect(zoneView({ zoneId: null }, m)).toMatchObject({ linked: false, line: "Aucune zone de Maison ne correspond à cette pièce : choisis-en une." });
    expect(zoneView({ zoneId: "z-gone" }, m)).toMatchObject({ linked: false, line: "Cette zone n’existe plus dans Maison." });
  });
});
