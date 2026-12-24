import { describe, expect, it } from "vitest";
import { applyCheck, initialInterval, plantMl, waterMl } from "../src/core/care.js";
import { afterRepotLine, habitOf, intervalAfterRepot, intervalForStage, nextPot, outgrown, repotAdvice, repotWhen, stageOf, type GrowthPlant } from "../src/core/growth.js";

// SPEC §3.8 (wi-plantes-growth-stage): the stage moves the interval and a cutting's water; the size against the pot,
// the years since the last repotting and how fast an adult drinks give the repotting advice, by the species' habit.

const plant = (o: Partial<GrowthPlant> = {}): GrowthPlant => ({ interval: 8, pot: { d: 14 }, ...o });
const SPRING = "2027-04-10";
const WINTER = "2026-12-09";

describe("the species' growth habit", () => {
  it("comes from the Latin name (the whole name first, else its genus), else the common name; moyenne when unknown", () => {
    expect(habitOf({ latin: "Monstera deliciosa" })).toBe("rapide");
    expect(habitOf({ latin: "Dracaena trifasciata" })).toBe("lente");
    expect(habitOf({ latin: "Dracaena marginata" })).toBe("moyenne");
    expect(habitOf({ latin: "  Zamioculcas   zamiifolia " })).toBe("lente");
    expect(habitOf({ espece: "Langue de belle-mère" })).toBe("lente");
    expect(habitOf({ espece: "Pothos doré" })).toBe("rapide");
    expect(habitOf({ latin: "Goeppertia orbifolia", espece: "Calathea" })).toBe("moyenne");
    expect(habitOf({})).toBe("moyenne");
  });

  it("reads a missing or unknown stage as an adult", () => {
    expect(stageOf({})).toBe("adulte");
    expect(stageOf({ stade: "vieille" })).toBe("adulte");
    expect(stageOf({ stade: "bouture" })).toBe("bouture");
  });
});

describe("the stage in the watering", () => {
  it("gives a cutting half the pot's water, the others all of it", () => {
    expect(plantMl({ pot: { d: 14 } })).toBe(waterMl(14));
    expect(plantMl({ pot: { d: 14 }, stade: "jeune" })).toBe(330);
    expect(plantMl({ pot: { d: 14 }, stade: "bouture" })).toBe(170);
    const p = { interval: 6, lastWater: null, lastCheck: null, nextCheck: "2026-12-09", pot: { d: 10, mat: "plastique" as const, drain: true }, stade: "bouture" as const };
    expect(applyCheck(p, "ok", "2026-12-09").event).toMatchObject({ type: "water", ml: plantMl(p) });
  });

  it("starts a cutting and a young plant more often, and a plant short of room too", () => {
    const base = { arrosageJours: 10, lumiere: "moyenne" as const, mat: "plastique" as const, drain: true };
    expect(initialInterval(base)).toBe(10);
    expect(initialInterval({ ...base, stade: "adulte" })).toBe(10);
    expect(initialInterval({ ...base, stade: "jeune" })).toBe(9);
    expect(initialInterval({ ...base, stade: "bouture" })).toBe(6);
    expect(initialInterval({ ...base, outgrown: true })).toBe(9);
    expect(initialInterval({ arrosageJours: 3, lumiere: "forte", mat: "terre cuite", drain: true, stade: "bouture" })).toBe(2);
  });

  it("moves the learned interval by the stages' factors, kept within 2 to 45 days", () => {
    expect(intervalForStage(4, "bouture", "jeune")).toBe(6);
    expect(intervalForStage(6, "jeune", "adulte")).toBe(7);
    expect(intervalForStage(10, "adulte", "bouture")).toBe(6);
    expect(intervalForStage(9, "adulte", "adulte")).toBe(9);
    expect(intervalForStage(2, "adulte", "bouture")).toBe(2);
    expect(intervalForStage(40, "bouture", "adulte")).toBe(45);
  });
});

describe("the watering after a repotting", () => {
  it("lengthens the interval with the pot's diameter (its soil dries from the surface, holds water by volume)", () => {
    expect(intervalAfterRepot(7, 14, 18)).toBe(9);
    expect(intervalAfterRepot(9, 24, 28)).toBe(11);
    expect(intervalAfterRepot(8, 14, 14)).toBe(8);
    expect(intervalAfterRepot(10, 20, 14)).toBe(7);
    expect(intervalAfterRepot(40, 10, 20)).toBe(45);
  });

  it("says no fertiliser for 6 weeks after a repotting, then nothing", () => {
    expect(afterRepotLine({ rempotage: WINTER }, WINTER)).toMatch(/^Rempotée aujourd’hui : pas d’engrais pendant encore 42 jours/);
    expect(afterRepotLine({ rempotage: "2026-12-08" }, WINTER)).toMatch(/^Rempotée hier : pas d’engrais pendant encore 41 jours/);
    expect(afterRepotLine({ rempotage: "2026-11-01" }, WINTER)).toMatch(/^Rempotée il y a 38 jours : pas d’engrais pendant encore 4 jours/);
    expect(afterRepotLine({ rempotage: "2026-10-28" }, WINTER)).toBeNull();
    expect(afterRepotLine({ rempotage: null }, WINTER)).toBeNull();
    expect(afterRepotLine({ rempotage: "2027-01-01" }, WINTER)).toBeNull();
  });
});

