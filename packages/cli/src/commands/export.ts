/**
 * found export --input=<private.json> --out=<bundle.json> [--mode=public-strict|family-passcode]
 *              [--reference-year=YYYY] [--overlay=<private-overlay.json>] [--overlays-dir=<dir>]
 *
 * Projects a PrivateArchive (and any optional PrivateContentOverlay files) to
 * PublishedBundle / PublishedContentOverlay outputs, then independently re-checks
 * every serialized output before anything is written. Any finding fails closed.
 */

import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import {
  collectProtectedLivingNames,
  explainLivingStatuses,
  projectContentOverlay,
  projectToPublicBundle,
  scanner,
  type PrivateArchive,
  type PrivateContentOverlay,
  type ProjectionMode,
  type PublishedBundle,
  type PublishedContentOverlay,
} from "@found/core";
import { readPrivateArchive, readPrivateContentOverlay } from "../lib/archive-file";
import {
  CliError,
  EXIT_USAGE,
  canonicalPath,
  canonicalWritePath,
  formatTable,
  isDirectory,
  parseFlags,
  parseYear,
  writeFileAtomic,
} from "../lib/cli-kit";

const MODES: readonly ProjectionMode[] = ["public-strict", "family-passcode"];
const OVERLAY_FILE_RE = /^overlay-.+\.json(?:\.(?:gz|br))?$/i;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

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

function checkPrivateIdentifiers(
  root: unknown,
  serialized: string,
  archive: PrivateArchive,
  where: (maskedPersonId: string) => string,
): ExportFinding[] {
  const findings: ExportFinding[] = [];
  const identifiers: Array<{ kind: string; val: string; personId: string }> = [];
  for (const person of archive.people) {
    for (const identifier of person.privateIdentifiers ?? []) {
      const val = identifier.value.trim();
      if (val) identifiers.push({ kind: identifier.kind, val, personId: person.id });
    }
  }
  if (identifiers.length === 0) return findings;

  const shortIdentifiers = identifiers.filter((item) => item.val.length < 4);
  const shortMatchers = shortIdentifiers.map((item) => ({
    ...item,
    isNumeric: /^\d+$/.test(item.val),
    scan: scanner([item.val]),
  }));

  const opaqueIdKeys = new Set([
    "id",
    "archiveId",
    "probandId",
    "fromId",
    "toId",
    "personId",
    "placeId",
    "birthPlaceId",
    "deathPlaceId",
    "burialPlaceId",
    "fromPlaceId",
    "toPlaceId",
    "sourceId",
  ]);
  const opaqueIdArrayKeys = new Set(["personIds", "placeIds", "sourceIds", "mentions"]);
  const dynamicRecordMapKeys = new Set([
    "people",
    "stories",
    "mysteries",
    "places",
    "events",
    "media",
    "contradictions",
    "byGeneration",
    "byStatus",
    "byEpistemic",
    "byCountry",
    "byCentury",
  ]);
  const matchedShort = new Set<number>();

  if (shortMatchers.length > 0) {
    const checkText = (value: string, isOpaqueId: boolean) => {
      for (let i = 0; i < shortMatchers.length; i++) {
        if (matchedShort.has(i)) continue;
        const matcher = shortMatchers[i]!;
        if (isOpaqueId && matcher.isNumeric) continue;
        if (matcher.scan(value).findings.some((f) => f.kind === "living_name")) {
          matchedShort.add(i);
        }
      }
    };
    const visitStrings = (value: unknown, isOpaqueId: boolean, isDynamicMap: boolean) => {
      if (typeof value === "string") {
        checkText(value, isOpaqueId);
      } else if (Array.isArray(value)) {
        for (const item of value) visitStrings(item, isOpaqueId, false);
      } else if (typeof value === "object" && value !== null) {
        for (const [key, entry] of Object.entries(value)) {
          if (isDynamicMap) checkText(key, true);
          const isIsoGeneratedAt =
            key === "generatedAt" && typeof entry === "string" && ISO_TIMESTAMP_RE.test(entry);
          visitStrings(
            entry,
            opaqueIdKeys.has(key) || opaqueIdArrayKeys.has(key) || isIsoGeneratedAt,
            !Array.isArray(entry) && typeof entry === "object" && entry !== null && dynamicRecordMapKeys.has(key),
          );
        }
      }
    };
    visitStrings(root, false, false);
  }

  for (const item of identifiers) {
    if (item.val.length >= 4 && serialized.includes(item.val)) {
      findings.push({
        kind: `private_identifier:${item.kind}`,
        path: where(mask(item.personId)),
        excerpt: mask(item.val),
      });
    }
  }
  for (const index of matchedShort) {
    const item = shortMatchers[index]!;
    findings.push({
      kind: `private_identifier:${item.kind}`,
      path: where(mask(item.personId)),
      excerpt: mask(item.val),
    });
  }
  return findings;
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

  findings.push(
    ...checkPrivateIdentifiers(bundle, serialized, archive, (personId) => `(serialized output, from ${personId})`),
  );
  return findings;
}

