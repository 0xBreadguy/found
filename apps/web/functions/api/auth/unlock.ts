import {
  MISCONFIGURED_MESSAGE,
  checkPasscode,
  createSessionToken,
  isAuthRequired,
  isMisconfigured,
  limitAttempts,
  safeNextPath,
  sessionCookie,
} from "../../lib/auth";
import { detectGateLocale, renderGatePage } from "../../lib/gate-page";
import { apiError, isCrossOrigin, json, methodNotAllowed, readBodyCapped, redirect } from "../../lib/http";
import type { PagesContext } from "../../types";

const MAX_BODY_BYTES = 4 * 1024;

/**
 * POST /api/auth/unlock
 * - JSON `{ "passcode": "..." }` -> `{ ok, authenticated }` (+ session cookie)
 * - HTML form (`passcode`, `next`) from the gate page -> 303 redirect, or the gate again on failure
 */
export async function onRequest({ request, env }: PagesContext): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  if (isCrossOrigin(request)) return apiError(403, "cross_origin", "Cross-origin requests are not accepted.");

  const contentType = (request.headers.get("Content-Type") ?? "").toLowerCase();
  const isForm = contentType.startsWith("application/x-www-form-urlencoded");
  if (!isForm && !contentType.startsWith("application/json")) {
    return apiError(415, "unsupported_media_type", "Send application/json or a form post.");
  }

  const bytes = await readBodyCapped(request, MAX_BODY_BYTES);
  if (bytes === null) return apiError(413, "payload_too_large", "Request body is too large.");
  const text = new TextDecoder().decode(bytes);

  let passcode: unknown;
  let next = "/";
  if (isForm) {
    const params = new URLSearchParams(text);
    passcode = params.get("passcode");
    next = safeNextPath(params.get("next"));
  } else {
    try {
      const body: unknown = JSON.parse(text);
      passcode = typeof body === "object" && body !== null ? (body as Record<string, unknown>).passcode : undefined;
    } catch {
      return apiError(400, "invalid_json", "Request body is not valid JSON.");
    }
  }

  const lang = detectGateLocale(request);

  if (isMisconfigured(env)) {
    return isForm
      ? renderGatePage({ notice: "misconfigured", lang })
      : apiError(503, "misconfigured", MISCONFIGURED_MESSAGE);
  }
  if (!isAuthRequired(env)) {
    return isForm ? redirect(next, 303) : json({ ok: true, authRequired: false, authenticated: true });
  }
  const attempt = await limitAttempts(request, () => checkPasscode(env, passcode));
  if (!attempt.ok && attempt.retryAfterSeconds !== null) {
    const headers = { "Retry-After": String(attempt.retryAfterSeconds) };
    return isForm
      ? renderGatePage({ next, notice: "rate_limited", status: 429, headers, lang })
      : apiError(429, "rate_limited", "Too many attempts. Wait a few minutes, then try again.", headers);
  }
  if (!attempt.ok) {
    return isForm
      ? renderGatePage({ next, notice: "invalid_passcode", lang })
      : apiError(401, "invalid_passcode", "That passcode didn’t match.");
  }

  const cookie = { "Set-Cookie": sessionCookie(await createSessionToken(env)) };
  return isForm ? redirect(next, 303, cookie) : json({ ok: true, authRequired: true, authenticated: true }, 200, cookie);
}
