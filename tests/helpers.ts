import type { DatabaseSync } from "node:sqlite";
import { createPlantes } from "../src/api/plantes.ts";
import { createApp, type PushApi } from "../src/api/app.ts";
import { memoryBlobs, type BlobStore, type R2Like } from "../src/store/blobs.ts";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../src/store/migrations.ts";
import { Store } from "../src/store/store.ts";
import { AiError, API_IMAGES, type AiRunner, type RunnerRequest } from "@hub/web-kit/ai";
import { aiFrom, type Ai, type ClaudeAnswer, type ClaudeRequest } from "../src/claude/claude.ts";

/**
 * A stand-in for the Claude API: it keeps each request and answers from `reply` (a text, a refusal, or a throw), so
 * the tests spend nothing and never need a key. `requests` are the SDK's (diagnosis, chat), `runs` the kit runner's
 * (the identification).
 */
export function fakeClaude(reply: (r: ClaudeRequest | RunnerRequest) => ClaudeAnswer | Promise<ClaudeAnswer> = () => ({ refused: false, text: "{}" }), env: Record<string, string> = {}) {
  const requests: ClaudeRequest[] = [];
  const runs: RunnerRequest[] = [];
  const runner: AiRunner = {
    name: "fake",
    images: API_IMAGES,
    async run(r) {
      runs.push(r);
      const a = await reply(r);
      if (a.refused) throw new AiError("refused", "Claude declined this input");
      return { text: a.text, truncated: false, modelTierApplied: r.modelTier };
    },
  };
  const ai: Ai = aiFrom(
    env,
    async (r) => {
      requests.push(r);
      return reply(r);
    },
    runner,
  );
  return { ai, requests, runs };
}

// Invented users for the tests (the repo's code and tests name no one).
export const ALICE = "user-alice";
export const BOB = "user-bob";

/** 10:00 UTC on 7 December 2026: 11:00 in Paris, so the households' today is 2026-12-07. */
export const NOW = new Date("2026-12-07T10:00:00Z");
export const TODAY = "2026-12-07";

export function memoryDb(): DatabaseSync {
  const db = openSqlite(":memory:");
  migrate(db, MIGRATIONS_DIR);
  return db;
}

export function counter(prefix = "id"): () => string {
  let n = 0;
  return () => `${prefix}-${String(++n).padStart(4, "0")}`;
}

export async function memoryStore(clock: { now: Date } = { now: NOW }, db: DatabaseSync = memoryDb(), blobs: BlobStore | null = memoryBlobs()): Promise<Store> {
  const store = new Store(sqliteDb(db), () => clock.now, counter(), blobs);
  await store.ensureUser(ALICE, "Alice");
  await store.ensureUser(BOB, "Bob");
  return store;
}

/** A plain plant's fields for POST /api/plants. */
export const FERN = { nom: "Fougère", espece: "Fougère de Boston", piece: "Salon", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true }, arrosageJours: 7 };

/** An app whose caller is the user named by the X-Test-User header (none: signed out); no samples unless asked. */
export async function testApp({ samples = false, clock = { now: NOW }, blobs = memoryBlobs(), push, ai }: { samples?: boolean; clock?: { now: Date }; blobs?: ReturnType<typeof memoryBlobs> | null; push?: PushApi; ai?: Ai } = {}) {
  const store = await memoryStore(clock, memoryDb(), blobs);
  const app = createApp({ store, auth: async (c) => c.req.header("x-test-user") ?? null, samples, ...(push && { push }), ...(ai && { ai }) });
  const call = async (method: string, path: string, user: string | null = ALICE, body?: unknown) =>
    app.request(path, {
      method,
      headers: { ...(user ? { "x-test-user": user } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
  const json = async <T = unknown>(method: string, path: string, user: string | null = ALICE, body?: unknown) => {
    const res = await call(method, path, user, body);
    return { status: res.status, body: (res.status === 204 ? null : await res.json()) as T };
  };
  return { app, store, call, json, clock, blobs };
}

/** The whole app in the local mode, as the Node server builds it. */
export function localApp(db: DatabaseSync = memoryDb()) {
  return createPlantes({ db: sqliteDb(db), auth: { mode: "local", userId: "local", displayName: "Moi" }, samples: false, blobs: memoryBlobs() });
}

/** An R2 bucket in memory, to run the R2 adapter in the tests. */
export function fakeR2(): R2Like & { objects: Map<string, { bytes: Uint8Array; contentType?: string }> } {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  return {
    objects,
    async put(key, value, options) {
      objects.set(key, { bytes: new Uint8Array(value), contentType: options?.httpMetadata?.contentType });
    },
    async get(key) {
      const o = objects.get(key);
      if (!o) return null;
      return { arrayBuffer: async () => o.bytes.slice().buffer as ArrayBuffer, httpMetadata: { contentType: o.contentType } };
    },
    async delete(keys) {
      for (const k of Array.isArray(keys) ? keys : [keys]) objects.delete(k);
    },
  };
}

/** The header of a JPEG of w × h (enough for the server's check: start, frame header, end). */
export function jpegBytes(w: number, h: number, pad = 0): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // start of image
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, // APP0 JFIF
    0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, // SOF0
    ...new Array(pad).fill(0),
    0xff, 0xd9, // end of image
  ]);
}
/** D1's prepared statements and batch over node:sqlite, to run the D1 adapter in the tests: the kit's. */
export { fakeD1 } from "@hub/web-kit/testing";
