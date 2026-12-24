// Plantes reads Maison's zones (SPEC §5.9, RoJLD/maison SPEC §5.3): each zone of the home with its light this month
// and its room's last readings, from Maison's server with Plantes' own read token (`Authorization: Bearer <token>`).
// A plant takes the zone of its room (its zoneId) and, once linked, the zone's light. Without MAISON_ZONES_URL or
// MAISON_ZONES_TOKEN, or while Maison is away, Plantes works as before with the last zones it read, or none.
import type { Light } from "../core/care.js";
import type { Household, Store } from "../store/store.ts";

export const DEFAULT_MAISON_URL = "http://127.0.0.1:8810";

/** A reading of the zone's room: its value, where it came from and its local day. */
export interface Reading {
  valeur: number;
  source: string;
  date: string;
}

/** Maison's ZoneSummary, the fields Plantes keeps. */
export interface Zone {
  zoneId: string;
  nom: string;
  piece: string;
  lumiere: Light;
  heuresSoleil: number;
  temp?: number;
  humidite?: number;
  source: string;
  mesures: { temp?: Reading; humidite?: Reading };
  maj: string;
}

const LIGHTS = new Set(["faible", "moyenne", "forte"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const ZONE_ID = /^[A-Za-z0-9._:-]{1,100}$/;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function reading(v: unknown): Reading | undefined {
  if (!isObj(v) || !num(v.valeur) || typeof v.source !== "string" || typeof v.date !== "string" || !DAY.test(v.date)) return undefined;
  return { valeur: v.valeur, source: v.source, date: v.date };
}

/** One zone from Maison's answer, or null when it is not one (the contract's fields and kinds). */
export function zoneOf(v: unknown): Zone | null {
  if (!isObj(v)) return null;
  if (typeof v.zoneId !== "string" || !ZONE_ID.test(v.zoneId)) return null;
  if (typeof v.nom !== "string" || typeof v.piece !== "string") return null;
  if (typeof v.lumiere !== "string" || !LIGHTS.has(v.lumiere) || !num(v.heuresSoleil)) return null;
  if (typeof v.maj !== "string" || !DAY.test(v.maj)) return null;
  const mesures = isObj(v.mesures) ? v.mesures : {};
  const temp = reading(mesures.temp), humidite = reading(mesures.humidite);
  return {
    zoneId: v.zoneId,
    nom: v.nom,
    piece: v.piece,
    lumiere: v.lumiere as Light,
    heuresSoleil: v.heuresSoleil,
    ...(num(v.temp) && { temp: v.temp }),
    ...(num(v.humidite) && { humidite: v.humidite }),
    source: typeof v.source === "string" ? v.source : "estimation",
    mesures: { ...(temp && { temp }), ...(humidite && { humidite }) },
    maj: v.maj,
  };
}

/** A room's or a zone's name as compared: lower case, no accents, single spaces. */
export function roomKey(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The zone a plant's room names: the zone of that name, else the room's only zone; null when there is none, or when
 * the room has several zones and none bears its name (the plant's card then offers the choice).
 */
export function matchZone(piece: string, zones: Zone[]): Zone | null {
  const k = roomKey(piece);
  if (!k) return null;
  const byName = zones.filter((z) => roomKey(z.nom) === k);
  if (byName.length === 1) return byName[0]!;
  const inRoom = zones.filter((z) => roomKey(z.piece) === k);
  return inRoom.length === 1 ? inRoom[0]! : null;
}

/** What GET /api/maison/zones and the server's log say about the link. */
export interface ZonesStatus {
  enabled: boolean;
  /** whether the last read succeeded */
  ok: boolean;
  /** why the link is off or the last read failed, empty otherwise */
  why: string;
  /** the instant of the last successful read, or null */
  at: string | null;
}

export interface ZonesLink {
  status(): ZonesStatus;
  /** The zones of the last successful read (none before one). */
  zones(): Zone[];
  /** Reads Maison's zones again; false when it failed (the last ones kept). */
  refresh(): Promise<boolean>;
}

/** The link's settings from the environment: off without both; a malformed URL stops the server at start. */
export function maisonFrom(env: Record<string, string | undefined>): { url: string; token: string | null } | null {
  const url = env.MAISON_ZONES_URL || undefined;
  const token = env.MAISON_ZONES_TOKEN || null;
  if (!url && !token) return null;
  const u = url ?? DEFAULT_MAISON_URL;
  if (!/^https?:\/\/[^/\s]+\/?$/.test(u)) throw new Error(`plantes: MAISON_ZONES_URL must be an origin such as ${DEFAULT_MAISON_URL}, not ${u}`);
  return { url: u.replace(/\/$/, ""), token };
}

/** A link that reads nothing, for a server without Maison (and the tests of the app alone). */
export function offZones(why = "MAISON_ZONES_URL and MAISON_ZONES_TOKEN are not set"): ZonesLink {
  return { status: () => ({ enabled: false, ok: false, why, at: null }), zones: () => [], refresh: async () => false };
}

/**
 * Connects to Maison's zones API: `GET <url>/api/zones` with the bearer token (none on the PC's local profile, where
 * Maison lets 127.0.0.1 read). `fetch` and `now` are replaceable for the tests.
 */
export function connectMaisonZones({ env = process.env, fetch = globalThis.fetch, now = () => new Date(), timeoutMs = 5000, log = () => {} }: {
  env?: Record<string, string | undefined>;
  fetch?: typeof globalThis.fetch;
  now?: () => Date;
  timeoutMs?: number;
  log?: (line: string) => void;
} = {}): ZonesLink {
  const cfg = maisonFrom(env);
  if (!cfg) return offZones();
  let zones: Zone[] = [];
  let at: string | null = null;
  let ok = false;
  let why = "not read yet";
  return {
    status: () => ({ enabled: true, ok, why, at }),
    zones: () => zones,
    async refresh() {
      try {
        const res = await fetch(`${cfg.url}/api/zones`, {
          headers: { accept: "application/json", ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}) },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) throw new Error(res.status === 401 ? "Maison refused the read token (401)" : `Maison answered ${res.status}`);
        const body: unknown = await res.json();
        if (!Array.isArray(body)) throw new Error("Maison's answer is not a list of zones");
        const read = body.map(zoneOf);
        const bad = read.filter((z) => z === null).length;
        if (bad) log(`plantes maison: ${bad} zone(s) set aside (not the contract's shape)`);
        zones = read.filter((z): z is Zone => z !== null);
        at = now().toISOString();
        ok = true;
        why = "";
        return true;
      } catch (e) {
        const raw = e instanceof Error ? (e.name === "TimeoutError" ? "Maison did not answer in time" : e.message) : String(e);
        const msg = raw === "fetch failed" ? "Maison does not answer" : raw;
        // said once per cause, not at every pass
        if (ok || why !== msg) log(`plantes maison: zones not read (${msg}${zones.length ? "; the last ones kept" : ""})`);
        ok = false;
        why = msg;
        return false;
      }
    },
  };
}

export interface ZonesSync {
  /** Links the plants to the zones known now (after a write); resolves once done. */
  poke(): Promise<void>;
  stop(): void;
}

/**
 * Keeps the home's plants linked: reads Maison's zones at start and every `everyMs` (15 minutes), and links after each
 * read and each write (`poke`): a plant without a zone takes its room's, and a linked plant the zone's light.
 * `onLinked` is told when plants changed (the round on the bus carries their zoneId).
 */
export function startZonesSync({ store, link, everyMs = 15 * 60_000, onLinked = () => {}, log = () => {} }: {
  store: Pick<Store, "homeHousehold" | "linkZones">;
  link: ZonesLink;
  everyMs?: number;
  onLinked?: () => void;
  log?: (line: string) => void;
}): ZonesSync & { read(): Promise<void> } {
  let chain: Promise<void> = Promise.resolve();
  const run = (refresh: boolean) =>
    (chain = chain
      .then(async () => {
        if (refresh) await link.refresh();
        if (!link.status().ok && !link.zones().length) return;
        const home: Pick<Household, "id" | "timeZone"> | null = await store.homeHousehold();
        if (!home) return;
        if ((await store.linkZones(home, link.zones())) > 0) onLinked();
      })
      .catch((e: unknown) => log(`plantes maison: plants not linked (${e instanceof Error ? e.message : String(e)})`)));
  const timer = setInterval(() => void run(true), everyMs);
  timer.unref?.();
  void run(true);
  return { poke: () => run(false), read: () => run(true), stop: () => clearInterval(timer) };
}
