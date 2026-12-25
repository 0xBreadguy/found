import type {
  R2BucketLike,
  R2ListOptionsLike,
  R2ListResultLike,
  R2ObjectBodyLike,
  R2ObjectLike,
  R2PutOptionsLike,
} from "../../../apps/web/functions/types";

interface Stored {
  bytes: Uint8Array<ArrayBuffer>;
  options: R2PutOptionsLike;
  uploaded: Date;
}

/** In-memory stand-in for an R2 bucket: lexicographic listing with prefix, delimiter, limit and cursor. */
export class MockR2Bucket implements R2BucketLike {
  readonly objects = new Map<string, Stored>();
  /** Set to make every `put` reject, to exercise storage-failure paths. */
  failPuts = false;

  keys(): string[] {
    return [...this.objects.keys()].sort();
  }

  text(key: string): string {
    const stored = this.objects.get(key);
    if (!stored) throw new Error(`No object at ${key}`);
    return new TextDecoder().decode(stored.bytes);
  }

  json<T = Record<string, unknown>>(key: string): T {
    return JSON.parse(this.text(key)) as T;
  }

  async put(key: string, value: ArrayBuffer | ArrayBufferView | string, options: R2PutOptionsLike = {}): Promise<R2ObjectLike> {
    if (this.failPuts) throw new Error("R2 unavailable");
    let bytes: Uint8Array<ArrayBuffer>;
    if (typeof value === "string") bytes = new TextEncoder().encode(value);
    else if (value instanceof ArrayBuffer) bytes = new Uint8Array(value.slice(0));
    else bytes = new Uint8Array(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    const stored: Stored = { bytes, options, uploaded: new Date() };
    this.objects.set(key, stored);
    return this.describe(key, stored);
  }

  async get(key: string): Promise<R2ObjectBodyLike | null> {
    const stored = this.objects.get(key);
    if (!stored) return null;
    const { bytes } = stored;
    return {
      ...this.describe(key, stored),
      body: new Blob([bytes]).stream(),
      arrayBuffer: async () => bytes.slice().buffer,
      text: async () => new TextDecoder().decode(bytes),
    };
  }

  async list(options: R2ListOptionsLike = {}): Promise<R2ListResultLike> {
    const prefix = options.prefix ?? "";
    const limit = options.limit ?? 1000;
    // Collapse keys into entries the way R2 does when a delimiter is given.
    const entries: { name: string; isPrefix: boolean }[] = [];
    for (const key of this.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      const cut = options.delimiter ? rest.indexOf(options.delimiter) : -1;
      const name = cut === -1 ? key : prefix + rest.slice(0, cut + 1);
      if (entries.at(-1)?.name !== name) entries.push({ name, isPrefix: cut !== -1 });
    }
    const start = options.cursor ? entries.findIndex((entry) => entry.name > options.cursor!) : 0;
    const from = start === -1 ? entries.length : start;
    const page = entries.slice(from, from + limit);
    const truncated = from + limit < entries.length;
    return {
      objects: page.filter((entry) => !entry.isPrefix).map((entry) => this.describe(entry.name, this.objects.get(entry.name)!)),
      delimitedPrefixes: page.filter((entry) => entry.isPrefix).map((entry) => entry.name),
      truncated,
      cursor: truncated ? page.at(-1)?.name : undefined,
    };
  }

  async delete(keys: string | string[]): Promise<void> {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
  }

  private describe(key: string, stored: Stored): R2ObjectLike {
    return {
      key,
      size: stored.bytes.byteLength,
      uploaded: stored.uploaded,
      httpMetadata: stored.options.httpMetadata,
      customMetadata: stored.options.customMetadata,
    };
  }
}
