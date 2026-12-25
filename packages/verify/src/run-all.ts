/**
 * Every verification gate. Exits non-zero when any fails, throws or checks nothing.
 *
 *   bun run packages/verify/src/run-all.ts [--dist=<dir>]
 */
import { runCanaryGate } from "./canary-scan.ts";
import { checkNVersion } from "./n-version-oracle.ts";
import { checkLifecycle, checkMutations, formatTrace } from "./spock-verifier.ts";

function lifecycleGate(): boolean {
  const result = checkLifecycle();
  const mutations = checkMutations();
  console.log(
    `lifecycle: ${result.ok ? "ok" : "FAILED"}, ${result.states} states, ${result.edges} edges, depth ${result.depth}, ${result.publishedStates} published`
  );
  for (const violation of result.violations) console.error(formatTrace(violation));
  if (!result.canAlwaysPublish) console.error("  some state can never reach published");
  for (const { rule, expected, ok } of mutations) {
    console.log(`lifecycle without ${rule}: ${ok ? "caught" : "MISSED"} ${expected.join(", ")}`);
  }
  return (
    result.ok && result.publishedStates > 0 && mutations.length > 0 && mutations.every((m) => m.ok)
  );
}

function nVersionGate(): boolean {
  const result = checkNVersion();
  console.log(
    `n-version: ${result.ok ? "ok" : "FAILED"}, ${result.livingCases} living and ${result.chronologyCases} chronology cases, ${result.discrepancies.length} discrepancies`
  );
  for (const discrepancy of result.discrepancies.slice(0, 20)) console.error(`  ${discrepancy}`);
  return result.ok && result.livingCases > 0 && result.chronologyCases > 0;
}

const gates: [string, () => boolean][] = [
  ["lifecycle", lifecycleGate],
  ["n-version", nVersionGate],
  ["canary", () => runCanaryGate(process.argv.slice(2))],
];

const failed = gates.filter(([name, gate]) => {
  try {
    return !gate();
  } catch (error) {
    console.error(`${name}: FAILED, ${error instanceof Error ? error.message : String(error)}`);
    return true;
  }
});

console.log(
  failed.length ? `FAILED: ${failed.map(([name]) => name).join(", ")}` : `${gates.length} gates passed`
);
process.exitCode = failed.length ? 1 : 0;
