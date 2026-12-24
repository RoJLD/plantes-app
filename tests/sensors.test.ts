import { describe, expect, it } from "vitest";
import { waterLeft, type CarePlant } from "../src/core/care.js";
import { batteryOf, decodeFlowerCare, MOISTURE_DRY, MOISTURE_WET, sensorLevel } from "../src/core/sensor.js";
import type { Reading } from "../src/store/readings.ts";
import type { PlantView } from "../src/store/store.ts";
import { ALICE, BOB, FERN, testApp, TODAY } from "./helpers.ts";

// SPEC §3.7: a Bluetooth soil sensor (the « Flower care » kind) read by the page; the soil's moisture gives the water
// left in place of the estimate. No hardware here: the sensor's bytes are built by hand.

/** A Flower care data characteristic's 16 bytes: temperature (tenths of °C), light (lux), moisture (%), conductivity. */
function flowerCareBytes(tempTenths: number, lux: number, moisture: number, ec: number): number[] {
  const t = tempTenths & 0xffff;
  return [t & 0xff, t >> 8, 0, lux & 0xff, (lux >> 8) & 0xff, (lux >> 16) & 0xff, (lux >>> 24) & 0xff, moisture, ec & 0xff, ec >> 8, 0, 0, 0, 0, 0, 0];
}

const plant = (o: Partial<CarePlant> = {}): CarePlant => ({
  interval: 10, lastWater: "2026-12-01", lastCheck: "2026-12-01", nextCheck: "2026-12-11", pot: { d: 14, mat: "plastique", drain: true },
  poidsSec: 900, poidsPlein: 1300, ...o,
});

describe("a Flower care sensor's bytes", () => {
  it("decode into moisture, light, temperature and conductivity", () => {
    expect(decodeFlowerCare(flowerCareBytes(215, 1200, 34, 350))).toEqual({ humidite: 34, lux: 1200, temp: 21.5, ec: 350 });
    expect(decodeFlowerCare(flowerCareBytes(-25, 70_000, 0, 0))).toMatchObject({ temp: -2.5, lux: 70_000, humidite: 0 });
    expect(decodeFlowerCare(new Uint8Array(flowerCareBytes(180, 0, 100, 2000)))).toMatchObject({ humidite: 100, ec: 2000 });
    expect(() => decodeFlowerCare([1, 2, 3])).toThrow(RangeError);
    expect(() => decodeFlowerCare(flowerCareBytes(200, 0, 140, 0))).toThrow(RangeError);
    expect(batteryOf([87, 0x2b, 0x33])).toBe(87);
    expect(batteryOf([])).toBeNull();
  });
});

describe("the water left from a sensor", () => {
  it("runs from 0 at 15 % moisture to 1 at 60 %", () => {
    expect([MOISTURE_DRY, MOISTURE_WET]).toEqual([15, 60]);
    expect(sensorLevel(10)).toBe(0);
    expect(sensorLevel(15)).toBe(0);
    expect(sensorLevel(37.5)).toBeCloseTo(0.5);
    expect(sensorLevel(60)).toBe(1);
    expect(sensorLevel(95)).toBe(1);
    expect(() => sensorLevel(Number.NaN)).toThrow(RangeError);
  });

  it("replaces the estimate after the day of the last watering, and the later of a weighing and a reading wins", () => {
    const p = plant();
    const reading = { date: "2026-12-06", humidite: 24 }; // (24 − 15) / 45 = 0.2
    expect(waterLeft(p, TODAY, null, "off", reading)).toEqual({ level: 0.2, source: "capteur" });
    // a reading on the watering's own day may have come before it: the estimate stays
    expect(waterLeft(p, TODAY, null, "off", { date: "2026-12-01", humidite: 24 }).source).toBe("estimé");
    // a later weighing wins over the reading, a later (or same-day) reading over the weighing
    expect(waterLeft(p, TODAY, { date: "2026-12-07", poids: 1100 }, "off", reading)).toEqual({ level: 0.5, source: "pesée" });
    expect(waterLeft(p, TODAY, { date: "2026-12-05", poids: 1100 }, "off", reading).source).toBe("capteur");
    expect(waterLeft(p, TODAY, { date: "2026-12-06", poids: 1100 }, "off", reading).source).toBe("capteur");
    // an uncalibrated pot's weighing does not count: the reading does
    expect(waterLeft(plant({ poidsSec: null, poidsPlein: null }), TODAY, { date: "2026-12-07", poids: 1100 }, "off", reading).source).toBe("capteur");
    // a plant never watered takes any reading
    expect(waterLeft(plant({ lastWater: null }), TODAY, null, "off", { date: "2026-11-01", humidite: 60 })).toEqual({ level: 1, source: "capteur" });
  });
});

describe("the readings' routes", () => {
  it("keep a reading on the household's today and give the plant's water level from it", async () => {
    const { json } = await testApp();
    const p = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    expect(p.eau.source).toBe("estimé");
    const made = await json<{ reading: Reading; plant: PlantView }>("POST", `/api/plants/${p.id}/readings`, ALICE, { humidite: 51, lux: 800, temp: 20.5, ec: 300, batterie: 90, capteur: "Flower care" });
    expect(made.status).toBe(201);
    expect(made.body.reading).toMatchObject({ plantId: p.id, date: TODAY, humidite: 51, lux: 800, temp: 20.5, ec: 300, batterie: 90, capteur: "Flower care" });
    expect(made.body.plant).toMatchObject({ eau: { level: 0.8, source: "capteur" }, lastReading: { humidite: 51 } });
    expect((await json<Reading[]>("GET", `/api/plants/${p.id}/readings`)).body).toHaveLength(1);
    expect((await json<{ readings: Reading[] }>("GET", "/api/account/export")).body.readings).toHaveLength(1);
  });

  it("refuse a reading without moisture or out of range, and another household's plant", async () => {
    const { json } = await testApp();
    const p = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    expect((await json("POST", `/api/plants/${p.id}/readings`, ALICE, { lux: 3 })).body).toMatchObject({ field: "humidite" });
    expect((await json("POST", `/api/plants/${p.id}/readings`, ALICE, { humidite: 101 })).body).toMatchObject({ field: "humidite" });
    expect((await json("POST", `/api/plants/${p.id}/readings`, ALICE, { humidite: 40, temp: 99 })).body).toMatchObject({ field: "temp" });
    expect((await json("POST", `/api/plants/${p.id}/readings`, BOB, { humidite: 40 })).status).toBe(404);
    expect((await json("GET", `/api/plants/${p.id}/readings`, BOB)).status).toBe(404);
  });
});
