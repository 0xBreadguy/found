import { checkPasscode, createSessionToken, isAuthRequired, isMisconfigured, safeNextPath, sessionCookie } from "../../lib/auth";
import { renderGatePage } from "../../lib/gate-page";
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

  if (isMisconfigured(env)) {
    return isForm
      ? renderGatePage({ notice: "misconfigured" })
      : apiError(503, "misconfigured", "ARCHIVE_MODE is family-passcode but FAMILY_PASSCODE is not set.");
  }
  if (!isAuthRequired(env)) {
    return isForm ? redirect(next, 303) : json({ ok: true, authRequired: false, authenticated: true });
  }
  if (!(await checkPasscode(env, passcode))) {
    return isForm
      ? renderGatePage({ next, notice: "invalid_passcode" })
      : apiError(401, "invalid_passcode", "That passcode didn’t match.");
  }

  const cookie = { "Set-Cookie": sessionCookie(await createSessionToken(env)) };
  return isForm ? redirect(next, 303, cookie) : json({ ok: true, authRequired: true, authenticated: true }, 200, cookie);
}
