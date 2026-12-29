/**
 * found export --input=<private.json> --out=<bundle.json> [--mode=public-strict|family-passcode] [--reference-year=YYYY]
 *
 * Projects a PrivateArchive to a PublishedBundle, then independently re-checks
 * the serialized output before anything is written. Any finding fails closed.
 */

import {
  collectProtectedLivingNames,
  explainLivingStatuses,
  projectToPublicBundle,
  scanner,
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
  const decisions = explainLivingStatuses(archive, referenceYear);
  const hidden = new Set<string>();
  for (const person of archive.people) {
    if (!decisions.get(person.id)?.protected) continue;
    if (!person.restriction && mode === "family-passcode" && person.consentedForFamilyView === true) continue;
    hidden.add(person.id);
  }
  return collectProtectedLivingNames(archive.people, hidden);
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
  // Compile the name pattern once: it holds every hidden name, and this runs on every string.
  const scan = scanner(hiddenNames(archive, bundle.projectionMode, referenceYear));
  const piiOnlyScan = scanner([]);
  const deceasedIdentityKeys = new Set(["displayName", "givenName", "surname", "maidenName", "nameVariants"]);

  const visit = (value: unknown, path: string, activeScan = scan) => {
    if (typeof value === "string") {
      for (const finding of activeScan(value).findings) {
        findings.push({ kind: finding.kind, path, excerpt: mask(finding.match) });
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`, activeScan));
    } else if (typeof value === "object" && value !== null) {
      const isDeceasedPerson =
        /^people\[\d+\]$/.test(path) && (value as { isLiving?: unknown }).isLiving === false;
      for (const [key, entry] of Object.entries(value)) {
        const nextScan = isDeceasedPerson && deceasedIdentityKeys.has(key) ? piiOnlyScan : activeScan;
        visit(entry, path ? `${path}.${key}` : key, nextScan);
      }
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
  const decisions = explainLivingStatuses(archive, referenceYear);
  let presumedProtected = 0;
  for (const person of archive.people) {
    const decision = decisions.get(person.id);
    if (!decision?.protected) continue;
    if (!person.restriction && mode === "family-passcode" && person.consentedForFamilyView === true) continue;
    if (decision.status === "presumed_living" && decision.reason !== "restricted") presumedProtected++;
  }
  const protectedLabel =
    stats.livingRedactedCount > 0 && presumedProtected > 0
      ? `${stats.livingRedactedCount} protected, ${presumedProtected} without death record / ≤110`
      : `${stats.livingRedactedCount} protected`;
  console.log(`Exported ${mode} bundle (reference year ${referenceYear}) -> ${flags.out}`);
  console.log(
    `  people ${stats.totalPeople} (${protectedLabel}) · events ${stats.eventCount}` +
      ` · places ${stats.placeCount} · sources ${stats.sourceCount} · media ${stats.mediaCount}` +
      ` · mysteries ${stats.mysteryCount} · stories ${stats.storyCount}`,
  );
  console.log("  final privacy check: clean");
  if (mode === "family-passcode") {
    console.log("  note: this bundle may name consenting living relatives — deploy it only behind FAMILY_PASSCODE (set ARCHIVE_MODE=family-passcode).");
  }
  return 0;
}
