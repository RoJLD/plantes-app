import { describe, expect, it } from "vitest";
import { applyCheck, setIntervalByHand, waterLeft, type CarePlant } from "../src/core/care.js";
import { hemisphereOf, resolveHemisphere, SEASON_FACTOR, seasonalInterval, seasonFactor, seasonOf } from "../src/core/seasons.js";

// SPEC §3.6: the meteorological seasons of the local day, winter December to February in the north, six months apart
// in the south; winter stretches the learned interval (× 1.25), summer shortens it (× 0.85).

const plant = (o: Partial<CarePlant> = {}): CarePlant => ({
  interval: 8, lastWater: null, lastCheck: null, nextCheck: "2026-12-07", pot: { d: 14, mat: "plastique", drain: true }, ...o,
});

describe("the season of a local day", () => {
  // each edge: the last day of a season and the first day of the next, in both hemispheres
  const edges: [string, string, string, string][] = [
    ["2026-11-30", "automne", "2026-12-01", "hiver"],
    ["2027-02-28", "hiver", "2027-03-01", "printemps"],
    ["2028-02-29", "hiver", "2028-03-01", "printemps"], // a leap year's last day of February
    ["2026-05-31", "printemps", "2026-06-01", "été"],
    ["2026-08-31", "été", "2026-09-01", "automne"],
  ];
  const south: Record<string, string> = { hiver: "été", printemps: "automne", "été": "hiver", automne: "printemps" };

  it.each(edges)("north: %s is %s, %s is %s", (last, before, first, after) => {
    expect(seasonOf(last, "nord")).toBe(before);
    expect(seasonOf(first, "nord")).toBe(after);
  });

  it.each(edges)("south: %s and %s are six months apart from the north", (last, before, first, after) => {
    expect(seasonOf(last, "sud")).toBe(south[before]);
    expect(seasonOf(first, "sud")).toBe(south[after]);
  });

  it("has no season with seasons off, and refuses what is not a day", () => {
    expect(seasonOf("2026-12-07", "off")).toBeNull();
    expect(seasonFactor("2026-12-07", "off")).toBe(1);
    expect(() => seasonOf("2026-13-01", "nord")).toThrow(RangeError);
  });

  it("stretches in winter, shortens in summer, leaves spring and autumn as learned", () => {
    expect(SEASON_FACTOR).toEqual({ hiver: 1.25, printemps: 1, "été": 0.85, automne: 1 });
    expect(seasonalInterval(8, "2026-11-30", "nord")).toBe(8);
    expect(seasonalInterval(8, "2026-12-01", "nord")).toBe(10);
    expect(seasonalInterval(8, "2026-06-01", "nord")).toBe(7); // 6.8
    expect(seasonalInterval(8, "2026-06-01", "sud")).toBe(10);
    expect(seasonalInterval(1, "2026-07-01", "nord")).toBe(1); // never under a day
    expect(seasonalInterval(55, "2026-01-15", "nord")).toBe(60); // never over a hand interval's 60
  });
});

describe("the hemisphere", () => {
  it("comes from the time zone, south of the equator by region or by city", () => {
    expect(hemisphereOf("Europe/Paris")).toBe("nord");
    expect(hemisphereOf("America/Montreal")).toBe("nord");
    expect(hemisphereOf("Australia/Sydney")).toBe("sud");
    expect(hemisphereOf("America/Argentina/Buenos_Aires")).toBe("sud");
    expect(hemisphereOf("Indian/Reunion")).toBe("sud");
    expect(hemisphereOf("Pacific/Auckland")).toBe("sud");
  });

  it("is the household's setting unless it is auto", () => {
    expect(resolveHemisphere("auto", "Australia/Perth")).toBe("sud");
    expect(resolveHemisphere("nord", "Australia/Perth")).toBe("nord");
    expect(resolveHemisphere("off", "Europe/Paris")).toBe("off");
    expect(resolveHemisphere(undefined, "Europe/Paris")).toBe("nord");
  });
});

describe("the care rules with seasons", () => {
  it("learn the neutral interval and set the next check after the season's", () => {
    // a winter « Trop sec »: 8 × 0.85 = 7 learned, the next check 7 × 1.25 ≈ 9 days later
    const dry = applyCheck(plant(), "dry", "2026-12-07", "nord").plant;
    expect(dry).toMatchObject({ interval: 7, nextCheck: "2026-12-16" });
    // the same in summer: 7 × 0.85 ≈ 6 days
    expect(applyCheck(plant(), "dry", "2026-07-07", "nord").plant).toMatchObject({ interval: 7, nextCheck: "2026-07-13" });
    // « Encore humide » still comes back in 2 days, whatever the season
    expect(applyCheck(plant(), "wet", "2026-12-07", "nord").plant).toMatchObject({ interval: 10, nextCheck: "2026-12-09" });
    // no hemisphere given: as before the seasons
    expect(applyCheck(plant(), "ok", "2026-12-07").plant.nextCheck).toBe("2026-12-15");
  });

  it("read a hand interval's season on the day it is set", () => {
    const watered = plant({ lastWater: "2026-11-28" });
    expect(setIntervalByHand(watered, 10, "2026-12-07", "nord").nextCheck).toBe("2026-12-11"); // 28 Nov + 13 (10 × 1.25, rounded)
    expect(setIntervalByHand(watered, 10, "2026-12-07", "off").nextCheck).toBe("2026-12-08");
    expect(setIntervalByHand(plant(), 10, "2026-12-07", "nord")).toMatchObject({ interval: 10, nextCheck: "2026-12-07" });
  });

  it("estimate the water left on the season's interval", () => {
    const p = plant({ interval: 10, lastWater: "2026-12-01" });
    // 6 days after a watering: 1 − 6 / (10 × 1.2) = 0.5 without seasons; 1 − 6 / (13 × 1.2) ≈ 0.62 in winter
    expect(waterLeft(p, "2026-12-07").level).toBeCloseTo(0.5);
    expect(waterLeft(p, "2026-12-07", null, "nord").level).toBeCloseTo(1 - 6 / 15.6);
  });
});
