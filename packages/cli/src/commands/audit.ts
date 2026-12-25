/** found audit --input=<private.json> [--reference-year=YYYY] — exits 1 when the archive has errors. */

import { auditArchive, type AuditIssue } from "@found/core";
import { readPrivateArchive } from "../lib/archive-file";
import { formatTable, parseFlags, parseYear } from "../lib/cli-kit";

function rows(level: string, issues: AuditIssue[]): string[][] {
  return issues.map((issue) => [level, issue.code, issue.personId ?? issue.id ?? "-", issue.message]);
}

export function runAudit(argv: string[]): number {
  const flags = parseFlags(argv, {
    input: { type: "string", required: true },
    "reference-year": { type: "string" },
  });
  const archive = readPrivateArchive(flags.input);
  const report = auditArchive(archive, parseYear(flags["reference-year"], "reference-year"));

  const table = [...rows("error", report.errors), ...rows("warning", report.warnings)];
  if (table.length > 0) console.log(formatTable(["LEVEL", "CODE", "SUBJECT", "MESSAGE"], table) + "\n");

  const { people, cycles, chronologyErrors, danglingRefs } = report.summary;
  console.log(
    `${report.errors.length === 0 ? "PASS" : "FAIL"} ${flags.input}: ${people} people · ${report.errors.length} error(s)` +
      ` · ${report.warnings.length} warning(s) · cycles ${cycles} · chronology ${chronologyErrors} · dangling refs ${danglingRefs}`,
  );
  return report.errors.length > 0 ? 1 : 0;
}
