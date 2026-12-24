// @ts-check
// The daily reminder (SPEC §2 #8, §5.6): when a member's is due, and what it says. One notification a day, none when
// the round is empty. Taken from Maison's (RoJLD/maison src/core/reminder.js).

/**
 * The local time `HH:MM` (24 h) in a time zone.
 * @param {string} timeZone
 * @param {Date} [now]
 */
export function timeIn(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (/** @type {string} */ t) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("hour")}:${get("minute")}`;
}

/**
 * Whether a member's reminder is due: their hour has come today, and today's was not handled yet (sent, or nothing to
 * send). A PC switched on after the hour still sends it, once.
 * @param {{reminderTime: string, lastReminded: string | null, today: string, time: string}} m
 */
export function reminderDue({ reminderTime, lastReminded, today, time }) {
  return time >= reminderTime && lastReminded !== today;
}

/** @typedef {{title: string, body: string, url: string, tag: string}} ReminderMessage */

/**
 * The notification: « Tournée : N plantes », the plants of the round of the day (due today or late), and « N soins à
 * revoir », the health record's episodes whose re-check day has come (SPEC §5.12); null when neither.
 * @param {number} plantes
 * @param {number} [soins]
 * @returns {ReminderMessage | null}
 */
export function reminderMessage(plantes, soins = 0) {
  const parts = [];
  if (plantes > 0) parts.push(`Tournée : ${plantes} plante${plantes > 1 ? "s" : ""}`);
  if (soins > 0) parts.push(`${soins} soin${soins > 1 ? "s" : ""} à revoir`);
  if (!parts.length) return null;
  return { title: "Plantes", body: parts.join(" · "), url: "/", tag: "plantes-rappel" };
}
