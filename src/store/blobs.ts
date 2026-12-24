// The blob store (SPEC §5, ADR « identification and photos »): photos are blobs, never in the database. One small
// interface, so the same API runs on files under data/ (Node, src/node/blobs-file.ts), on R2 (Workers) and in memory
// (the tests); an S3-compatible store is another adapter.

export interface StoredBlob {
  bytes: Uint8Array;
  contentType: string;
}

export interface BlobStore {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** The blob, or null when there is none under the key. */
  get(key: string): Promise<StoredBlob | null>;
  /** Removes the blobs; a key with no blob is not an error. */
  delete(keys: string[]): Promise<void>;
}

/** A blob key: path segments of letters, digits, `.`, `_` and `-`, none of them `.` or `..`. */
const KEY = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

export function checkKey(key: string): string {
  if (!KEY.test(key) || key.length > 200 || key.split("/").some((s) => s === "." || s === "..")) throw new Error(`not a blob key: ${key}`);
  return key;
}

/** The blobs in memory: the tests' store. */
export function memoryBlobs(): BlobStore & { keys(): string[] } {
  const m = new Map<string, StoredBlob>();
  return {
    async put(key, bytes, contentType) {
      m.set(checkKey(key), { bytes: new Uint8Array(bytes), contentType });
    },
    async get(key) {
      return m.get(checkKey(key)) ?? null;
    },
    async delete(keys) {
      for (const k of keys) m.delete(checkKey(k));
    },
    keys: () => [...m.keys()].sort(),
  };
}

/** The part of Cloudflare's R2Bucket the adapter uses. */
export interface R2Like {
  put(key: string, value: Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; httpMetadata?: { contentType?: string } } | null>;
  delete(keys: string | string[]): Promise<void>;
}

/** The blobs in an R2 bucket (the `cloudflare` profile). */
export function r2Blobs(bucket: R2Like): BlobStore {
  return {
    async put(key, bytes, contentType) {
      await bucket.put(checkKey(key), bytes, { httpMetadata: { contentType } });
    },
    async get(key) {
      const o = await bucket.get(checkKey(key));
      if (!o) return null;
      return { bytes: new Uint8Array(await o.arrayBuffer()), contentType: o.httpMetadata?.contentType ?? "application/octet-stream" };
    },
    async delete(keys) {
      if (keys.length) await bucket.delete(keys.map(checkKey));
    },
  };
}
