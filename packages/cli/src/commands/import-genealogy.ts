/**
 * found import-genealogy --source=<dir> --out=<private.json> [--copy-evidence=<dir>] [--title="..."] [--reference-year=YYYY]
 *
 * Reads a genealogy research snapshot (tickets/A-*.json, notes/*-nodes.json,
 * evidence/**) and writes a PrivateArchive. The archive is private research
 * data: keep --out somewhere gitignored.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { adaptGenealogySnapshot, resolveLivingStatus, type MediaCategory, type PrivateArchive } from "@found/core";
import { CliError, isDirectory, listFiles, parseFlags, parseYear, readJsonFile, writeFileAtomic, writeJsonAtomic } from "../lib/cli-kit";
import { evidenceSlots, prepareEvidence, sniffEvidenceType, typeFromExtension } from "../lib/evidence";

const CATEGORY_BY_FOLDER: Record<string, MediaCategory> = {
  portraits: "portrait",
  census: "census",
  "vital-records": "vital-record",
  headstones: "headstone",
  "obituaries-and-clippings": "obituary",
  military: "military",
};

interface EvidenceEntry {
  /** Path relative to the bundle, always `evidence/<folder>/<file>`. */
  src: string;
  category: MediaCategory;
  mimeType: string;
  verified: boolean;
  /** `A<n>` slots from the filename prefix; the adapter maps them to permanent person ids. */
  mentions: string[];
  exifStripped: boolean;
}

function readTickets(source: string): unknown[] {
  const dir = join(source, "tickets");
  if (!isDirectory(dir)) throw new CliError(`No tickets/ directory in ${source}`);
  const names = readdirSync(dir)
    .filter((name) => /^A-\d+\.json$/.test(name))
    .sort((a, b) => Number(a.slice(2, -5)) - Number(b.slice(2, -5)));
  if (names.length === 0) throw new CliError(`No tickets/A-*.json files in ${source}`);
  return names.map((name) => readJsonFile(join(dir, name)));
}

function readWaveManifests(source: string): unknown[] {
  const dir = join(source, "notes");
  if (!isDirectory(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith("-nodes.json"))
    .sort()
    .map((name) => {
      const manifest = readJsonFile(join(dir, name));
      const isList = Array.isArray(manifest);
      const hasNodes = typeof manifest === "object" && manifest !== null && Array.isArray((manifest as { nodes?: unknown }).nodes);
      if (!isList && !hasNodes) throw new CliError(`notes/${name} is neither a node list nor a { nodes: [...] } manifest`);
      return manifest;
    });
}

function inventoryEvidence(source: string): { entry: EvidenceEntry; absolutePath: string; slots: number[] }[] {
  const dir = join(source, "evidence");
  if (!isDirectory(dir)) return [];
  return listFiles(dir).map((relative) => {
    const filename = relative.split("/").pop() ?? relative;
    const absolutePath = join(dir, relative);
    const sniffed = sniffEvidenceType(new Uint8Array(readFileSync(absolutePath).subarray(0, 16)));
    const slots = evidenceSlots(filename);
    return {
      absolutePath,
      slots,
      entry: {
        src: `evidence/${relative}`,
        category: CATEGORY_BY_FOLDER[relative.split("/")[0] ?? ""] ?? "document",
        mimeType: sniffed ?? "application/octet-stream",
        verified: sniffed !== null && typeFromExtension(filename) === sniffed && slots.length > 0,
        mentions: slots.map((slot) => `A${slot}`),
        exifStripped: false,
      },
    };
  });
}

export function runImportGenealogy(argv: string[]): number {
  const flags = parseFlags(argv, {
    source: { type: "string", required: true },
    out: { type: "string", required: true },
    "copy-evidence": { type: "string" },
    title: { type: "string" },
    "reference-year": { type: "string" },
  });
  const source = resolve(flags.source);
  if (!isDirectory(source)) throw new CliError(`--source is not a directory: ${flags.source}`);
  const referenceYear = parseYear(flags["reference-year"], "reference-year");

  const tickets = readTickets(source);
  const waveManifests = readWaveManifests(source);
  const evidence = inventoryEvidence(source);
  const snapshot = { title: flags.title, generatedAt: new Date().toISOString(), tickets, waveManifests };

  const skipped: Record<string, number> = {};
  let copied = 0;
  if (flags["copy-evidence"] !== undefined) {
    const destination = resolve(flags["copy-evidence"]);
    if (destination === join(source, "evidence") || destination.startsWith(join(source, "evidence") + "/")) {
      throw new CliError("--copy-evidence must not point inside the source evidence/ directory.");
    }
    // First pass without media decides who is provably deceased; only their evidence is copied.
    const people = adaptGenealogySnapshot(snapshot);
    const deceasedSlots = new Set<number>();
    for (const person of people.people) {
      if (person.ahnentafel !== undefined && resolveLivingStatus(person, people, referenceYear) === "deceased") {
        deceasedSlots.add(person.ahnentafel);
      }
    }
    for (const item of evidence) {
      let reason: string | null = null;
      if (item.slots.length === 0) reason = "no_person_prefix";
      else if (!item.slots.every((slot) => deceasedSlots.has(slot))) reason = "living_or_unknown_person";
      else {
        const prepared = prepareEvidence(item.entry.src, new Uint8Array(readFileSync(item.absolutePath)));
        if (prepared.ok) {
          writeFileAtomic(join(destination, item.entry.src.slice("evidence/".length)), prepared.bytes);
          item.entry.exifStripped = true;
          copied++;
        } else reason = prepared.reason;
      }
      if (reason !== null) skipped[reason] = (skipped[reason] ?? 0) + 1;
    }
  }

  const archive: PrivateArchive = adaptGenealogySnapshot({ ...snapshot, evidenceFiles: evidence.map((item) => item.entry) });
  writeJsonAtomic(flags.out, archive);

  console.log(`Imported ${tickets.length} tickets and ${waveManifests.length} wave manifests from ${flags.source}`);
  console.log(
    `  people ${archive.people.length} · relationships ${archive.relationships.length} · events ${archive.events.length}` +
      ` · places ${archive.places.length} · sources ${archive.sources.length} · media ${archive.media.length}`,
  );
  if (flags["copy-evidence"] !== undefined) {
    console.log(`  evidence copied (metadata stripped): ${copied} of ${evidence.length} -> ${flags["copy-evidence"]}`);
    for (const [reason, count] of Object.entries(skipped).sort()) console.log(`    skipped ${count}: ${reason}`);
  } else if (evidence.length > 0) {
    console.log(`  evidence inventoried: ${evidence.length} files (not copied; pass --copy-evidence=<dir> to publish any)`);
  }
  console.log(`Wrote private archive ${flags.out} — private research data, do not commit.`);
  return 0;
}
