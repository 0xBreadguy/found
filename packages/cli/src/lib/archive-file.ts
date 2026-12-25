import { assertSupportedSchemaVersion, type PrivateArchive } from "@found/core";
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
