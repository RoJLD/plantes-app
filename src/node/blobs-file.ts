// The blobs as files under a folder (Node: data/ by default, beside the SQLite store). A key is a relative path checked
// by checkKey (no `..`), written to a temporary file then renamed, so a reader never sees half a photo.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { checkKey, type BlobStore } from "../store/blobs.ts";

const TYPES: Record<string, string> = { jpg: "image/jpeg", webp: "image/webp" };

/** The content type a file's extension says (the keys end in .jpg or .webp). */
export const typeOfKey = (key: string): string => TYPES[key.slice(key.lastIndexOf(".") + 1)] ?? "application/octet-stream";

export function fileBlobs(root: string): BlobStore {
  const path = (key: string) => join(root, ...checkKey(key).split("/"));
  return {
    async put(key, bytes) {
      const p = path(key);
      await mkdir(dirname(p), { recursive: true });
      const tmp = `${p}.${process.pid}.tmp`;
      await writeFile(tmp, bytes);
      await rename(tmp, p);
    },
    async get(key) {
      try {
        return { bytes: new Uint8Array(await readFile(path(key))), contentType: typeOfKey(key) };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw e;
      }
    },
    async delete(keys) {
      for (const k of keys) await rm(path(k), { force: true });
    },
  };
}
