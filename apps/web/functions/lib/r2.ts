/**
 * Quarantined R2 inbox: upload validation and key construction.
 *
 * Layout (everything a relative submits lives under `inbox/` and nowhere else):
 *   inbox/<submission-id>/submission.json
 *   inbox/<submission-id>/attachments/<attachment-id>-<safe-name>
 * where <submission-id> = <filesystem-safe ISO timestamp>-<uuid>.
 */

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const MAX_FILES_PER_SUBMISSION = 4;
/** Whole multipart request: two full-size files plus form fields. */
export const MAX_UPLOAD_REQUEST_BYTES = 2 * MAX_UPLOAD_BYTES + 1024 * 1024;
export const INBOX_PREFIX = "inbox/";

export type AllowedMime = "image/jpeg" | "image/png" | "image/webp" | "image/heic" | "image/heif" | "application/pdf";

export const ALLOWED_MIME_TYPES: readonly AllowedMime[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
];

const EXTENSIONS: Record<AllowedMime, readonly string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/heic": ["heic", "heif"],
  "image/heif": ["heif", "heic"],
  "application/pdf": ["pdf"],
};

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < start + length && i < bytes.length; i++) out += String.fromCharCode(bytes[i] ?? 0);
  return out;
}

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  return bytes.length >= signature.length && signature.every((byte, i) => bytes[i] === byte);
}

const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"]);
const HEIF_BRANDS = new Set(["mif1", "msf1", "heif"]);

/** Identifies a file by its leading bytes. The declared type and extension are never trusted. */
export function sniffAllowedMime(bytes: Uint8Array): AllowedMime | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (ascii(bytes, 0, 5) === "%PDF-") return "application/pdf";
  if (ascii(bytes, 0, 4) === "RIFF" && ascii(bytes, 8, 4) === "WEBP") return "image/webp";
  if (ascii(bytes, 4, 4) === "ftyp" && bytes.length >= 16) {
    // ISO-BMFF: [size:4]["ftyp"][major:4][minor:4][compatible brands...]
    const declaredSize = ((bytes[0] ?? 0) << 24) | ((bytes[1] ?? 0) << 16) | ((bytes[2] ?? 0) << 8) | (bytes[3] ?? 0);
    const boxEnd = Math.min(bytes.length, Math.max(16, declaredSize));
    const major = ascii(bytes, 8, 4);
    const compatible: string[] = [];
    for (let offset = 16; offset + 4 <= boxEnd; offset += 4) compatible.push(ascii(bytes, offset, 4));
    if (HEIC_BRANDS.has(major) || (HEIF_BRANDS.has(major) && compatible.some((brand) => HEIC_BRANDS.has(brand)))) {
      return "image/heic";
    }
    // A bare mif1/msf1 container is only accepted when it is not AVIF (not on the allow-list).
    if (HEIF_BRANDS.has(major) && !compatible.some((brand) => brand === "avif" || brand === "avis")) {
      return "image/heif";
    }
  }
  return null;
}

/** Bytes needed by `sniffAllowedMime` (covers a generous `ftyp` brand list). */
export const SNIFF_BYTES = 64;

/**
 * Reduces an untrusted filename to `[A-Za-z0-9._-]`, drops any directory part,
 * and never returns a dotfile, an empty name, or anything longer than 80 chars.
 */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const cleaned = base
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-*\.[.-]*/g, ".")
    .replace(/-{2,}/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "");
  if (cleaned.length === 0) return "file";
  if (cleaned.length <= 80) return cleaned;
  const dot = cleaned.lastIndexOf(".");
  const extension = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : "";
  return cleaned.slice(0, 80 - extension.length).replace(/[.-]+$/, "") + extension;
}

/** Sanitized filename whose extension is guaranteed to match the sniffed type. */
export function safeAttachmentName(originalName: string, mimeType: AllowedMime): string {
  const safe = sanitizeFilename(originalName);
  const extensions = EXTENSIONS[mimeType];
  const dot = safe.lastIndexOf(".");
  const current = dot > 0 ? safe.slice(dot + 1).toLowerCase() : "";
  if (extensions.includes(current)) return safe.slice(0, dot) + "." + current;
  return sanitizeFilename(`${safe.slice(0, 70)}.${extensions[0]}`);
}

