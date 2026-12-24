// Plantes on the hub's bus against an in-memory MQTT broker (aedes) that, like the hub's Mosquitto, admits only the
// apps' identities with their password and lets each publish under its own grants (hub-apps docs/bus.md).
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:net";
import { Aedes } from "aedes";
import mqtt, { type MqttClient } from "mqtt";
import { afterEach, describe, expect, it } from "vitest";
import { connectPlantesBus, offBus, passwordVar, roundData, startRoundPublisher, TOURNEE_TOPIC, type BusLink, type RoundPublisher } from "../src/bus/link.ts";
import { buildServer } from "../src/node/server.ts";
import { isFinished, pauseFor, roundMinutes, startFocusLink } from "../src/bus/focus.ts";
import { memoryBlobs } from "../src/store/blobs.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { Store } from "../src/store/store.ts";
import { counter, FERN, localApp, memoryDb, NOW, TODAY } from "./helpers.ts";

/** A fresh value per run, for the in-memory broker only. */
const PASSWORD = randomBytes(12).toString("hex"); // gitleaks:allow
/** The identities' publish grants, as the hub generates them from the manifests (Plantes has no extra grant). */
const GRANTS: Record<string, string[]> = { maison: ["hub/maison/#", "maison/#"], plantes: ["hub/plantes/#"], focus: ["hub/focus/#"] };

