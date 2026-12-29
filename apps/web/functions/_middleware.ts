/**
 * Family passcode gate for the whole Pages deployment.
 *
 * - FAMILY_PASSCODE unset: every request passes straight through (public / demo site).
 * - FAMILY_PASSCODE set: only the auth endpoints, the intake status probe, the
 *   owner pull endpoint (own bearer auth) and icons/fonts are reachable without
 *   a valid `found_session` cookie. Everything else gets the gate page (or 401
 *   JSON under /api/).
 * - ARCHIVE_MODE set to anything but public-strict without a passcode: fail closed with 503.
 */

import {
  MISCONFIGURED_MESSAGE,
  createSessionToken,
  hasValidSession,
  isAuthRequired,
  isMisconfigured,
  limitAttempts,
  safeNextPath,
  sessionCookie,
  verifyInviteToken,
} from "./lib/auth";
import { detectGateLocale, renderGatePage } from "./lib/gate-page";
import { apiError, redirect } from "./lib/http";
import type { PagesContext } from "./types";

const OPEN_API_PATHS = new Set([
  "/api/auth/unlock",
  "/api/auth/logout",
  "/api/auth/status",
  "/api/intake/status",
  "/api/intake/pull",
]);
const OPEN_STATIC = /^\/(?:favicon\.(?:ico|svg|png)|apple-touch-icon[\w-]*\.png|robots\.txt)$/;
// No percent-encoding: %2e, %2f or %5c could resolve to something other than a font.
const FONT_FILE = /^[^%]+\.(?:woff2?|ttf|otf)$/i;

function isOpenPath(pathname: string): boolean {
  return (
    OPEN_API_PATHS.has(pathname) ||
    OPEN_STATIC.test(pathname) ||
    FONT_FILE.test(pathname)
  );
}

/** Gated content must not outlive the session in a browser or shared cache. */
function uncacheable(response: Response): Response {
  const copy = new Response(response.body, response);
  copy.headers.set("Cache-Control", "private, no-store");
  copy.headers.append("Vary", "Cookie");
  return copy;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const isApi = url.pathname.startsWith("/api/");

  const lang = detectGateLocale(request);

  if (isMisconfigured(env)) {
    return isApi
      ? apiError(503, "misconfigured", MISCONFIGURED_MESSAGE)
      : renderGatePage({ notice: "misconfigured", lang });
  }
  if (!isAuthRequired(env)) return context.next();
  if (isOpenPath(url.pathname)) return context.next();

  const authenticated = await hasValidSession(request, env);
  const invite = url.searchParams.get("invite");
  const isNavigation = request.method === "GET" || request.method === "HEAD";

  // Invite links: trade the token for a cookie and drop it from the address bar.
  if (invite !== null && isNavigation && !isApi) {
    url.searchParams.delete("invite");
    const next = safeNextPath(url.pathname + url.search);
    const verify = () => verifyInviteToken(env, invite);
    if (authenticated) {
      // Already in: a stale link is harmless, a valid one renews the session.
      return redirect(next, 302, (await verify()) ? { "Set-Cookie": sessionCookie(await createSessionToken(env)) } : {});
    }
    const attempt = await limitAttempts(request, verify);
    if (attempt.ok) return redirect(next, 302, { "Set-Cookie": sessionCookie(await createSessionToken(env)) });
    if (attempt.retryAfterSeconds === null) return renderGatePage({ next, notice: "invalid_invite", lang });
    const headers = { "Retry-After": String(attempt.retryAfterSeconds) };
    return renderGatePage({ next, notice: "rate_limited", status: 429, headers, lang });
  }

  if (authenticated) return uncacheable(await context.next());
  if (isApi) return apiError(401, "unauthorized", "Enter the family passcode to continue.");
  return renderGatePage({ next: isNavigation ? safeNextPath(url.pathname + url.search) : "/", lang });
}