export type UploadCheck =
  | { ok: true; mimeType: AllowedMime }
  | { ok: false; status: 400 | 413 | 415; error: string; message: string };

function declaredTypeAgrees(declared: string, sniffed: AllowedMime): boolean {
  const normalized = declared.split(";")[0]?.trim().toLowerCase() ?? "";
  if (normalized === "" || normalized === "application/octet-stream") return true;
  if (normalized === sniffed) return true;
  if (normalized === "image/jpg" || normalized === "image/pjpeg") return sniffed === "image/jpeg";
  const heifFamily = ["image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"];
  return heifFamily.includes(normalized) && (sniffed === "image/heic" || sniffed === "image/heif");
}

/**
 * Validates one uploaded file: size limit, magic bytes on the allow-list, and
 * a declared MIME type that does not contradict the bytes.
 */
export function validateUpload(file: { type: string; size: number }, head: Uint8Array): UploadCheck {
  if (file.size === 0) {
    return { ok: false, status: 400, error: "empty_file", message: "The uploaded file is empty." };
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return { ok: false, status: 413, error: "file_too_large", message: "Files must be 15 MB or smaller." };
  }
  const sniffed = sniffAllowedMime(head);
  if (sniffed === null) {
    return {
      ok: false,
      status: 415,
      error: "unsupported_file_type",
      message: "Only JPEG, PNG, WebP, HEIC/HEIF photos and PDF documents are accepted.",
    };
  }
  if (!declaredTypeAgrees(file.type, sniffed)) {
    return {
      ok: false,
      status: 415,
      error: "file_type_mismatch",
      message: "The file's contents do not match its declared type.",
    };
  }
  return { ok: true, mimeType: sniffed };
}

// --- Keys ---

const SUBMISSION_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const ATTACHMENT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export function isSubmissionId(value: unknown): value is string {
  return typeof value === "string" && SUBMISSION_ID.test(value);
}

/** `2026-12-25T12:04:16.894Z` + uuid -> `2026-12-25T12-04-16-894Z-<uuid>` (safe as an R2 key and a directory name). */
export function buildSubmissionId(submittedAt: Date, uuid: string = crypto.randomUUID()): string {
  return `${submittedAt.toISOString().replace(/[:.]/g, "-")}-${uuid.toLowerCase()}`;
}

export function submissionKey(submissionId: string): string {
  if (!isSubmissionId(submissionId)) throw new Error("Invalid submission id.");
  return `${INBOX_PREFIX}${submissionId}/submission.json`;
}

export function attachmentKey(submissionId: string, attachmentId: string, safeName: string): string {
  if (!isSubmissionId(submissionId)) throw new Error("Invalid submission id.");
  const leaf = `${attachmentId}-${safeName}`;
  if (!ATTACHMENT_NAME.test(leaf)) throw new Error("Invalid attachment name.");
  return `${INBOX_PREFIX}${submissionId}/attachments/${leaf}`;
}

export type InboxKey =
  | { kind: "submission"; submissionId: string }
  | { kind: "attachment"; submissionId: string; name: string };

/** Parses a key the owner asked to download; null for anything outside the inbox layout. */
export function parseInboxKey(key: string): InboxKey | null {
  if (!key.startsWith(INBOX_PREFIX)) return null;
  const segments = key.slice(INBOX_PREFIX.length).split("/");
  const submissionId = segments[0];
  if (!isSubmissionId(submissionId)) return null;
  if (segments.length === 2 && segments[1] === "submission.json") return { kind: "submission", submissionId };
  const name = segments[2];
  if (segments.length === 3 && segments[1] === "attachments" && name !== undefined && ATTACHMENT_NAME.test(name)) {
    return { kind: "attachment", submissionId, name };
  }
  return null;
}

// --- Storage adapter: R2 primary, Cloudflare KV fallback ---

import type { Env, KVNamespaceLike, R2BucketLike, R2ListOptionsLike, R2ObjectBodyLike, R2ObjectLike, R2PutOptionsLike } from "../types";

interface KvStoredMeta {
  contentType?: string;
  contentDisposition?: string;
  cacheControl?: string;
  size?: number;
  uploaded?: string;
  customMetadata?: Record<string, string>;
}

