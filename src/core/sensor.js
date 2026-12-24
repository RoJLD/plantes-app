// @ts-check (the shared core is type-checked, see care.js)
// Bluetooth soil sensors (SPEC §3.7): a reading of the soil's moisture gives the water left in the pot, in place of
// the estimate. The sensors read here are the « Flower care » kind (Xiaomi's HHCCJCY01 and its copies), whose GATT
// service answers the soil's moisture (%), light (lux), temperature (°C) and conductivity (µS/cm). Plain ES module:
// the page decodes a sensor's bytes with it, the API checks a reading and both derive the water left from it.

/** The sensor's GATT service and characteristics (16-bit UUIDs). */
export const FLOWER_CARE = { service: 0x1204, mode: 0x1a00, data: 0x1a01, firmware: 0x1a02 };
/** Written to the mode characteristic before the data can be read (the sensor's « real-time » mode). */
export const REALTIME_MODE = [0xa0, 0x1f];

/** The moisture of a soil to water (%), and of a soil just watered: the level runs between them. */
export const MOISTURE_DRY = 15;
export const MOISTURE_WET = 60;

/**
 * @typedef {object} SensorReading
 * @property {number} humidite the soil's moisture, % (0 to 100)
 * @property {number | null} lux light
 * @property {number | null} temp °C
 * @property {number | null} ec conductivity, µS/cm (the fertiliser in the soil)
 */

/**
 * Decodes the data characteristic's 16 bytes: temperature (int16 LE, tenths of °C), a byte, light (uint32 LE, lux),
 * moisture (uint8, %), conductivity (uint16 LE, µS/cm). Throws on a value the sensor cannot give.
 * @param {ArrayLike<number>} bytes
 * @returns {SensorReading}
 */
export function decodeFlowerCare(bytes) {
  if (!bytes || bytes.length < 10) throw new RangeError("a Flower care reading has 16 bytes");
  const u8 = (/** @type {number} */ i) => /** @type {number} */ (bytes[i]) & 0xff;
  let t = u8(0) | (u8(1) << 8);
  if (t & 0x8000) t -= 0x10000;
  const lux = (u8(3) | (u8(4) << 8) | (u8(5) << 16) | (u8(6) << 24)) >>> 0;
  const humidite = u8(7);
  const ec = u8(8) | (u8(9) << 8);
  if (humidite > 100) throw new RangeError(`not a moisture: ${humidite} %`);
  return { humidite, lux, temp: t / 10, ec };
}

/** The battery's percent, from the firmware characteristic's first byte. @param {ArrayLike<number>} bytes */
export const batteryOf = (bytes) => (bytes && bytes.length ? /** @type {number} */ (bytes[0]) & 0xff : null);

/**
 * The water left from a reading of the soil's moisture: 0 at 15 % (to water) and under, 1 at 60 % (just watered)
 * and over, in a line between.
 * @param {number} humidite
 * @returns {number}
 */
export function sensorLevel(humidite) {
  if (!Number.isFinite(humidite)) throw new RangeError(`not a moisture: ${humidite}`);
  return Math.min(1, Math.max(0, (humidite - MOISTURE_DRY) / (MOISTURE_WET - MOISTURE_DRY)));
}