describe("the repotting advice", () => {
  it("says a plant has outgrown its pot past its habit's ratio: 3 times the diameter, 4 for a slow species", () => {
    expect(outgrown(plant({ hauteur: 42, pot: { d: 14 } }))).toBe(false);
    expect(outgrown(plant({ hauteur: 43, pot: { d: 14 } }))).toBe(true);
    expect(outgrown(plant({ hauteur: 60, pot: { d: 17 }, latin: "Dracaena trifasciata" }))).toBe(false);
    expect(outgrown(plant({ hauteur: 70, pot: { d: 17 }, latin: "Dracaena trifasciata" }))).toBe(true);
    expect(outgrown(plant({ hauteur: null }))).toBe(false);
    expect(outgrown(plant({ hauteur: 90, stade: "bouture" }))).toBe(false);
  });

  it("gives a pot 2 to 4 cm wider, 4 to 6 from 20 cm, at most 80", () => {
    expect(nextPot(14)).toEqual({ min: 16, max: 18 });
    expect(nextPot(24)).toEqual({ min: 28, max: 30 });
    expect(nextPot(78)).toEqual({ min: 80, max: 80 });
  });

  it("says when: spring now, summer now or next spring, autumn and winter next spring unless urgent; now without seasons", () => {
    expect(repotWhen(SPRING, "nord", false)).toBe("maintenant");
    expect(repotWhen("2027-07-01", "nord", false)).toMatch(/^maintenant, ou au printemps/);
    expect(repotWhen(WINTER, "nord", false)).toBe("au printemps, quand elle repart");
    expect(repotWhen(WINTER, "nord", true)).toMatch(/^dès que possible/);
    expect(repotWhen(WINTER, "sud", false)).toMatch(/^maintenant, ou au printemps/);
    expect(repotWhen(WINTER, "off", false)).toBe("maintenant");
  });

  it("is none for a plant with room, repotted recently, that does not drink fast", () => {
    expect(repotAdvice(plant({ hauteur: 30, rempotage: "2026-06-01" }), WINTER, "nord")).toBeNull();
    expect(repotAdvice(plant(), WINTER, "nord")).toBeNull();
  });

  it("asks to repot a plant that has outgrown its pot, with the next pot and the season", () => {
    const a = repotAdvice(plant({ hauteur: 95, pot: { d: 24 }, latin: "Ficus lyrata" }), WINTER, "nord")!;
    expect(a.level).toBe("rempoter");
    expect(a.why).toEqual(["Elle mesure 95 cm pour un pot de 24 cm : ses racines manquent sans doute de place."]);
    expect(a.pot).toEqual({ min: 28, max: 30 });
    expect(a.when).toBe("au printemps, quand elle repart");
    // past 1.5 times its ratio, it does not wait for spring
    expect(repotAdvice(plant({ hauteur: 110, pot: { d: 24 } }), WINTER, "nord")!.when).toMatch(/^dès que possible/);
  });

  it("asks to repot after its stage's and habit's years: a young plant every year, a slow adult every 4", () => {
    expect(repotAdvice(plant({ stade: "jeune", rempotage: "2025-11-20" }), WINTER)!.why).toEqual(["Rempotée il y a 1 an : une jeune plante se rempote chaque année."]);
    expect(repotAdvice(plant({ latin: "Monstera deliciosa", rempotage: "2024-11-01" }), WINTER)!.why[0]).toBe("Rempotée il y a 2 ans : elle se rempote tous les 2 ans.");
    expect(repotAdvice(plant({ latin: "Hoya carnosa", rempotage: "2023-12-01" }), WINTER)).toBeNull();
    expect(repotAdvice(plant({ latin: "Hoya carnosa", rempotage: "2022-12-01" }), WINTER)!.level).toBe("rempoter");
  });

  it("waits a year after a repotting before the size or the thirst ask again: one pot up each spring", () => {
    const big = plant({ hauteur: 95, pot: { d: 28 }, interval: 3 });
    expect(repotAdvice({ ...big, rempotage: WINTER }, WINTER)).toBeNull();
    expect(repotAdvice({ ...big, rempotage: "2026-01-10" }, WINTER)).toBeNull();
    expect(repotAdvice({ ...big, rempotage: "2025-12-01" }, WINTER)!.why[0]).toMatch(/^Elle mesure 95 cm pour un pot de 28 cm/);
  });

  it("asks to check an adult that drinks every 3 days or less, without calling it sure", () => {
    const a = repotAdvice(plant({ interval: 3 }), WINTER)!;
    expect(a.level).toBe("verifier");
    expect(a.why[0]).toMatch(/tous les 3 jours/);
    expect(repotAdvice(plant({ interval: 3, stade: "jeune" }), WINTER)).toBeNull();
  });

  it("gives a cutting its own advice: a 8 to 10 cm pot once its roots are there, or the next stage once it grows", () => {
    expect(repotAdvice(plant({ stade: "bouture", hauteur: 80 }), WINTER)).toMatchObject({ level: "bouture", pot: { min: 8, max: 10 } });
    const potted = repotAdvice(plant({ stade: "bouture", pot: { d: 9 } }), WINTER)!;
    expect(potted).toMatchObject({ level: "bouture", pot: null });
    expect(potted.why[0]).toMatch(/^Une bouture dans un pot de 9 cm : quand de nouvelles feuilles poussent/);
  });
});
