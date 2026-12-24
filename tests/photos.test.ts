import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as care from "../src/core/care.js";
import { todayIn } from "../src/core/days.js";
import { checkPhoto, jpegSize, MAX_PHOTO_BYTES, webpSize } from "../src/api/image.ts";
import { createPlantes } from "../src/api/plantes.ts";
import { fileBlobs, typeOfKey } from "../src/node/blobs-file.ts";
import { blobsDirFrom, buildServer } from "../src/node/server.ts";
import { checkKey, memoryBlobs, r2Blobs } from "../src/store/blobs.ts";
import { d1Db } from "@hub/web-kit/store";
import { sqliteDb } from "@hub/web-kit/store/sqlite";
import type { Photo, PlantView } from "../src/store/store.ts";
import worker from "../src/worker.ts";
import { comparePair, coverCrop, DEFAULT_ASPECT, fitSize, photoAspect, photoCaption, photoSrc } from "../web/logic.js";
import { createApi } from "../web/api.js";
import { ALICE, BOB, FERN, fakeD1, fakeR2, jpegBytes, localApp, memoryDb, testApp, TODAY } from "./helpers.ts";

/** A WebP header of each kind: lossy (VP8), lossless (VP8L), extended (VP8X). */
function webp(kind: "VP8 " | "VP8L" | "VP8X", w: number, h: number): Uint8Array {
  const b = new Uint8Array(40);
  b.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
  b.set([..."WEBP"].map((c) => c.charCodeAt(0)), 8);
  b.set([...kind].map((c) => c.charCodeAt(0)), 12);
  if (kind === "VP8 ") {
    b.set([0x9d, 0x01, 0x2a, w & 0xff, w >> 8, h & 0xff, h >> 8], 23);
  } else if (kind === "VP8L") {
    const bits = (w - 1) | ((h - 1) << 14);
    b.set([0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff], 20);
  } else {
    b.set([(w - 1) & 0xff, ((w - 1) >> 8) & 0xff, (w - 1) >> 16, (h - 1) & 0xff, ((h - 1) >> 8) & 0xff, (h - 1) >> 16], 24);
  }
  return b;
}

