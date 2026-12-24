// Plantes on Node: the PWA (web/) and the API over a local SQLite store, on the hub kit's server
// (@hub/web-kit/server/node, hub-apps ADR-017): 127.0.0.1 only, the Host check, the page's guards, /auth/* rate limited.
//
//   pnpm dev                                  # http://127.0.0.1:8800/, one local user, data\plantes.db
//   pnpm dev -- --port 8793                   # how the hub's launcher passes the machine's port
//   $env:PLANTES_PORT = 8793; $env:PLANTES_DB = 'data\other.db'; pnpm dev
//   $env:PLANTES_AUTH = 'passkey'; pnpm dev   # passkey accounts at http://localhost:8800/ (WebAuthn refuses an IP)
//   $env:PLANTES_ORIGIN = 'https://<name>'    # the page's origin behind an HTTPS proxy (Tailscale serve)
//   $env:PLANTES_PUBLIC_ORIGIN = 'https://<name>'  # where pot labels link to (a phone's address), whatever the mode
//   $env:PLANTES_VIA_HOST = '<tailnet name>:8800'  # the Host an entry proxy sends through Tailscale serve (passkey mode)
//   $env:PLANTES_BLOBS = 'D:\plantes-blobs'     # where photos' files go (default: the store's folder, data\photos\...)
// data/profile.json (install.ps1 -Profile network) sets these for the network profile; the environment overrides it.
//   $env:PLANTES_PROFILE = '<file>'           # another profile file (a missing one: local); the artifact face's sandbox
//                                             # record names one in its throwaway folder (kit.json artifact, hub-apps ADR-059)
import { serveStatic } from "@hono/node-server/serve-static";
import { cspWith } from "@hub/web-kit/server";
import { buildServer as kitServer, hostAllowed as kitHostAllowed, portFrom as kitPortFrom, startServer } from "@hub/web-kit/server/node";
import type { SqlDb } from "@hub/web-kit/store";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { Hono } from "hono";
import { createPlantes, type AuthMode } from "../api/plantes.ts";
import { connectPlantesBus, startRoundPublisher, type BusLink } from "../bus/link.ts";
import { startFocusLink } from "../bus/focus.ts";
import { aiFrom, type Ai } from "../claude/claude.ts";
import { connectMaisonZones, startZonesSync, type ZonesLink } from "../maison/zones.ts";
import { startReminders } from "../push/reminders.ts";
import { type Vapid, vapidFrom } from "../push/webpush.ts";
import type { BlobStore } from "../store/blobs.ts";
import { MIGRATIONS_DIR } from "../store/migrations.ts";
import { Store } from "../store/store.ts";
import { fileBlobs } from "./blobs-file.ts";
import { envWithProfile, readProfile } from "./profile.ts";

export const DEFAULT_PORT = 8800;
export const LOCAL_USER = "local";
const REPO = join(import.meta.dirname, "..", "..");
export const WEB_ROOT = join(REPO, "web");
export const CORE_ROOT = join(REPO, "src", "core");
export const DEVKIT_ROOT = join(REPO, "devkit");

/** The page's policy: the kit's, with images from blobs (the photos' previews). */
export const CSP = cspWith({ "img-src": ["blob:"] });

export function localHostAllowed(host: string | undefined, port: number): boolean {
  return kitHostAllowed(host, port);
}

/**
 * The Host headers the server answers: its loopback names, and the passkey origin's host, with or without its port (an
 * HTTPS proxy such as Tailscale serve may pass the name it was reached at, with the port or not); in passkey mode also
 * `via`, the tailnet name Tailscale serve answers (PLANTES_VIA_HOST), which an entry proxy must send as the Host since
 * Tailscale serve answers no other name.
 */
export function hostAllowed(host: string | undefined, port: number, auth: AuthMode, via?: string): boolean {
  return kitHostAllowed(host, port, allowedHostsFor(auth, via));
}

/** The Host headers besides the loopback names, for the kit's server: none in local mode. */
export function allowedHostsFor(auth: AuthMode, via?: string): string[] {
  if (auth.mode !== "passkey") return [];
  const u = new URL(auth.origin);
  return [...new Set([u.host, u.hostname, ...(via === undefined ? [] : [via])])];
}

/** The tailnet host an entry proxy reaches the server by (PLANTES_VIA_HOST, `name:port`), or none. */
export function viaHostFrom(env: Record<string, string | undefined>): string | undefined {
  const v = env.PLANTES_VIA_HOST;
  if (v === undefined || v === "") return undefined;
  if (!/^[a-z0-9.-]+:\d+$/i.test(v)) throw new Error(`plantes: PLANTES_VIA_HOST must be a host:port such as pc.tailnet.example:8800, not ${v}`);
  return v;
}

