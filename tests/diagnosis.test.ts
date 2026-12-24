import { describe, expect, it } from "vitest";
import { noteOf } from "../src/api/ai.ts";
import { DIAGNOSIS_PROMPT, parseDiagnosis } from "../src/claude/diagnosis.ts";
import type { CareEvent, Photo, PlantView } from "../src/store/store.ts";
import { ALICE, BOB, fakeClaude, FERN, jpegBytes, testApp, TODAY } from "./helpers.ts";

// SPEC §6.1: a follow-up photo read by Claude for pests, rot or sunburn, with what to do; the plant's card and last
// care as context; the summary kept as a note. A fake client stands for the API.

const ANSWER = {
  etat: "malade",
  problemes: [
    { nom: "Cochenilles farineuses", confiance: 0.8, signes: "amas blancs cotonneux à l'aisselle des feuilles" },
    { nom: "", confiance: 0.5, signes: "x" },
    { nom: "Excès d'eau", confiance: 3, signes: "feuilles basses jaunes" },
    { nom: "Carence", confiance: 0.1, signes: "" },
    { nom: "Quatrième", confiance: 0.1, signes: "" },
  ],
  a_faire: ["Isoler la plante", "Nettoyer à l'alcool ménager", "", "Traiter au savon noir", "Recontrôler dans 7 jours", "Rempoter", "Septième"],
  resume: "Cochenilles probables sur la tige principale.",
};

async function withPhoto(reply = () => ({ refused: false as const, text: JSON.stringify(ANSWER) }), env: Record<string, string> = {}) {
  const fake = fakeClaude(reply, env);
  const t = await testApp({ ai: fake.ai });
  const plant = (await t.json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
  await t.json("POST", "/api/events", ALICE, { events: [{ id: "evt-diag-0001", plantId: plant.id, date: TODAY, type: "water", feedback: "ok" }] });
  const res = await t.app.request(`/api/plants/${plant.id}/photos`, { method: "POST", headers: { "x-test-user": ALICE, "content-type": "image/jpeg" }, body: jpegBytes(600, 800) as Uint8Array<ArrayBuffer> });
  const photo = (await res.json()) as Photo;
  return { ...t, ...fake, plant, photo };
}

describe("a diagnosis's answer", () => {
  it("is checked: a state of the three, three problems at most, five steps, confidence 0..1", () => {
    expect(parseDiagnosis(JSON.stringify(ANSWER))).toEqual({
      etat: "malade",
      problemes: [
        { nom: "Cochenilles farineuses", confiance: 0.8, signes: "amas blancs cotonneux à l'aisselle des feuilles", mal: null },
        { nom: "Excès d'eau", confiance: 1, signes: "feuilles basses jaunes", mal: null },
        { nom: "Carence", confiance: 0.1, signes: "", mal: null },
      ],
      aFaire: ["Isoler la plante", "Nettoyer à l'alcool ménager", "Traiter au savon noir", "Recontrôler dans 7 jours", "Rempoter"],
      resume: "Cochenilles probables sur la tige principale.",
    });
    // each problem points into the health record's catalogue (SPEC §5.12) when it names one of its ailments
    const pointed = parseDiagnosis(JSON.stringify({ ...ANSWER, problemes: [{ nom: "Cochenilles", confiance: 0.8, signes: "amas", mal: "cochenilles-farineuses" }, { nom: "Autre", confiance: 0.2, signes: "", mal: "inventé" }] }));
    expect(pointed.problemes.map((p) => p.mal)).toEqual(["cochenilles-farineuses", null]);
    expect(DIAGNOSIS_PROMPT).toContain("cochenilles-farineuses : Cochenilles farineuses");
    expect(parseDiagnosis('{"etat":"inconnu","problemes":"x","a_faire":null}')).toEqual({ etat: "à surveiller", problemes: [], aFaire: [], resume: "" });
    expect(parseDiagnosis("Je ne peux pas.")).toMatchObject({ etat: "à surveiller", resume: expect.stringMatching(/illisible/) });
    expect(noteOf(parseDiagnosis(JSON.stringify(ANSWER)))).toBe("Diagnostic (malade) : Cochenilles farineuses, Excès d'eau, Carence. Cochenilles probables sur la tige principale.");
  });
});

describe("POST /api/photos/:id/diagnosis", () => {
  it("sends the photo with the plant's card and last care to the diagnosis model, and keeps the summary as a note", async () => {
    const { json, requests, plant, photo } = await withPhoto(undefined, { PLANTES_DIAG_MODEL: "claude-sonnet-5-5" });
    const r = await json<{ etat: string; problemes: unknown[]; photoId: string; date: string }>("POST", `/api/photos/${photo.id}/diagnosis`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ photoId: photo.id, date: TODAY, etat: "malade" });
    expect(r.body.problemes).toHaveLength(3);
    const req = requests[0]!;
    expect(req).toMatchObject({ model: "claude-sonnet-5-5", effort: "medium" });
    const content = req.messages[0]!.content as { type: string; text?: string }[];
    expect(content[0]!.type).toBe("image");
    expect(content[1]!.text).toContain("Plante : Fougère, Fougère de Boston.");
    expect(content[1]!.text).toContain(`${TODAY} : arrosée (à point)`);
    expect(content[1]!.text).toContain(DIAGNOSIS_PROMPT);
    const history = (await json<CareEvent[]>("GET", `/api/plants/${plant.id}/events`)).body;
    expect(history[0]).toMatchObject({ type: "note", texte: expect.stringMatching(/^Diagnostic \(malade\) : Cochenilles/) });
    expect((await json<{ used: { diagnosis: number; identify: number } }>("GET", "/api/ai")).body.used).toMatchObject({ diagnosis: 1, identify: 0 });
  });

  it("answers 404 for another household's photo, 503 off, 502 when Claude declines; nothing noted then", async () => {
    const { json, photo, requests } = await withPhoto();
    expect((await json("POST", `/api/photos/${photo.id}/diagnosis`, BOB)).status).toBe(404);
    expect((await json("POST", "/api/photos/nope/diagnosis")).status).toBe(404);
    expect(requests).toHaveLength(0);
    const declining = await withPhoto(() => ({ refused: true, text: "" }) as never);
    expect((await declining.json("POST", `/api/photos/${declining.photo.id}/diagnosis`)).status).toBe(502);
    expect((await declining.json<CareEvent[]>("GET", `/api/plants/${declining.plant.id}/events`)).body.filter((e) => e.texte?.startsWith("Diagnostic"))).toEqual([]);
    const off = await testApp();
    const p = (await off.json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    const ph = (await (await off.app.request(`/api/plants/${p.id}/photos`, { method: "POST", headers: { "x-test-user": ALICE, "content-type": "image/jpeg" }, body: jpegBytes(64, 64) as Uint8Array<ArrayBuffer> })).json()) as Photo;
    expect((await off.json("POST", `/api/photos/${ph.id}/diagnosis`)).status).toBe(503);
  });

  it("has its own daily cap, apart from the identification's", async () => {
    const { json, photo } = await withPhoto(undefined, { PLANTES_AI_DAILY_CAP: "1" });
    expect((await json("POST", `/api/photos/${photo.id}/diagnosis`)).status).toBe(200);
    expect((await json("POST", `/api/photos/${photo.id}/diagnosis`)).status).toBe(429);
  });
});
