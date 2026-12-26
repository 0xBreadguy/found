/**
 * Shared intake plumbing: request guards, approved-fields-only field readers
 * and the single code path that writes a submission to the quarantined inbox.
 *
 * Nothing here can touch canonical archive data — the only write is
 * `bucket.put("inbox/<id>/...")` with `status: "quarantined"`.
 */

import type { EventKind, IntakeAttachmentMeta, IntakeSubmission } from "@found/core/schema";
import type { PagesContext, R2BucketLike } from "../types";
import { hasFamilyAccess } from "./auth";
import { apiError, isCrossOrigin, json, methodNotAllowed } from "./http";
import { buildSubmissionId, resolveIntakeBucket, submissionKey } from "./r2";
import { notifyIntakeWebhook, resolveWebhookUrl } from "./webhook";

export const MAX_JSON_BODY_BYTES = 64 * 1024;

export const EVENT_KINDS: readonly EventKind[] = [
  "birth",
  "baptism",
  "census",
  "marriage",
  "marriage_banns",
  "residence",
  "migration",
  "occupation",
  "military",
  "will",
  "notarial_deed",
  "death",
  "burial",
  "other",
];

export type IntakeGuard = { ok: true; bucket: R2BucketLike } | { ok: false; response: Response };

/**
 * Common gate for every relative-facing write: POST only, bucket bound,
 * same-origin, and (when a passcode is configured) a valid family session.
 * Enforced here as well as in `_middleware.ts` so a handler is never reachable
 * unauthenticated even if routing changes.
 */
export async function guardIntakeWrite(context: PagesContext): Promise<IntakeGuard> {
  const { request, env } = context;
  if (request.method !== "POST") return { ok: false, response: methodNotAllowed("POST") };
  const bucket = resolveIntakeBucket(env);
  if (!bucket) {
    return { ok: false, response: apiError(503, "intake_disabled", "Family intake is not enabled on this site.") };
  }
  if (isCrossOrigin(request)) {
    return { ok: false, response: apiError(403, "cross_origin", "Cross-origin submissions are not accepted.") };
  }
  if (!(await hasFamilyAccess(request, env))) {
    return { ok: false, response: apiError(401, "unauthorized", "Enter the family passcode to continue.") };
  }
  return { ok: true, bucket };
}

// --- Field readers (collect every problem, never throw) ---

export interface FieldError {
  field: string;
  error: "required" | "too_long" | "invalid";
}

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;

/** Strips control characters (keeping tab/newline) and trims. */
function cleanText(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
}

export class FieldReader {
  readonly errors: FieldError[] = [];

  constructor(private readonly source: Record<string, unknown>) {}

  private raw(field: string): string | undefined {
    const value = this.source[field];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string") {
      this.errors.push({ field, error: "invalid" });
      return undefined;
    }
    const cleaned = cleanText(value);
    return cleaned.length > 0 ? cleaned : undefined;
  }

  optionalText(field: string, maxLength: number): string | undefined {
    const value = this.raw(field);
    if (value !== undefined && value.length > maxLength) {
      this.errors.push({ field, error: "too_long" });
      return undefined;
    }
    return value;
  }

  requiredText(field: string, maxLength: number): string {
    const before = this.errors.length;
    const value = this.optionalText(field, maxLength);
    if (value === undefined && this.errors.length === before) this.errors.push({ field, error: "required" });
    return value ?? "";
  }

  optionalId(field: string): string | undefined {
    const value = this.raw(field);
    if (value !== undefined && !ID_PATTERN.test(value)) {
      this.errors.push({ field, error: "invalid" });
      return undefined;
    }
    return value;
  }

  requiredId(field: string): string {
    const before = this.errors.length;
    const value = this.optionalId(field);
    if (value === undefined && this.errors.length === before) this.errors.push({ field, error: "required" });
    return value ?? "";
  }

  optionalEnum<T extends string>(field: string, allowed: readonly T[]): T | undefined {
    const value = this.raw(field);
    if (value === undefined) return undefined;
    if (!(allowed as readonly string[]).includes(value)) {
      this.errors.push({ field, error: "invalid" });
      return undefined;
    }
    return value as T;
  }

  requiredEnum<T extends string>(field: string, allowed: readonly T[]): T | undefined {
    const before = this.errors.length;
    const value = this.optionalEnum(field, allowed);
    if (value === undefined && this.errors.length === before) this.errors.push({ field, error: "required" });
    return value;
  }

  /** Accepts a JSON array, a JSON-array string, or a comma/whitespace separated string. */
  idList(field: string, maxItems: number): string[] {
    let value: unknown = this.source[field];
    if (value === undefined || value === null || value === "") return [];
    if (typeof value === "string") {
      const text = value.trim();
      if (text.startsWith("[")) {
        try {
          value = JSON.parse(text);
        } catch {
          this.errors.push({ field, error: "invalid" });
          return [];
        }
      } else {
        value = text.split(/[\s,]+/).filter(Boolean);
      }
    }
    if (!Array.isArray(value) || value.length > maxItems) {
      this.errors.push({ field, error: Array.isArray(value) ? "too_long" : "invalid" });
      return [];
    }
    const ids: string[] = [];
    for (const item of value) {
      if (typeof item !== "string" || !ID_PATTERN.test(item.trim())) {
        this.errors.push({ field, error: "invalid" });
        return [];
      }
      if (!ids.includes(item.trim())) ids.push(item.trim());
    }
    return ids;
  }

  failure(): Response | null {
    if (this.errors.length === 0) return null;
    return json(
      { ok: false, error: "invalid_submission", message: "Some fields are missing or invalid.", fields: this.errors },
      400,
    );
  }
}

/** Drops `undefined` so stored JSON carries only the fields that were provided. */
export function compact<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) if (entry !== undefined) out[key] = entry;
  return out as T;
}

// --- The one write path ---

export interface NewSubmission {
  id: string;
  submittedAt: string;
}

export function newSubmission(now: Date = new Date()): NewSubmission {
  return { id: buildSubmissionId(now), submittedAt: now.toISOString() };
}

/** Distributive omit so each member of the union keeps its own fields. */
type Draft<T> = T extends unknown ? Omit<T, "status" | "attachments"> : never;

/**
 * Persists a submission as `inbox/<id>/submission.json`, always quarantined.
 * `status` is not a parameter: relatives cannot create anything else.
 * Fires an optional signed metadata-only webhook via `context.waitUntil()` only
 * after the storage write succeeds.
 */
export async function quarantineSubmission(
  context: Pick<PagesContext, "env" | "waitUntil">,
  bucket: R2BucketLike,
  draft: Draft<IntakeSubmission>,
  attachments: IntakeAttachmentMeta[] = [],
): Promise<Response> {
  const submission = { ...draft, status: "quarantined", attachments } as IntakeSubmission;
  await bucket.put(submissionKey(submission.id), JSON.stringify(submission, null, 2), {
    httpMetadata: { contentType: "application/json" },
    customMetadata: { kind: submission.kind, status: "quarantined" },
  });
  if (resolveWebhookUrl(context.env) !== null) {
    context.waitUntil(notifyIntakeWebhook(context.env, submission));
  }
  return json({ ok: true, id: submission.id, status: "quarantined", submittedAt: submission.submittedAt }, 201);
}

export function storageFailure(): Response {
  return apiError(502, "storage_unavailable", "The submission could not be stored. Please try again.");
}
