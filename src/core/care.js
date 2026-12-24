// @ts-check (the shared core is type-checked; the page's own scripts in web/ are checked by their tests)
// The care rules (SPEC.md §3): check feedback and interval learning, water quantity, initial interval, water left.
// Pure functions of a plant and a local day (./days.js); none changes its arguments. Plain ES module checked by tsc:
// the page applies an action offline with the same rules the API applies once it syncs.

import { addDays, daysBetween } from "./days.js";
import { STAGE_INTERVAL, STAGE_WATER, stageOf } from "./growth.js";
import { seasonalInterval } from "./seasons.js";
import { sensorLevel } from "./sensor.js";

export { seasonalInterval };

/** @typedef {"faible" | "moyenne" | "forte"} Light */
/** @typedef {"plastique" | "terre cuite" | "céramique"} PotMaterial */
/** @typedef {{ d: number, mat: PotMaterial, drain: boolean }} Pot */
/**
 * The fields the rules read and write; a plant carries more (SPEC §4), kept as they are.
 * @typedef {object} CarePlant
 * @property {number} interval days between two checks
 * @property {string | null} lastWater the day of the last watering
 * @property {string | null} lastCheck the day of the last check
 * @property {string} nextCheck the day the next check is due
 * @property {Pot} pot
 * @property {number | null} [poidsSec] the pot's weight when its soil is dry (g)
 * @property {number | null} [poidsPlein] its weight just after a watering (g)
 * @property {import("./growth.js").Stage} [stade] its stage (§3.8): a cutting gets less water
 */
/** @typedef {"dry" | "ok" | "wet"} CheckAnswer « Trop sec », « À point », « Encore humide » */
/**
 * What a check adds to the plant's history (SPEC §4 Event, without its ids).
 * @typedef {{ type: "water", feedback: "dry" | "ok", date: string, ml: number } | { type: "check_wet", date: string }} CheckEvent
 */
/** @typedef {{ date: string, poids: number }} Weighing */
/** @typedef {{ level: number, source: "pesée" | "capteur" | "estimé" }} WaterLeft */
/** @typedef {{ date: string, humidite: number }} MoistureReading a soil sensor's reading (§3.7) */
/** @typedef {import("./seasons.js").Hemisphere} Hemisphere */

export const MIN_INTERVAL = 2;
export const MAX_LEARNED_INTERVAL = 45;
export const MIN_HAND_INTERVAL = 1;
export const MAX_HAND_INTERVAL = 60;
export const DEFAULT_BASE_INTERVAL = 7;
/** A check answered « Encore humide » comes back after this many days. */
export const WET_RECHECK_DAYS = 2;
/** Under this share of water left, the plant is « à arroser ». */
export const LOW_WATER = 0.25;
export const POT_DIAMETER_MIN = 5;
export const POT_DIAMETER_MAX = 80;

/** @type {Record<Light, number>} */
export const LIGHT_FACTOR = { faible: 1.25, moyenne: 1, forte: 0.85 };
const TERRACOTTA_FACTOR = 0.8;
const NO_DRAINAGE_FACTOR = 1.3;

/**
 * `x` brought between `lo` and `hi`.
 * @param {number} x
 * @param {number} [lo]
 * @param {number} [hi]
 */
export function clamp(x, lo = 0, hi = 1) {
  return Math.min(hi, Math.max(lo, x));
}

/**
 * The water to give a pot of diameter `d` cm whose soil is dry: 0.12 × d³, about 20 % of its volume, rounded to
 * 10 ml (§3.2). The diameter is brought between 5 and 80 cm.
 * @param {number} d
 * @returns {number} millilitres
 */
export function waterMl(d) {
  if (!Number.isFinite(d)) throw new RangeError(`not a pot diameter: ${d}`);
  const cm = clamp(d, POT_DIAMETER_MIN, POT_DIAMETER_MAX);
  return Math.round((0.12 * cm ** 3) / 10) * 10;
}

/**
 * The water to give this plant when its soil is dry: its pot's quantity, half of it for a cutting (§3.8), rounded to
 * 10 ml.
 * @param {{ pot: { d: number }, stade?: string | null }} plant
 * @returns {number} millilitres
 */
export function plantMl(plant) {
  return Math.round((waterMl(plant.pot.d) * STAGE_WATER[stageOf(plant)]) / 10) * 10;
}

/** A plant short of room in its pot dries faster: its first interval's factor (§3.8). */
const OUTGROWN_FACTOR = 0.85;

/**
 * A new plant's interval (§3.3): the identification's typical days between waterings (7 when missing or outside 1
 * to 40), times the light's factor, 0.8 in terracotta, 1.3 without a drainage hole, its stage's factor (§3.8: a
 * cutting 0.6, a young plant 0.85) and 0.85 when it has outgrown its pot, rounded, at least 2.
 * @param {{ arrosageJours?: number | null, lumiere: Light, mat: PotMaterial, drain: boolean, stade?: import("./growth.js").Stage, outgrown?: boolean }} input
 * @returns {number}
 */
export function initialInterval({ arrosageJours, lumiere, mat, drain, stade, outgrown = false }) {
  const days = Number(arrosageJours);
  let base = Number.isFinite(days) && days >= 1 && days <= 40 ? days : DEFAULT_BASE_INTERVAL;
  base *= LIGHT_FACTOR[lumiere] ?? 1;
  if (mat === "terre cuite") base *= TERRACOTTA_FACTOR;
  if (!drain) base *= NO_DRAINAGE_FACTOR;
  base *= STAGE_INTERVAL[stageOf({ stade })];
  if (outgrown) base *= OUTGROWN_FACTOR;
  return Math.max(MIN_INTERVAL, Math.round(base));
}