/**
 * Final gate over a serialized PublishedContentOverlay:
 * 1. every string value and record key is PII-scanned against all hidden living names
 *    (NO homonym exemption for overlays);
 * 2. no private-only identifier value from the archive appears anywhere in the serialized JSON;
 * 3. no living/protected person ID appears under `overlay.people`.
 */
export function checkExportedOverlay(
  overlay: PublishedContentOverlay,
  serialized: string,
  archive: PrivateArchive,
  referenceYear: number,
): ExportFinding[] {
  const findings: ExportFinding[] = [];
  const decisions = explainLivingStatuses(archive, referenceYear);
  const protectedIds = new Set<string>();
  for (const person of archive.people) {
    if (decisions.get(person.id)?.protected) protectedIds.add(person.id);
  }
  const scan = scanner(hiddenNames(archive, overlay.projectionMode, referenceYear));

  const visit = (value: unknown, path: string) => {
    if (typeof value === "string") {
      for (const finding of scan(value).findings) {
        findings.push({ kind: finding.kind, path, excerpt: mask(finding.match) });
      }
    } else if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${path}[${index}]`));
    } else if (typeof value === "object" && value !== null) {
      for (const [key, entry] of Object.entries(value)) {
        const keyFindings = scan(key).findings;
        const safeKey = keyFindings.length > 0 ? mask(key) : key;
        const nextPath = path ? `${path}.${safeKey}` : safeKey;
        for (const finding of keyFindings) {
          findings.push({ kind: finding.kind, path: `${nextPath} (key)`, excerpt: mask(finding.match) });
        }
        visit(entry, nextPath);
      }
    }
  };
  visit(overlay, "");

  for (const personId of Object.keys(overlay.people ?? {})) {
    if (protectedIds.has(personId)) {
      findings.push({
        kind: "living_person_overlay",
        path: `people.${mask(personId)}`,
        excerpt: mask(personId),
      });
    }
  }

  findings.push(
    ...checkPrivateIdentifiers(
      overlay,
      serialized,
      archive,
      (personId) => `(serialized overlay ${overlay.locale}, from ${personId})`,
    ),
  );
  return findings;
}

interface OverlayExportJob {
  sourcePath: string;
  outPath: string;
  input: PrivateContentOverlay;
}

function collectOverlayJobs(
  archiveInputPath: string,
  bundleOutPath: string,
  overlayFlag?: string,
  overlaysDirFlag?: string,
): OverlayExportJob[] {
  const jobs: OverlayExportJob[] = [];
  const seenLocales = new Map<string, string>();
  const resolvedArchiveIn = canonicalPath(archiveInputPath);
  const resolvedBundleOut = canonicalWritePath(bundleOutPath);
  const outDir = dirname(resolve(bundleOutPath));

  if (resolvedBundleOut === resolvedArchiveIn) {
    throw new CliError(`--out "${bundleOutPath}" must not overwrite --input "${archiveInputPath}".`, EXIT_USAGE);
  }

  const register = (sourcePath: string) => {
    const input = readPrivateContentOverlay(sourcePath);
    const existing = seenLocales.get(input.locale);
    if (existing) {
      throw new CliError(
        `Duplicate overlay locale "${input.locale}" (${existing} and ${sourcePath})`,
        EXIT_USAGE,
      );
    }
    const outPath = join(outDir, `overlay-${input.locale}.json`);
    const resolvedOut = canonicalWritePath(outPath);
    if (resolvedOut === resolvedBundleOut) {
      throw new CliError(
        `Overlay output path "${outPath}" collides with --out "${bundleOutPath}".`,
        EXIT_USAGE,
      );
    }
    seenLocales.set(input.locale, sourcePath);
    jobs.push({ sourcePath, outPath, input });
  };

  if (overlayFlag) {
    register(overlayFlag);
  }
  if (overlaysDirFlag) {
    if (!isDirectory(overlaysDirFlag)) {
      throw new CliError(`--overlays-dir is not a directory: ${overlaysDirFlag}`, EXIT_USAGE);
    }
    const entries = readdirSync(overlaysDirFlag, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name)
      .sort();
    for (const name of entries) {
      register(join(overlaysDirFlag, name));
    }
  }

  const inputPaths = new Set<string>([
    resolvedArchiveIn,
    ...jobs.map((job) => canonicalPath(job.sourcePath)),
  ]);
  if (inputPaths.has(resolvedBundleOut)) {
    throw new CliError(`--out "${bundleOutPath}" must not overwrite an input file.`, EXIT_USAGE);
  }
  for (const job of jobs) {
    if (inputPaths.has(canonicalWritePath(job.outPath))) {
      throw new CliError(
        `Overlay output path "${job.outPath}" would overwrite an input file. Export into a separate directory.`,
        EXIT_USAGE,
      );
    }
  }

  return jobs;
}

function findStaleSiblingOverlays(bundleOutPath: string, jobs: readonly OverlayExportJob[]): string[] {
  const outDir = dirname(resolve(bundleOutPath));
  if (!existsSync(outDir) || !isDirectory(outDir)) return [];
  const plannedNames = new Set(jobs.map((job) => basename(job.outPath)));
  return readdirSync(outDir, { withFileTypes: true })
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && OVERLAY_FILE_RE.test(entry.name))
    .map((entry) => entry.name)
    .filter((name) => !plannedNames.has(name))
    .sort();
}

export function runExport(argv: string[]): number {
  const flags = parseFlags(argv, {
    input: { type: "string", required: true },
    out: { type: "string", required: true },
    mode: { type: "string" },
    "reference-year": { type: "string" },
    overlay: { type: "string" },
    "overlays-dir": { type: "string" },
  });
  const mode = (flags.mode ?? "public-strict") as ProjectionMode;
  if (!MODES.includes(mode)) throw new CliError(`--mode must be one of ${MODES.join(" | ")}`, EXIT_USAGE);
  const referenceYear = parseYear(flags["reference-year"], "reference-year");

  const archive = readPrivateArchive(flags.input);
  const overlayJobs = collectOverlayJobs(flags.input, flags.out, flags.overlay, flags["overlays-dir"]);
  const staleOverlays = findStaleSiblingOverlays(flags.out, overlayJobs);
  if (staleOverlays.length > 0) {
    console.error(
      `FAIL stale sibling overlay(s) in ${dirname(resolve(flags.out))}: ${staleOverlays.join(", ")}.\n` +
        `Re-export them with --overlay/--overlays-dir or delete stale overlay-*.json files before re-exporting. Nothing was written to ${flags.out}.`,
    );
    return 1;
  }

  const bundle = projectToPublicBundle(archive, { mode, referenceYear });
  const serialized = JSON.stringify(bundle, null, 2) + "\n";

  const findings = checkExportedBundle(bundle, serialized, archive, referenceYear);

  const projectedOverlays: Array<{
    outPath: string;
    locale: string;
    serialized: string;
    overlay: PublishedContentOverlay;
  }> = [];
  for (const job of overlayJobs) {
    const projected = projectContentOverlay(archive, job.input, { mode, referenceYear });
    const overlaySerialized = JSON.stringify(projected, null, 2) + "\n";
    const overlayFindings = checkExportedOverlay(projected, overlaySerialized, archive, referenceYear);
    for (const f of overlayFindings) {
      findings.push({
        kind: f.kind,
        path: `overlay-${projected.locale}:${f.path}`,
        excerpt: f.excerpt,
      });
    }
    projectedOverlays.push({
      outPath: job.outPath,
      locale: projected.locale,
      serialized: overlaySerialized,
      overlay: projected,
    });
  }

  if (findings.length > 0) {
    console.error(formatTable(["KIND", "WHERE", "MATCH"], findings.map((f) => [f.kind, f.path, f.excerpt])));
    console.error(`\nFAIL final privacy check: ${findings.length} finding(s). Nothing was written to ${flags.out}.`);
    return 1;
  }

  writeFileAtomic(flags.out, serialized);
  for (const item of projectedOverlays) {
    writeFileAtomic(item.outPath, item.serialized);
  }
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
  for (const item of projectedOverlays) {
    console.log(
      `  overlay [${item.locale}] -> ${item.outPath} (` +
        `people ${Object.keys(item.overlay.people ?? {}).length}` +
        ` · stories ${Object.keys(item.overlay.stories ?? {}).length}` +
        ` · mysteries ${Object.keys(item.overlay.mysteries ?? {}).length}` +
        ` · places ${Object.keys(item.overlay.places ?? {}).length})`,
    );
  }
  console.log("  final privacy check: clean");
  if (mode === "family-passcode") {
    console.log("  note: this bundle may name consenting living relatives — deploy it only behind FAMILY_PASSCODE (set ARCHIVE_MODE=family-passcode).");
  }
  return 0;
}
