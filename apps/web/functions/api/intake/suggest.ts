import { apiError, readJsonObject } from "../../lib/http";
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

const RELATION_KINDS = ["parent", "spouse", "sibling", "child", "other"] as const;

/**
 * POST /api/intake/suggest (application/json)
 * Required: proposedName, relationToPersonId, relationKind, submitterName.
 * Optional: birthDate, birthPlace, deathDate, deathPlace, notes, evidenceCitation, submitterRelation.
 */
export async function onRequest(context: PagesContext): Promise<Response> {
  const guard = await guardIntakeWrite(context);
  if (!guard.ok) return guard.response;
  const body = await readJsonObject(context.request, MAX_JSON_BODY_BYTES);
  if (!body.ok) return body.response;

  const reader = new FieldReader(body.value);
  const submitterName = reader.requiredText("submitterName", 120);
  const submitterRelation = reader.optionalText("submitterRelation", 120);
  const proposedName = reader.requiredText("proposedName", 200);
  const relationToPersonId = reader.requiredId("relationToPersonId");
  const relationKind = reader.requiredEnum("relationKind", RELATION_KINDS);
  const birthDate = reader.optionalText("birthDate", 120);
  const birthPlace = reader.optionalText("birthPlace", 300);
  const deathDate = reader.optionalText("deathDate", 120);
  const deathPlace = reader.optionalText("deathPlace", 300);
  const notes = reader.optionalText("notes", 10_000) ?? "";
  const evidenceCitation = reader.optionalText("evidenceCitation", 2_000);
  const invalid = reader.failure();
  if (invalid) return invalid;
  if (relationKind === undefined) return apiError(400, "invalid_submission", "relationKind is required.");

  try {
    return await quarantineSubmission(
      context,
      guard.bucket,
      compact({
        ...newSubmission(),
        kind: "node_suggestion" as const,
        submitterName,
        submitterRelation,
        proposedName,
        relationToPersonId,
        relationKind,
        birthDate,
        birthPlace,
        deathDate,
        deathPlace,
        notes,
        evidenceCitation,
      }),
    );
  } catch {
    return storageFailure();
  }
}
