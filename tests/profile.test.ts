import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createPlantes } from "../src/api/plantes.ts";
import { Accounts } from "../src/auth/accounts.ts";
import type { WebAuthnLib } from "../src/auth/passkeys.ts";
import { authFrom, hostAllowed, viaHostFrom } from "../src/node/server.ts";
import { envWithProfile, readProfile } from "../src/node/profile.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { Store } from "../src/store/store.ts";
import { counter, FERN, memoryDb, NOW } from "./helpers.ts";

const ORIGIN = "https://pc.example.ts.net:8800";

const file = (content: string) => {
  const dir = mkdtempSync(join(tmpdir(), "plantes-profile-"));
  const path = join(dir, "profile.json");
  writeFileSync(path, content);
  return path;
};

describe("the deploy profile", () => {
  it("is local without a file, network with its https origin, and refused when malformed", () => {
    expect(readProfile(join(tmpdir(), "no-such-dir-plantes", "profile.json"))).toEqual({ profile: "local" });
    expect(readProfile(file(JSON.stringify({ profile: "network", origin: ORIGIN })))).toEqual({ profile: "network", origin: ORIGIN });
    expect(readProfile(file('{"profile":"local"}'))).toEqual({ profile: "local" });
    // Windows PowerShell's Set-Content -Encoding utf8 starts the file with a byte-order mark.
    expect(readProfile(file(String.fromCharCode(0xfeff) + JSON.stringify({ profile: "network", origin: ORIGIN })))).toEqual({ profile: "network", origin: ORIGIN });
    expect(() => readProfile(file("{nope"))).toThrow(/not JSON/);
    expect(() => readProfile(file('{"profile":"network","origin":"http://pc:8800"}'))).toThrow(/https origin/);
    expect(() => readProfile(file('{"profile":"cloud"}'))).toThrow(/local or network/);
  });

  it("gives the network profile's environment: passkeys at its origin, labels to it, the local household adopted", () => {
    const env = envWithProfile({}, { profile: "network", origin: ORIGIN });
    expect(env).toEqual({ PLANTES_AUTH: "passkey", PLANTES_ORIGIN: ORIGIN, PLANTES_PUBLIC_ORIGIN: ORIGIN, PLANTES_ADOPT_LOCAL: "1", PLANTES_SIGNUP: "first" });
    expect(authFrom(env)).toEqual({ mode: "passkey", origin: ORIGIN, signup: "first" });
    expect(() => authFrom({ ...env, PLANTES_SIGNUP: "anyone" })).toThrow(/open or first/);
    // what the environment sets wins; an empty value does not
    expect(envWithProfile({ PLANTES_AUTH: "local", PLANTES_ORIGIN: "" }, { profile: "network", origin: ORIGIN })).toMatchObject({ PLANTES_AUTH: "local", PLANTES_ORIGIN: ORIGIN });
    expect(envWithProfile({ PLANTES_PORT: "9000" }, { profile: "local" })).toEqual({ PLANTES_PORT: "9000" });
  });

  it("answers the proxy's host with or without the port, and no other", () => {
    const auth = authFrom(envWithProfile({}, { profile: "network", origin: ORIGIN }));
    expect(hostAllowed("pc.example.ts.net:8800", 8800, auth)).toBe(true);
    expect(hostAllowed("pc.example.ts.net", 8800, auth)).toBe(true);
    expect(hostAllowed("127.0.0.1:8800", 8800, auth)).toBe(true);
    expect(hostAllowed("other.example.ts.net:8800", 8800, auth)).toBe(false);
    expect(hostAllowed(undefined, 8800, auth)).toBe(false);
  });

  it("behind an entry proxy, also answers the tailnet name Tailscale serve answers (via), which the proxy sends", () => {
    const entry = "https://plantes.entry.example";
    const via = "pc.tailnet.example:8800";
    const p = readProfile(file(JSON.stringify({ profile: "network", origin: entry, entry: true, via })));
    expect(p).toEqual({ profile: "network", origin: entry, via });
    const env = envWithProfile({}, p);
    expect(env.PLANTES_VIA_HOST).toBe(via);
    expect(viaHostFrom(env)).toBe(via);
    const auth = authFrom(env);
    expect(hostAllowed(via, 8800, auth, viaHostFrom(env))).toBe(true);
    expect(hostAllowed("plantes.entry.example", 8800, auth, viaHostFrom(env))).toBe(true);
    expect(hostAllowed("pc.tailnet.example", 8800, auth, viaHostFrom(env))).toBe(false);
    // without a via, the tailnet name is foreign; a local server never answers it
    expect(hostAllowed(via, 8800, auth)).toBe(false);
    expect(hostAllowed(via, 8800, authFrom({}), via)).toBe(false);
    expect(() => readProfile(file(JSON.stringify({ profile: "network", origin: entry, via: "http://pc" })))).toThrow(/host:port/);
    expect(() => viaHostFrom({ PLANTES_VIA_HOST: "pc" })).toThrow(/host:port/);
    expect(viaHostFrom({})).toBeUndefined();
  });
});

