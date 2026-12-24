import { describe, expect, it } from "vitest";
import { parseChat } from "../src/claude/chat.ts";
import type { Photo, PlantView } from "../src/store/store.ts";
import { ALICE, BOB, fakeClaude, FERN, jpegBytes, testApp, TODAY } from "./helpers.ts";

// SPEC §6.2: a chat with Claude about one plant, its card, history and latest photo as context; the conversation is
// the page's, the server keeps none. A fake client stands for the API.

const ask = (q: string) => ({ messages: [{ role: "user", content: q }] });

describe("a chat's conversation", () => {
  it("alternates the user's questions and Claude's answers, ends with a question, 20 turns of 2000 characters at most", () => {
    expect(parseChat({ messages: [{ role: "user", content: " Quand rempoter ? " }] })).toEqual([{ role: "user", content: "Quand rempoter ?" }]);
    expect(parseChat({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }] })).toHaveLength(3);
    const bad = [
      { messages: [] },
      { messages: [{ role: "assistant", content: "b" }] },
      { messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }] },
      { messages: [{ role: "user", content: "x".repeat(2001) }] },
      { messages: [{ role: "user", content: "  " }] },
      { messages: Array.from({ length: 21 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: "x" })) },
      null,
    ];
    for (const b of bad) expect(() => parseChat(b)).toThrow();
  });
});

describe("POST /api/plants/:id/chat", () => {
  it("answers with the plant's card, history and latest photo as context, on the chat model", async () => {
    const { ai, requests } = fakeClaude(() => ({ refused: false, text: " Arrose-la quand le dessus est sec. " }), { PLANTES_CHAT_MODEL: "claude-haiku-5-5" });
    const t = await testApp({ ai });
    const plant = (await t.json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    await t.json("POST", "/api/events", ALICE, { events: [{ id: "evt-chat-0001", plantId: plant.id, date: TODAY, type: "check_wet" }] });
    const first = await t.json<{ reply: string }>("POST", `/api/plants/${plant.id}/chat`, ALICE, ask("Elle a des feuilles jaunes, que faire ?"));
    expect(first).toEqual({ status: 200, body: { reply: "Arrose-la quand le dessus est sec." } });
    let r = requests[0]!;
    expect(r).toMatchObject({ model: "claude-haiku-5-5", effort: "low" });
    expect(r.schema).toBeUndefined();
    expect(r.system).toContain("Plante : Fougère, Fougère de Boston.");
    expect(r.system).toContain(`${TODAY} : vérifiée, encore humide`);
    expect(r.system).toContain(`Aujourd'hui : ${TODAY}.`);
    expect(r.messages).toEqual([{ role: "user", content: "Elle a des feuilles jaunes, que faire ?" }]);
    // with a photo, the latest one comes before the first question
    const res = await t.app.request(`/api/plants/${plant.id}/photos`, { method: "POST", headers: { "x-test-user": ALICE, "content-type": "image/jpeg" }, body: jpegBytes(600, 800) as Uint8Array<ArrayBuffer> });
    expect(((await res.json()) as Photo).id).toBeTruthy();
    await t.json("POST", `/api/plants/${plant.id}/chat`, ALICE, { messages: [{ role: "user", content: "Et là ?" }, { role: "assistant", content: "Mieux." }, { role: "user", content: "Merci, et l'engrais ?" }] });
    r = requests[1]!;
    const firstTurn = r.messages[0]!.content as { type: string; text?: string }[];
    expect(firstTurn.map((b) => b.type)).toEqual(["image", "text"]);
    expect(r.messages.slice(1)).toEqual([{ role: "assistant", content: "Mieux." }, { role: "user", content: "Merci, et l'engrais ?" }]);
    expect((await t.json<{ used: { chat: number } }>("GET", "/api/ai")).body.used.chat).toBe(2);
  });

  it("refuses a bad conversation (400), another household's plant (404), off (503), and Claude's refusal (502)", async () => {
    const { ai, requests } = fakeClaude();
    const t = await testApp({ ai });
    const plant = (await t.json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    expect((await t.json("POST", `/api/plants/${plant.id}/chat`, ALICE, { messages: [] })).body).toMatchObject({ field: "messages" });
    expect((await t.json("POST", `/api/plants/${plant.id}/chat`, BOB, ask("?"))).status).toBe(404);
    expect(requests).toHaveLength(0);
    const off = await testApp();
    const p = (await off.json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    expect((await off.json("POST", `/api/plants/${p.id}/chat`, ALICE, ask("?"))).status).toBe(503);
    const declining = await testApp({ ai: fakeClaude(() => ({ refused: true, text: "" })).ai });
    const q = (await declining.json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    expect((await declining.json("POST", `/api/plants/${q.id}/chat`, ALICE, ask("?"))).status).toBe(502);
  });
});
