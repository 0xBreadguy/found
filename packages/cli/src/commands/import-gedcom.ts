/** found import-gedcom --input=<file.ged> --out=<private.json> [--title="..."] [--proband=<id>] */

import { readFileSync } from "node:fs";
import { detectGedcomEncoding, explainLivingStatuses, parseGedcomToArchive } from "@found/core";
import { CliError, EXIT_USAGE, parseFlags, writeJsonAtomic } from "../lib/cli-kit";

function isZipArchive(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

/** Decode GEDCOM bytes using BOM/CHAR detection with strict UTF-8 and Windows-1252 fallback. */
function decodeGedcom(bytes: Uint8Array): { text: string; warnings: string[] } {
  const warnings: string[] = [];
  const detected = detectGedcomEncoding(bytes);
  if (detected.warning) warnings.push(detected.warning);
  if (detected.encoding === "utf-16le" || detected.encoding === "utf-16be") {
    return { text: new TextDecoder(detected.encoding).decode(bytes), warnings };
  }
  if (detected.encoding === "windows-1252") {
    warnings.push("Decoded ANSI/Windows-1252 GEDCOM bytes as windows-1252.");
    return { text: new TextDecoder("windows-1252").decode(bytes), warnings };
  }
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), warnings };
  } catch {
    warnings.push("GEDCOM file is not valid UTF-8; fell back to windows-1252 decoding.");
    return { text: new TextDecoder("windows-1252").decode(bytes), warnings };
  }
}

export function runImportGedcom(argv: string[]): number {
  const flags = parseFlags(argv, {
    input: { type: "string", required: true },
    out: { type: "string", required: true },
    title: { type: "string" },
    proband: { type: "string" },
  });
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(flags.input));
  } catch (error) {
    throw new CliError(`Cannot read ${flags.input}: ${error instanceof Error ? error.message : String(error)}`);
  }

  if (isZipArchive(bytes) || /\.(?:gdz|zip)$/i.test(flags.input)) {
    throw new CliError(
      `${flags.input} is a ZIP/GEDZIP archive, not a plain .ged file. Drop .gdz files directly in the Found web viewer, or unzip the .ged file first (e.g. \`unzip -p ${flags.input} '*.ged' > tree.ged\`).`,
      EXIT_USAGE,
    );
  }

  const decoded = decodeGedcom(bytes);
  const { archive, warnings: parseWarnings } = parseGedcomToArchive(decoded.text, {
    title: flags.title,
    probandId: flags.proband,
  });
  const warnings = [...decoded.warnings, ...parseWarnings];

  for (const warning of warnings) console.warn(`warning: ${warning}`);
  if (archive.people.length === 0) {
    throw new CliError(`No individuals found in ${flags.input}; refusing to write an empty archive to ${flags.out}.`);
  }

  writeJsonAtomic(flags.out, archive);

  const previewYear = new Date().getUTCFullYear();
  const decisions = explainLivingStatuses(archive, previewYear);
  let protectedCount = 0;
  let presumedCount = 0;
  for (const decision of decisions.values()) {
    if (!decision.protected) continue;
    protectedCount++;
    if (decision.status === "presumed_living" && decision.reason !== "restricted") presumedCount++;
  }

  console.log(
    `Imported GEDCOM ${flags.input}: people ${archive.people.length} · relationships ${archive.relationships.length}` +
      ` · events ${archive.events.length} · places ${archive.places.length} · sources ${archive.sources.length}` +
      (warnings.length > 0 ? ` · ${warnings.length} warning(s)` : ""),
  );
  if (protectedCount > 0) {
    const other = protectedCount - presumedCount;
    const parts = [
      presumedCount > 0 ? `${presumedCount} without death record / ≤110` : "",
      other > 0 ? `${other} marked living or restricted` : "",
    ].filter(Boolean);
    console.log(`  privacy preview (${previewYear}): ${protectedCount} protected (${parts.join(", ")})`);
  }
  console.log(`Wrote private archive ${flags.out} — private research data, do not commit.`);
  return 0;
}
