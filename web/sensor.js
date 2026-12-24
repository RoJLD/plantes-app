// A plant's Bluetooth soil sensor, read by the page (SPEC §3.7): Web Bluetooth, where the browser has it (Chrome on
// Android and on a PC, in a secure context; not Safari on iPhone). The sensor is the « Flower care » kind: its GATT
// service is put in real-time mode, then its data characteristic gives moisture, light, temperature and conductivity.
// The bytes are decoded by the shared core (/core/sensor.js), which the tests check without hardware.
import { batteryOf, decodeFlowerCare, FLOWER_CARE, REALTIME_MODE } from '/core/sensor.js';

/** Whether this browser can read a Bluetooth sensor here. */
export const bluetoothAvailable = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator && globalThis.isSecureContext === true;

/**
 * Asks the browser for a sensor (its own chooser), reads it once and disconnects: {humidite, lux, temp, ec, batterie,
 * capteur}. Throws when the chooser is closed, the sensor is out of reach or answers something else.
 */
export async function readSensor() {
  const device = await navigator.bluetooth.requestDevice({
    filters: [{ namePrefix: 'Flower' }, { services: [0xfe95] }],
    optionalServices: [FLOWER_CARE.service],
  });
  const server = await device.gatt.connect();
  try {
    const service = await server.getPrimaryService(FLOWER_CARE.service);
    await (await service.getCharacteristic(FLOWER_CARE.mode)).writeValue(new Uint8Array(REALTIME_MODE));
    const data = await (await service.getCharacteristic(FLOWER_CARE.data)).readValue();
    let batterie = null;
    try {
      const fw = await (await service.getCharacteristic(FLOWER_CARE.firmware)).readValue();
      batterie = batteryOf(new Uint8Array(fw.buffer, fw.byteOffset, fw.byteLength));
    } catch {
      /* the battery is a bonus */
    }
    const r = decodeFlowerCare(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    return { ...r, batterie, capteur: (device.name || 'Capteur').slice(0, 60) };
  } finally {
    server.disconnect();
  }
}
