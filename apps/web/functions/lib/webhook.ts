/**
 * Optional signed webhook notification fired after a submission is safely
 * persisted to the quarantined inbox.
 *
 * Privacy invariant: the webhook carries only opaque routing metadata (event,
 * submission id, kind, timestamp, attachment count) — never submitter names,
 * notes, living-person details, or binary attachment bytes. The receiver pulls
 * the full submission over HTTPS using `OWNER_PULL_TOKEN`.
 */

import type { IntakeSubmission } from "@found/core/schema";
import type { Env } from "../types";

export const WEBHOOK_SIGNATURE_HEADER = "X-Found-Signature";
export const WEBHOOK_EVENT_HEADER = "X-Found-Event";
export const WEBHOOK_EVENT_SUBMITTED = "intake.submitted";
export const WEBHOOK_TIMEOUT_MS = 8_000;

export interface IntakeWebhookPayload {
  event: typeof WEBHOOK_EVENT_SUBMITTED;
  id: string;
  kind: IntakeSubmission["kind"];
  submittedAt: string;
  attachmentCount: number;
}

const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

/** Validates the configured webhook URL (HTTPS required, except localhost for local testing). */
export function resolveWebhookUrl(env: Env): string | null {
  const raw = env.INTAKE_WEBHOOK_URL?.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  const local = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname === "[::1]";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && local)) return null;
  return parsed.toString();
}

/** Computes `sha256=<lowercase-hex>` HMAC-SHA256 over the exact UTF-8 request body. */
export async function signWebhookPayload(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return `sha256=${toHex(new Uint8Array(sig))}`;
}

export function buildWebhookPayload(submission: IntakeSubmission): IntakeWebhookPayload {
  return {
    event: WEBHOOK_EVENT_SUBMITTED,
    id: submission.id,
    kind: submission.kind,
    submittedAt: submission.submittedAt,
    attachmentCount: submission.attachments?.length ?? 0,
  };
}

/**
 * Best-effort signed POST to `env.INTAKE_WEBHOOK_URL`.
 * Never throws so background `waitUntil()` delivery can never reject or disrupt
 * the relative's submission response.
 */
export async function notifyIntakeWebhook(
  env: Env,
  submission: IntakeSubmission,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const url = resolveWebhookUrl(env);
  if (url === null) return false;

  const body = JSON.stringify(buildWebhookPayload(submission));
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    [WEBHOOK_EVENT_HEADER]: WEBHOOK_EVENT_SUBMITTED,
  };
  const secret = env.INTAKE_WEBHOOK_SECRET?.trim();
  if (secret) {
    headers[WEBHOOK_SIGNATURE_HEADER] = await signWebhookPayload(secret, body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body,
      signal: controller.signal,
    });
    await response.arrayBuffer().catch(() => {});
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
