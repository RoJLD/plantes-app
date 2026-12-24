// What the user API accepts (SPEC §5.2): each parser takes the parsed JSON body and answers a checked value, or throws
// an InputError naming the field (the API answers 400 {error, field}).
import { MAX_HAND_INTERVAL, MIN_HAND_INTERVAL, POT_DIAMETER_MAX, POT_DIAMETER_MIN, type Light, type Pot, type PotMaterial } from "../core/care.js";
import { isDay } from "../core/days.js";
import { HEIGHT_MAX, HEIGHT_MIN, STAGES, type Stage } from "../core/growth.js";
import { SEASONS_SETTINGS, type SeasonsSetting } from "../core/seasons.js";
import { ZONE_ID } from "../maison/zones.ts";
import { isPushEndpoint, validKeys } from "../push/webpush.ts";
import type { StockCategory } from "../store/stock.ts";
import type { NewPush } from "../store/store.ts";

export class InputError extends Error {
  constructor(
    public readonly field: string,
    message: string,
  ) {
    super(message);
  }
}

export const LIGHTS: readonly Light[] = ["faible", "moyenne", "forte"];
export const MATERIALS: readonly PotMaterial[] = ["plastique", "terre cuite", "céramique"];

type Obj = Record<string, unknown>;

export function asObject(v: unknown, field = "body"): Obj {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Obj;
  throw new InputError(field, `${field} must be a JSON object`);
}

export function text(v: unknown, field: string, max: number, { required = false } = {}): string | undefined {
  if (v === undefined || v === null) {
    if (required) throw new InputError(field, `${field} is required`);
    return undefined;
  }
  if (typeof v !== "string" || v.trim().length > max) throw new InputError(field, `${field} must be text of ${max} characters at most`);
  const t = v.trim();
  if (required && !t) throw new InputError(field, `${field} is required`);
  return t;
}

export function oneOf<T extends string>(v: unknown, field: string, values: readonly T[]): T {
  if (typeof v === "string" && (values as readonly string[]).includes(v)) return v as T;
  throw new InputError(field, `${field} must be one of ${values.join(", ")}`);
}

function grams(v: unknown, field: string): number | null {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v <= 0 || v > 200_000) throw new InputError(field, `${field} must be a whole number of grams, 1 to 200000`);
  return v;
}

function pot(v: unknown, field = "pot"): Pot {
  const o = asObject(v, field);
  const d = o.d;
  if (typeof d !== "number" || !Number.isFinite(d) || d < POT_DIAMETER_MIN || d > POT_DIAMETER_MAX) {
    throw new InputError(`${field}.d`, `${field}.d must be ${POT_DIAMETER_MIN} to ${POT_DIAMETER_MAX} cm`);
  }
  if (typeof o.drain !== "boolean") throw new InputError(`${field}.drain`, `${field}.drain must be true or false`);
  return { d: Math.round(d), mat: oneOf(o.mat, `${field}.mat`, MATERIALS), drain: o.drain };
}

/** The plant's height or spread (SPEC §3.8): a whole number of cm, 1 to 500, or null (unknown). */
function hauteur(v: unknown): number | null {
  if (v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < HEIGHT_MIN || v > HEIGHT_MAX) throw new InputError("hauteur", `hauteur must be ${HEIGHT_MIN} to ${HEIGHT_MAX} cm, or null`);
  return Math.round(v);
}

/** The day of the last repotting: a local day, or null (unknown). */
function rempotage(v: unknown): string | null {
  if (v === null) return null;
  if (!isDay(v)) throw new InputError("rempotage", "rempotage must be a day YYYY-MM-DD, or null");
  return v;
}

function toxique(v: unknown): boolean | null {
  if (v === null || typeof v === "boolean") return v;
  throw new InputError("toxique", "toxique must be true, false or null (unknown)");
}

export interface NewPlant {
  nom: string;
  espece: string;
  latin: string;
  piece: string;
  lumiere: Light;
  pot: Pot;
  /** The identification's typical days between waterings, if any (the initial interval starts from it). */
  arrosageJours: number | null;
  toxique: boolean | null;
  conseil: string;
  /** Its stage (SPEC §3.8), adulte by default. */
  stade?: Stage;
  /** Its height or spread in cm, or null (unknown, the default). */
  hauteur?: number | null;
  /** The day of its last repotting, or null (unknown, the default). */
  rempotage?: string | null;
}

