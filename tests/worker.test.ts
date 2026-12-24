import { describe, expect, it } from "vitest";
import worker from "../src/worker.ts";
import { fakeD1, memoryDb } from "./helpers.ts";

describe("the Workers entry", () => {
  const env = { DB: fakeD1(memoryDb()), PLANTES_ORIGIN: "https://plantes.example.org" };

  it("answers its health over D1", async () => {
    const res = await worker.fetch(new Request("https://plantes.example.org/api/health"), env);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("asks for a passkey session, refuses a write from another origin, and serves nothing without its origin", async () => {
    expect((await worker.fetch(new Request("https://plantes.example.org/api/plants"), env)).status).toBe(401);
    expect(await (await worker.fetch(new Request("https://plantes.example.org/auth/me"), env)).json()).toEqual({ mode: "passkey", user: null });
    const foreign = new Request("https://plantes.example.org/auth/login/options", { method: "POST", headers: { origin: "https://evil.example" } });
    expect((await worker.fetch(foreign, env)).status).toBe(403);
    expect((await worker.fetch(new Request("https://plantes.example.org/api/health"), { DB: env.DB })).status).toBe(500);
  });
});
