// Plantes' whole HTTP app: who the caller is (one local user, or passkey accounts, SPEC §5.4), the account's
// erasure, then the user API; the same on Node and Workers. Taken from Radar's composition (src/api/radar.ts).
import { Hono, type Context } from "hono";
import { Accounts } from "../auth/accounts.ts";
import { passkeyAuth, type PasskeyConfig } from "../auth/passkeys.ts";
import type { BlobStore } from "../store/blobs.ts";
import type { SqlDb } from "@hub/web-kit/store";
import { Store } from "../store/store.ts";
import { sendTest } from "../push/reminders.ts";
import type { Fetch, Vapid } from "../push/webpush.ts";
import { apiNotFound, createApp, type AppBus, type AppDeps, type Auth } from "./app.ts";
import { InputError } from "./input.ts";

export type AuthMode = { mode: "local"; userId: string; displayName?: string } | ({ mode: "passkey" } & PasskeyConfig);

export interface PlantesDeps {
  db: SqlDb;
  auth: AuthMode;
  /** Where photos' images go (files on Node, R2 on Workers); none: the photo routes answer 503. */
  blobs?: BlobStore;
  store?: Store;
  accounts?: Accounts;
  samples?: boolean;
  /** The origin pot labels link to; the passkey origin by default in that mode, else the request's. */
  labelOrigin?: string;
  /** Passkey mode: a user whose household the first account takes (the network profile's local user). */
  adoptFrom?: string;
  /** The hub's bus link (Node only), for GET /api/bus and the waterings it announces. */
  bus?: AppBus;
  /** Maison's zones (Node only), for GET /api/maison/zones. */
  maison?: AppDeps["maison"];
  /** The daily reminder's VAPID identity (PLANTES_VAPID_*); without it the page says the reminders are not set up. */
  vapid?: Vapid;
  /** How push messages leave (the tests' stand-in for the push services). */
  pushFetch?: Fetch;
  /** The Claude features (SPEC §6, ANTHROPIC_API_KEY); off when not given. */
  ai?: AppDeps["ai"];
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function createPlantes({ db, auth, blobs, store = new Store(db, undefined, undefined, blobs ?? null), accounts = new Accounts(db), samples = true, labelOrigin, adoptFrom, bus, maison, vapid, pushFetch, ai }: PlantesDeps): Hono {
  const app = new Hono();
  // The sign-in routes refuse a bad input as the API does: 400 with the field at fault.
  app.onError((err, c) => {
    if (err instanceof InputError) return c.json({ error: err.message, field: err.field }, 400);
    console.error(err);
    return c.json({ error: "internal error" }, 500);
  });
  let who: Auth;
  let forget: (c: Context) => void = () => {};

  if (auth.mode === "passkey") {
    const pk = passkeyAuth(accounts, auth);
    // A write must come from the page's own origin (with the Lax session cookie, no other site can act for the user).
    app.use("*", async (c, next) => {
      if (MUTATING.has(c.req.method) && c.req.header("origin") !== pk.origin) return c.json({ error: "foreign origin" }, 403);
      return next();
    });
    app.route("/", pk.routes);
    who = pk.currentUser;
    forget = pk.forget;
  } else {
    // The local user's row is made on the first request, whatever store the app was given.
    let ready: Promise<void> | null = null;
    who = async () => {
      ready ??= store.ensureUser(auth.userId, auth.displayName ?? "Moi");
      await ready;
      return auth.userId;
    };
    app.get("/auth/me", async (c) =>
      c.json({ mode: "local", user: { id: await who(c), displayName: (await store.displayName(auth.userId)) ?? auth.displayName ?? "Moi" }, passkeys: [] }),
    );
  }

  // The account's erasure: the user, their passkeys and sessions, the households they alone belong to.
  app.delete("/api/account", async (c) => {
    const userId = await who(c);
    if (!userId) return c.json({ error: "sign in first" }, 401);
    if (auth.mode === "local") return c.json({ error: "the local user cannot be deleted; delete data\\plantes.db instead" }, 400);
    await store.deleteUser(userId);
    forget(c);
    return c.body(null, 204);
  });

  const origin = labelOrigin ?? (auth.mode === "passkey" ? auth.origin : undefined);
  app.route("/", createApp({ store, auth: who, samples, passkeysOf: (userId) => accounts.passkeysOf(userId), labelOrigin: origin, adoptFrom: auth.mode === "passkey" ? adoptFrom : undefined, bus, maison,
    invites: auth.mode === "passkey",
    ...(ai && { ai }),
    push: vapid
      ? { publicKey: vapid.publicKey, test: (userId, h) => sendTest({ store, vapid, ...(pushFetch && { fetch: pushFetch }), log: console.warn }, userId, h) }
      : { publicKey: null } }));
  apiNotFound(app);
  return app;
}