export function parseNewPlant(body: unknown): NewPlant {
  const b = asObject(body);
  const espece = text(b.espece, "espece", 100) ?? "";
  const nom = text(b.nom, "nom", 60) || espece || "Sans nom";
  const days = b.arrosageJours;
  if (days !== undefined && days !== null && (typeof days !== "number" || !Number.isFinite(days))) {
    throw new InputError("arrosageJours", "arrosageJours must be a number of days");
  }
  return {
    nom,
    espece,
    latin: text(b.latin, "latin", 100) ?? "",
    piece: text(b.piece, "piece", 60) ?? "",
    lumiere: oneOf(b.lumiere ?? "moyenne", "lumiere", LIGHTS),
    pot: pot(b.pot),
    arrosageJours: typeof days === "number" ? days : null,
    toxique: b.toxique === undefined ? null : toxique(b.toxique),
    conseil: text(b.conseil, "conseil", 300) ?? "",
    stade: b.stade === undefined ? "adulte" : oneOf(b.stade, "stade", STAGES),
    hauteur: b.hauteur === undefined ? null : hauteur(b.hauteur),
    rempotage: b.rempotage === undefined ? null : rempotage(b.rempotage),
  };
}

export interface PlantPatch {
  nom?: string;
  espece?: string;
  latin?: string;
  piece?: string;
  lumiere?: Light;
  pot?: Pot;
  interval?: number;
  poidsSec?: number | null;
  poidsPlein?: number | null;
  toxique?: boolean | null;
  conseil?: string;
  /** Maison's zone (SPEC §5.9); null: found again from the room */
  zoneId?: string | null;
  /** The stage (SPEC §3.8): another one moves the learned interval */
  stade?: Stage;
  hauteur?: number | null;
  /** The day of the last repotting: a later one is a repotting, noted in the history */
  rempotage?: string | null;
}

export function parsePlantPatch(body: unknown): PlantPatch {
  const b = asObject(body);
  const p: PlantPatch = {};
  if (b.nom !== undefined) p.nom = text(b.nom, "nom", 60, { required: true });
  if (b.espece !== undefined) p.espece = text(b.espece, "espece", 100) ?? "";
  if (b.latin !== undefined) p.latin = text(b.latin, "latin", 100) ?? "";
  if (b.piece !== undefined) p.piece = text(b.piece, "piece", 60) ?? "";
  if (b.lumiere !== undefined) p.lumiere = oneOf(b.lumiere, "lumiere", LIGHTS);
  if (b.pot !== undefined) p.pot = pot(b.pot);
  if (b.interval !== undefined) {
    if (typeof b.interval !== "number" || !(b.interval >= MIN_HAND_INTERVAL && b.interval <= MAX_HAND_INTERVAL)) {
      throw new InputError("interval", `interval must be ${MIN_HAND_INTERVAL} to ${MAX_HAND_INTERVAL} days`);
    }
    p.interval = b.interval;
  }
  if (b.poidsSec !== undefined) p.poidsSec = grams(b.poidsSec, "poidsSec");
  if (b.poidsPlein !== undefined) p.poidsPlein = grams(b.poidsPlein, "poidsPlein");
  if (b.toxique !== undefined) p.toxique = toxique(b.toxique);
  if (b.conseil !== undefined) p.conseil = text(b.conseil, "conseil", 300) ?? "";
  if (b.zoneId !== undefined) {
    if (b.zoneId !== null && (typeof b.zoneId !== "string" || !ZONE_ID.test(b.zoneId))) throw new InputError("zoneId", "zoneId must be a zone's id or null");
    p.zoneId = b.zoneId;
  }
  if (b.stade !== undefined) p.stade = oneOf(b.stade, "stade", STAGES);
  if (b.hauteur !== undefined) p.hauteur = hauteur(b.hauteur);
  if (b.rempotage !== undefined) p.rempotage = rempotage(b.rempotage);
  if (!Object.keys(p).length) throw new InputError("body", "nothing to change");
  return p;
}

