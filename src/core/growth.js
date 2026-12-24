// @ts-check (the shared core is type-checked, see care.js)
// Growth (SPEC.md §3.8, wi-plantes-growth-stage): a plant's stage and size in its watering, and when to give it a
// bigger pot so that it keeps growing. Pure functions of a plant and a local day; plain ES module, the page reads the
// same advice offline.
//
// - The stage (bouture, jeune, adulte) shortens the interval of a young plant and gives a cutting less water.
// - The size (the plant's height or spread, in cm) against the pot's diameter, the years since its last repotting
//   and how fast it drinks say when it is short of room; how much room a plant wants is its species' growth habit.
// - The advice gives a pot 2 to 4 cm wider (4 to 6 from 20 cm), never more at once, and the season to do it in.

import { daysBetween } from "./days.js";
import { seasonOf } from "./seasons.js";

/** @typedef {"bouture" | "jeune" | "adulte"} Stage */
/** @typedef {"rapide" | "moyenne" | "lente"} Habit how fast the species grows, and how much it minds a snug pot */
/** @typedef {import("./seasons.js").Hemisphere} Hemisphere */
/**
 * What the growth rules read of a plant.
 * @typedef {object} GrowthPlant
 * @property {Stage} [stade] its stage (adulte when not given)
 * @property {number | null} [hauteur] its height or spread, cm
 * @property {string | null} [rempotage] the day of its last repotting
 * @property {string} [espece]
 * @property {string} [latin]
 * @property {number} interval
 * @property {{ d: number }} pot
 */
/**
 * The repotting advice: why, what pot, when.
 * @typedef {object} RepotAdvice
 * @property {"rempoter" | "verifier" | "bouture"} level `rempoter`: a sure sign; `verifier`: one to check (the roots
 *   through the drainage hole); `bouture`: a cutting's own advice
 * @property {string[]} why one line per sign, in French
 * @property {{ min: number, max: number } | null} pot the next pot's diameter, cm
 * @property {string} when when to do it, in French
 */

export const STAGES = /** @type {const} */ (["bouture", "jeune", "adulte"]);
export const DEFAULT_STAGE = "adulte";
/** @type {Record<Stage, string>} */
export const STAGE_LABEL = { bouture: "Bouture", jeune: "Jeune plante", adulte: "Adulte" };

/** A cutting's soil stays lightly moist, a young plant drinks more often: the interval's factor by stage. */
/** @type {Record<Stage, number>} */
export const STAGE_INTERVAL = { bouture: 0.6, jeune: 0.85, adulte: 1 };
/** A cutting gets half the pot's quantity (moist, never soaked). */
/** @type {Record<Stage, number>} */
export const STAGE_WATER = { bouture: 0.5, jeune: 1, adulte: 1 };

export const HEIGHT_MIN = 1;
export const HEIGHT_MAX = 500;

/**
 * Each habit: the years between two repottings of an adult (a young plant: every year), and how many times the pot's
 * diameter the plant may measure before its roots are short of room. A slow species that likes a snug pot
 * (succulents, cacti, sansevieria, ZZ, hoya, peace lily) waits longer and fits a smaller pot.
 * @type {Record<Habit, { years: number, ratio: number }>}
 */
export const HABITS = { rapide: { years: 2, ratio: 3 }, moyenne: { years: 3, ratio: 3 }, lente: { years: 4, ratio: 4 } };
export const YOUNG_YEARS = 1;
/** A watering this often (days) or more on an adult is a sign its roots fill the pot. */
export const THIRSTY_INTERVAL = 3;
/** Within this many days of a repotting, the size and the thirst give no advice: the next pot comes a year later. */
export const RECENT_DAYS = 365;
/** A rooted cutting's first pot, cm. */
export const CUTTING_POT = { min: 8, max: 10 };

