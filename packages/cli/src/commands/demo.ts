/** found demo --out=<bundle.json> — writes the fictional demo bundle (no real people). */

import { createDemoBundle } from "@found/core";
import { parseFlags, writeJsonAtomic } from "../lib/cli-kit";

export function runDemo(argv: string[]): number {
  const flags = parseFlags(argv, { out: { type: "string", required: true } });
  const bundle = createDemoBundle();
  writeJsonAtomic(flags.out, bundle);
  console.log(`Wrote demo bundle "${bundle.title}" (${bundle.people.length} people, ${bundle.projectionMode}) -> ${flags.out}`);
  return 0;
}