// The WebAuthn library stubbed (as in accounts.test.ts): enough to sign up.
let n = 0;
const lib = {
  generateRegistrationOptions: async () => ({ challenge: `reg-${++n}` }),
  verifyRegistrationResponse: async ({ response, expectedChallenge }: { response: { id: string; challenge: string }; expectedChallenge: string }) =>
    response.challenge === expectedChallenge
      ? { verified: true, registrationInfo: { credential: { id: response.id, publicKey: new Uint8Array([1]), counter: 0, transports: [] } } }
      : { verified: false },
} as unknown as WebAuthnLib;

describe("moving from the PC alone to the network profile", () => {
  it("gives the first passkey account the household the local user filled, and the next accounts their own", async () => {
    const raw = memoryDb();
    const db = sqliteDb(raw);
    const store = new Store(db, () => NOW, counter());
    // On the PC alone: the local user adds a plant.
    const local = createPlantes({ db, store, samples: false, auth: { mode: "local", userId: "local" } });
    const made = await local.request("/api/plants", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(FERN) });
    expect(made.status).toBe(201);
    // Then the network profile: passkey accounts, the local household adopted by the first one.
    let u = 0;
    const app = createPlantes({ db, store, accounts: new Accounts(db, () => NOW), samples: false, adoptFrom: "local", auth: { mode: "passkey", origin: ORIGIN, lib, newUserId: () => `user-${++u}` } });
    const signUp = async (name: string, cred: string) => {
      const o = await app.request("/auth/register/options", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ displayName: name }) });
      const challengeCookie = o.headers.getSetCookie().find((c) => c.startsWith("plantes_challenge="))!.split(";")[0]!;
      const { challenge } = (await o.json()) as { challenge: string };
      const v = await app.request("/auth/register/verify", { method: "POST", headers: { origin: ORIGIN, cookie: challengeCookie, "content-type": "application/json" }, body: JSON.stringify({ response: { id: cred, challenge } }) });
      return v.headers.getSetCookie().find((c) => c.startsWith("plantes_session="))!.split(";")[0]!;
    };
    const first = await signUp("Alice", "cred-a");
    const plants = (await (await app.request("/api/plants", { headers: { cookie: first } })).json()) as { nom: string }[];
    expect(plants.map((p) => p.nom)).toEqual(["Fougère"]);
    expect(await store.householdOf("local")).toBeNull();
    const second = await signUp("Bob", "cred-b");
    expect(await (await app.request("/api/plants", { headers: { cookie: second } })).json()).toEqual([]);
  });

  it("closes sign-up after the first account when signup is « first », and still lets that account add a passkey", async () => {
    const db = sqliteDb(memoryDb());
    const app = createPlantes({ db, samples: false, auth: { mode: "passkey", origin: ORIGIN, lib, signup: "first", newUserId: () => "user-1" } });
    const options = (cookie?: string, body: unknown = { displayName: "Alice" }) =>
      app.request("/auth/register/options", { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) });
    const o = await options();
    expect(o.status).toBe(200);
    const challengeCookie = o.headers.getSetCookie().find((c) => c.startsWith("plantes_challenge="))!.split(";")[0]!;
    const { challenge } = (await o.json()) as { challenge: string };
    const v = await app.request("/auth/register/verify", { method: "POST", headers: { origin: ORIGIN, cookie: challengeCookie, "content-type": "application/json" }, body: JSON.stringify({ response: { id: "cred-a", challenge } }) });
    const session = v.headers.getSetCookie().find((c) => c.startsWith("plantes_session="))!.split(";")[0]!;
    const closed = await options();
    expect(closed.status).toBe(403);
    expect(((await closed.json()) as { error: string }).error).toMatch(/inscriptions sont fermées/);
    expect((await options(session, {})).status).toBe(200); // another passkey for the signed-in account
  });
});
