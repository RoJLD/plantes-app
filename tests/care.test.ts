import { describe, expect, it } from "vitest";
import {
  applyCheck,
  type CarePlant,
  daysUntilCheck,
  initialInterval,
  isDue,
  needsWater,
  setIntervalByHand,
  waterLeft,
  waterMl,
  weighedLevel,
} from "../src/core/care.js";

const TODAY = "2026-12-07";

/** An invented plant: a 14 cm plastic pot with a hole, checked every 7 days, watered 7 days ago. */
function plant(over: Partial<CarePlant> = {}): CarePlant & { nom: string } {
  return {
    nom: "Fougère",
    interval: 7,
    lastWater: "2026-11-30",
    lastCheck: "2026-11-30",
    nextCheck: TODAY,
    pot: { d: 14, mat: "plastique", drain: true },
    poidsSec: null,
    poidsPlein: null,
    ...over,
  };
}

describe("applyCheck: « Trop sec »", () => {
  it("waters, shortens the interval by 15 % and comes back after it", () => {
    const { plant: p, event } = applyCheck(plant(), "dry", TODAY);
    expect(p).toMatchObject({ interval: 6, lastWater: TODAY, lastCheck: TODAY, nextCheck: "2026-12-13" });
    expect(event).toEqual({ type: "water", feedback: "dry", date: TODAY, ml: 330 });
  });

  it("never goes under 2 days", () => {
    expect(applyCheck(plant({ interval: 2 }), "dry", TODAY).plant.interval).toBe(2);
    expect(applyCheck(plant({ interval: 3 }), "dry", TODAY).plant.interval).toBe(3); // 2.55 rounds to 3
  });

  it("learns step by step from repeated answers", () => {
    let p = plant({ interval: 10 });
    for (const expected of [9, 8, 7, 6, 5]) {
      p = applyCheck(p, "dry", TODAY).plant;
      expect(p.interval).toBe(expected);
    }
  });
});

describe("applyCheck: « À point »", () => {
  it("waters, keeps the interval and comes back after it", () => {
    const { plant: p, event } = applyCheck(plant({ interval: 9 }), "ok", TODAY);
    expect(p).toMatchObject({ interval: 9, lastWater: TODAY, lastCheck: TODAY, nextCheck: "2026-12-16" });
    expect(event).toEqual({ type: "water", feedback: "ok", date: TODAY, ml: 330 });
  });
});

describe("applyCheck: « Encore humide »", () => {
  it("does not water, lengthens the interval and comes back in 2 days", () => {
    const before = plant();
    const { plant: p, event } = applyCheck(before, "wet", TODAY);
    // 7 × 1.15 + 0.5 = 8.55, rounded to 9.
    expect(p).toMatchObject({ interval: 9, lastWater: before.lastWater, lastCheck: TODAY, nextCheck: "2026-12-09" });
    expect(event).toEqual({ type: "check_wet", date: TODAY });
  });

  it("never goes over 45 days", () => {
    expect(applyCheck(plant({ interval: 40 }), "wet", TODAY).plant.interval).toBe(45);
    expect(applyCheck(plant({ interval: 45 }), "wet", TODAY).plant.interval).toBe(45);
  });
});

describe("applyCheck", () => {
  it("changes neither the plant given nor its other fields", () => {
    const before = plant();
    const copy = structuredClone(before);
    const { plant: p } = applyCheck(before, "dry", TODAY);
    expect(before).toEqual(copy);
    expect(p.nom).toBe("Fougère");
    expect(p.pot).toEqual(before.pot);
  });

  it("refuses an unknown answer", () => {
    expect(() => applyCheck(plant(), "soggy" as never, TODAY)).toThrow(RangeError);
  });

  it("counts the next check in calendar days across a daylight-saving change", () => {
    expect(applyCheck(plant({ interval: 2 }), "ok", "2026-03-28").plant.nextCheck).toBe("2026-03-30");
  });
});

describe("waterMl", () => {
  it("is 0.12 × d³ rounded to 10 ml", () => {
    expect(waterMl(14)).toBe(330); // 329.28
    expect(waterMl(21)).toBe(1110); // 1111.32
    expect(waterMl(10)).toBe(120);
    expect(waterMl(12)).toBe(210); // 207.36
  });

  it("is about 20 % of the pot's volume (a pot about as high as wide, slightly tapered)", () => {
    const d = 20;
    const volume = 0.6 * d ** 3; // a tapered pot, about 0.6 × d³ cm³
    expect(waterMl(d) / volume).toBeCloseTo(0.2, 1);
  });

  it("brings the diameter between 5 and 80 cm and refuses a missing one", () => {
    expect(waterMl(2)).toBe(waterMl(5));
    expect(waterMl(5)).toBe(20); // 15 ml rounds to 20
    expect(waterMl(120)).toBe(waterMl(80));
    expect(() => waterMl(Number.NaN)).toThrow(RangeError);
  });
});

