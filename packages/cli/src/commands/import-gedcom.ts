/** found import-gedcom --input=<file.ged> --out=<private.json> [--title="..."] */

import { readFileSync } from "node:fs";
import { parseGedcomToArchive } from "@found/core";
import { CliError, parseFlags, writeJsonAtomic } from "../lib/cli-kit";

/** GEDCOM 5.5.1 allows UTF-16 with a BOM; everything else is read as UTF-8. */
function decodeGedcom(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

export function runImportGedcom(argv: string[]): number {
  const flags = parseFlags(argv, {
    input: { type: "string", required: true },
    out: { type: "string", required: true },
    title: { type: "string" },
  });
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(readFileSync(flags.input));
  } catch (error) {
    throw new CliError(`Cannot read ${flags.input}: ${error instanceof Error ? error.message : String(error)}`);
  }

  const { archive, warnings } = parseGedcomToArchive(decodeGedcom(bytes), { title: flags.title });
  writeJsonAtomic(flags.out, archive);

  for (const warning of warnings) console.warn(`warning: ${warning}`);
  console.log(
    `Imported GEDCOM ${flags.input}: people ${archive.people.length} · relationships ${archive.relationships.length}` +
      ` · events ${archive.events.length} · places ${archive.places.length} · sources ${archive.sources.length}` +
      (warnings.length > 0 ? ` · ${warnings.length} warning(s)` : ""),
  );
  console.log(`Wrote private archive ${flags.out} — private research data, do not commit.`);
  return 0;
}