/** The auth mode from the environment: local by default; passkey with its origin (http://localhost:<port> unless set). */
export function authFrom(env: Record<string, string | undefined>, port: number = DEFAULT_PORT): AuthMode {
  const mode = env.PLANTES_AUTH ?? "local";
  if (mode === "local") return { mode: "local", userId: LOCAL_USER, displayName: "Moi" };
  if (mode === "passkey") {
    const origin = env.PLANTES_ORIGIN ?? `http://localhost:${port}`;
    if (!/^https?:\/\/[^/]+$/.test(origin)) throw new Error(`plantes: PLANTES_ORIGIN must be an origin such as https://host, not ${origin}`);
    const signup = env.PLANTES_SIGNUP ?? "open";
    if (signup !== "open" && signup !== "first") throw new Error(`plantes: PLANTES_SIGNUP must be open or first, not ${signup}`);
    return { mode: "passkey", origin, signup };
  }
  throw new Error(`plantes: PLANTES_AUTH must be local or passkey, not ${mode}`);
}

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** serveStatic takes a root relative to the working directory: the server may start from anywhere. */
const rel = (dir: string) => relative(process.cwd(), dir) || ".";

/**
 * Plantes' server: its routes on the kit's (the Host check with the passkey origin's host and the entry proxy's, the
 * page's guards and CSP, the service worker uncached, /core and /devkit, the page).
 */
export function buildServer({ db, auth, port, blobs, samples = true, webRoot = WEB_ROOT, labelOrigin, adoptFrom, viaHost, store, bus, maison, vapid, onWrite, ai }: {
  db: SqlDb; auth: AuthMode; port: number; blobs?: BlobStore; samples?: boolean; webRoot?: string; labelOrigin?: string; adoptFrom?: string; viaHost?: string;
  store?: Store;
  /** the Claude features (ANTHROPIC_API_KEY, SPEC §6) */
  ai?: Ai;
  /** the hub's bus link, for GET /api/bus and the waterings it announces */
  bus?: BusLink;
  /** Maison's zones, for GET /api/maison/zones */
  maison?: ZonesLink;
  /** the daily reminder's VAPID identity */
  vapid?: Vapid;
  /** called after each API write that succeeded (the round may have changed) */
  onWrite?: () => void;
}): Hono {
  const routes = new Hono();
  if (onWrite) {
    routes.use("/api/*", async (c, next) => {
      await next();
      if (WRITES.has(c.req.method) && c.res.status < 400) onWrite();
    });
  }
  routes.route("/", createPlantes({ db, auth, blobs, samples, labelOrigin, adoptFrom, bus, maison, ...(vapid && { vapid }), ...(store && { store }), ...(ai && { ai }) }));
  // A pot label's link (/p/<id>) opens the page, which shows that plant's card (SPEC §5.5).
  routes.get("/p/*", serveStatic({ root: rel(webRoot), path: "index.html" }));
  // An invitation's link (/i/<token>) opens the page, which offers to join the household (SPEC §5.11).
  routes.get("/i/*", serveStatic({ root: rel(webRoot), path: "index.html" }));
  return kitServer({
    routes,
    port,
    webRoot,
    // The page imports the care rules from the same files the API runs (ADR « architecture »).
    mounts: [{ prefix: "/core", dir: CORE_ROOT }, { prefix: "/devkit", dir: DEVKIT_ROOT }],
    allowedHosts: allowedHostsFor(auth, viaHost),
    csp: CSP,
  });
}

/**
 * The daily reminder's VAPID identity: PLANTES_VAPID_PUBLIC_KEY and PLANTES_VAPID_PRIVATE_KEY (pnpm vapid-keys), and a
 * contact, PLANTES_VAPID_SUBJECT, else the app's https origin; none when no key is set (the reminders are off).
 */
