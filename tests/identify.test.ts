import { describe, expect, it } from "vitest";
import { aiFrom, DEFAULT_MODEL, identifyEntry, identifyRunner, imageBlock } from "../src/claude/claude.ts";
import { IDENTIFY_INPUT, IDENTIFY_PROMPT, IDENTIFY_ROLE, identifyCall, parseIdentification } from "../src/claude/identify.ts";
import { ALICE, BOB, fakeClaude, jpegBytes, testApp } from "./helpers.ts";

// SPEC §6: identification by photo, the Claude API from the server with the host's key, its answer checked; a daily
// cap per user; off without a key. A fake client stands for the API: nothing is spent, no key is needed.

const ANSWER = {
  candidats: [
    { espece: "Monstera", latin: "Monstera deliciosa", confiance: 0.92 },
    { espece: "Philodendron", latin: "Philodendron bipinnatifidum", confiance: 1.7 },
    { espece: "", latin: "x", confiance: 0.1 },
    { espece: "Pothos", latin: "Epipremnum aureum", confiance: -1 },
    { espece: "Quatrième", latin: "", confiance: 0.01 },
  ],
  arrosage_jours: 8.4,
  lumiere: "moyenne",
  toxique_animaux: true,
  conseil: "Laisse sécher le dessus du terreau entre deux arrosages.",
};

const post = (app: Awaited<ReturnType<typeof testApp>>["app"], user: string | null, body: Uint8Array, type = "image/jpeg") =>
  app.request("/api/identify", { method: "POST", headers: { ...(user ? { "x-test-user": user } : {}), "content-type": type }, body: body as Uint8Array<ArrayBuffer> });

describe("an identification's answer", () => {
  it("is checked against its shape: three candidates at most, confidence 0..1, days 1 to 40", () => {
    expect(parseIdentification(JSON.stringify(ANSWER))).toEqual({
      candidats: [
        { espece: "Monstera", latin: "Monstera deliciosa", confiance: 0.92 },
        { espece: "Philodendron", latin: "Philodendron bipinnatifidum", confiance: 1 },
        { espece: "Pothos", latin: "Epipremnum aureum", confiance: 0 },
      ],
      arrosageJours: 8,
      lumiere: "moyenne",
      toxique: true,
      conseil: "Laisse sécher le dessus du terreau entre deux arrosages.",
    });
  });

  it("gives no candidate for a text that is not the JSON, and drops what is out of the contract", () => {
    expect(parseIdentification("Je ne vois pas de plante.")).toEqual({ candidats: [], arrosageJours: null, lumiere: null, toxique: null, conseil: "" });
    expect(parseIdentification('```json\n{"candidats":[],"arrosage_jours":90,"lumiere":"vive","toxique_animaux":"oui"}\n```'))
      .toEqual({ candidats: [], arrosageJours: null, lumiere: null, toxique: null, conseil: "" });
    expect(parseIdentification("{broken")).toMatchObject({ candidats: [] });
  });
});

describe("the Claude settings", () => {
  it("are off without the host's key, the current Opus by default, a model and a cap per setting", () => {
    expect(aiFrom({})).toMatchObject({ ask: null, why: "ANTHROPIC_API_KEY is not set on this server", cap: 20, models: { identify: DEFAULT_MODEL } });
    expect(DEFAULT_MODEL).toBe("claude-opus-5-5");
    const a = aiFrom({ PLANTES_ID_MODEL: "claude-haiku-5-5", PLANTES_AI_DAILY_CAP: "5" }, async () => ({ refused: false, text: "" }));
    expect(a).toMatchObject({ why: "", cap: 5, models: { identify: "claude-haiku-5-5", diagnosis: DEFAULT_MODEL, chat: DEFAULT_MODEL } });
    expect(() => aiFrom({ PLANTES_AI_DAILY_CAP: "lots" })).toThrow(/PLANTES_AI_DAILY_CAP/);
    expect(() => aiFrom({ PLANTES_CHAT_MODEL: "not a model!" })).toThrow(/PLANTES_CHAT_MODEL/);
  });

  it("send an image as base64 JPEG or WebP", () => {
    expect(imageBlock(new Uint8Array([1, 2, 3]), "image/jpeg")).toEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AQID" } });
    expect(imageBlock(new Uint8Array([255]), "image/webp").source).toMatchObject({ media_type: "image/webp", data: "/w==" });
  });
});

