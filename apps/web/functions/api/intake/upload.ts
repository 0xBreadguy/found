import type { IntakeAttachmentMeta } from "@found/core/schema";
import { apiError, readBodyCapped } from "../../lib/http";
import {
  EVENT_KINDS,
  FieldReader,
  compact,
  guardIntakeWrite,
  newSubmission,
  quarantineSubmission,
  storageFailure,
} from "../../lib/intake";
import {
  MAX_FILES_PER_SUBMISSION,
  MAX_UPLOAD_REQUEST_BYTES,
  SNIFF_BYTES,
  attachmentKey,
  safeAttachmentName,
  validateUpload,
} from "../../lib/r2";
import type { PagesContext } from "../../types";

/** The part of `File` this handler relies on (identical across Workers, browsers and Bun). */
interface UploadedFile {
  name: string;
  type: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * POST /api/intake/upload (multipart/form-data)
 *
 * Files: up to 4 photos/PDFs in any file field (15 MiB each, magic-byte checked).
 * Fields: title, notes, associatedPersonIds, associatedMysteryId, eventKind,
 * approximateDate, location, submitterName, submitterRelation — either as
 * individual form fields or as one JSON object in a `metadata` field.
 * A submission needs at least one file or a non-empty note.
 */
export async function onRequest(context: PagesContext): Promise<Response> {
  const guard = await guardIntakeWrite(context);
  if (!guard.ok) return guard.response;
  const { request } = context;

  const contentType = request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
    return apiError(415, "unsupported_media_type", "Send multipart/form-data.");
  }
  const body = await readBodyCapped(request, MAX_UPLOAD_REQUEST_BYTES);
  if (body === null) return apiError(413, "payload_too_large", "The upload is too large.");

  let entries: [string, string | UploadedFile][];
  try {
    const form = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
    entries = [...(form.entries() as Iterable<[string, string | UploadedFile]>)];
  } catch {
    return apiError(400, "invalid_form", "The upload could not be read.");
  }

  const fields: Record<string, unknown> = {};
  const files: UploadedFile[] = [];
  for (const [name, value] of entries) {
    if (typeof value !== "string") {
      // Browsers send an empty, nameless part for an untouched file input.
      if (value.size > 0 || value.name !== "") files.push(value);
    } else if (name === "metadata") {
      try {
        const parsed: unknown = JSON.parse(value);
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error("not an object");
        for (const [key, entry] of Object.entries(parsed)) if (!(key in fields)) fields[key] = entry;
      } catch {
        return apiError(400, "invalid_metadata", "The metadata field must be a JSON object.");
      }
    } else {
      fields[name] = value;
    }
  }
  if (files.length > MAX_FILES_PER_SUBMISSION) {
    return apiError(400, "too_many_files", `Attach at most ${MAX_FILES_PER_SUBMISSION} files per submission.`);
  }

  const reader = new FieldReader(fields);
  const submitterName = reader.requiredText("submitterName", 120);
  const submitterRelation = reader.optionalText("submitterRelation", 120);
  const notes = reader.optionalText("notes", 10_000) ?? "";
  const explicitTitle = reader.optionalText("title", 200);
  const associatedPersonIds = reader.idList("associatedPersonIds", 50);
  const associatedMysteryId = reader.optionalId("associatedMysteryId");
  const eventKind = reader.optionalEnum("eventKind", EVENT_KINDS);
  const approximateDate = reader.optionalText("approximateDate", 120);
  const location = reader.optionalText("location", 300);
  const invalid = reader.failure();
  if (invalid) return invalid;

  if (files.length === 0 && notes.length === 0) {
    return apiError(400, "empty_submission", "Attach a photo or document, or write a note.");
  }

  // Validate every file before anything is written.
  const accepted: { bytes: ArrayBuffer; meta: IntakeAttachmentMeta }[] = [];
  const { id, submittedAt } = newSubmission();
  for (const file of files) {
    const bytes = await file.arrayBuffer();
    const check = validateUpload({ type: file.type, size: bytes.byteLength }, new Uint8Array(bytes, 0, Math.min(SNIFF_BYTES, bytes.byteLength)));
    if (!check.ok) return apiError(check.status, check.error, check.message);
    const attachmentId = crypto.randomUUID().slice(0, 8);
    const filename = safeAttachmentName(file.name, check.mimeType);
    accepted.push({
      bytes,
      meta: {
        id: attachmentId,
        filename,
        mimeType: check.mimeType,
        sizeBytes: bytes.byteLength,
        r2Key: attachmentKey(id, attachmentId, filename),
      },
    });
  }

  const title = explicitTitle ?? accepted[0]?.meta.filename ?? notes.split("\n")[0]?.slice(0, 80) ?? "Untitled";

  try {
    // Attachments first, submission.json last: a listed submission is always complete.
    for (const { bytes, meta } of accepted) {
      await guard.bucket.put(meta.r2Key, bytes, {
        httpMetadata: { contentType: meta.mimeType },
        customMetadata: { submissionId: id, status: "quarantined" },
      });
    }
    return await quarantineSubmission(
      context,
      guard.bucket,
      compact({
        id,
        kind: "document" as const,
        submittedAt,
        submitterName,
        submitterRelation,
        title,
        notes,
        associatedPersonIds,
        associatedMysteryId,
        eventKind,
        approximateDate,
        location,
      }),
      accepted.map((item) => item.meta),
    );
  } catch {
    return storageFailure();
  }
}