const KV_CURSOR = "kvp:";

function kvAsBucket(kv: KVNamespaceLike): R2BucketLike {
  return {
    async put(key: string, value: ArrayBuffer | ArrayBufferView | string, options?: R2PutOptionsLike): Promise<R2ObjectLike> {
      const bytes =
        typeof value === "string"
          ? new TextEncoder().encode(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      const uploaded = new Date();
      const metadata: KvStoredMeta = {
        contentType: options?.httpMetadata?.contentType,
        contentDisposition: options?.httpMetadata?.contentDisposition,
        cacheControl: options?.httpMetadata?.cacheControl,
        size: bytes.byteLength,
        uploaded: uploaded.toISOString(),
        customMetadata: options?.customMetadata,
      };
      await kv.put(key, bytes, { metadata: metadata as unknown as Record<string, unknown> });
      return { key, size: bytes.byteLength, uploaded, httpMetadata: options?.httpMetadata, customMetadata: options?.customMetadata };
    },
    async get(key: string): Promise<R2ObjectBodyLike | null> {
      const res = await kv.getWithMetadata<KvStoredMeta>(key, "arrayBuffer");
      if (res.value === null) return null;
      const bytes = new Uint8Array(res.value);
      const meta = res.metadata ?? {};
      return {
        key,
        size: bytes.byteLength,
        uploaded: meta.uploaded ? new Date(meta.uploaded) : undefined,
        httpMetadata: {
          contentType: meta.contentType,
          contentDisposition: meta.contentDisposition,
          cacheControl: meta.cacheControl,
        },
        customMetadata: meta.customMetadata,
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
        async arrayBuffer() {
          return res.value!;
        },
        async text() {
          return new TextDecoder().decode(bytes);
        },
      };
    },
    /**
     * KV only lists flat keys, so prefixes are collapsed here and the cursor is
     * our own: `kvp:<last returned entry>`. KV cannot start after a key, so each
     * page rescans from the top (1,000 keys per call) and skips what was returned.
     */
    async list(options?: R2ListOptionsLike) {
      const prefix = options?.prefix ?? "";
      const delimiter = options?.delimiter;
      const limit = options?.limit ?? 1000;
      const objects: R2ObjectLike[] = [];
      const delimitedPrefixes: string[] = [];
      let last = options?.cursor?.startsWith(KV_CURSOR) ? options.cursor.slice(KV_CURSOR.length) : "";
      let kvCursor: string | undefined;
      do {
        const page = await kv.list({ prefix, limit: 1000, cursor: kvCursor });
        for (const k of page.keys) {
          const cut = delimiter ? k.name.indexOf(delimiter, prefix.length) : -1;
          const isPrefix = delimiter !== undefined && cut !== -1;
          const name = isPrefix ? k.name.slice(0, cut + delimiter.length) : k.name;
          // Keys arrive sorted, so this skips earlier pages and repeats of the current prefix.
          if (name <= last) continue;
          if (objects.length + delimitedPrefixes.length >= limit) {
            return { objects, delimitedPrefixes, truncated: true, cursor: KV_CURSOR + last };
          }
          last = name;
          if (isPrefix) {
            delimitedPrefixes.push(name);
            continue;
          }
          const meta = (k.metadata ?? {}) as KvStoredMeta;
          objects.push({
            key: k.name,
            size: meta.size ?? 0,
            uploaded: meta.uploaded ? new Date(meta.uploaded) : undefined,
            httpMetadata: { contentType: meta.contentType },
            customMetadata: meta.customMetadata,
          });
        }
        kvCursor = page.list_complete ? undefined : page.cursor;
      } while (kvCursor);
      return { objects, delimitedPrefixes, truncated: false };
    },
    async delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) await kv.delete(k);
    },
  };
}

/** Returns the bound quarantined inbox store (R2 preferred, KV fallback), or null in static mode. */
export function resolveIntakeBucket(env: Env): R2BucketLike | null {
  if (env.INTAKE_BUCKET) return env.INTAKE_BUCKET;
  if (env.INTAKE_KV) return kvAsBucket(env.INTAKE_KV);
  return null;
}
