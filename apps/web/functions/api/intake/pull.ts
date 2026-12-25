import type { IntakeSubmission } from "@found/core/schema";
import { verifyOwnerBearer } from "../../lib/auth";
import { apiError, json, methodNotAllowed, readJsonObject } from "../../lib/http";
import { INBOX_PREFIX, isSubmissionId, parseInboxKey, resolveIntakeBucket, submissionKey } from "../../lib/r2";
import type { PagesContext, R2BucketLike } from "../../types";

/** Each listed submission costs one R2 read; stay well inside the per-request subrequest budget. */
const MAX_PAGE_SIZE = 25;
const MAX_ACK_IDS = 20;

/**
 * Owner-only inbox access, used by `found intake pull`.
 *
 *   GET  /api/intake/pull[?cursor=&limit=&status=quarantined|all]  -> { submissions, truncated, cursor }
 *   GET  /api/intake/pull?key=inbox/<id>/...                       -> raw object bytes
 *   POST /api/intake/pull { "ids": [...] }                         -> marks submissions `pulled`
 *
 * Gated by a constant-time `Authorization: Bearer <OWNER_PULL_TOKEN>` check;
 * fails closed (503) when the token is not configured.
 */
export async function onRequest({ request, env }: PagesContext): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") return methodNotAllowed("GET, POST");

  const auth = await verifyOwnerBearer(request, env);
  if (auth === "unconfigured") {
    return apiError(503, "pull_disabled", "OWNER_PULL_TOKEN is not configured for this site.");
  }
  if (auth !== "ok") {
    return apiError(401, "unauthorized", "A valid owner token is required.", { "WWW-Authenticate": "Bearer" });
  }
  const bucket = resolveIntakeBucket(env);
  if (!bucket) return apiError(503, "intake_disabled", "No intake store is bound to this site.");

  if (request.method === "POST") return acknowledge(request, bucket);
  const url = new URL(request.url);
  const key = url.searchParams.get("key");
  return key === null ? list(url, bucket) : download(key, bucket);
}

async function readSubmission(bucket: R2BucketLike, submissionId: string): Promise<IntakeSubmission | null> {
  const object = await bucket.get(submissionKey(submissionId));
  if (!object) return null;
  try {
    const parsed = JSON.parse(await object.text()) as IntakeSubmission;
    return parsed.id === submissionId ? parsed : null;
  } catch {
    return null;
  }
}

async function list(url: URL, bucket: R2BucketLike): Promise<Response> {
  const requested = Number(url.searchParams.get("limit") ?? MAX_PAGE_SIZE);
  const limit = Number.isInteger(requested) && requested > 0 ? Math.min(requested, MAX_PAGE_SIZE) : MAX_PAGE_SIZE;
  const includeAll = url.searchParams.get("status") === "all";

  const page = await bucket.list({
    prefix: INBOX_PREFIX,
    delimiter: "/",
    limit,
    cursor: url.searchParams.get("cursor") ?? undefined,
  });

  const submissions: IntakeSubmission[] = [];
  let unreadable = 0;
  for (const prefix of page.delimitedPrefixes) {
    const submissionId = prefix.slice(INBOX_PREFIX.length).replace(/\/$/, "");
    const submission = isSubmissionId(submissionId) ? await readSubmission(bucket, submissionId) : null;
    if (submission === null) unreadable++;
    else if (includeAll || submission.status === "quarantined") submissions.push(submission);
  }
  return json({ ok: true, submissions, unreadable, truncated: page.truncated, cursor: page.truncated ? page.cursor : undefined });
}

async function download(key: string, bucket: R2BucketLike): Promise<Response> {
  const parsed = parseInboxKey(key);
  if (parsed === null) return apiError(400, "invalid_key", "Only inbox/<submission-id>/... keys can be downloaded.");
  const object = await bucket.get(key);
  if (!object) return apiError(404, "not_found", "No such object in the inbox.");
  const filename = parsed.kind === "attachment" ? parsed.name : "submission.json";
  return new Response(object.body, {
    headers: {
      "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
      "Content-Length": String(object.size),
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function acknowledge(request: Request, bucket: R2BucketLike): Promise<Response> {
  const body = await readJsonObject(request, 16 * 1024);
  if (!body.ok) return body.response;
  const ids = body.value.ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_ACK_IDS || !ids.every(isSubmissionId)) {
    return apiError(400, "invalid_ids", `Send { "ids": [...] } with 1-${MAX_ACK_IDS} submission ids.`);
  }

  const pulledAt = new Date().toISOString();
  const acknowledged: string[] = [];
  const missing: string[] = [];
  for (const id of new Set<string>(ids)) {
    const submission = await readSubmission(bucket, id);
    if (submission === null) {
      missing.push(id);
      continue;
    }
    // Only quarantined -> pulled; later states (merged / rejected) are never rewound.
    if (submission.status === "quarantined") {
      await bucket.put(submissionKey(id), JSON.stringify({ ...submission, status: "pulled", pulledAt }, null, 2), {
        httpMetadata: { contentType: "application/json" },
        customMetadata: { kind: submission.kind, status: "pulled" },
      });
    }
    acknowledged.push(id);
  }
  return json({ ok: true, acknowledged, missing, pulledAt });
}
