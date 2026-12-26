/**
 * Minimal structural types for Cloudflare Pages Functions.
 *
 * Declared locally so `functions/` typechecks with zero npm dependencies
 * (no `@cloudflare/workers-types`). Only the surface these functions use is
 * modelled; the real R2 binding is a structural superset of `R2BucketLike`.
 */

export interface R2HttpMetadataLike {
  contentType?: string;
  contentDisposition?: string;
  cacheControl?: string;
}

export interface R2ObjectLike {
  key: string;
  size: number;
  uploaded?: Date;
  httpMetadata?: R2HttpMetadataLike;
  customMetadata?: Record<string, string>;
}

export interface R2ObjectBodyLike extends R2ObjectLike {
  body: ReadableStream<Uint8Array>;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export interface R2PutOptionsLike {
  httpMetadata?: R2HttpMetadataLike;
  customMetadata?: Record<string, string>;
}

export interface R2ListOptionsLike {
  prefix?: string;
  delimiter?: string;
  cursor?: string;
  limit?: number;
}

export interface R2ListResultLike {
  objects: R2ObjectLike[];
  delimitedPrefixes: string[];
  truncated: boolean;
  cursor?: string;
}

export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string,
    options?: R2PutOptionsLike,
  ): Promise<R2ObjectLike | null>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  list(options?: R2ListOptionsLike): Promise<R2ListResultLike>;
  delete(keys: string | string[]): Promise<void>;
}

export interface KVNamespaceLike {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | string,
    options?: { metadata?: Record<string, unknown> },
  ): Promise<void>;
  getWithMetadata<M = Record<string, unknown>>(
    key: string,
    type: "arrayBuffer",
  ): Promise<{ value: ArrayBuffer | null; metadata: M | null }>;
  list(options?: {
    prefix?: string;
    limit?: number;
    cursor?: string;
  }): Promise<{
    keys: Array<{ name: string; metadata?: Record<string, unknown> }>;
    list_complete: boolean;
    cursor?: string;
  }>;
  delete(key: string): Promise<void>;
}

export interface AssetsFetcherLike {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface Env {
  /** Cloudflare Pages static asset binding (present inside compiled `_worker.js`). */
  ASSETS?: AssetsFetcherLike;
  /** Private R2 bucket for quarantined family submissions. Preferred when R2 is enabled. */
  INTAKE_BUCKET?: R2BucketLike;
  /** Optional Cloudflare KV fallback when R2 is not yet enabled on the account (up to 25 MiB/key). */
  INTAKE_KV?: KVNamespaceLike;
  /** Shared family passcode. Unset = fully public static site (demo / public-strict). */
  FAMILY_PASSCODE?: string;
  /**
   * Separate token for `?invite=` links, so a leaked link can be revoked without
   * changing the passcode. Unset = invite links carry FAMILY_PASSCODE. Rotating
   * it stops new sign-ins only; rotate SESSION_SECRET to end existing sessions.
   */
  FAMILY_INVITE_TOKEN?: string;
  /** Extra HMAC key material for session cookies. Rotating it signs everyone out. */
  SESSION_SECRET?: string;
  /** Owner bearer token for `found intake pull`. Unset = pull endpoint fails closed. */
  OWNER_PULL_TOKEN?: string;
  /** Optional HTTPS webhook URL pinged with metadata-only JSON after a submission is quarantined. */
  INTAKE_WEBHOOK_URL?: string;
  /** Optional HMAC-SHA256 secret used to sign webhook payloads in `X-Found-Signature: sha256=<hex>`. */
  INTAKE_WEBHOOK_SECRET?: string;
  /**
   * Projection mode of the deployed bundle. Any value other than
   * "public-strict" (typos included) makes the site refuse to serve anything
   * unless FAMILY_PASSCODE is also set.
   */
  ARCHIVE_MODE?: string;
}

export interface PagesContext<E = Env> {
  request: Request;
  env: E;
  params: Record<string, string | string[]>;
  data: Record<string, unknown>;
  next(input?: Request | string, init?: RequestInit): Promise<Response>;
  waitUntil(promise: Promise<unknown>): void;
}

export type PagesHandler<E = Env> = (context: PagesContext<E>) => Response | Promise<Response>;
