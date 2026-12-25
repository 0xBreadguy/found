import { hasFamilyAccess, isAuthRequired } from "../../lib/auth";
import { json, methodNotAllowed } from "../../lib/http";
import {
  ALLOWED_MIME_TYPES,
  MAX_FILES_PER_SUBMISSION,
  MAX_UPLOAD_BYTES,
  MAX_UPLOAD_REQUEST_BYTES,
  resolveIntakeBucket,
} from "../../lib/r2";
import type { PagesContext } from "../../types";

/**
 * GET /api/intake/status — public capability probe for the viewer.
 * `authenticated` is true when no passcode gate is configured.
 */
export async function onRequest({ request, env }: PagesContext): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed("GET");
  return json({
    intakeEnabled: Boolean(resolveIntakeBucket(env)),
    authRequired: isAuthRequired(env),
    authenticated: await hasFamilyAccess(request, env),
    maxUploadBytes: MAX_UPLOAD_BYTES,
    maxRequestBytes: MAX_UPLOAD_REQUEST_BYTES,
    maxFiles: MAX_FILES_PER_SUBMISSION,
    acceptedTypes: ALLOWED_MIME_TYPES,
  });
}
