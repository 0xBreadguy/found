/**
 * Family passcode gate for the whole Pages deployment.
 *
 * - FAMILY_PASSCODE unset: every request passes straight through (public / demo site).
 * - FAMILY_PASSCODE set: only the auth endpoints, the intake status probe, the
 *   owner pull endpoint (own bearer auth) and icons/fonts are reachable without
 *   a valid `found_session` cookie. Everything else gets the gate page (or 401
 *   JSON under /api/).
 * - ARCHIVE_MODE=family-passcode without a passcode: fail closed with 503.
 */

import {
  createSessionToken,
  hasValidSession,
  isAuthRequired,
  isMisconfigured,
  sessionCookie,
  verifyInviteToken,
} from "./lib/auth";
import { renderGatePage } from "./lib/gate-page";
import { apiError, redirect } from "./lib/http";
import type { PagesContext } from "./types";

const OPEN_API_PATHS = new Set(["/api/intake/status", "/api/intake/pull"]);
const OPEN_STATIC = /^\/(?:favicon\.(?:ico|svg|png)|apple-touch-icon[\w-]*\.png|robots\.txt)$/;
const FONT_FILE = /\.(?:woff2?|ttf|otf)$/i;

function isOpenPath(pathname: string): boolean {
  return (
    pathname.startsWith("/api/auth/") ||
    OPEN_API_PATHS.has(pathname) ||
    OPEN_STATIC.test(pathname) ||
    FONT_FILE.test(pathname)
  );
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const isApi = url.pathname.startsWith("/api/");

  if (isMisconfigured(env)) {
    return isApi
      ? apiError(503, "misconfigured", "ARCHIVE_MODE is family-passcode but FAMILY_PASSCODE is not set.")
      : renderGatePage({ notice: "misconfigured" });
  }
  if (!isAuthRequired(env)) return context.next();
  if (isOpenPath(url.pathname)) return context.next();

  const authenticated = await hasValidSession(request, env);
  const invite = url.searchParams.get("invite");
  const isNavigation = request.method === "GET" || request.method === "HEAD";

  // Invite links: trade the token for a cookie and drop it from the address bar.
  if (invite !== null && isNavigation && !isApi) {
    const inviteValid = await verifyInviteToken(env, invite);
    if (inviteValid || authenticated) {
      url.searchParams.delete("invite");
      const headers: Record<string, string> = inviteValid
        ? { "Set-Cookie": sessionCookie(await createSessionToken(env)) }
        : {};
      return redirect(url.pathname + url.search, 302, headers);
    }
    url.searchParams.delete("invite");
    return renderGatePage({ next: url.pathname + url.search, notice: "invalid_invite" });
  }

  if (authenticated) return context.next();
  if (isApi) return apiError(401, "unauthorized", "Enter the family passcode to continue.");
  return renderGatePage({ next: isNavigation ? url.pathname + url.search : "/" });
}