/** An event the page sends (its offline queue): its id is the page's, so a replay is recognised. */
export type NewEvent =
  | { id: string; plantId: string; date: string; type: "water"; feedback: "dry" | "ok" }
  | { id: string; plantId: string; date: string; type: "check_wet" }
  | { id: string; plantId: string; date: string; type: "weigh"; poids: number }
  | { id: string; plantId: string; date: string; type: "note"; texte: string };

export const EVENT_ID = /^[A-Za-z0-9_-]{8,64}$/;
export const MAX_EVENTS = 200;

/** One event of a batch, checked: a refused one carries its reason (and its id when it had one). */
export type ParsedEvent = { ok: true; event: NewEvent } | { ok: false; id: string | null; error: string };

export function parseEvent(v: unknown): ParsedEvent {
  const id = v && typeof v === "object" && typeof (v as Obj).id === "string" && EVENT_ID.test((v as Obj).id as string) ? ((v as Obj).id as string) : null;
  try {
    const o = asObject(v, "event");
    if (!id) throw new InputError("id", "id must be 8 to 64 letters, digits, - or _");
    if (typeof o.plantId !== "string" || !o.plantId) throw new InputError("plantId", "plantId is required");
    if (!isDay(o.date)) throw new InputError("date", "date must be a day YYYY-MM-DD");
    const base = { id, plantId: o.plantId, date: o.date };
    switch (o.type) {
      case "water":
        return { ok: true, event: { ...base, type: "water", feedback: oneOf(o.feedback, "feedback", ["dry", "ok"] as const) } };
      case "check_wet":
        return { ok: true, event: { ...base, type: "check_wet" } };
      case "weigh": {
        const poids = grams(o.poids, "poids");
        if (poids === null) throw new InputError("poids", "poids is required");
        return { ok: true, event: { ...base, type: "weigh", poids } };
      }
      case "note":
        return { ok: true, event: { ...base, type: "note", texte: text(o.texte, "texte", 500, { required: true })! } };
      default:
        throw new InputError("type", "type must be one of water, check_wet, weigh, note");
    }
  } catch (e) {
    if (e instanceof InputError) return { ok: false, id, error: `${e.field}: ${e.message}` };
    throw e;
  }
}

export function parseEvents(body: unknown): ParsedEvent[] {
  const events = asObject(body).events;
  if (!Array.isArray(events) || events.length > MAX_EVENTS) throw new InputError("events", `events must be a list of ${MAX_EVENTS} at most`);
  return events.map(parseEvent);
}

export interface SettingsPatch {
  reminderTime?: string;
  timeZone?: string;
  householdName?: string;
  /** The seasons (SPEC §3.6): auto, nord, sud or off. */
  seasons?: SeasonsSetting;
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// --- the daily reminder's subscriptions (SPEC §5.6) ---

/** A device's subscription, as the page sends PushSubscription.toJSON() and a device name. */
export function parsePushSubscription(body: unknown): NewPush {
  const b = asObject(body);
  const endpoint = parseEndpoint(b);
  const keys = asObject(b.keys, "keys");
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string" || !validKeys(keys.p256dh, keys.auth)) {
    throw new InputError("keys", "keys must hold p256dh (a P-256 point) and auth (16 bytes), base64url");
  }
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth, deviceLabel: text(b.deviceLabel, "deviceLabel", 60) || null };
}

/** The endpoint of a subscription: an https URL on a known push service (the server posts to it). */
export function parseEndpoint(body: unknown): string {
  const b = asObject(body);
  if (typeof b.endpoint !== "string" || b.endpoint.length > 1000 || !isPushEndpoint(b.endpoint)) {
    throw new InputError("endpoint", "endpoint must be an https URL of a known push service");
  }
  return b.endpoint;
}

