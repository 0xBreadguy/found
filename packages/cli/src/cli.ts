#!/usr/bin/env bun
/**
 * found — command line for the Found family archive engine.
 * Zero npm dependencies: node:* built-ins, global fetch and @found/core.
 */

import { CliError, EXIT_USAGE } from "./lib/cli-kit";
import { runAudit } from "./commands/audit";
import { runDemo } from "./commands/demo";
import { runExport } from "./commands/export";
import { runImportGedcom } from "./commands/import-gedcom";
import { runImportGenealogy } from "./commands/import-genealogy";
import { runIntakePull } from "./commands/intake-pull";
import { runReviewDeceased } from "./commands/review-deceased";
import { runSealCsp } from "./commands/seal-csp";

const USAGE = `found — privacy-by-construction family archive tools

Usage:
  found import-genealogy --source=<dir> --out=<private.json> [--copy-evidence=<dir>] [--title="..."] [--reference-year=YYYY] [--verbose]
      Convert a research snapshot (tickets/A-*.json, notes/*-nodes.json, evidence/**) into a private archive.
      --copy-evidence copies metadata-stripped images/PDFs of provably deceased people only.

  found import-gedcom --input=<file.ged> --out=<private.json> [--title="..."] [--proband=<id>]
      Convert a GEDCOM 5.5.1 / 7.0 file into a private archive.

  found audit --input=<private.json> [--reference-year=YYYY]
      Check an archive for cycles, dangling references and impossible chronology. Exits 1 on errors.

  found export --input=<private.json> --out=<bundle.json> [--mode=public-strict|family-passcode] [--reference-year=YYYY] [--overlay=<overlay.json>] [--overlays-dir=<dir>]
      Project a private archive (and any optional content overlays) to published outputs and re-check for PII. Exits 1 (writing nothing) on any finding.

  found review-deceased --input=<private.json> --out=<reviewed.json> --reviewer=<name> [--reference-year=YYYY] [--consent-living-ids=id1,id2] [--overlay-in=<draft.json> --overlay-out=<reviewed-overlay.json>]
      Scrub PII/living mentions from provably deceased text/media (and an optional draft overlay) and stamp ReviewedText hashes.

  found intake pull --endpoint=<url> [--token=<owner-token>] --out=<dir> [--ack]
      Download quarantined family submissions into <dir>/intake/<id>/ and write <dir>/intake-index.json.
      The token can also be given as FOUND_OWNER_TOKEN. --ack marks downloaded submissions as pulled.

  found demo --out=<bundle.json>
      Write the fictional demo bundle.

  found seal-csp --build=<dir>
      Add hashes of the build's inline scripts to script-src in <dir>/_headers (run after every site build).
`;

type Command = (argv: string[]) => number | Promise<number>;

const COMMANDS: Record<string, Command> = {
  "import-genealogy": runImportGenealogy,
  "import-gedcom": runImportGedcom,
  audit: runAudit,
  export: runExport,
  "intake pull": runIntakePull,
  "review-deceased": runReviewDeceased,
  demo: runDemo,
  "seal-csp": runSealCsp,
};

export async function main(argv: string[]): Promise<number> {
  const [first, second, ...rest] = argv;
  if (first === undefined || first === "help" || first === "--help" || first === "-h") {
    console.log(USAGE);
    return first === undefined ? EXIT_USAGE : 0;
  }
  const twoWord = second !== undefined ? COMMANDS[`${first} ${second}`] : undefined;
  const command = twoWord ?? COMMANDS[first];
  if (command === undefined) {
    console.error(`Unknown command: ${first === "intake" ? `intake ${second ?? ""}`.trim() : first}\n\n${USAGE}`);
    return EXIT_USAGE;
  }
  const args = twoWord ? rest : argv.slice(1);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  try {
    return await command(args);
  } catch (error) {
    if (error instanceof CliError) {
      console.error(`error: ${error.message}`);
      return error.exitCode;
    }
    // Core failures (schema downgrade refusal, invalid bundle, ...) carry a user-facing message.
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2));
}
