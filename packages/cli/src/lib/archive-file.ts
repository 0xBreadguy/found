import {
  assertSupportedSchemaVersion,
  isValidOverlayLocale,
  type PrivateArchive,
  type PrivateContentOverlay,
} from "@found/core";
import { CliError, readJsonFile } from "./cli-kit";

/** Loads a PrivateArchive JSON file, refusing other kinds and newer schema versions. */
export function readPrivateArchive(path: string): PrivateArchive {
  const value = readJsonFile(path);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CliError(`${path} is not a private archive (expected a JSON object).`);
  }
  const record = value as Record<string, unknown>;
  if (record.kind !== "private-archive") {
    throw new CliError(`${path} is not a private archive (kind is ${JSON.stringify(record.kind)}).`);
  }
  assertSupportedSchemaVersion(record.schemaVersion);
  for (const key of ["people", "relationships", "events", "places", "sources", "media", "stories"]) {
    if (!Array.isArray(record[key])) throw new CliError(`${path} is not a valid private archive: "${key}" must be an array.`);
  }
  return value as PrivateArchive;
}

/** Loads a PrivateContentOverlay JSON file, refusing other kinds, invalid locales, and newer schema versions. */
export function readPrivateContentOverlay(path: string): PrivateContentOverlay {
  const value = readJsonFile(path);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CliError(`${path} is not a private content overlay (expected a JSON object).`);
  }
  const record = value as Record<string, unknown>;
  if (record.kind !== "private-content-overlay") {
    throw new CliError(
      `${path} is not a private content overlay (kind is ${JSON.stringify(record.kind)}).`,
    );
  }
  assertSupportedSchemaVersion(record.schemaVersion);
  if (typeof record.archiveId !== "string" || !record.archiveId.trim()) {
    throw new CliError(`${path} is not a valid private content overlay: "archiveId" must be a non-empty string.`);
  }
  if (!isValidOverlayLocale(record.locale)) {
    throw new CliError(
      `${path} is not a valid private content overlay: "locale" must be a canonical lowercase BCP 47 tag (e.g. "de", "pt-br"), got ${JSON.stringify(record.locale)}.`,
    );
  }
  return value as PrivateContentOverlay;
}
