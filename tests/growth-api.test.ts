import { describe, expect, it } from "vitest";
import { parseNewPlant, parsePlantPatch } from "../src/api/input.ts";
import { FERN, testApp } from "./helpers.ts";

// SPEC §3.8 through the API (wi-plantes-growth-stage): the stage, the size and the last repotting on a plant, the
// advice in its view, a repotting noted in its history, the examples showing both cases.

type View = { id: string; interval: number; ml: number; stade: string; hauteur: number | null; rempotage: string | null; pot: { d: number }; rempoter: { level: string; why: string[]; pot: { min: number; max: number } | null } | null };

describe("the growth fields as the API takes them", () => {
  it("defaults a new plant to an adult of unknown size and repotting, and checks each field", () => {
    expect(parseNewPlant({ pot: FERN.pot })).toMatchObject({ stade: "adulte", hauteur: null, rempotage: null });
    expect(parseNewPlant({ pot: FERN.pot, stade: "bouture", hauteur: 12.4, rempotage: "2026-03-01" })).toMatchObject({ stade: "bouture", hauteur: 12, rempotage: "2026-03-01" });
    expect(() => parseNewPlant({ pot: FERN.pot, stade: "vieille" })).toThrow(/stade/);
    expect(() => parseNewPlant({ pot: FERN.pot, hauteur: 0 })).toThrow(/hauteur/);
    expect(() => parseNewPlant({ pot: FERN.pot, hauteur: 501 })).toThrow(/hauteur/);
    expect(() => parseNewPlant({ pot: FERN.pot, rempotage: "mars" })).toThrow(/rempotage/);
    expect(parsePlantPatch({ hauteur: null, rempotage: null })).toEqual({ hauteur: null, rempotage: null });
  });
});

describe("a plant's growth through the API", () => {
  it("starts a cutting more often with less water, and moves its interval when it becomes a young plant", async () => {
    const { json } = await testApp();
    const cutting = (await json<View>("POST", "/api/plants", undefined, { ...FERN, stade: "bouture" })).body;
    const adult = (await json<View>("POST", "/api/plants", undefined, FERN)).body;
    expect(cutting.interval).toBeLessThan(adult.interval);
    expect(cutting.ml).toBe(Math.round(adult.ml / 20) * 10);
    expect(cutting.rempoter).toMatchObject({ level: "bouture" });
    const young = (await json<View>("PATCH", `/api/plants/${cutting.id}`, undefined, { stade: "jeune" })).body;
    expect(young.stade).toBe("jeune");
    expect(young.interval).toBe(Math.round((cutting.interval * 0.85) / 0.6));
    expect(young.ml).toBe(adult.ml);
    // an interval given by hand wins over the stage's move
    expect((await json<View>("PATCH", `/api/plants/${cutting.id}`, undefined, { stade: "adulte", interval: 12 })).body.interval).toBe(12);
  });

  it("advises a bigger pot for a plant that has outgrown its own, and notes the repotting in its history", async () => {
    const { json } = await testApp();
    const p = (await json<View>("POST", "/api/plants", undefined, { ...FERN, hauteur: 60 })).body;
    expect(p.rempoter).toMatchObject({ level: "rempoter", pot: { min: 16, max: 18 } });
    expect(p.rempoter!.why[0]).toMatch(/60 cm pour un pot de 14 cm/);
    const after = (await json<View & { lastWater: string | null; nextCheck: string; ml: number; intervalSaison: number; apresRempotage: string | null }>("PATCH", `/api/plants/${p.id}`, undefined, { pot: { ...FERN.pot, d: 21 }, rempotage: "2026-12-07" })).body;
    expect(after).toMatchObject({ rempotage: "2026-12-07", pot: { d: 21 }, rempoter: null });
    // watered at the repotting, the interval longer with the bigger pot (× 21 / 14), no fertiliser for 6 weeks
    expect(after.interval).toBe(Math.round((p.interval * 21) / 14));
    expect(after.lastWater).toBe("2026-12-07");
    expect(after.nextCheck > "2026-12-07").toBe(true);
    expect(after.apresRempotage).toMatch(/^Rempotée aujourd’hui : pas d’engrais/);
    const events = (await json<{ type: string; texte: string | null; date: string }[]>("GET", `/api/plants/${p.id}/events`)).body;
    expect(events.find((e) => e.texte?.startsWith("Rempotée"))).toMatchObject({ type: "note", date: "2026-12-07", texte: `Rempotée : pot de 14 → 21 cm, arrosée (${after.ml} ml)` });
    // the same day sent again, or an older one corrected, is not another repotting
    await json("PATCH", `/api/plants/${p.id}`, undefined, { rempotage: "2026-12-07" });
    await json("PATCH", `/api/plants/${p.id}`, undefined, { rempotage: "2026-11-01" });
    const again = (await json<{ texte: string | null }[]>("GET", `/api/plants/${p.id}/events`)).body;
    expect(again.filter((e) => e.texte?.startsWith("Rempotée"))).toHaveLength(1);
  });

  it("shows both cases in the examples: Lyra outgrown, Lianne a young plant due its yearly repotting, Sabre snug but fine", async () => {
    const { json } = await testApp({ samples: true });
    const plants = (await json<(View & { nom: string })[]>("GET", "/api/plants")).body;
    const by = Object.fromEntries(plants.map((p) => [p.nom, p]));
    expect(by.Lyra!.rempoter).toMatchObject({ level: "rempoter" });
    expect(by.Lianne!.rempoter!.why[0]).toMatch(/une jeune plante se rempote chaque année/);
    expect(by.Sabre!.rempoter).toBeNull();
    expect(by.Gérard!.rempoter).toBeNull();
  });
});