describe("a posted photo's check", () => {
  it("reads a JPEG's and a WebP's dimensions from their own bytes", () => {
    expect(jpegSize(jpegBytes(1000, 750))).toEqual({ width: 1000, height: 750 });
    expect(jpegSize(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull();
    expect(jpegSize(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    expect(webpSize(webp("VP8 ", 1000, 750))).toEqual({ width: 1000, height: 750 });
    expect(webpSize(webp("VP8L", 640, 480))).toEqual({ width: 640, height: 480 });
    expect(webpSize(webp("VP8X", 1000, 1333))).toEqual({ width: 1000, height: 1333 });
  });

  it("accepts a JPEG or a WebP within the limits, and refuses anything else with the field at fault", () => {
    expect(checkPhoto(jpegBytes(750, 1000), "image/jpeg")).toEqual({ contentType: "image/jpeg", ext: "jpg", width: 750, height: 1000 });
    expect(checkPhoto(webp("VP8X", 1000, 750), "image/webp; charset=binary")).toMatchObject({ ext: "webp" });
    const refused = (bytes: Uint8Array, type: string | undefined) => {
      try {
        checkPhoto(bytes, type);
        return null;
      } catch (e) {
        return (e as { field: string }).field;
      }
    };
    expect(refused(jpegBytes(100, 100), "image/png")).toBe("content-type");
    expect(refused(jpegBytes(100, 100), undefined)).toBe("content-type");
    expect(refused(new Uint8Array(), "image/jpeg")).toBe("body");
    expect(refused(webp("VP8X", 100, 100), "image/jpeg")).toBe("body"); // the bytes say otherwise
    expect(refused(jpegBytes(3000, 2000), "image/jpeg")).toBe("body"); // not resized
    expect(refused(jpegBytes(8, 8), "image/jpeg")).toBe("body"); // too small
    expect(refused(jpegBytes(100, 100, MAX_PHOTO_BYTES), "image/jpeg")).toBe("body"); // too heavy
  });
});

describe("the blob stores", () => {
  it("refuse a key that leaves its folder", () => {
    expect(checkKey("photos/h1/p1.jpg")).toBe("photos/h1/p1.jpg");
    for (const bad of ["../x.jpg", "photos/../../x", "/abs", "photos//x", "a\\b", "photos/./x", ""]) expect(() => checkKey(bad)).toThrow();
  });

  it("keep, give back and remove bytes: memory, files, R2", async () => {
    const dir = mkdtempSync(join(tmpdir(), "plantes-blobs-"));
    const r2 = fakeR2();
    for (const blobs of [memoryBlobs(), fileBlobs(dir), r2Blobs(r2)]) {
      await blobs.put("photos/h1/p1.jpg", new Uint8Array([1, 2, 3]), "image/jpeg");
      expect(await blobs.get("photos/h1/p1.jpg")).toEqual({ bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg" });
      expect(await blobs.get("photos/h1/none.jpg")).toBeNull();
      await blobs.delete(["photos/h1/p1.jpg", "photos/h1/none.jpg"]);
      expect(await blobs.get("photos/h1/p1.jpg")).toBeNull();
    }
    expect(r2.objects.size).toBe(0);
    expect(typeOfKey("photos/h/p.webp")).toBe("image/webp");
  });

  it("put the Node host's files beside its store unless PLANTES_BLOBS says where", () => {
    expect(blobsDirFrom({}, join("x", "data", "plantes.db"))).toBe(join("x", "data"));
    expect(blobsDirFrom({ PLANTES_BLOBS: "" }, join("x", "data", "plantes.db"))).toBe(join("x", "data"));
    expect(blobsDirFrom({ PLANTES_BLOBS: join(tmpdir(), "elsewhere") }, "data/plantes.db")).toBe(join(tmpdir(), "elsewhere"));
  });
});

/** Posts a photo as the page does: the image as the body, under its own type. */
const post = (app: { request: (p: string, i: RequestInit) => Response | Promise<Response> }, plantId: string, bytes: Uint8Array, user: string | null = ALICE, type = "image/jpeg") =>
  app.request(`/api/plants/${plantId}/photos`, {
    method: "POST",
    headers: { "content-type": type, ...(user ? { "x-test-user": user } : {}) },
    body: bytes as Uint8Array<ArrayBuffer>,
  });

describe("the photo API", () => {
  it("stores a photo as a blob, lists it, serves it and notes it in the history, on the household's day", async () => {
    const { app, json, call, blobs } = await testApp();
    const plant = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    expect(plant.photoId).toBeNull();
    const res = await post(app, plant.id, jpegBytes(750, 1000));
    expect(res.status).toBe(201);
    const photo = (await res.json()) as Photo;
    expect(photo).toMatchObject({ plantId: plant.id, date: TODAY, contentType: "image/jpeg", width: 750, height: 1000, url: `/api/photos/${photo.id}` });
    const household = (await json<{ id: string }[]>("GET", "/api/plants")).body;
    expect(blobs!.keys()).toEqual([expect.stringMatching(new RegExp(`^photos/[^/]+/${photo.id}\\.jpg$`))]);
    expect(household[0]).toMatchObject({ photoId: photo.id });
    expect((await json<Photo[]>("GET", `/api/plants/${plant.id}/photos`)).body.map((p) => p.id)).toEqual([photo.id]);
    const img = await call("GET", photo.url);
    expect(img.status).toBe(200);
    expect(img.headers.get("content-type")).toBe("image/jpeg");
    expect(img.headers.get("cache-control")).toContain("private");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(jpegBytes(750, 1000));
    expect((await json<{ type: string; photoId: string }[]>("GET", `/api/plants/${plant.id}/events`)).body[0]).toMatchObject({ type: "photo", photoId: photo.id });
  });

  it("refuses a photo that is not a resized JPEG or WebP with 400 and stores nothing", async () => {
    const { app, json, blobs } = await testApp();
    const id = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    expect(await (await post(app, id, jpegBytes(100, 100), ALICE, "image/gif")).json()).toMatchObject({ field: "content-type" });
    expect((await post(app, id, new TextEncoder().encode("<svg/>"))).status).toBe(400);
    expect((await post(app, id, jpegBytes(4000, 3000))).status).toBe(400);
    expect(await (await post(app, id, jpegBytes(100, 100, MAX_PHOTO_BYTES))).json()).toMatchObject({ field: "body" });
    // streamed, with no declared length: refused while it is read
    const big = jpegBytes(100, 100, MAX_PHOTO_BYTES);
    const stream = new ReadableStream({
      start(ctl) {
        for (let i = 0; i < big.length; i += 65536) ctl.enqueue(big.subarray(i, i + 65536));
        ctl.close();
      },
    });
    const streamed = await app.request(`/api/plants/${id}/photos`, { method: "POST", headers: { "content-type": "image/jpeg", "x-test-user": ALICE }, body: stream, duplex: "half" } as RequestInit);
    expect(streamed.status).toBe(400);
    expect(blobs!.keys()).toEqual([]);
    expect((await json<Photo[]>("GET", `/api/plants/${id}/photos`)).body).toEqual([]);
  });

  it("keeps each household's photos to itself, and asks for a user", async () => {
    const { app, json, call } = await testApp();
    const id = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    const photo = (await (await post(app, id, jpegBytes(750, 1000))).json()) as Photo;
    expect((await post(app, id, jpegBytes(750, 1000), BOB)).status).toBe(404);
    expect((await post(app, id, jpegBytes(750, 1000), null)).status).toBe(401);
    expect((await call("GET", photo.url, BOB)).status).toBe(404);
    expect((await call("GET", photo.url, null)).status).toBe(401);
    expect((await call("GET", `/api/plants/${id}/photos`, BOB)).status).toBe(404);
    expect((await call("DELETE", photo.url, BOB)).status).toBe(404);
    expect((await call("GET", photo.url)).status).toBe(200);
  });

  it("deletes a photo, its history line and its blob; a plant's deletion takes its photos' blobs", async () => {
    const { app, json, call, blobs } = await testApp();
    const id = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    const first = (await (await post(app, id, jpegBytes(750, 1000))).json()) as Photo;
    const second = (await (await post(app, id, jpegBytes(750, 1000))).json()) as Photo;
    expect((await json<PlantView>("GET", `/api/plants/${id}`)).body.photoId).toBe(second.id);
    expect((await call("DELETE", second.url)).status).toBe(204);
    expect((await call("GET", second.url)).status).toBe(404);
    expect((await json<PlantView>("GET", `/api/plants/${id}`)).body.photoId).toBe(first.id);
    expect((await json<{ type: string }[]>("GET", `/api/plants/${id}/events`)).body.filter((e) => e.type === "photo")).toHaveLength(1);
    expect(blobs!.keys()).toHaveLength(1);
    expect((await call("DELETE", `/api/plants/${id}`)).status).toBe(204);
    expect(blobs!.keys()).toEqual([]);
  });

  it("removes the examples' photos with the examples, and exports the photos' rows", async () => {
    const { app, json, blobs } = await testApp({ samples: true });
    const sample = (await json<PlantView[]>("GET", "/api/plants")).body[0]!;
    await post(app, sample.id, jpegBytes(750, 1000));
    const mine = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    await post(app, mine, jpegBytes(750, 1000));
    const exported = (await json<{ photos: Photo[] }>("GET", "/api/account/export")).body;
    expect(exported.photos).toHaveLength(2);
    await json("POST", "/api/samples/clear");
    expect(blobs!.keys()).toHaveLength(1);
  });

  it("answers 503 to a photo where the host has no blob store", async () => {
    const { app, json, call } = await testApp({ blobs: null });
    const id = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body.id;
    expect((await post(app, id, jpegBytes(750, 1000))).status).toBe(503);
    expect((await call("GET", "/api/photos/x")).status).toBe(503);
    expect((await json("GET", `/api/plants/${id}/photos`)).body).toEqual([]);
  });

  it("erases the photos' blobs with the account's household", async () => {
    const { store, blobs } = await testApp();
    const h = await store.householdFor(BOB, { samples: false });
    const p = await store.createPlant(h, BOB, { nom: "x", espece: "", latin: "", piece: "", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true }, arrosageJours: 7, toxique: null, conseil: "" });
    await store.addPhoto(h, BOB, p.id, { contentType: "image/jpeg", ext: "jpg", width: 750, height: 1000 }, jpegBytes(750, 1000));
    expect(blobs!.keys()).toHaveLength(1);
    await store.deleteUser(BOB);
    expect(blobs!.keys()).toEqual([]);
  });
});

describe("the photo API on each host", () => {
  it("on Node: files under the blob folder, served with the page's headers, gone with the photo", async () => {
    const dir = mkdtempSync(join(tmpdir(), "plantes-photos-"));
    const app = buildServer({ db: sqliteDb(memoryDb()), auth: { mode: "local", userId: "local" }, port: 8800, samples: false, blobs: fileBlobs(dir) });
    const host = { host: "127.0.0.1:8800" };
    const plant = (await (await app.request("http://127.0.0.1:8800/api/plants", { method: "POST", headers: { ...host, "content-type": "application/json" }, body: JSON.stringify(FERN) })).json()) as PlantView;
    const res = await app.request(`http://127.0.0.1:8800/api/plants/${plant.id}/photos`, { method: "POST", headers: { ...host, "content-type": "image/jpeg" }, body: jpegBytes(750, 1000) as Uint8Array<ArrayBuffer> });
    expect(res.status).toBe(201);
    const photo = (await res.json()) as Photo;
    const [household] = readdirSync(join(dir, "photos"));
    expect(existsSync(join(dir, "photos", household!, `${photo.id}.jpg`))).toBe(true);
    const img = await app.request(`http://127.0.0.1:8800${photo.url}`, { headers: host });
    expect(img.headers.get("content-type")).toBe("image/jpeg");
    expect(img.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await app.request(`http://127.0.0.1:8800${photo.url}`, { method: "DELETE", headers: host })).status).toBe(204);
    expect(existsSync(join(dir, "photos", household!, `${photo.id}.jpg`))).toBe(false);
  });

  it("on Workers: D1 rows and R2 objects, the same routes; the entry asks for a session", async () => {
    const r2 = fakeR2();
    const app = createPlantes({ db: d1Db(fakeD1(memoryDb())), blobs: r2Blobs(r2), auth: { mode: "local", userId: "local" }, samples: false });
    const plant = (await (await app.request("/api/plants", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(FERN) })).json()) as PlantView;
    const res = await app.request(`/api/plants/${plant.id}/photos`, { method: "POST", headers: { "content-type": "image/webp" }, body: webp("VP8X", 1000, 750) as Uint8Array<ArrayBuffer> });
    expect(res.status).toBe(201);
    const photo = (await res.json()) as Photo;
    expect([...r2.objects.keys()]).toEqual([expect.stringMatching(new RegExp(`/${photo.id}\\.webp$`))]);
    expect([...r2.objects.values()][0]!.contentType).toBe("image/webp");
    expect((await app.request(photo.url)).headers.get("content-type")).toBe("image/webp");
    expect((await app.request(`/api/plants/${plant.id}`, { method: "DELETE" })).status).toBe(204);
    expect(r2.objects.size).toBe(0);
    const env = { DB: fakeD1(memoryDb()), PHOTOS: fakeR2(), PLANTES_ORIGIN: "https://plantes.example.org" };
    expect((await worker.fetch(new Request("https://plantes.example.org/api/photos/x"), env)).status).toBe(401);
  });
});

describe("the page's photo helpers", () => {
  it("resize to about 1000 px on the long side, never enlarging", () => {
    expect(fitSize(4032, 3024)).toEqual({ w: 1000, h: 750 });
    expect(fitSize(1080, 1920)).toEqual({ w: 563, h: 1000 });
    expect(fitSize(640, 480)).toEqual({ w: 640, h: 480 });
  });

  it("crop the camera's frame to the box it is shown in, as object-fit: cover does", () => {
    expect(coverCrop(1920, 1080, 3 / 4)).toEqual({ sx: 555, sy: 0, sw: 810, sh: 1080 });
    expect(coverCrop(1080, 1920, 3 / 4)).toEqual({ sx: 0, sy: 240, sw: 1080, sh: 1440 });
    expect(coverCrop(1000, 750, 4 / 3)).toEqual({ sx: 0, sy: 0, sw: 1000, sh: 750 });
  });

  it("frame a new photo like the previous one, portrait for the first", () => {
    expect(photoAspect({ width: 1000, height: 750 })).toBeCloseTo(4 / 3);
    expect(photoAspect(null)).toBe(DEFAULT_ASPECT);
  });

  it("compare the oldest with the newest by default, or the pair chosen, never one photo with itself", () => {
    const photos = [{ id: "c", date: "2026-12-20" }, { id: "b", date: "2026-12-10" }, { id: "a", date: "2026-12-01" }];
    expect(comparePair(photos.slice(0, 1), null, null)).toBeNull();
    expect(comparePair(photos, null, null)).toMatchObject({ before: { id: "a" }, after: { id: "c" } });
    expect(comparePair(photos, "b", "c")).toMatchObject({ before: { id: "b" }, after: { id: "c" } });
    expect(comparePair(photos, "c", "c")).toMatchObject({ before: { id: "c" }, after: { id: "b" } });
    expect(comparePair(photos, "gone", "gone")).toMatchObject({ before: { id: "a" }, after: { id: "c" } });
    expect(photoCaption(photos[0], photos[2])).toMatch(/20 déc\.? · J\+19$/);
    expect(photoCaption(photos[2], photos[2])).not.toContain("J+");
    expect(photoSrc({ photoId: "p 1" })).toBe("/api/photos/p%201");
    expect(photoSrc({ photoId: null })).toBeNull();
  });
});

describe("the page's client for photos", () => {
  it("sends a photo as its own body, lists and deletes it; offline it throws the network's refusal", async () => {
    const app = localApp(memoryDb());
    const net = { up: true };
    const fetchFn = async (url: string, init: RequestInit) => {
      if (!net.up) throw new TypeError("network down");
      return app.request(url, init);
    };
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
    const api = createApi({ care, today: (tz: string) => todayIn(tz, new Date()), fetch: fetchFn, storage });
    await api.load();
    const plant = await api.addPlant({ nom: "Fougère", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true } });
    const blob = new Blob([jpegBytes(750, 1000) as Uint8Array<ArrayBuffer>], { type: "image/jpeg" });
    const photo = await api.uploadPhoto(plant.id, blob);
    expect(photo).toMatchObject({ width: 750, height: 1000 });
    expect((await api.photos(plant.id)).map((p: { id: string }) => p.id)).toEqual([photo.id]);
    expect((await api.load()).plants[0].photoId).toBe(photo.id);
    net.up = false;
    await expect(api.uploadPhoto(plant.id, blob)).rejects.toMatchObject({ status: 0 });
    expect(store.get("plantes:outbox") ?? "[]").toBe("[]"); // a photo never enters the round's queue
    net.up = true;
    await expect(api.uploadPhoto(plant.id, new Blob(["nope"], { type: "image/png" }))).rejects.toMatchObject({ status: 400, field: "content-type" });
    expect(await api.deletePhoto(photo.id)).toBeNull();
    expect(await api.photos(plant.id)).toEqual([]);
  });
});
