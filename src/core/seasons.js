// @ts-check (the shared core is type-checked, see care.js)
// The seasons (SPEC.md §3.6): a plant drinks less in winter and more in summer, so the interval it learned is stretched
// in winter and shortened in summer. The season is the local day's meteorological season in the household's
// hemisphere (winter is December to February in the north, June to August in the south); the hemisphere comes from
// the household's setting, or from its time zone. Plain ES module: the page applies the same rule offline.

/** @typedef {"hiver" | "printemps" | "été" | "automne"} Season */
/** @typedef {"nord" | "sud" | "off"} Hemisphere where the household lives; `off`: no seasons */
/** @typedef {"auto" | Hemisphere} SeasonsSetting the household's setting; `auto`: the hemisphere of its time zone */

export const SEASONS_SETTINGS = /** @type {const} */ (["auto", "nord", "sud", "off"]);

/** How much a season stretches (> 1) or shortens (< 1) the learned interval: the light factors' 1.25 and 0.85. */
/** @type {Record<Season, number>} */
export const SEASON_FACTOR = { hiver: 1.25, printemps: 1, "été": 0.85, automne: 1 };

/** The seasons of the northern hemisphere by month (January first); the south's are six months apart. */
/** @type {Season[]} */
const NORTH = ["hiver", "hiver", "printemps", "printemps", "printemps", "été", "été", "été", "automne", "automne", "automne", "hiver"];

/** A seasonal interval stays a hand interval's range: 1 to 60 days. */
const MIN_DAYS = 1;
const MAX_DAYS = 60;

/**
 * Time zones south of the equator (a prefix ending in « / » names a whole region): their winter is June to August.
 * Any other zone counts as northern; the household's setting corrects a zone this list gets wrong.
 */
const SOUTH = [
  "Australia/", "Antarctica/", "Pacific/Auckland", "Pacific/Chatham", "Pacific/Fiji", "Pacific/Noumea", "Pacific/Tahiti",
  "Pacific/Efate", "Pacific/Tongatapu", "Pacific/Apia", "Pacific/Rarotonga", "Pacific/Easter", "Pacific/Norfolk",
  "America/Argentina/", "America/Buenos_Aires", "America/Santiago", "America/Punta_Arenas", "America/Montevideo",
  "America/Asuncion", "America/Sao_Paulo", "America/La_Paz", "America/Lima", "America/Campo_Grande", "America/Cuiaba",
  "Africa/Johannesburg", "Africa/Maputo", "Africa/Harare", "Africa/Windhoek", "Africa/Lusaka", "Africa/Gaborone",
  "Africa/Maseru", "Africa/Mbabane", "Africa/Blantyre", "Africa/Lubumbashi", "Africa/Luanda", "Africa/Dar_es_Salaam",
  "Indian/Reunion", "Indian/Mauritius", "Indian/Antananarivo", "Indian/Mayotte", "Indian/Comoro", "Atlantic/Stanley",
  "Atlantic/South_Georgia", "Atlantic/St_Helena",
];

/**
 * The hemisphere of a time zone: `sud` for a zone south of the equator, else `nord`.
 * @param {string} timeZone
 * @returns {"nord" | "sud"}
 */
export function hemisphereOf(timeZone) {
  return SOUTH.some((z) => (z.endsWith("/") ? timeZone.startsWith(z) : timeZone === z)) ? "sud" : "nord";
}

/**
 * The household's hemisphere: its setting, or the one of its time zone when the setting is `auto` (or unknown).
 * @param {string | null | undefined} setting
 * @param {string} timeZone
 * @returns {Hemisphere}
 */
export function resolveHemisphere(setting, timeZone) {
  return setting === "nord" || setting === "sud" || setting === "off" ? setting : hemisphereOf(timeZone);
}

/**
 * The season of a local day `YYYY-MM-DD` in a hemisphere; null without seasons (`off`).
 * @param {string} day
 * @param {Hemisphere} hemisphere
 * @returns {Season | null}
 */
export function seasonOf(day, hemisphere) {
  if (hemisphere === "off") return null;
  const month = Number(String(day).slice(5, 7));
  if (!(month >= 1 && month <= 12)) throw new RangeError(`not a day: ${String(day)}`);
  return /** @type {Season} */ (NORTH[(hemisphere === "sud" ? month + 5 : month - 1) % 12]);
}

/**
 * The factor of the day's season (1 without seasons).
 * @param {string} day
 * @param {Hemisphere} hemisphere
 */
export function seasonFactor(day, hemisphere) {
  const s = seasonOf(day, hemisphere);
  return s ? SEASON_FACTOR[s] : 1;
}

/**
 * The interval a plant gets on `day`: the interval it learned times the season's factor, rounded, 1 to 60 days.
 * @param {number} interval the learned interval (days)
 * @param {string} day
 * @param {Hemisphere} hemisphere
 * @returns {number}
 */
export function seasonalInterval(interval, day, hemisphere) {
  const f = seasonFactor(day, hemisphere);
  if (f === 1) return interval;
  return Math.min(MAX_DAYS, Math.max(MIN_DAYS, Math.round(interval * f)));
}
