import { clearedSessionCookie } from "../../lib/auth";
import { apiError, isCrossOrigin, json, methodNotAllowed, redirect } from "../../lib/http";
import type { PagesContext } from "../../types";

/** POST /api/auth/logout -> clears the session cookie (303 to `/` for form posts). */
export async function onRequest({ request }: PagesContext): Promise<Response> {
  if (request.method !== "POST") return methodNotAllowed("POST");
  if (isCrossOrigin(request)) return apiError(403, "cross_origin", "Cross-origin requests are not accepted.");
  const cookie = { "Set-Cookie": clearedSessionCookie() };
  const isForm = (request.headers.get("Content-Type") ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded");
  return isForm ? redirect("/", 303, cookie) : json({ ok: true, authenticated: false }, 200, cookie);
}
