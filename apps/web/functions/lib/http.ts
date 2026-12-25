/** Shared response + request-body helpers for Pages Functions. */

const API_HEADERS: Record<string, string> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

export function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...API_HEADERS, "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
  });
}

export function apiError(
  status: number,
  error: string,
  message: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return json({ ok: false, error, message }, status, extraHeaders);
}

export function methodNotAllowed(allow: string): Response {
  return apiError(405, "method_not_allowed", `Use ${allow}.`, { Allow: allow });
}

export function redirect(location: string, status: 302 | 303, extraHeaders: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { ...API_HEADERS, Location: location, ...extraHeaders } });
}

/**
 * Browsers send `Origin` on every cross-site POST. A present-but-different
 * origin is rejected; an absent one (CLI, same-origin GET-era browsers) passes
 * and still has to clear the session / bearer check.
 */
export function isCrossOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (origin === null) return false;
  return origin !== new URL(request.url).origin;
}

/** Reads the request body, returning null as soon as it exceeds `maxBytes`. */
export async function readBodyCapped(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(request.headers.get("Content-Length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export type JsonBodyResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; response: Response };

/** Parses a capped `application/json` body that must be a plain object. */
export async function readJsonObject(request: Request, maxBytes: number): Promise<JsonBodyResult> {
  const contentType = (request.headers.get("Content-Type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return { ok: false, response: apiError(415, "unsupported_media_type", "Send application/json.") };
  }
  const bytes = await readBodyCapped(request, maxBytes);
  if (bytes === null) {
    return { ok: false, response: apiError(413, "payload_too_large", "Request body is too large.") };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, response: apiError(400, "invalid_json", "Request body is not valid JSON.") };
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { ok: false, response: apiError(400, "invalid_json", "Request body must be a JSON object.") };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}