/**
 * The plant after a check answered on `today`, and the event it adds to the history (§3.1):
 * - « Trop sec » (`dry`): watered, interval × 0.85 rounded (at least 2), next check after the new interval;
 * - « À point » (`ok`): watered, interval unchanged, next check after it;
 * - « Encore humide » (`wet`): not watered, interval × 1.15 + 0.5 rounded (at most 45), next check in 2 days.
 * The interval learned is the season's neutral one: the next check after a watering is that interval stretched or
 * shortened by `today`'s season in the household's hemisphere (§3.6; none with `off`, the default).
 * @template {CarePlant} P
 * @param {P} plant
 * @param {CheckAnswer} answer
 * @param {string} today
 * @param {Hemisphere} [hemisphere]
 * @returns {{ plant: P, event: CheckEvent }}
 */
export function applyCheck(plant, answer, today, hemisphere = "off") {
  if (answer === "wet") {
    const interval = Math.min(MAX_LEARNED_INTERVAL, Math.round(plant.interval * 1.15 + 0.5));
    return {
      plant: { ...plant, interval, lastCheck: today, nextCheck: addDays(today, WET_RECHECK_DAYS) },
      event: { type: "check_wet", date: today },
    };
  }
  if (answer !== "dry" && answer !== "ok") throw new RangeError(`not a check answer: ${String(answer)}`);
  const interval = answer === "dry" ? Math.max(MIN_INTERVAL, Math.round(plant.interval * 0.85)) : plant.interval;
  return {
    plant: { ...plant, interval, lastWater: today, lastCheck: today, nextCheck: addDays(today, seasonalInterval(interval, today, hemisphere)) },
    event: { type: "water", feedback: answer, date: today, ml: plantMl(plant) },
  };
}

/**
 * The plant with an interval set by hand (1 to 60 days, rounded): its next check moves to its last watering plus
 * the interval of `today`'s season (§3.6) when it was ever watered, and stays otherwise.
 * @template {CarePlant} P
 * @param {P} plant
 * @param {number} days
 * @param {string} [today] the day the season is read on (the last watering's when not given)
 * @param {Hemisphere} [hemisphere]
 * @returns {P}
 */
export function setIntervalByHand(plant, days, today, hemisphere = "off") {
  if (!Number.isFinite(days) || days < MIN_HAND_INTERVAL || days > MAX_HAND_INTERVAL) {
    throw new RangeError(`an interval is 1 to 60 days: ${days}`);
  }
  const interval = Math.round(days);
  if (!plant.lastWater) return { ...plant, interval };
  return { ...plant, interval, nextCheck: addDays(plant.lastWater, seasonalInterval(interval, today ?? plant.lastWater, hemisphere)) };
}

/**
 * The share of water a weighing gives, between 0 and 1: (weight − dry) / (full − dry); null without a calibration.
 * @param {number} poids
 * @param {number | null | undefined} poidsSec
 * @param {number | null | undefined} poidsPlein
 * @returns {number | null}
 */
export function weighedLevel(poids, poidsSec, poidsPlein) {
  if (!poidsSec || !poidsPlein || !(poidsPlein > poidsSec) || !Number.isFinite(poids)) return null;
  return clamp((poids - poidsSec) / (poidsPlein - poidsSec));
}

/**
 * The water left in the pot on `today` (§3.4): from the last weighing when the pot is calibrated and the weighing
 * comes after the day of the last watering (a weighing on that same day may have come before it); else estimated,
 * 1 − days since the watering / (interval × 1.2), a plant never watered counting a whole interval, the interval being
 * the one of `today`'s season (§3.6). A Bluetooth sensor's reading (§3.7) counts like a weighing, after the day of
 * the last watering; between a weighing and a reading, the later one wins (the reading on the same day).
 * @param {CarePlant} plant
 * @param {string} today
 * @param {Weighing | null} [lastWeighing]
 * @param {Hemisphere} [hemisphere]
 * @param {MoistureReading | null} [lastReading]
 * @returns {WaterLeft}
 */
export function waterLeft(plant, today, lastWeighing = null, hemisphere = "off", lastReading = null) {
  const after = (/** @type {{ date: string } | null} */ m) => Boolean(m && (!plant.lastWater || m.date > plant.lastWater));
  const weighed = after(lastWeighing) && lastWeighing ? weighedLevel(lastWeighing.poids, plant.poidsSec, plant.poidsPlein) : null;
  if (after(lastReading) && lastReading && (weighed === null || !lastWeighing || lastReading.date >= lastWeighing.date)) {
    return { level: sensorLevel(lastReading.humidite), source: "capteur" };
  }
  if (weighed !== null) return { level: weighed, source: "pesée" };
  const interval = seasonalInterval(plant.interval, today, hemisphere);
  const days = plant.lastWater ? daysBetween(plant.lastWater, today) : interval;
  return { level: clamp(1 - days / (interval * 1.2)), source: "estimé" };
}

/**
 * Whether a share of water left calls for watering (under 25 %).
 * @param {number} level
 */
export function needsWater(level) {
  return level < LOW_WATER;
}

/**
 * Whether the plant's check is due on `today` (it is in the round of the day).
 * @param {CarePlant} plant
 * @param {string} today
 */
export function isDue(plant, today) {
  return plant.nextCheck <= today;
}

/**
 * Days until the plant's next check (0 or less: due).
 * @param {CarePlant} plant
 * @param {string} today
 */
export function daysUntilCheck(plant, today) {
  return daysBetween(today, plant.nextCheck);
}
