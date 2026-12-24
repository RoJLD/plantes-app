import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { authFrom, buildServer, DEFAULT_PORT, hostAllowed, localHostAllowed, portFrom } from "../src/node/server.ts";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { Store } from "../src/store/store.ts";
import { memoryDb } from "./helpers.ts";

const PORT = 8800;

async function server() {
  const raw = memoryDb();
  const db = sqliteDb(raw);
  await new Store(db).ensureUser("local", "Moi");
  const webRoot = mkdtempSync(join(tmpdir(), "plantes-web-"));
  writeFileSync(join(webRoot, "index.html"), "<!doctype html><title>Plantes</title>");
  return buildServer({ db, auth: { mode: "local", userId: "local" }, port: PORT, samples: false, webRoot });
}

const get = (app: Awaited<ReturnType<typeof server>>, path: string, host = `127.0.0.1:${PORT}`) =>
  app.request(`http://${host}${path}`, { headers: { host } });

describe("the Node server", () => {
  it("answers only its own loopback host", async () => {
    const app = await server();
    expect((await get(app, "/api/health")).status).toBe(200);
    expect((await get(app, "/api/health", `localhost:${PORT}`)).status).toBe(200);
    expect((await get(app, "/api/health", "evil.example:80")).status).toBe(403);
    expect(localHostAllowed(`127.0.0.1:${PORT + 1}`, PORT)).toBe(false);
  });

  it("serves the page with its security headers, and the core's files for it", async () => {
    const app = await server();
    const page = await get(app, "/index.html");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    const core = await get(app, "/core/care.js");
    expect(core.status).toBe(200);
    expect(await core.text()).toContain("export function applyCheck");
    expect((await get(app, "/api/plants")).headers.get("content-security-policy")).toBeNull();
  });

  it("serves the real page: its shell, the service worker never cached, the manifest as a manifest", async () => {
    const raw = memoryDb();
    const app = buildServer({ db: sqliteDb(raw), auth: { mode: "local", userId: "local" }, port: PORT, samples: false });
    const page = await get(app, "/");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<h1>Mes plantes</h1>");
    const sw = await get(app, "/sw.js");
    expect(sw.headers.get("cache-control")).toBe("no-cache");
    expect(await sw.text()).toContain("/core/care.js");
    expect((await get(app, "/manifest.webmanifest")).headers.get("content-type")).toContain("application/manifest+json");
    expect((await get(app, "/devkit/devkit.js")).status).toBe(200);
    expect((await get(app, "/icons/icon-192.png")).status).toBe(200);
  });

  it("takes its port from --port, then PLANTES_PORT, then 8800, and refuses a bad one", () => {
    expect(portFrom(["--port", "9001"], { PLANTES_PORT: "9002" })).toBe(9001);
    expect(portFrom([], { PLANTES_PORT: "9002" })).toBe(9002);
    expect(portFrom([], {})).toBe(DEFAULT_PORT);
    expect(() => portFrom(["--port", "http"], {})).toThrow(/not a port/);
  });

  it("runs in the local mode by default, or with passkeys at localhost or the origin given", () => {
    expect(authFrom({})).toMatchObject({ mode: "local", userId: "local" });
    expect(authFrom({ PLANTES_AUTH: "passkey" }, 8793)).toMatchObject({ mode: "passkey", origin: "http://localhost:8793" });
    expect(authFrom({ PLANTES_AUTH: "passkey", PLANTES_ORIGIN: "https://plantes.example.ts.net" })).toMatchObject({ origin: "https://plantes.example.ts.net" });
    expect(() => authFrom({ PLANTES_AUTH: "passkey", PLANTES_ORIGIN: "https://plantes.example.ts.net/app" })).toThrow(/must be an origin/);
    expect(() => authFrom({ PLANTES_AUTH: "open" })).toThrow(/must be local or passkey/);
  });

  it("answers the passkey origin's host behind a proxy, and no other", () => {
    const auth = authFrom({ PLANTES_AUTH: "passkey", PLANTES_ORIGIN: "https://plantes.example.ts.net" });
    expect(hostAllowed("plantes.example.ts.net", PORT, auth)).toBe(true);
    expect(hostAllowed(`127.0.0.1:${PORT}`, PORT, auth)).toBe(true);
    expect(hostAllowed("evil.example", PORT, auth)).toBe(false);
    expect(hostAllowed("plantes.example.ts.net", PORT, authFrom({}))).toBe(false);
  });
});
