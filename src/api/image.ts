// A posted photo checked before it is stored (SPEC §5.2): a JPEG or a WebP by its own bytes (the Content-Type must
// agree), within the size and dimension limits, its width and height read from its header. Anything else is refused
// with the field at fault.
import { InputError } from "./input.ts";

/** The most bytes a photo may have: the page sends about 1000 px in JPEG, a few hundred kB. */
export const MAX_PHOTO_BYTES = 1_500_000;
/** The longest side a photo may have, in pixels (the page sends about 1000). */
export const MAX_PHOTO_SIDE = 2000;
/** The shortest side a photo may have, in pixels. */
export const MIN_PHOTO_SIDE = 16;

export type PhotoType = "image/jpeg" | "image/webp";

export interface CheckedPhoto {
  contentType: PhotoType;
  ext: "jpg" | "webp";
  width: number;
  height: number;
}

const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u16le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u24le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

/** A JPEG's dimensions from its first frame header (SOF), or null. */
export function jpegSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 3 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xff) {
      i += 1; // fill byte
      continue;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2; // no length
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image, or the scan before any frame header
    const len = u16be(b, i + 2);
    if (len < 2) return null;
    const sof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (sof) {
      if (i + 9 > b.length) return null;
      return { height: u16be(b, i + 5), width: u16be(b, i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

/** A WebP's dimensions from its VP8, VP8L or VP8X chunk, or null. */
export function webpSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 30 || ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === "VP8 ") {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { width: u24le(b, 24) + 1, height: u24le(b, 27) + 1 };
  return null;
}

/** Checks a posted photo: its declared type, its bytes, its size and dimensions. Throws an InputError otherwise. */
export function checkPhoto(bytes: Uint8Array, declared: string | undefined): CheckedPhoto {
  const type = (declared ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "image/jpeg" && type !== "image/webp") throw new InputError("content-type", "a photo must be sent as image/jpeg or image/webp");
  if (!bytes.length) throw new InputError("body", "the photo is empty");
  if (bytes.length > MAX_PHOTO_BYTES) throw new InputError("body", `a photo may have ${MAX_PHOTO_BYTES} bytes at most`);
  const size = type === "image/jpeg" ? jpegSize(bytes) : webpSize(bytes);
  if (!size) throw new InputError("body", `the body is not a ${type === "image/jpeg" ? "JPEG" : "WebP"} image`);
  const long = Math.max(size.width, size.height);
  const short = Math.min(size.width, size.height);
  if (long > MAX_PHOTO_SIDE || short < MIN_PHOTO_SIDE) {
    throw new InputError("body", `a photo's sides must be ${MIN_PHOTO_SIDE} to ${MAX_PHOTO_SIDE} pixels (resize it to about 1000 first)`);
  }
  return { contentType: type, ext: type === "image/jpeg" ? "jpg" : "webp", ...size };
}