export function vapidFromEnv(env: Record<string, string | undefined>, origin?: string): Vapid | undefined {
  const pub = env.PLANTES_VAPID_PUBLIC_KEY, priv = env.PLANTES_VAPID_PRIVATE_KEY;
  if (!pub && !priv) return undefined;
  if (!pub || !priv) throw new Error("plantes: PLANTES_VAPID_PUBLIC_KEY and PLANTES_VAPID_PRIVATE_KEY go together (pnpm vapid-keys)");
  const subject = env.PLANTES_VAPID_SUBJECT || (origin?.startsWith("https://") ? origin : "");
  if (!subject) throw new Error("plantes: set PLANTES_VAPID_SUBJECT (a mailto: or https: contact): the app has no https origin to name");
  try {
    return vapidFrom(pub, priv, subject);
  } catch (e) {
    throw new Error(`plantes: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
}

/** Who runs the reminder's passes: the server every 15 minutes (PLANTES_REMINDERS=timer, the default), or the host's scheduler (off). */
export function remindersFrom(env: Record<string, string | undefined>): "timer" | "off" {
  const v = env.PLANTES_REMINDERS ?? "timer";
  if (v !== "timer" && v !== "off") throw new Error(`plantes: PLANTES_REMINDERS must be timer or off, not ${v}`);
  return v;
}

/** The origin pot labels link to: PLANTES_PUBLIC_ORIGIN (the HTTPS address a phone reaches), else none (the mode's). */
export function labelOriginFrom(env: Record<string, string | undefined>): string | undefined {
  const o = env.PLANTES_PUBLIC_ORIGIN;
  if (o === undefined || o === "") return undefined;
  if (!/^https?:\/\/[^/]+$/.test(o)) throw new Error(`plantes: PLANTES_PUBLIC_ORIGIN must be an origin such as https://host, not ${o}`);
  return o;
}

/** The folder photos' files go under: PLANTES_BLOBS, else the store's own folder (data/, so data/photos/<household>/...). */
export function blobsDirFrom(env: Record<string, string | undefined>, dbPath: string): string {
  const d = env.PLANTES_BLOBS;
  return d === undefined || d === "" ? dirname(dbPath) : resolve(d);
}

/** The port: `--port N` on the command line, else PLANTES_PORT, else 8800 (the kit's reading). */
export function portFrom(argv: string[], env: Record<string, string | undefined>): number {
  return kitPortFrom(argv, env, { envVar: "PLANTES_PORT", fallback: DEFAULT_PORT, name: "plantes" });
}

export async function main(): Promise<void> {
  // The install's profile (data/profile.json, or PLANTES_PROFILE) gives the defaults; the environment overrides them.
  const profile = readProfile(process.env.PLANTES_PROFILE || undefined);
  const env = envWithProfile(process.env, profile);
  const port = portFrom(process.argv.slice(2), env);
  const auth = authFrom(env, port);
  const adoptFrom = env.PLANTES_ADOPT_LOCAL === "1" ? LOCAL_USER : undefined;
  const dbPath = resolve(env.PLANTES_DB ?? "data/plantes.db");
  mkdirSync(dirname(dbPath), { recursive: true });

  const sqlite = openSqlite(dbPath);
  const applied = migrate(sqlite, MIGRATIONS_DIR);
  const db = sqliteDb(sqlite);

  const blobsDir = blobsDirFrom(env, dbPath);
  const blobs = fileBlobs(blobsDir);
  const store = new Store(db, undefined, undefined, blobs);

  // The hub's bus (SPEC §5.8): off without HUB_BUS_URL; the round kept current while the server runs.
  const log = (line: string) => console.log(line);
  const bus = await connectPlantesBus({ env, log });
  const rounds = bus.status().enabled ? startRoundPublisher({ store, bus, log }) : null;
  // App Focus (SPEC §5.8.1): after a finished session, the round proposed for the break on hub/plantes/pause
  if (bus.status().enabled) startFocusLink({ store, bus, log });
  // Maison's zones (SPEC §5.9): off without MAISON_ZONES_URL or MAISON_ZONES_TOKEN; read every 15 minutes.
  const maison = connectMaisonZones({ env, log });
  const zones = maison.status().enabled ? startZonesSync({ store, link: maison, log, onLinked: () => void rounds?.poke() }) : null;
  // The daily reminder (SPEC §5.6): its keys from the environment; the server's own passes unless the host's scheduler runs them.
  const labelOrigin = labelOriginFrom(env);
  const vapid = vapidFromEnv(env, labelOrigin ?? (auth.mode === "passkey" ? auth.origin : undefined));
  const reminders = remindersFrom(env);
  if (vapid && reminders === "timer") startReminders({ store, vapid, log });
  const onWrite = rounds || zones ? () => {
    void zones?.poke();
    void rounds?.poke();
  } : undefined;

  // The Claude features (SPEC §6): on with the host's ANTHROPIC_API_KEY, which only the SDK reads
  const ai = aiFrom(env);
  startServer({ fetch: buildServer({ db, auth, port, blobs, labelOrigin, adoptFrom, viaHost: viaHostFrom(env), store, bus, maison, ...(vapid && { vapid }), onWrite, ai }).fetch, port }, () => {
    console.log(ai.ask ? `plantes: Claude on (identify ${ai.models.identify}, ${ai.cap} calls a day per user and feature)` : `plantes: Claude off (${ai.why})`);
    console.log(`plantes: profile ${profile.profile}; ${dbPath} (${applied.length ? `migrated ${applied.join(", ")}` : "schema current"}); photos under ${blobsDir}`);
    console.log(auth.mode === "local" ? `plantes: http://127.0.0.1:${port}/  (one local user)` : `plantes: ${auth.origin}/  (passkey accounts)`);
    console.log(rounds ? `plantes: the hub's bus at ${env.HUB_BUS_URL}, the round on hub/plantes/etat/tournee, a pause proposed after App Focus's sessions` : `plantes: the hub's bus off (${bus.status().why})`);
    console.log(`plantes: daily reminder ${vapid ? (reminders === "timer" ? "on, every 15 minutes" : "on, run by the host's scheduler") : "off (no VAPID keys)"}`);
    console.log(zones ? "plantes: Maison's zones read every 15 minutes (GET /api/maison/zones)" : `plantes: Maison's zones off (${maison.status().why})`);
  });
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  await main();
}
