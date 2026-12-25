/**
 * found export --input=<private.json> --out=<bundle.json> [--mode=public-strict|family-passcode] [--reference-year=YYYY]
 *
 * Projects a PrivateArchive to a PublishedBundle, then independently re-checks
 * the serialized output before anything is written. Any finding fails closed.
 */

import {
  projectToPublicBundle,
  resolveLivingStatus,
  scanTextForPii,
  type PrivateArchive,
  type ProjectionMode,
  type PublishedBundle,
} from "@found/core";
import { readPrivateArchive } from "../lib/archive-file";
import { CliError, EXIT_USAGE, formatTable, parseFlags, parseYear, writeFileAtomic } from "../lib/cli-kit";

const MODES: readonly ProjectionMode[] = ["public-strict", "family-passcode"];

export interface ExportFinding {
  kind: string;
  /** JSON path of the offending string, e.g. `people[3].summary`. */
  path: string;
  /** Masked excerpt — the finding itself is never echoed in full. */
  excerpt: string;
}

function mask(text: string): string {
  if (text.length <= 4) return "*".repeat(text.length);
  return text.slice(0, 2) + "*".repeat(Math.min(text.length - 4, 12)) + text.slice(-2);
}

/** Names that must not appear anywhere in the output under this policy. */
function hiddenNames(archive: PrivateArchive, mode: ProjectionMode, referenceYear: number): string[] {
  const names: string[] = [];
  for (const person of archive.people) {
    if (resolveLivingStatus(person, archive, referenceYear) === "deceased") continue;
    if (mode === "family-passcode" && person.consentedForFamilyView === true) continue;
    names.push(person.displayName, ...(person.nameVariants ?? []));
    if (person.givenName && person.surname) names.push(`${person.givenName} ${person.surname}`);
    if (person.givenName && person.maidenName) names.push(`${person.givenName} ${person.maidenName}`);
  }
  return names.filter((name) => name.trim().length > 0);
}

/**
 * Final gate over the exact bytes about to be published:
 * 1. every string in the bundle is PII-scanned (SSN, email, phone, street address, hidden living names);
 * 2. no private-only identifier value from the archive appears anywhere in the serialized JSON.
 */
export function checkExportedBundle(
  bundle: PublishedBundle,
  serialized: string,
  archive: PrivateArchive,
  referenceYear: number,
): ExportFinding[] {
  const findings: ExportFinding[] = [];
  const names = hiddenNames(archive, bundle.projectionMode, referenceYear);

  const visit = (value: unknown, path: string) => {
    if (typeof value === "string") {
      for (const finding of scanTextForPii(value, names).findings) {
        findings.push({ kind: finding.kind, path, excerpt: mask(finding.match) });
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
    } else if (typeof value === "object" && value !== null) {
      for (const [key, entry] of Object.entries(value)) visit(entry, path ? `${path}.${key}` : key);
    }
  };
  visit(bundle, "");

  for (const person of archive.people) {
    for (const identifier of person.privateIdentifiers ?? []) {
      if (identifier.value.length >= 4 && serialized.includes(identifier.value)) {
        findings.push({ kind: `private_identifier:${identifier.kind}`, path: `(serialized output, from ${person.id})`, excerpt: mask(identifier.value) });
      }
    }
  }
  return findings;
}

export function runExport(argv: string[]): number {
  const flags = parseFlags(argv, {
    input: { type: "string", required: true },
    out: { type: "string", required: true },
    mode: { type: "string" },
    "reference-year": { type: "string" },
  });
  const mode = (flags.mode ?? "public-strict") as ProjectionMode;
  if (!MODES.includes(mode)) throw new CliError(`--mode must be one of ${MODES.join(" | ")}`, EXIT_USAGE);
  const referenceYear = parseYear(flags["reference-year"], "reference-year");

  const archive = readPrivateArchive(flags.input);
  const bundle = projectToPublicBundle(archive, { mode, referenceYear });
  const serialized = JSON.stringify(bundle, null, 2) + "\n";

  const findings = checkExportedBundle(bundle, serialized, archive, referenceYear);
  if (findings.length > 0) {
    console.error(formatTable(["KIND", "WHERE", "MATCH"], findings.map((f) => [f.kind, f.path, f.excerpt])));
    console.error(`\nFAIL final privacy check: ${findings.length} finding(s). Nothing was written to ${flags.out}.`);
    return 1;
  }

  writeFileAtomic(flags.out, serialized);
  const { stats } = bundle;
  console.log(`Exported ${mode} bundle (reference year ${referenceYear}) -> ${flags.out}`);
  console.log(
    `  people ${stats.totalPeople} (${stats.livingRedactedCount} living redacted) · events ${stats.eventCount}` +
      ` · places ${stats.placeCount} · sources ${stats.sourceCount} · media ${stats.mediaCount}` +
      ` · mysteries ${stats.mysteryCount} · stories ${stats.storyCount}`,
  );
  console.log("  final privacy check: clean");
  if (mode === "family-passcode") {
    console.log("  note: this bundle may name consenting living relatives — deploy it only behind FAMILY_PASSCODE (set ARCHIVE_MODE=family-passcode).");
  }
  return 0;
}
