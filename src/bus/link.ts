// Plantes on the hub's bus (SPEC §5.8, hub-apps docs/bus.md) through the kit's client (bus/node.js), as the identity
// « plantes »: it keeps the retained round of the day (hub/plantes/etat/tournee) current, which Maison's morning card
// and daily reminder read, and says when a plant enters the round (hub/plantes/soif) and when one is watered
// (hub/plantes/arrosee). Without HUB_BUS_URL, or while the broker is away, Plantes works as before.
import type { Store } from "../store/store.ts";
import type { Pause } from "./focus.ts";

/** App Focus's session end (hub-apps docs/bus.md), which Plantes reads (SPEC §5.8.1). */
export const FOCUS_END_TOPIC = "hub/focus/session_fin";

/** The kit's client as Plantes uses it (bus/node.js, kit 0.5.0), typed here: the kit's files are the kit's, untouched. */
interface KitBus {
  enabled: boolean;
  why: string;
  connected?: boolean;
  publish(evenement: string, data?: Record<string, unknown>): Promise<boolean>;
  setState(sujet: string, data?: Record<string, unknown>): Promise<boolean>;
  subscribe(filter: string, fn: (m: { topic: string; msg: { data?: unknown } | null; ok: boolean }) => void): () => void;
  close(): Promise<void>;
}
type ConnectBus = (opts: Record<string, unknown>) => Promise<KitBus>;

/** Loaded by its URL, so the type check does not walk the kit's plain JS. */
async function kitConnect(): Promise<ConnectBus> {
  return ((await import(new URL("../../bus/node.js", import.meta.url).href)) as { connectBus: ConnectBus }).connectBus;
}

export const TOURNEE_TOPIC = "hub/plantes/etat/tournee";
const CLOSE_WAIT_MS = 1000;

/** The catalogue's plantes/etat/tournee v1 data: the local day, the count, and the plants (zoneId once linked). */
export interface Round {
  date: string;
  aVerifier: number;
  plantes: { plantId: string; nom: string; zoneId?: string }[];
}

/** A plant entering the round (plantes/soif v1). */
export interface Thirsty {
  plantId: string;
  nom: string;
  zoneId?: string;
  piece?: string;
}

/** A plant watered from the round, its card or its label (plantes/arrosee v1). */
export interface Watered {
  plantId: string;
  nom: string;
  ml?: number;
  feedback?: "dry" | "ok";
}

/** What GET /api/bus and the server's log say about the link. */
export interface BusStatus {
  enabled: boolean;
  connected: boolean;
  /** why the link is off (no HUB_BUS_URL…), empty when on */
  why: string;
  /** the last round published: its day and count, or null before any */
  tournee: { date: string; aVerifier: number } | null;
  /** the last round proposed after an App Focus session (SPEC §5.8.1), or null */
  pause?: { sessionId: string; aVerifier: number; minutes: number; at: string } | null;
}

export interface BusLink {
  status(): BusStatus;
  /** Publishes the retained round; resolves once the broker took it (QoS 1), at once with false when off. */
  publishRound(r: Round): Promise<boolean>;
  thirsty(t: Thirsty): Promise<boolean>;
  watered(w: Watered): Promise<boolean>;
  /** Proposes the round for a focus session's break (hub/plantes/pause, SPEC §5.8.1). */
  pause(p: Pause): Promise<boolean>;
  /** Calls fn with the data of each App Focus session end (hub/focus/session_fin) that passes the contract's checks. */
  onFocusEnd(fn: (data: unknown) => void): () => void;
  close(): Promise<void>;
}

/** The round's message data from the store's round: the plants in order, zoneId only when the plant has one. */
export function roundData(r: { date: string; plants: { id: string; nom: string; zoneId: string | null }[] }): Round {
  return {
    date: r.date,
    aVerifier: r.plants.length,
    plantes: r.plants.map((p) => ({ plantId: p.id, nom: p.nom, ...(p.zoneId ? { zoneId: p.zoneId } : {}) })),
  };
}

/** A link that does nothing, for a server without the bus (and the tests of the app alone). */
export function offBus(why = "HUB_BUS_URL is not set"): BusLink {
  return {
    status: () => ({ enabled: false, connected: false, why, tournee: null }),
    publishRound: async () => false,
    thirsty: async () => false,
    watered: async () => false,
    pause: async () => false,
    onFocusEnd: () => () => {},
    close: async () => {},
  };
}

/**
 * The variable Plantes' own password is read from first: HUB_BUS_PASSWORD_<ID>, the identity upper-cased with `-` as
 * `_` (hub-apps kit 0.18.0's passwordVar). HUB_BUS_PASSWORD, read after it, is also the hub-bus bridge's variable.
 */
export const passwordVar = (identity: string) => `HUB_BUS_PASSWORD_${identity.toUpperCase().replace(/-/g, "_")}`;