/** @type {Record<string, Habit>} the genus (first word of the Latin name), or the whole Latin name when it differs */
const LATIN = {
  monstera: "rapide", epipremnum: "rapide", philodendron: "rapide", ficus: "rapide", pilea: "rapide", tradescantia: "rapide",
  syngonium: "rapide", scindapsus: "rapide", chlorophytum: "rapide", alocasia: "rapide", strelitzia: "rapide", schefflera: "rapide",
  "dracaena trifasciata": "lente", sansevieria: "lente", zamioculcas: "lente", hoya: "lente", spathiphyllum: "lente", aloe: "lente",
  haworthia: "lente", haworthiopsis: "lente", crassula: "lente", echeveria: "lente", sedum: "lente", kalanchoe: "lente",
  schlumbergera: "lente", clivia: "lente", opuntia: "lente", mammillaria: "lente", echinocactus: "lente", cereus: "lente",
  euphorbia: "lente", beaucarnea: "lente", phalaenopsis: "lente",
};
/** @type {[RegExp, Habit][]} the French common name, when the Latin one is missing */
const COMMON = [
  [/monstera|pothos|philodendron|ficus|pilea|misère|syngonium|chlorophytum|plante araignée|alocasia|strelitzia|oiseau de paradis|schefflera/i, "rapide"],
  [/sansevi|langue de belle-mère|zamioculcas|\bzz\b|hoya|spathiphyllum|fleur de lune|aloe|cactus|succulente|plante grasse|crassula|arbre de jade|echeveria|kalanchoe|orchidée|phalaenopsis/i, "lente"],
];

/**
 * The species' growth habit, from its Latin name (the genus, or the whole name) else its common name; `moyenne`
 * when unknown.
 * @param {{ latin?: string, espece?: string }} p
 * @returns {Habit}
 */
export function habitOf({ latin = "", espece = "" }) {
  const l = latin.trim().toLowerCase().replace(/\s+/g, " ");
  if (l) {
    if (LATIN[l]) return LATIN[l];
    const genus = l.split(" ")[0];
    if (genus && LATIN[genus]) return LATIN[genus];
  }
  for (const [re, habit] of COMMON) if (re.test(espece)) return habit;
  return "moyenne";
}

/**
 * The stage of a plant, `adulte` when missing or unknown.
 * @param {{ stade?: string | null }} p
 * @returns {Stage}
 */
export function stageOf(p) {
  return /** @type {readonly string[]} */ (STAGES).includes(String(p.stade)) ? /** @type {Stage} */ (p.stade) : DEFAULT_STAGE;
}

/**
 * Whether the plant measures more than its habit's ratio times the pot's diameter: its roots are short of room.
 * @param {GrowthPlant} p
 */
export function outgrown(p) {
  const h = p.hauteur;
  if (!h || !(h > 0) || !(p.pot.d > 0) || stageOf(p) === "bouture") return false;
  return h > HABITS[habitOf(p)].ratio * p.pot.d;
}

/**
 * The learned interval when the stage changes: moved by the ratio of the two stages' factors, so that what was learned
 * is kept (a cutting at 4 days becomes a young plant at 6), rounded, 2 to 45 days.
 * @param {number} interval
 * @param {Stage} from
 * @param {Stage} to
 */
export function intervalForStage(interval, from, to) {
  if (from === to) return interval;
  return Math.min(45, Math.max(2, Math.round((interval * STAGE_INTERVAL[to]) / STAGE_INTERVAL[from])));
}

/**
 * The learned interval after a repotting into a pot of another diameter: a pot's soil dries from its surface (∝ d²)
 * while it holds water by its volume (∝ d³), so its drying time grows with the diameter: the interval × new d / old d,
 * rounded, 2 to 45 days (a 7-day plant from 14 to 18 cm: 9 days). Its answers then correct it (§3.1).
 * @param {number} interval
 * @param {number} fromD
 * @param {number} toD
 */
export function intervalAfterRepot(interval, fromD, toD) {
  if (!(fromD > 0) || !(toD > 0) || fromD === toD) return interval;
  return Math.min(45, Math.max(2, Math.round((interval * toD) / fromD)));
}

/** No fertiliser for this many days after a repotting: the new soil holds enough, and the roots heal. */
export const NO_FEED_DAYS = 42;

/**
 * The care line of a plant repotted within 6 weeks: no fertiliser until then; null otherwise.
 * @param {{ rempotage?: string | null }} p
 * @param {string} today
 * @returns {string | null}
 */
export function afterRepotLine(p, today) {
  if (!p.rempotage) return null;
  const since = daysBetween(p.rempotage, today);
  if (since < 0 || since >= NO_FEED_DAYS) return null;
  const left = NO_FEED_DAYS - since;
  return `Rempotée ${since === 0 ? "aujourd’hui" : since === 1 ? "hier" : `il y a ${since} jours`} : pas d’engrais pendant encore ${left} jours (la terre neuve en contient, les racines se remettent), et laisse sécher le dessus de la terre entre deux arrosages.`;
}

