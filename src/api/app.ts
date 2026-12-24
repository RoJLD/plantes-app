// Plantes' user API (Hono, SPEC §5.2): the same app on Node and on Cloudflare Workers. Who the caller is comes from
// `auth`; every route acts in the caller's household (made on first use), so another household's id answers 404.
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { checkPhoto, MAX_PHOTO_BYTES } from "./image.ts";
import { labelSvg, labelUrl } from "./label.ts";
import { mountStock } from "./stock.ts";
import { mountReadings } from "./readings.ts";
import { mountHealth } from "./health.ts";
import { AiRefusal, mountAi } from "./ai.ts";
import { aiOff, type Ai } from "../claude/claude.ts";
import { mountHousehold } from "./household.ts";
import { HouseholdRefusal } from "../store/household.ts";
import { InputError, parseEndpoint, parseEvents, parseNewPlant, parsePlantPatch, parsePushSubscription, parseSettingsPatch } from "./input.ts";
import type { BusStatus, Watered } from "../bus/link.ts";
import type { ZonesLink } from "../maison/zones.ts";
import type { Household, Store } from "../store/store.ts";

/** Resolves the caller's user id, or null when nobody is signed in. */
export type Auth = (c: Context) => Promise<string | null>;

export interface AppDeps {
  store: Store;
  auth: Auth;
  /** Whether a new household gets the prototype's examples (true; the tests turn it off). */
  samples?: boolean;
  /** The user's passkeys, for the export (none in the local mode). */
  passkeysOf?: (userId: string) => Promise<{ deviceLabel: string | null; createdAt: string; lastUsedAt: string | null }[]>;
  /** The origin a pot label's QR code links to (the address a phone reaches); the request's own origin when unset. */
  labelOrigin?: string;
  /** A user whose household a new account takes on its first call (the network profile: the PC's local user). */
  adoptFrom?: string;
  /** The hub's bus (SPEC §5.8): its state for GET /api/bus, and the waterings to announce; none: off. */
  bus?: AppBus;
  /** Maison's zones (SPEC §5.9), for GET /api/maison/zones; none: off. */
  maison?: Pick<ZonesLink, "status" | "zones">;
  /** The daily reminder (SPEC §5.6): the server's VAPID public key (null when not set up) and the test send. */
  push?: PushApi;
  /** Whether a shared household's invitations are open (SPEC §5.11): accounts only, not the local mode. */
  invites?: boolean;
  /** The Claude features (SPEC §6): the caller, each feature's model, the daily cap; off by default. */
  ai?: Ai;
}

/** The reminder as the API sees it: the key the page subscribes with, and « Envoyer un essai ». */
export interface PushApi {
  publicKey: string | null;
  test?: (userId: string, h: Household) => Promise<{ sent: number; dropped: number; failed: number }>;
}

/** What the API needs of the bus link. */
export interface AppBus {
  status(): BusStatus;
  watered(w: Watered): Promise<boolean>;
}

/** What the sign-in middleware puts on each /api/ request: the caller and their household. */
export type AppEnv = { Variables: { userId: string; household: Household } };
type Env = AppEnv;

export class HttpRefusal extends Error {
  constructor(
    public readonly status: 400 | 401 | 403 | 404 | 503,
    message: string,
  ) {
    super(message);
  }
}

async function jsonBody(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new InputError("body", "the body must be JSON");
  }
}

