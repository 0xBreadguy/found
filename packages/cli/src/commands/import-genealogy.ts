/**
 * found import-genealogy --source=<dir> --out=<private.json> [--copy-evidence=<dir>] [--title="..."] [--reference-year=YYYY]
 *
 * Reads a genealogy research snapshot (tickets/A-*.json, notes/*-nodes.json,
 * evidence/**) and writes a PrivateArchive. The archive is private research
 * data: keep --out somewhere gitignored.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { adaptGenealogySnapshot, resolveLivingStatus, type MediaCategory } from "@found/core";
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
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((name) => {
      const manifest = readJsonFile(join(dir, name));
      const isList = Array.isArray(manifest);
      const hasNodes = typeof manifest === "object" && manifest !== null && Array.isArray((manifest as { nodes?: unknown }).nodes);
      if (!isList && !hasNodes) throw new CliError(`notes/${name} is neither a node list nor a { nodes: [...] } manifest`);
      return manifest;
    });
}

const SKIP_HINTS: Record<string, string> = {
  pdf_metadata: "strip PDF metadata or convert pages to JPEG/PNG before importing",
  pdf_embedded_exif: "PDF contains an embedded EXIF image block; rasterize pages to JPEG/PNG",
  unrecognized_type: "supported evidence formats are JPEG, PNG and metadata-free PDF",
  extension_mismatch: "rename the file extension to match its actual JPEG/PNG/PDF bytes",
};

function inventoryEvidence(
  source: string,
): { entry: EvidenceEntry; absolutePath: string; filename: string; slots: number[]; sniffed: string | null }[] {
  const dir = join(source, "evidence");
  if (!isDirectory(dir)) return [];
  return listFiles(dir).map((relative) => {
    const filename = relative.split("/").pop() ?? relative;
    const absolutePath = join(dir, relative);
    const sniffed = sniffEvidenceType(new Uint8Array(readFileSync(absolutePath).subarray(0, 16)));
    const slots = evidenceSlots(filename);
    return {
      absolutePath,
      filename,
      slots,
      sniffed,
      entry: {
        src: `evidence/${relative}`,
        category: CATEGORY_BY_FOLDER[relative.split("/")[0] ?? ""] ?? "document",
        mimeType: sniffed ?? "application/octet-stream",
        verified: sniffed !== null && typeFromExtension(filename) === sniffed && slots.length > 0,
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
    verbose: { type: "boolean" },
  });
  const source = resolve(flags.source);
  if (!isDirectory(source)) throw new CliError(`--source is not a directory: ${flags.source}`);
  const referenceYear = parseYear(flags["reference-year"], "reference-year");

  const tickets = readTickets(source);
  const waveManifests = readWaveManifests(source);
  const evidence = inventoryEvidence(source);
  const snapshot = { title: flags.title, generatedAt: new Date().toISOString(), tickets, waveManifests };

  const archive = adaptGenealogySnapshot({ ...snapshot, evidenceFiles: evidence.map((item) => item.entry) });
  const skipped: Record<string, string[]> = {};
  let copied = 0;
  if (flags["copy-evidence"] !== undefined) {
    const destination = resolve(flags["copy-evidence"]);
    if (destination === join(source, "evidence") || destination.startsWith(join(source, "evidence") + "/")) {
      throw new CliError("--copy-evidence must not point inside the source evidence/ directory.");
    }
    const mediaByPath = new Map(archive.media.map((m) => [m.src, m]));
    const personIds = new Set(archive.people.map((p) => p.id));
    const deceased = new Set<string>();
    for (const person of archive.people) {
      if (!person.restriction && resolveLivingStatus(person, archive, referenceYear) === "deceased")
        deceased.add(person.id);
    }
    for (const item of evidence) {
      const media = mediaByPath.get(item.entry.src);
      let reason: string | null = null;
      if (item.slots.length === 0) reason = "no_person_prefix";
      else if (item.sniffed === null) reason = "unrecognized_type";
      else if (typeFromExtension(item.filename) !== item.sniffed) reason = "extension_mismatch";
      else if (!media?.mentions.length || !media.mentions.every((id) => personIds.has(id))) reason = "unknown_person";
      else if (!media.mentions.every((id) => deceased.has(id))) reason = "living_or_unknown_person";
      else {
        const prepared = prepareEvidence(item.entry.src, new Uint8Array(readFileSync(item.absolutePath)));
        if (prepared.ok) {
          writeFileAtomic(join(destination, item.entry.src.slice("evidence/".length)), prepared.bytes);
          media.exifStripped = true;
          copied++;
        } else reason = prepared.reason;
      }
      if (reason !== null) {
        if (!skipped[reason]) skipped[reason] = [];
        skipped[reason]!.push(item.entry.src);
      }
    }
  }

  writeJsonAtomic(flags.out, archive);

  console.log(`Imported ${tickets.length} tickets and ${waveManifests.length} wave manifests from ${flags.source}`);
  console.log(
    `  people ${archive.people.length} · relationships ${archive.relationships.length} · events ${archive.events.length}` +
      ` · places ${archive.places.length} · sources ${archive.sources.length} · media ${archive.media.length}`,
  );
  if (flags["copy-evidence"] !== undefined) {
    console.log(`  evidence copied (metadata stripped): ${copied} of ${evidence.length} -> ${flags["copy-evidence"]}`);
    for (const [reason, paths] of Object.entries(skipped).sort(([a], [b]) => a.localeCompare(b))) {
      const hint = SKIP_HINTS[reason] ? ` (${SKIP_HINTS[reason]})` : "";
      console.log(`    skipped ${paths.length}: ${reason}${hint}`);
      if (flags.verbose) {
        for (const p of paths) console.log(`      - ${p}`);
      }
    }
  } else if (evidence.length > 0) {
    console.log(`  evidence inventoried: ${evidence.length} files (not copied; pass --copy-evidence=<dir> to publish any)`);
  }
  console.log(`Wrote private archive ${flags.out} — private research data, do not commit.`);
  return 0;
}