/**
 * The next pot's diameter: 2 to 4 cm wider (4 to 6 from a 20 cm pot), at most 80: a much bigger pot keeps too much
 * wet soil around the roots.
 * @param {number} d
 * @returns {{ min: number, max: number }}
 */
export function nextPot(d) {
  const [lo, hi] = d < 20 ? [2, 4] : [4, 6];
  return { min: Math.min(80, Math.round(d) + lo), max: Math.min(80, Math.round(d) + hi) };
}

/**
 * When to repot, from the day's season: spring is the time; in summer, now or next spring; in autumn and winter, the
 * plant grows little, so next spring unless it is urgent.
 * @param {string} today
 * @param {Hemisphere} hemisphere
 * @param {boolean} urgent
 */
export function repotWhen(today, hemisphere, urgent) {
  const s = seasonOf(today, hemisphere);
  if (s === null || s === "printemps") return "maintenant";
  if (s === "été") return "maintenant, ou au printemps prochain";
  return urgent ? "dès que possible, sans attendre le printemps" : "au printemps, quand elle repart";
}

const years = (/** @type {number} */ n) => (n === 1 ? "1 an" : `${n} ans`);

/**
 * The repotting advice for a plant on `today`, or null when nothing calls for it. Its signs:
 * - its size is more than its habit's ratio times the pot's diameter (urgent past 1.5 times that);
 * - its last repotting is older than its stage's and habit's years (a young plant: 1 year);
 * - an adult that needs water every 3 days or less (a sign to check: the roots through the drainage hole);
 * - within a year of a repotting, the size and the thirst wait (a pot grows 2 to 6 cm at a time: a big plant goes up
 *   one pot each spring);
 * - a cutting has its own advice: a 8 to 10 cm pot once its roots are 2 to 3 cm; already in such a pot, the young
 *   plant stage once new leaves grow.
 * @param {GrowthPlant} p
 * @param {string} today
 * @param {Hemisphere} [hemisphere]
 * @returns {RepotAdvice | null}
 */
export function repotAdvice(p, today, hemisphere = "off") {
  const stage = stageOf(p);
  if (stage === "bouture") {
    if (p.pot.d <= CUTTING_POT.max) {
      return { level: "bouture", why: [`Une bouture dans un pot de ${p.pot.d} cm : quand de nouvelles feuilles poussent, elle est enracinée ; passe-la alors en « jeune plante ».`], pot: null, when: "quand elle pousse" };
    }
    return { level: "bouture", why: ["Une bouture : quand ses racines font 2 à 3 cm, mets-la dans un pot de 8 à 10 cm (pas plus grand), puis passe-la en « jeune plante »."], pot: { ...CUTTING_POT }, when: "quand les racines sont là" };
  }
  const habit = HABITS[habitOf(p)];
  /** @type {string[]} */
  const why = [];
  let sure = false;
  let urgent = false;
  // A pot grows a few cm at a time: within a year of a repotting, the size and the thirst wait for the next one.
  const since = p.rempotage ? daysBetween(p.rempotage, today) : null;
  const recent = since !== null && since < RECENT_DAYS;
  if (!recent && outgrown(p)) {
    sure = true;
    urgent = /** @type {number} */ (p.hauteur) > 1.5 * habit.ratio * p.pot.d;
    why.push(`Elle mesure ${p.hauteur} cm pour un pot de ${p.pot.d} cm : ses racines manquent sans doute de place.`);
  }
  const every = stage === "jeune" ? YOUNG_YEARS : habit.years;
  if (since !== null && since >= every * 365) {
    sure = true;
    why.push(`Rempotée il y a ${years(Math.floor(since / 365))} : ${stage === "jeune" ? "une jeune plante" : "elle"} se rempote ${every === 1 ? "chaque année" : `tous les ${years(every)}`}.`);
  }
  if (!recent && stage === "adulte" && p.interval <= THIRSTY_INTERVAL) {
    why.push(`Elle a besoin d’eau tous les ${p.interval} jours : si des racines sortent par le trou du pot, elle est à l’étroit.`);
  }
  if (!why.length) return null;
  return { level: sure ? "rempoter" : "verifier", why, pot: nextPot(p.pot.d), when: repotWhen(today, hemisphere, urgent) };
}