export function parseSettingsPatch(body: unknown): SettingsPatch {
  const b = asObject(body);
  const p: SettingsPatch = {};
  if (b.reminderTime !== undefined) {
    if (typeof b.reminderTime !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.reminderTime)) throw new InputError("reminderTime", "reminderTime must be HH:MM");
    p.reminderTime = b.reminderTime;
  }
  if (b.timeZone !== undefined) {
    if (typeof b.timeZone !== "string" || !isTimeZone(b.timeZone)) throw new InputError("timeZone", "timeZone must be an IANA zone such as Europe/Paris");
    p.timeZone = b.timeZone;
  }
  if (b.householdName !== undefined) p.householdName = text(b.householdName, "householdName", 60, { required: true });
  if (b.seasons !== undefined) p.seasons = oneOf(b.seasons, "seasons", SEASONS_SETTINGS);
  if (!Object.keys(p).length) throw new InputError("body", "nothing to change");
  return p;
}

// --- the stock (SPEC §5.10) ---

export const STOCK_CATEGORIES: readonly StockCategory[] = ["terreau", "engrais", "pot", "autre"];
const MAX_QUANTITY = 100_000;

export interface NewStock {
  nom: string;
  categorie: StockCategory;
  quantite: number;
  unite: string;
  seuil: number;
  note: string;
}

export interface StockPatch {
  nom?: string;
  categorie?: StockCategory;
  quantite?: number;
  unite?: string;
  seuil?: number;
  note?: string;
  /** Moves the quantity (« − 1 » used, « + 5 » bought), never under 0. */
  delta?: number;
}

function quantity(v: unknown, field: string, { signed = false } = {}): number {
  const lo = signed ? -MAX_QUANTITY : 0;
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > MAX_QUANTITY) {
    throw new InputError(field, `${field} must be a number from ${lo} to ${MAX_QUANTITY}`);
  }
  return v;
}

export function parseNewStock(body: unknown): NewStock {
  const b = asObject(body);
  return {
    nom: text(b.nom, "nom", 80, { required: true })!,
    categorie: oneOf(b.categorie ?? "autre", "categorie", STOCK_CATEGORIES),
    quantite: b.quantite === undefined ? 0 : quantity(b.quantite, "quantite"),
    unite: text(b.unite, "unite", 16) ?? "",
    seuil: b.seuil === undefined ? 0 : quantity(b.seuil, "seuil"),
    note: text(b.note, "note", 200) ?? "",
  };
}

export function parseStockPatch(body: unknown): StockPatch {
  const b = asObject(body);
  const p: StockPatch = {};
  if (b.nom !== undefined) p.nom = text(b.nom, "nom", 80, { required: true });
  if (b.categorie !== undefined) p.categorie = oneOf(b.categorie, "categorie", STOCK_CATEGORIES);
  if (b.quantite !== undefined) p.quantite = quantity(b.quantite, "quantite");
  if (b.unite !== undefined) p.unite = text(b.unite, "unite", 16) ?? "";
  if (b.seuil !== undefined) p.seuil = quantity(b.seuil, "seuil");
  if (b.note !== undefined) p.note = text(b.note, "note", 200) ?? "";
  if (b.delta !== undefined) p.delta = quantity(b.delta, "delta", { signed: true });
  if (!Object.keys(p).length) throw new InputError("body", "nothing to change");
  return p;
}

// --- a Bluetooth soil sensor's reading (SPEC §3.7) ---

export interface NewReading {
  humidite: number;
  lux: number | null;
  temp: number | null;
  ec: number | null;
  batterie: number | null;
  capteur: string;
}

function measure(v: unknown, field: string, lo: number, hi: number, { whole = true } = {}): number | null {
  if (v === undefined || v === null) return null;
  if (typeof v !== "number" || !Number.isFinite(v) || v < lo || v > hi || (whole && !Number.isInteger(v))) {
    throw new InputError(field, `${field} must be ${whole ? "a whole number" : "a number"} from ${lo} to ${hi}`);
  }
  return v;
}

export function parseNewReading(body: unknown): NewReading {
  const b = asObject(body);
  const humidite = measure(b.humidite, "humidite", 0, 100);
  if (humidite === null) throw new InputError("humidite", "humidite is required (the soil's moisture, %)");
  return {
    humidite,
    lux: measure(b.lux, "lux", 0, 1_000_000),
    temp: measure(b.temp, "temp", -40, 80, { whole: false }),
    ec: measure(b.ec, "ec", 0, 20_000),
    batterie: measure(b.batterie, "batterie", 0, 100),
    capteur: text(b.capteur, "capteur", 60) ?? "",
  };
}