export function createApp({ store, auth, samples = true, passkeysOf = async () => [], labelOrigin, adoptFrom, bus, maison, push = { publicKey: null }, invites = true, ai = aiOff() }: AppDeps): Hono<Env> {
  const app = new Hono<Env>();

  app.onError((err, c) => {
    if (err instanceof HttpRefusal) return c.json({ error: err.message }, err.status);
    if (err instanceof HouseholdRefusal) return c.json({ error: err.message }, err.status);
    if (err instanceof AiRefusal) return c.json({ error: err.message }, err.status);
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field }, 400);
    if (err instanceof RangeError) return c.json({ error: err.message }, 400);
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.use("/api/*", async (c, next) => {
    if (c.req.path === "/api/health") return next();
    const userId = await auth(c);
    if (!userId) return c.json({ error: "sign in first" }, 401);
    c.set("userId", userId);
    c.set("household", await store.householdFor(userId, { samples, adoptFrom }));
    return next();
  });

  // --- plants ---

  app.get("/api/plants", async (c) => c.json(await store.listPlants(c.get("household"))));

  app.post("/api/plants", async (c) =>
    c.json(await store.createPlant(c.get("household"), c.get("userId"), parseNewPlant(await jsonBody(c))), 201),
  );

  app.get("/api/plants/:id", async (c) => {
    const p = await store.getPlant(c.get("household"), c.req.param("id"));
    return p ? c.json(p) : c.json({ error: "no such plant" }, 404);
  });

  app.patch("/api/plants/:id", async (c) => {
    const p = await store.updatePlant(c.get("household"), c.req.param("id"), parsePlantPatch(await jsonBody(c)), c.get("userId"));
    return p ? c.json(p) : c.json({ error: "no such plant" }, 404);
  });

  app.delete("/api/plants/:id", async (c) =>
    (await store.deletePlant(c.get("household"), c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such plant" }, 404),
  );

  app.get("/api/plants/:id/events", async (c) => {
    const events = await store.listEvents(c.get("household"), c.req.param("id"));
    return events ? c.json(events) : c.json({ error: "no such plant" }, 404);
  });

  // --- follow-up photos (SPEC §2 #6): the image in the body, checked, stored as a blob; rows in the household ---

  const photosOn = () => {
    if (!store.photosEnabled) throw new HttpRefusal(503, "photos are not configured on this host");
  };

  // A body over the limit is refused while it is read, whether or not it declares its length.
  const photoLimit = bodyLimit({
    maxSize: MAX_PHOTO_BYTES,
    onError: (c) => c.json({ error: `a photo may have ${MAX_PHOTO_BYTES} bytes at most`, field: "body" }, 400),
  });

  app.post("/api/plants/:id/photos", photoLimit, async (c) => {
    photosOn();
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const image = checkPhoto(bytes, c.req.header("content-type"));
    const photo = await store.addPhoto(c.get("household"), c.get("userId"), c.req.param("id"), image, bytes);
    return photo ? c.json(photo, 201) : c.json({ error: "no such plant" }, 404);
  });

  app.get("/api/plants/:id/photos", async (c) => {
    const photos = await store.listPhotos(c.get("household"), c.req.param("id"));
    return photos ? c.json(photos) : c.json({ error: "no such plant" }, 404);
  });

  app.get("/api/photos/:id", async (c) => {
    photosOn();
    const found = await store.getPhoto(c.get("household"), c.req.param("id"));
    if (!found) return c.json({ error: "no such photo" }, 404);
    // A photo never changes under its id: the browser keeps it, for this user only.
    c.header("Content-Type", found.image.contentType);
    c.header("Cache-Control", "private, max-age=31536000, immutable");
    c.header("X-Content-Type-Options", "nosniff");
    return c.body(found.image.bytes as Uint8Array<ArrayBuffer>);
  });

  app.delete("/api/photos/:id", async (c) =>
    (await store.deletePhoto(c.get("household"), c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such photo" }, 404),
  );

  app.post("/api/samples/clear", async (c) => c.json({ removed: await store.clearSamples(c.get("household")) }));

  // --- the pot label (SPEC §5.5): a QR code to /p/<id> and the plant's name, as SVG ---

  app.get("/api/plants/:id/label.svg", async (c) => {
    const p = await store.getPlant(c.get("household"), c.req.param("id"));
    if (!p) return c.json({ error: "no such plant" }, 404);
    const url = labelUrl(labelOrigin ?? new URL(c.req.url).origin, p.id);
    c.header("Content-Type", "image/svg+xml; charset=utf-8");
    c.header("Cache-Control", "private, max-age=300");
    return c.body(labelSvg(url, p.nom, p.piece));
  });

  app.get("/api/plants/:id/label", async (c) => {
    const p = await store.getPlant(c.get("household"), c.req.param("id"));
    return p ? c.json({ url: labelUrl(labelOrigin ?? new URL(c.req.url).origin, p.id) }) : c.json({ error: "no such plant" }, 404);
  });

  // --- the round, weighings and notes: the page's queue of events ---

  app.post("/api/events", async (c) => {
    const h = c.get("household");
    const batch = parseEvents(await jsonBody(c));
    const done = await store.applyEvents(h, c.get("userId"), batch);
    if (bus) {
      // each watering applied is announced on hub/plantes/arrosee (a backdated one too: it was a watering)
      const applied = new Set(done.results.filter((r) => r.status === "applied").map((r) => r.id));
      for (const item of batch) {
        if (!item.ok || item.event.type !== "water" || !applied.has(item.event.id)) continue;
        const p = done.plants.find((x) => x.id === item.event.plantId) ?? (await store.getPlant(h, item.event.plantId));
        if (p) void bus.watered({ plantId: p.id, nom: p.nom, ml: p.ml, feedback: item.event.feedback });
      }
    }
    return c.json(done);
  });

  // --- Maison's zones: whether Plantes reads them, and the zones of the last read (the card's « Zone Maison ») ---

  app.get("/api/maison/zones", (c) =>
    c.json(maison ? { ...maison.status(), zones: maison.zones() } : { enabled: false, ok: false, why: "MAISON_ZONES_URL and MAISON_ZONES_TOKEN are not set", at: null, zones: [] }),
  );

  // --- the hub's bus: whether Plantes is linked, and the last round it published ---

  app.get("/api/bus", (c) => c.json(bus?.status() ?? { enabled: false, connected: false, why: "HUB_BUS_URL is not set", tournee: null }));

  // --- settings ---

  app.get("/api/settings", async (c) => c.json(await store.getSettings(c.get("household"))));

  app.patch("/api/settings", async (c) => {
    const p = parseSettingsPatch(await jsonBody(c));
    // the household's own settings are its owners'; each member sets their reminder hour
    if (c.get("household").role !== "owner" && (p.householdName !== undefined || p.timeZone !== undefined || p.seasons !== undefined)) {
      throw new HttpRefusal(403, "only an owner of the household may change its name, zone or seasons");
    }
    return c.json(await store.updateSettings(c.get("household"), c.get("userId"), p));
  });

  // --- the daily reminder: this server's push key, the caller's devices, a test ---

  const devices = async (c: Context<Env>) => ({ publicKey: push.publicKey, devices: await store.pushDevices(c.get("userId")) });
  const notSetUp = "the reminders are not set up on this server (VAPID keys)";
  app.get("/api/push", async (c) => c.json(await devices(c)));
  app.post("/api/push", async (c) => {
    if (!push.publicKey) return c.json({ error: notSetUp }, 503);
    await store.addPush(c.get("userId"), parsePushSubscription(await jsonBody(c)));
    return c.json(await devices(c), 201);
  });
  app.delete("/api/push", async (c) => {
    await store.removePush(c.get("userId"), parseEndpoint(await jsonBody(c)));
    return c.json(await devices(c));
  });
  app.post("/api/push/test", async (c) => {
    if (!push.test) return c.json({ error: notSetUp }, 503);
    const r = await push.test(c.get("userId"), c.get("household"));
    return c.json({ sent: r.sent, dropped: r.dropped, failed: r.failed, ...(await devices(c)) });
  });

  // --- the stock and the shopping list ---

  mountStock(app, store);

  // --- the plants' Bluetooth soil sensors ---

  mountReadings(app, store);

  // --- the health record: the ailments' catalogue, each plant's episodes ---

  mountHealth(app, store);

  // --- the Claude features: identification, diagnosis and chat ---

  mountAi(app, store, ai);

  // --- the shared household: members, roles, invitations ---

  mountHousehold(app, store, { origin: labelOrigin, invites });

  // --- the account's data: everything of the household's, as JSON ---

  app.get("/api/account/export", async (c) => {
    const h = c.get("household");
    const userId = c.get("userId");
    c.header("Content-Disposition", 'attachment; filename="plantes-export.json"');
    return c.json({
      format: "plantes-export/1",
      exportedAt: new Date().toISOString(),
      user: { id: userId, displayName: await store.displayName(userId) },
      household: { id: h.id, name: h.name, timeZone: h.timeZone },
      settings: await store.getSettings(h),
      // the passkeys without their keys: when and on what device, never the key itself
      passkeys: (await passkeysOf(userId)).map((p) => ({ deviceLabel: p.deviceLabel, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt })),
      // the devices that receive the reminder, without their endpoints or keys
      pushDevices: await store.pushDevices(userId),
      ...(await store.exportData(h)),
    });
  });

  return app;
}

/** The last routes: an unknown /api/ path answers 404 as JSON. */
export function apiNotFound(app: Hono): void {
  app.all("/api/*", (c) => c.json({ error: "no such route" }, 404));
}
