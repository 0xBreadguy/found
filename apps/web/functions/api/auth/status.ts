import { hasFamilyAccess, isAuthRequired } from "../../lib/auth";
import { json, methodNotAllowed } from "../../lib/http";
import type { PagesContext } from "../../types";

/** GET /api/auth/status -> { authRequired, authenticated } (authenticated is true when no gate is configured). */
export async function onRequest({ request, env }: PagesContext): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed("GET");
  return json({ authRequired: isAuthRequired(env), authenticated: await hasFamilyAccess(request, env) });
}
