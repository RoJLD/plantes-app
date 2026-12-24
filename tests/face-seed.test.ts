// The artifact face's seed (kit.json artifact, hub-apps ADR-059): `hub.ps1 artifact plantes` starts the server on a
// throwaway store, where the new household gets the app's invented samples (src/store/samples.ts), posts the stock of
// fixtures/face-seed/, then records the page's reads. The stock must still be accepted, and every read the face records
// must answer, or the face would show less than its seed says.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import { createPlantes } from "../src/api/plantes.ts";
import { readProfile } from "../src/node/profile.ts";
import { memoryBlobs } from "../src/store/blobs.ts";
import { SAMPLES } from "../src/store/samples.ts";
import { memoryDb } from "./helpers.ts";

const ROOT = join(import.meta.dirname, "..");
const kit = JSON.parse(readFileSync(join(ROOT, "kit.json"), "utf8"));
const rec = kit.artifact.record;

type Path = string | { each: string; key: string; path: string };

describe("the artifact face's seed", () => {
  it("is a sandbox record on a throwaway store, local, the host's keys and links blanked", () => {
    expect(rec.source).toBe("sandbox");
    expect(rec.env.PLANTES_DB).toContain("{tmp}");
    expect(rec.env.PLANTES_BLOBS).toContain("{tmp}");
    expect(rec.env.PLANTES_AUTH).toBe("local");
    // the install's profile would win over an empty variable (envWithProfile drops them): one that does not exist
    expect(rec.env.PLANTES_PROFILE).toBe("{tmp}/profile.json");
    expect(readProfile(join(ROOT, "data", "no-such-profile.json"))).toEqual({ profile: "local" });
    expect(rec.env.PLANTES_REMINDERS).toBe("off");
    for (const k of ["ANTHROPIC_API_KEY", "PLANTES_VAPID_PRIVATE_KEY", "PLANTES_VAPID_PUBLIC_KEY", "MAISON_ZONES_URL", "MAISON_ZONES_TOKEN", "PLANTES_PUBLIC_ORIGIN", "PLANTES_VIA_HOST", "PLANTES_ADOPT_LOCAL"]) expect(rec.env[k], k).toBe("");
  });

  it("gives the samples and the posted stock; every recorded read answers", async () => {
    // the local mode as the Node server builds it, the samples on (the server's default)
    const app = createPlantes({ db: sqliteDb(memoryDb()), auth: { mode: "local", userId: "local", displayName: "Moi" }, blobs: memoryBlobs() });
    const call = (method: string, path: string, body?: string) =>
      app.request(path, { method, headers: { host: "127.0.0.1:8800", ...(body && { "content-type": "application/json" }) }, ...(body && { body }) });
    for (const s of rec.seed as { post: string; file: string }[]) {
      const res = await call("POST", s.post, readFileSync(join(ROOT, s.file), "utf8"));
      expect(res.status, s.file).toBe(201);
    }
    const plants = (await (await call("GET", "/api/plants")).json()) as { nom: string; sample: boolean }[];
    expect(plants.map((p) => p.nom).sort()).toEqual(SAMPLES.map((s) => s.nom).sort());
    expect(plants.every((p) => p.sample)).toBe(true);
    const stock = (await (await call("GET", "/api/stock")).json()) as { items: unknown[]; courses: unknown[] };
    expect(stock.items).toHaveLength(rec.seed.length);
    expect(stock.courses.length).toBeGreaterThan(0);
    for (const p of rec.paths as Path[]) {
      if (typeof p === "string") {
        expect((await call("GET", p)).status, p).toBe(200);
        continue;
      }
      const list = (await (await call("GET", p.each)).json()) as Record<string, string>[];
      for (const row of list) {
        const path = p.path.replace(`{${p.key}}`, encodeURIComponent(row[p.key]!));
        expect((await call("GET", path)).status, path).toBe(200);
      }
    }
  });
});