describe("initialInterval", () => {
  it("is the identification's days for a plastic pot with a hole in medium light", () => {
    expect(initialInterval({ arrosageJours: 7, lumiere: "moyenne", mat: "plastique", drain: true })).toBe(7);
    expect(initialInterval({ arrosageJours: 18, lumiere: "moyenne", mat: "céramique", drain: true })).toBe(18);
  });

  it("applies light, terracotta and drainage factors together", () => {
    expect(initialInterval({ arrosageJours: 7, lumiere: "forte", mat: "plastique", drain: true })).toBe(6); // 5.95
    expect(initialInterval({ arrosageJours: 7, lumiere: "faible", mat: "plastique", drain: true })).toBe(9); // 8.75
    expect(initialInterval({ arrosageJours: 10, lumiere: "moyenne", mat: "terre cuite", drain: true })).toBe(8);
    // 7 × 1.25 × 0.8 × 1.3 = 9.1
    expect(initialInterval({ arrosageJours: 7, lumiere: "faible", mat: "terre cuite", drain: false })).toBe(9);
  });

  it("takes 7 days when the identification gives none or an implausible value", () => {
    for (const arrosageJours of [undefined, null, 0, 0.5, 41, Number.NaN]) {
      expect(initialInterval({ arrosageJours, lumiere: "moyenne", mat: "plastique", drain: true })).toBe(7);
    }
  });

  it("is at least 2 days", () => {
    expect(initialInterval({ arrosageJours: 1, lumiere: "forte", mat: "terre cuite", drain: true })).toBe(2); // 0.68
  });
});

describe("setIntervalByHand", () => {
  it("moves the next check to the last watering plus the new interval", () => {
    expect(setIntervalByHand(plant(), 12)).toMatchObject({ interval: 12, nextCheck: "2026-12-12" });
  });

  it("keeps the next check of a plant never watered", () => {
    expect(setIntervalByHand(plant({ lastWater: null }), 12)).toMatchObject({ interval: 12, nextCheck: TODAY });
  });

  it("rounds, and refuses what is outside 1 to 60 days", () => {
    expect(setIntervalByHand(plant(), 4.6).interval).toBe(5);
    expect(setIntervalByHand(plant(), 60).interval).toBe(60);
    for (const bad of [0, 61, -3, Number.NaN]) expect(() => setIntervalByHand(plant(), bad)).toThrow(RangeError);
  });
});

describe("weighedLevel", () => {
  it("is (weight − dry) / (full − dry), between 0 and 1", () => {
    expect(weighedLevel(3040, 2900, 3650)).toBeCloseTo(140 / 750);
    expect(weighedLevel(3650, 2900, 3650)).toBe(1);
    expect(weighedLevel(3900, 2900, 3650)).toBe(1);
    expect(weighedLevel(2800, 2900, 3650)).toBe(0);
  });

  it("is null without a usable calibration", () => {
    expect(weighedLevel(3000, null, 3650)).toBeNull();
    expect(weighedLevel(3000, 2900, null)).toBeNull();
    expect(weighedLevel(3000, 3650, 2900)).toBeNull();
    expect(weighedLevel(3000, 2900, 2900)).toBeNull();
  });
});

describe("waterLeft", () => {
  const calibrated = { poidsSec: 2900, poidsPlein: 3650 };

  it("comes from the weighing when it is after the day of the last watering", () => {
    const p = plant({ ...calibrated, lastWater: "2026-12-01" });
    const left = waterLeft(p, TODAY, { date: TODAY, poids: 3040 });
    expect(left.source).toBe("pesée");
    expect(left.level).toBeCloseTo(0.1867, 3);
    expect(needsWater(left.level)).toBe(true);
    expect(waterLeft(plant({ ...calibrated, lastWater: null }), TODAY, { date: TODAY, poids: 3040 }).source).toBe("pesée");
  });

  it("is estimated when the weighing is on the watering's day: it may have come before the watering", () => {
    // weighed dry in the morning, then watered: the weighing no longer says the water left
    const p = plant({ ...calibrated, lastWater: TODAY });
    expect(waterLeft(p, TODAY, { date: TODAY, poids: 3040 })).toEqual({ level: 1, source: "estimé" });
  });

  it("is estimated when the weighing is older than the last watering, or the pot is not calibrated", () => {
    const p = plant({ ...calibrated, interval: 10, lastWater: "2026-12-01" });
    expect(waterLeft(p, TODAY, { date: "2026-11-28", poids: 3600 })).toEqual({ level: 0.5, source: "estimé" });
    expect(waterLeft(plant({ interval: 10, lastWater: "2026-12-01" }), TODAY, { date: TODAY, poids: 3000 }).source).toBe("estimé");
  });

  it("estimates 1 − days since watering / (interval × 1.2), between 0 and 1", () => {
    // 6 days of a 10-day interval: 1 − 6 / 12.
    expect(waterLeft(plant({ interval: 10, lastWater: "2026-12-01" }), TODAY)).toEqual({ level: 0.5, source: "estimé" });
    expect(waterLeft(plant({ interval: 10, lastWater: TODAY }), TODAY).level).toBe(1);
    expect(waterLeft(plant({ interval: 5, lastWater: "2026-11-01" }), TODAY).level).toBe(0);
  });

  it("counts a whole interval for a plant never watered", () => {
    const left = waterLeft(plant({ interval: 10, lastWater: null }), TODAY);
    expect(left.level).toBeCloseTo(1 - 10 / 12);
    expect(needsWater(left.level)).toBe(true);
  });
});

describe("needsWater", () => {
  it("is under 25 %", () => {
    expect(needsWater(0.24)).toBe(true);
    expect(needsWater(0.25)).toBe(false);
  });
});

describe("isDue and daysUntilCheck", () => {
  it("put a plant in the round of the day once its check is today or past", () => {
    expect(isDue(plant({ nextCheck: TODAY }), TODAY)).toBe(true);
    expect(isDue(plant({ nextCheck: "2026-12-01" }), TODAY)).toBe(true);
    expect(isDue(plant({ nextCheck: "2026-12-08" }), TODAY)).toBe(false);
    expect(daysUntilCheck(plant({ nextCheck: "2026-12-10" }), TODAY)).toBe(3);
    expect(daysUntilCheck(plant({ nextCheck: "2026-12-05" }), TODAY)).toBe(-2);
  });
});