const match = (filter: string, topic: string) => {
  const f = filter.split("/"), t = topic.split("/");
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true;
    if (f[i] !== "+" && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
};

async function startBroker() {
  const refused: string[] = [];
  const broker = await Aedes.createBroker({
    authenticate: (client, username, password, done) => {
      const ok = Boolean(username && GRANTS[username]) && String(password ?? "") === PASSWORD;
      if (ok) (client as unknown as { user: string }).user = username!;
      done(null, ok);
    },
    authorizePublish: (client, packet, done) => {
      const user = (client as unknown as { user?: string } | null)?.user ?? "";
      if ((GRANTS[user] ?? []).some((g) => match(g, packet.topic))) return done(null);
      refused.push(`${user} ${packet.topic}`);
      return done(new Error("acl"));
    },
  });
  const server: Server = createServer(broker.handle as never);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const url = `mqtt://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { url, refused, close: () => new Promise<void>((ok) => broker.close(() => server.close(() => ok()))) };
}

const until = async (fn: () => boolean | Promise<boolean>, ms = 3000) => {
  const t0 = Date.now();
  while (!(await fn())) {
    if (Date.now() - t0 > ms) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
};

interface Heard {
  topic: string;
  retained: boolean;
  msg: { type: string; source: string; ts: string; version: number; data: Record<string, unknown> };
}

/** Maison's side: a plain MQTT client as the identity « maison », keeping what Plantes says. */
async function maison(url: string, heard: Heard[]): Promise<MqttClient> {
  const c = mqtt.connect(url, { username: "maison", password: PASSWORD, clientId: `maison-${randomBytes(4).toString("hex")}` });
  await new Promise<void>((ok, ko) => { c.once("connect", () => ok()); c.once("error", ko); });
  c.on("message", (topic, payload, packet) => {
    if (payload.length) heard.push({ topic, retained: packet.retain, msg: JSON.parse(payload.toString()) });
  });
  await c.subscribeAsync("hub/plantes/#", { qos: 1 });
  return c;
}

const env = (url: string, password = PASSWORD) => ({ HUB_BUS_URL: url, HUB_BUS_PASSWORD: password });

let cleanup: (() => Promise<unknown> | unknown)[] = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup = [];
});
async function link(url: string, password = PASSWORD): Promise<BusLink> {
  const l = await connectPlantesBus({ env: env(url, password) });
  cleanup.push(() => l.close());
  return l;
}

/** Plantes' server as main() builds it, the local user, a store on a clock, its round published on `bus`. */
async function plantesServer(bus: BusLink, clock = { now: NOW }) {
  const db = sqliteDb(memoryDb());
  const store = new Store(db, () => clock.now, counter(), memoryBlobs());
  let rounds: RoundPublisher | null = null;
  const server = buildServer({ db, auth: { mode: "local", userId: "local" }, port: 8800, samples: false, store, bus, onWrite: () => void rounds?.poke() });
  const call = (method: string, path: string, body?: unknown) =>
    server.request(path, {
      method,
      headers: { host: "127.0.0.1:8800", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  // the local user's household is made on the first call, as on the PC
  const plant = (await (await call("POST", "/api/plants", FERN)).json()) as { id: string; nom: string };
  rounds = startRoundPublisher({ store, bus, everyMs: 3_600_000 });
  cleanup.push(() => rounds?.stop());
  return { call, store, clock, plant, rounds };
}

const rounds = (heard: Heard[]) => heard.filter((h) => h.topic === TOURNEE_TOPIC).map((h) => h.msg.data);

describe("Plantes without the bus", () => {
  it("is off without HUB_BUS_URL, and says why; every call does nothing", async () => {
    const l = await connectPlantesBus({ env: {} });
    expect(l.status()).toEqual({ enabled: false, connected: false, why: "HUB_BUS_URL is not set", tournee: null });
    expect(await l.publishRound({ date: TODAY, aVerifier: 0, plantes: [] })).toBe(false);
    expect(await l.watered({ plantId: "p", nom: "x" })).toBe(false);
    const app = localApp();
    expect(await (await app.request("/api/bus")).json()).toEqual({ enabled: false, connected: false, why: "HUB_BUS_URL is not set", tournee: null });
  });

  it("reads its own HUB_BUS_PASSWORD_PLANTES before HUB_BUS_PASSWORD, which is the bridge's", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const own = await connectPlantesBus({ env: { HUB_BUS_URL: b.url, HUB_BUS_PASSWORD_PLANTES: PASSWORD, HUB_BUS_PASSWORD: "the-bridge-one" } }); // gitleaks:allow (a made-up value)
    cleanup.push(() => own.close());
    await until(() => own.status().connected);
    const shared = await connectPlantesBus({ env: env(b.url) });
    cleanup.push(() => shared.close());
    await until(() => shared.status().connected);
    expect(passwordVar("plantes")).toBe("HUB_BUS_PASSWORD_PLANTES");
    expect(passwordVar("deep-work")).toBe("HUB_BUS_PASSWORD_DEEP_WORK");
  });

  it("keeps working when the broker refuses it (no password yet): the round is computed, the API answers", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const l = await link(b.url, "not-the-password");
    const s = await plantesServer(l);
    await s.rounds.poke();
    await new Promise((r) => setTimeout(r, 200));
    expect(l.status()).toMatchObject({ enabled: true, connected: false, tournee: { date: TODAY, aVerifier: 1 } });
    expect((await s.call("GET", "/api/plants")).status).toBe(200);
  });
});

describe("Plantes on the bus", () => {
  it("publishes the retained round at start, on each change and on a new day, as its own identity", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const heard: Heard[] = [];
    const m = await maison(b.url, heard);
    cleanup.push(() => m.endAsync());
    const l = await link(b.url);
    const s = await plantesServer(l);

    // at start: the new plant's first check is today
    await until(() => rounds(heard).length === 1);
    expect(heard[0]).toMatchObject({ topic: TOURNEE_TOPIC, msg: { type: "etat/tournee", source: "plantes", version: 1 } });
    expect(Date.parse(heard[0]!.msg.ts)).not.toBeNaN();
    expect(rounds(heard)[0]).toEqual({ date: TODAY, aVerifier: 1, plantes: [{ plantId: s.plant.id, nom: "Fougère" }] });
    expect(l.status()).toEqual({ enabled: true, connected: true, why: "", tournee: { date: TODAY, aVerifier: 1 }, pause: null });

    // a watering: hub/plantes/arrosee, then the round without the plant
    const water = { events: [{ id: "event-0001", plantId: s.plant.id, date: TODAY, type: "water", feedback: "ok" }] };
    expect((await s.call("POST", "/api/events", water)).status).toBe(200);
    await until(() => rounds(heard).length === 2);
    expect(rounds(heard)[1]).toEqual({ date: TODAY, aVerifier: 0, plantes: [] });
    await until(() => heard.some((h) => h.topic === "hub/plantes/arrosee"));
    const arrosee = heard.find((h) => h.topic === "hub/plantes/arrosee")!;
    expect(arrosee).toMatchObject({ retained: false, msg: { type: "arrosee", source: "plantes", version: 1 } });
    expect(arrosee.msg.data).toEqual({ plantId: s.plant.id, nom: "Fougère", ml: 330, feedback: "ok" });

    // the same event again (an offline queue replayed): nothing new
    await s.call("POST", "/api/events", water);
    // a plant added: due today, so it enters the round and is announced thirsty
    const lyre = (await (await s.call("POST", "/api/plants", { ...FERN, nom: "Lyre", piece: "Bureau" })).json()) as { id: string };
    await until(() => rounds(heard).length === 3);
    expect(rounds(heard)[2]).toEqual({ date: TODAY, aVerifier: 1, plantes: [{ plantId: lyre.id, nom: "Lyre" }] });
    await until(() => heard.some((h) => h.topic === "hub/plantes/soif"));
    expect(heard.filter((h) => h.topic === "hub/plantes/soif").map((h) => h.msg.data)).toEqual([{ plantId: lyre.id, nom: "Lyre", piece: "Bureau" }]);

    // a pass with nothing changed publishes nothing
    await s.rounds.poke();
    // the next local day: the same plants, a new date
    s.clock.now = new Date("2026-12-08T07:00:00Z");
    await s.rounds.poke();
    await until(() => rounds(heard).length === 4);
    expect(rounds(heard)[3]).toMatchObject({ date: "2026-12-08", aVerifier: 1 });

    // a plant removed leaves the round
    expect((await s.call("DELETE", `/api/plants/${lyre.id}`)).status).toBe(204);
    await until(() => rounds(heard).length === 5);
    expect(rounds(heard)[4]).toEqual({ date: "2026-12-08", aVerifier: 0, plantes: [] });
    await new Promise((r) => setTimeout(r, 150));
    expect(heard.filter((h) => h.topic === "hub/plantes/arrosee")).toHaveLength(1);
    expect(rounds(heard)).toHaveLength(5);
    expect(b.refused).toEqual([]);

    // Maison connecting later gets the last round, retained
    const late: Heard[] = [];
    const m2 = await maison(b.url, late);
    cleanup.push(() => m2.endAsync());
    await until(() => late.length === 1);
    expect(late[0]).toMatchObject({ topic: TOURNEE_TOPIC, retained: true, msg: { data: { date: "2026-12-08", aVerifier: 0 } } });
    expect(await (await s.call("GET", "/api/bus")).json()).toEqual({ enabled: true, connected: true, why: "", tournee: { date: "2026-12-08", aVerifier: 0 }, pause: null });
  });

  it("publishes nothing before any household, then the round once the first one is made", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const heard: Heard[] = [];
    const m = await maison(b.url, heard);
    cleanup.push(() => m.endAsync());
    const l = await link(b.url);
    const store = new Store(sqliteDb(memoryDb()), () => NOW, counter(), null);
    const p = startRoundPublisher({ store, bus: l, everyMs: 3_600_000 });
    cleanup.push(() => p.stop());
    await p.poke();
    await new Promise((r) => setTimeout(r, 150));
    expect(rounds(heard)).toEqual([]);
    await store.ensureUser("user-alice", "Alice");
    await store.householdFor("user-alice", { samples: true });
    await p.poke();
    await until(() => rounds(heard).length === 1);
    // the examples: those whose check is due today
    expect(rounds(heard)[0]).toMatchObject({ date: TODAY });
    expect((rounds(heard)[0]!.plantes as unknown[]).length).toBe(rounds(heard)[0]!.aVerifier);
  });
});

describe("the bus link's pieces", () => {
  it("writes the round as the catalogue's plantes/etat/tournee v1 data, zoneId only when linked", () => {
    expect(roundData({ date: TODAY, plants: [] })).toEqual({ date: TODAY, aVerifier: 0, plantes: [] });
    expect(roundData({ date: TODAY, plants: [{ id: "a", nom: "Gérard", zoneId: null }, { id: "b", nom: "Lyre", zoneId: "salon-fenetre" }] })).toEqual({
      date: TODAY,
      aVerifier: 2,
      plantes: [{ plantId: "a", nom: "Gérard" }, { plantId: "b", nom: "Lyre", zoneId: "salon-fenetre" }],
    });
  });

  it("sends the round again once the link comes back after a loss, not at its first connection", async () => {
    const sent: unknown[] = [];
    let connected = false;
    const fake: BusLink = { ...offBus(), status: () => ({ enabled: true, connected, why: "", tournee: null }), publishRound: async (r) => (sent.push(r), true) };
    const store = new Store(sqliteDb(memoryDb()), () => NOW, counter(), null);
    await store.ensureUser("user-alice", "Alice");
    await store.householdFor("user-alice", { samples: false });
    const p = startRoundPublisher({ store, bus: fake, everyMs: 3_600_000 });
    cleanup.push(() => p.stop());
    await p.poke(); // published while not connected yet: the client's queue delivers it
    connected = true;
    await p.poke(); // the first connection: nothing again
    connected = false;
    await p.poke();
    expect(sent).toHaveLength(1);
    connected = true;
    await p.poke(); // back after a loss: the broker may have lost its retained round
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ date: TODAY, aVerifier: 0, plantes: [] });
  });

  it("an off link answers its state with the reason given", () => {
    expect(offBus("the mqtt package is not installed").status()).toMatchObject({ enabled: false, why: "the mqtt package is not installed" });
  });
});

describe("the round as a pause between two App Focus sessions (SPEC §5.8.1)", () => {
  /** App Focus's side: its identity « focus » announcing a session's end, as its connector does. */
  const sessionEnd = async (url: string, data: Record<string, unknown>) => {
    const c = mqtt.connect(url, { username: "focus", password: PASSWORD, clientId: `focus-${randomBytes(4).toString("hex")}` });
    await new Promise<void>((ok, ko) => { c.once("connect", () => ok()); c.once("error", ko); });
    const msg = { type: "session_fin", source: "focus", ts: new Date().toISOString(), version: 1, data };
    await c.publishAsync("hub/focus/session_fin", JSON.stringify(msg), { qos: 1 });
    await c.endAsync();
  };

  it("proposes the home's round on hub/plantes/pause after a finished session, once per session", async () => {
    const b = await startBroker();
    cleanup.push(b.close);
    const heard: Heard[] = [];
    const m = await maison(b.url, heard);
    cleanup.push(() => m.endAsync());
    const l = await link(b.url);
    const s = await plantesServer(l);
    const f = startFocusLink({ store: s.store, bus: l });
    cleanup.push(() => f.stop());
    await until(() => l.status().connected);
    await new Promise((r) => setTimeout(r, 100)); // the subscription reaches the broker
    const end = { sessionId: "sess-1", minutes: 25, outcome: "completed", eventId: "evt-focus-1" };
    await sessionEnd(b.url, end);
    await sessionEnd(b.url, end); // QoS 1 may deliver twice: handled once
    await sessionEnd(b.url, { sessionId: "sess-2", minutes: 10, outcome: "aborted", eventId: "evt-focus-2" });
    await until(() => heard.some((h) => h.topic === "hub/plantes/pause"));
    await new Promise((r) => setTimeout(r, 300));
    const pauses = heard.filter((h) => h.topic === "hub/plantes/pause");
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toMatchObject({ retained: false, msg: { type: "pause", source: "plantes", version: 1 } });
    expect(pauses[0]!.msg.data).toEqual({ date: TODAY, aVerifier: 1, plantes: [{ plantId: s.plant.id, nom: s.plant.nom }], sessionId: "sess-1", minutes: 2 });
    expect(l.status().pause).toMatchObject({ sessionId: "sess-1", aVerifier: 1, minutes: 2 });
    expect(b.refused).toEqual([]);
  });

  it("proposes nothing when the round is empty, nor for a session not finished", async () => {
    const sent: unknown[] = [];
    const fake: BusLink = { ...offBus(), pause: async (p) => (sent.push(p), true) };
    const store = { homeHousehold: async () => ({ id: "h", timeZone: "Europe/Paris" }), round: async () => ({ date: TODAY, plants: [] as { id: string; nom: string; piece: string; zoneId: string | null }[] }) };
    const f = startFocusLink({ store, bus: fake });
    await f.handle({ sessionId: "s", minutes: 25, outcome: "completed" });
    await f.handle({ sessionId: "t", minutes: 5, outcome: "partial" });
    await f.handle("not data");
    expect(sent).toEqual([]);
    expect(pauseFor({ date: TODAY, aVerifier: 20, plantes: [] }, { sessionId: "s", minutes: 25, outcome: "completed" })?.minutes).toBe(15);
    expect([0, 1, 2, 9, 30].map(roundMinutes)).toEqual([2, 2, 2, 9, 15]);
    expect(isFinished({ sessionId: "", outcome: "completed" })).toBe(false);
  });
});