/**
 * Connects Plantes to the bus: HUB_BUS_URL and Plantes' own password (HUB_BUS_PASSWORD_PLANTES, else
 * HUB_BUS_PASSWORD) from `env`; `mqtt` is the module, for the tests. Off, every call does nothing.
 */
export async function connectPlantesBus({ env = process.env, mqtt, log = () => {} }: {
  env?: Record<string, string | undefined>;
  mqtt?: { connect: (...args: unknown[]) => unknown };
  log?: (line: string) => void;
} = {}): Promise<BusLink> {
  if (!env.HUB_BUS_URL) return offBus();
  const password = env[passwordVar(env.HUB_BUS_USER || "plantes")] || env.HUB_BUS_PASSWORD;
  const bus = await (await kitConnect())({
    app: "plantes",
    url: env.HUB_BUS_URL,
    ...(env.HUB_BUS_USER && { username: env.HUB_BUS_USER }),
    ...(password && { password }),
    ...(mqtt && { mqtt }),
    log,
  });
  if (!bus.enabled) return offBus(bus.why);
  let last: Round | null = null;
  let lastPause: BusStatus["pause"] = null;
  // a refused message (the kit's own checks) is logged, never thrown into the server
  const sent = (p: Promise<boolean>, what: string) =>
    p.catch((e: unknown) => {
      log(`plantes bus: ${what} not sent (${e instanceof Error ? e.message : String(e)})`);
      return false;
    });
  return {
    status: () => ({ enabled: true, connected: Boolean(bus.connected), why: "", tournee: last && { date: last.date, aVerifier: last.aVerifier }, pause: lastPause }),
    publishRound: (r) => {
      last = r;
      return sent(bus.setState("tournee", { ...r }), "the round");
    },
    thirsty: (t) => sent(bus.publish("soif", { ...t }), "soif"),
    watered: (w) => sent(bus.publish("arrosee", { ...w }), "arrosee"),
    pause: (p) => {
      lastPause = { sessionId: p.sessionId, aVerifier: p.aVerifier, minutes: p.minutes, at: new Date().toISOString() };
      return sent(bus.publish("pause", { ...p }), "pause");
    },
    // every identity reads hub/# (hub-apps docs/bus.md): a message failing the contract's checks is set aside
    onFocusEnd: (fn) => bus.subscribe(FOCUS_END_TOPIC, ({ msg, ok }) => {
      if (ok && msg) fn(msg.data);
    }),
    // the client waits for its messages in flight, which a broker that never answered never takes: 1 s at most
    close: () => Promise.race([bus.close(), new Promise<void>((ok) => setTimeout(ok, CLOSE_WAIT_MS).unref?.())]),
  };
}

export interface RoundPublisher {
  /** Computes the round now and publishes it when it changed; resolves once done (the passes run one at a time). */
  poke(): Promise<void>;
  stop(): void;
}

/**
 * Keeps the retained round current: a pass at start, after each write (`poke`) and every `everyMs` (60 s), so the
 * local day's change is published within a minute. A pass publishes only a round that differs from the last one, or
 * again once the link comes back after a loss (a broker restarted without its retained messages). A plant that enters the round
 * after the first pass is announced on hub/plantes/soif; the first pass announces none (they were due before the start).
 */
export function startRoundPublisher({ store, bus, everyMs = 60_000, log = () => {} }: {
  store: Pick<Store, "homeHousehold" | "round">;
  bus: BusLink;
  everyMs?: number;
  log?: (line: string) => void;
}): RoundPublisher {
  let last: string | null = null;
  let due: Set<string> | null = null;
  // the link was seen up, then down: once it is up again, the round is sent again (the client's own queue delivers
  // what was published while it was never connected)
  let seenUp = false;
  let seenDown = false;
  async function pass(): Promise<void> {
    const home = await store.homeHousehold();
    if (!home) return;
    const now = await store.round(home);
    const round = roundData(now);
    const text = JSON.stringify(round);
    const connected = bus.status().connected;
    if (!connected && seenUp) seenDown = true;
    const back = connected && seenDown;
    if (connected) {
      seenUp = true;
      seenDown = false;
    }
    if (text === last && !back) return;
    if (due) {
      for (const p of now.plants) if (!due.has(p.id)) void bus.thirsty({ plantId: p.id, nom: p.nom, ...(p.zoneId ? { zoneId: p.zoneId } : {}), ...(p.piece ? { piece: p.piece } : {}) });
    }
    due = new Set(now.plants.map((p) => p.id));
    last = text;
    void bus.publishRound(round);
  }

  let chain: Promise<void> = Promise.resolve();
  const poke = () =>
    (chain = chain.then(pass).catch((e: unknown) => {
      log(`plantes bus: the round not computed (${e instanceof Error ? e.message : String(e)})`);
    }));
  const timer = setInterval(() => void poke(), everyMs);
  timer.unref?.();
  void poke();
  return { poke, stop: () => clearInterval(timer) };
}
