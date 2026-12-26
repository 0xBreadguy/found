import { readJsonObject } from "../../lib/http";
import {
  FieldReader,
  MAX_JSON_BODY_BYTES,
  compact,
  guardIntakeWrite,
  newSubmission,
  quarantineSubmission,
  storageFailure,
} from "../../lib/intake";
import type { PagesContext } from "../../types";

/**
 * POST /api/intake/dispute (application/json)
 * Required: targetPersonId, reason, submitterName.
 * Optional: targetField, currentValue, proposedValue, evidenceCitation, submitterRelation.
 */
export async function onRequest(context: PagesContext): Promise<Response> {
  const guard = await guardIntakeWrite(context);
  if (!guard.ok) return guard.response;
  const body = await readJsonObject(context.request, MAX_JSON_BODY_BYTES);
  if (!body.ok) return body.response;

  const reader = new FieldReader(body.value);
  const draft = compact({
    ...newSubmission(),
    kind: "dispute" as const,
    submitterName: reader.requiredText("submitterName", 120),
    submitterRelation: reader.optionalText("submitterRelation", 120),
    targetPersonId: reader.requiredId("targetPersonId"),
    targetField: reader.optionalText("targetField", 120),
    currentValue: reader.optionalText("currentValue", 2_000),
    proposedValue: reader.optionalText("proposedValue", 2_000),
    reason: reader.requiredText("reason", 10_000),
    evidenceCitation: reader.optionalText("evidenceCitation", 2_000),
  });
  const invalid = reader.failure();
  if (invalid) return invalid;

  try {
    return await quarantineSubmission(context, guard.bucket, draft);
  } catch {
    return storageFailure();
  }
}