describe("the identification's runner (the kit's Claude API runner)", () => {
  it("sends the identify model, a low effort, the photo before the prompt, with the host's key", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Response.json({ content: [{ type: "text", text: JSON.stringify(ANSWER) }], stop_reason: "end_turn" });
    }) as unknown as typeof globalThis.fetch;
    const entry = identifyEntry(identifyRunner("test-key", "claude-sonnet-5-5", fetch));
    const answer = await entry.sample(IDENTIFY_INPUT, identifyCall({ mediaType: "image/jpeg", data: "AQID" }), ALICE);
    expect(parseIdentification(answer.text).candidats).toHaveLength(3);
    const body = JSON.parse(String(calls[0]!.init.body)) as { model: string; max_tokens: number; output_config: unknown; messages: { content: { type: string; text?: string; source?: unknown }[] }[] };
    expect((calls[0]!.init.headers as Record<string, string>)["x-api-key"]).toBe("test-key");
    expect(body).toMatchObject({ model: "claude-sonnet-5-5", max_tokens: 2000, output_config: { effort: "low" } });
    expect(body.messages[0]!.content.map((c) => c.type)).toEqual(["image", "text"]);
    expect(body.messages[0]!.content[0]!.source).toEqual({ type: "base64", media_type: "image/jpeg", data: "AQID" });
    expect(body.messages[0]!.content[1]!.text).toBe(IDENTIFY_INPUT);
  });

  it("is on with the host's key and off without it", () => {
    expect(aiFrom({ ANTHROPIC_API_KEY: "test-key" }).identify).not.toBeNull();
    expect(aiFrom({}).identify).toBeNull();
    expect(aiFrom({}, async () => ({ refused: false, text: "" })).identify).toBeNull();
  });
});

describe("POST /api/identify", () => {
  it("sends the photo and the prototype's prompt to the identify model, and answers the checked identification", async () => {
    const { ai, requests, runs } = fakeClaude(() => ({ refused: false, text: JSON.stringify(ANSWER) }), { PLANTES_ID_MODEL: "claude-sonnet-5-5" });
    const { app, json } = await testApp({ ai });
    expect((await json("GET", "/api/ai")).body).toEqual({ enabled: true, why: "", cap: 20, used: { identify: 0, diagnosis: 0, chat: 0 } });
    const res = await post(app, ALICE, jpegBytes(800, 600));
    expect(res.status).toBe(200);
    expect(((await res.json()) as { candidats: unknown[] }).candidats).toHaveLength(3);
    // through the kit's AI entry, not the SDK: the complex tier (the identify model), a low effort, the photo
    expect(requests).toHaveLength(0);
    expect(runs).toHaveLength(1);
    const r = runs[0]!;
    expect(r).toMatchObject({ modelTier: "complex", effort: "low" });
    expect(r.images).toHaveLength(1);
    expect(r.images[0]!.mediaType).toBe("image/jpeg");
    expect(Buffer.from(r.images[0]!.data, "base64")).toEqual(Buffer.from(jpegBytes(800, 600)));
    expect(r.messages).toEqual([{ role: "user", content: IDENTIFY_INPUT }]);
    expect(IDENTIFY_INPUT.startsWith(IDENTIFY_ROLE) && IDENTIFY_INPUT.endsWith(IDENTIFY_PROMPT)).toBe(true);
    expect(((await json<{ used: { identify: number } }>("GET", "/api/ai")).body).used.identify).toBe(1);
  });

  it("is off without the key (503), refuses what is not a photo (400) and a signed-out caller (401)", async () => {
    const off = await testApp();
    expect((await post(off.app, ALICE, jpegBytes(800, 600))).status).toBe(503);
    expect((await off.json("GET", "/api/ai")).body).toMatchObject({ enabled: false, why: "ANTHROPIC_API_KEY is not set on this server" });
    const { ai, requests } = fakeClaude();
    const on = await testApp({ ai });
    expect((await post(on.app, ALICE, new Uint8Array([1, 2, 3]))).status).toBe(400);
    expect((await post(on.app, ALICE, jpegBytes(800, 600), "image/png")).status).toBe(400);
    expect((await post(on.app, null, jpegBytes(800, 600))).status).toBe(401);
    expect(requests).toHaveLength(0);
  });

  it("stops at the day's cap per user (429), and starts again the next local day", async () => {
    const { ai, runs } = fakeClaude(() => ({ refused: false, text: "{}" }), { PLANTES_AI_DAILY_CAP: "2" });
    const { app, clock } = await testApp({ ai });
    expect((await post(app, ALICE, jpegBytes(64, 64))).status).toBe(200);
    expect((await post(app, ALICE, jpegBytes(64, 64))).status).toBe(200);
    expect((await post(app, ALICE, jpegBytes(64, 64))).status).toBe(429);
    expect((await post(app, BOB, jpegBytes(64, 64))).status).toBe(200); // the cap is each user's
    clock.now = new Date("2026-12-07T23:30:00Z"); // 00:30 the 8th in Paris
    expect((await post(app, ALICE, jpegBytes(64, 64))).status).toBe(200);
    expect(runs).toHaveLength(4);
  });

  it("answers 502 when Claude fails or declines, never a server error", async () => {
    const failing = await testApp({ ai: fakeClaude(() => { throw new Error("overloaded"); }).ai });
    const res = await post(failing.app, ALICE, jpegBytes(64, 64));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "Claude did not answer: try again later" });
    const declining = await testApp({ ai: fakeClaude(() => ({ refused: true, text: "" })).ai });
    expect((await post(declining.app, ALICE, jpegBytes(64, 64))).status).toBe(502);
  });
});
