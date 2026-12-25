/**
 * Differential check of @found/core against the MoonBit oracle.
 *
 * Both sides answer the same generated cases. The oracle was written from the
 * specification alone, so a disagreement means one of them is wrong. Every
 * disagreement, crash or missing answer fails the gate.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import {
  auditArchive,
  projectToPublicBundle,
  resolveLivingStatus,
  type FuzzyDate,
  type LivingStatus,
  type PrivateArchive,
  type PrivatePerson,
  type ProjectionMode,
  type ProjectionPolicy,
} from "@found/core";
import { archive, parentLink, person, years } from "./fixtures.ts";

const ORACLE_DIR = join(import.meta.dir, "../../oracle-moonbit");

/** Run the oracle on protocol lines (see oracle-moonbit/src/protocol.mbt). */
export function runOracle(lines: string[], records: number): string[] {
  const run = spawnSync("moon", ["run", "src/main"], {
    cwd: ORACLE_DIR,
    input: lines.join("\n"),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error) {
    const code = (run.error as NodeJS.ErrnoException).code;
    const hint =
      code === "ENOENT" || /not found/i.test(run.error.message)
        ? ' — install MoonBit (`curl -fsSL https://cli.moonbitlang.com/install/unix.sh | bash`) or run `bun run verify:ts` for the partial TypeScript-only check'
        : "";
    throw new Error(`cannot run the MoonBit oracle: ${run.error.message}${hint}`);
  }
  const output = run.stdout.trimEnd().split("\n");
  if (run.status !== 0 || output.pop() !== `END|${records}`) {
    throw new Error(
      `MoonBit oracle failed (exit ${run.status}): ${run.stdout.slice(0, 500)}${run.stderr.slice(-2000)}`
    );
  }
  return output;
}

// --- Living status and publishability ---

export interface LivingCase {
  name: string;
  archive: PrivateArchive;
  subject: string;
  policy: ProjectionPolicy;
  /** What the oracle is told. Written out by hand, never derived from core. */
  facts: {
    status: LivingStatus;
    consent: boolean;
    deathProof: boolean;
    birth?: FuzzyDate;
    latestChildBirth?: number;
  };
}

const REFERENCE_YEAR = 2026;

function livingGrid(): LivingCase[] {
  // 1917, 1916 and 1915 are ages 109, 110 and 111 in 2026.
  const births: (FuzzyDate | undefined)[] = [
    undefined,
    { raw: "unknown", qualifier: "unknown" },
    years(1914, 1914),
    years(1915, 1915),
    years(1916, 1916),
    years(1917, 1917),
    years(1990, 1990),
    years(1800, 1915),
    years(1800, 1916),
    years(1800, undefined),
    years(undefined, 1915),
    years(undefined, 1916),
  ];
  // A parent of unknown birth turns 111 exactly when the child is from 1927.
  const children = [undefined, 1850, 1927, 1928, 2000];
  const policies: ProjectionPolicy[] = (["public-strict", "family-passcode"] as const).flatMap(
    (mode) => [
      { mode, referenceYear: REFERENCE_YEAR },
      { mode, referenceYear: REFERENCE_YEAR - 1 },
      { mode, referenceYear: REFERENCE_YEAR, presumedLivingMaxAge: 100 },
    ]
  );
  const cases: LivingCase[] = [];
  for (const status of ["living", "deceased", "presumed_living", "unknown"] as const) {
    for (const consent of [false, true]) {
      for (const deathProof of [false, true]) {
        for (const birth of births) {
          for (const child of children) {
            for (const policy of policies) {
              const subject = person("subject", {
                livingStatus: status,
                consentedForFamilyView: consent,
                birth,
                death: deathProof ? years(1950, 1950) : undefined,
              });
              const people = [subject];
              if (child) people.push(person("child", { birth: years(child, child) }));
              cases.push({
                name: `${status} consent=${consent} death=${deathProof} birth=${birth?.raw} child=${child} ${policy.mode} ${policy.referenceYear}/${policy.presumedLivingMaxAge ?? "default"}`,
                archive: archive(people, {
                  relationships: child ? [parentLink("subject", "child")] : [],
                }),
                subject: "subject",
                policy,
                facts: { status, consent, deathProof, birth, latestChildBirth: child },
              });
            }
          }
        }
      }
    }
  }
  return cases;
}

/** Cases where core must work out the facts from the rest of the archive. */
function livingInference(): LivingCase[] {
  const strict: ProjectionPolicy = { mode: "public-strict", referenceYear: REFERENCE_YEAR };
  const unknown = { status: "unknown", consent: false, deathProof: false } as const;
  const born = (id: string, year: number) => person(id, { birth: years(year, year) });
  const make = (
    name: string,
    people: PrivatePerson[],
    fields: Partial<PrivateArchive>,
    facts: Partial<LivingCase["facts"]>
  ): LivingCase => ({
    name,
    archive: archive(people, fields),
    subject: people[0]!.id,
    policy: strict,
    facts: { ...unknown, ...facts },
  });
  const event = (kind: "birth" | "death", year: number, epistemic: "documented" | "disputed") => ({
    events: [
      { id: "e", personIds: ["subject"], kind, date: years(year, year), epistemic },
    ],
  });

  return [
    make(
      "the youngest child decides",
      [person("subject"), born("old", 1900), born("young", 1928)],
      { relationships: [parentLink("subject", "old"), parentLink("subject", "young")] },
      { latestChildBirth: 1928 }
    ),
    // A grandchild of 1939 puts the undated child at 1927 or earlier.
    ...[1939, 1940].map((year) =>
      make(
        `grandchild of ${year} through an undated child`,
        [person("subject"), person("child"), born("grandchild", year)],
        { relationships: [parentLink("subject", "child"), parentLink("child", "grandchild")] },
        { latestChildBirth: year - 12 }
      )
    ),
    make(
      "an adopted child says nothing about the parent's age",
      [person("subject"), born("child", 1850)],
      { relationships: [parentLink("subject", "child", { kind: "adoptive_parent" })] },
      {}
    ),
    make(
      "a disputed child cannot prove a death",
      [person("subject"), born("child", 1850)],
      { relationships: [parentLink("subject", "child", { epistemic: "disputed" })] },
      {}
    ),
    make("birth recorded only as an event", [person("subject")], event("birth", 1850, "documented"), {
      birth: years(1850, 1850),
    }),
    make("death recorded only as an event", [person("subject")], event("death", 1950, "documented"), {
      deathProof: true,
    }),
    make("a disputed death proves nothing", [person("subject")], event("death", 1950, "disputed"), {}),
  ];
}

export function livingCases(): LivingCase[] {
  return [...livingGrid(), ...livingInference()];
}

function livingLine(c: LivingCase, id: number): string {
  const { facts, policy } = c;
  return [
    "L",
    id,
    facts.status,
    Number(facts.consent),
    Number(facts.deathProof),
    facts.birth?.earliestYear ?? "",
    facts.birth?.latestYear ?? "",
    facts.latestChildBirth ?? "",
    policy.referenceYear,
    policy.presumedLivingMaxAge ?? 110,
    policy.mode,
  ].join("|");
}

/** Core's verdict in the oracle's wire form, or a description of a bad result. */
function coreLiving(c: LivingCase, id: number): string {
  const subject = c.archive.people.find((p) => p.id === c.subject)!;
  const resolved =
    resolveLivingStatus(
      subject,
      c.archive,
      c.policy.referenceYear,
      c.policy.presumedLivingMaxAge ?? 110
    ) !== "deceased";
  const projected = projectToPublicBundle(c.archive, c.policy).people.find((p) => p.id === c.subject);
  if (!projected) return "core dropped the person";
  if (projected.isLiving !== resolved) return "core's resolver and projection disagree on living";
  const redacted = projected.isRedactedPlaceholder === true;
  const named = projected.displayName === subject.displayName;
  if (named === redacted) return "core's placeholder flag does not match the name it shows";
  if (redacted && (projected.birth || projected.death)) return "core's placeholder has dates";
  const kept = projectToPublicBundle(c.archive, {
    ...c.policy,
    keepRedactedPlaceholders: false,
  }).people.some((p) => p.id === c.subject);
  if (kept === redacted) return "core's keepRedactedPlaceholders=false does not match redaction";
  return `L|${id}|${resolved}|${named}|${redacted}`;
}

// --- Chronology and cycles ---

export interface ChronologyCase {
  name: string;
  archive: PrivateArchive;
  /** Links whose ages must be plausible. Others only count toward cycles. */
  biological: boolean;
}

function chronologyCases(): ChronologyCase[] {
  const cases: ChronologyCase[] = [];
  const parentBirths = [undefined, years(1870, 1870), years(1865, 1875), years(1889, 1889)];
  const parentDeaths = [
    undefined,
    years(1869, 1869),
    years(1899, 1899),
    years(1900, 1900),
    years(1901, 1901),
    years(1898, 1901),
  ];
  const childBirths = [
    undefined,
    years(1869, 1869),
    years(1881, 1881),
    years(1882, 1882),
    years(1900, 1900),
    years(1901, 1901),
    years(1902, 1902),
    years(1876, 1883),
    years(1900, undefined),
    years(undefined, 1880),
  ];
  for (const sex of ["M", "F", "U", undefined] as const) {
    for (const birth of parentBirths) {
      for (const death of parentDeaths) {
        for (const childBirth of childBirths) {
          for (const biological of [true, false]) {
            cases.push({
              name: `parent ${sex} ${birth?.raw}-${death?.raw}, child ${childBirth?.raw}, biological=${biological}`,
              archive: archive(
                [person("a", { sex, birth, death }), person("b", { birth: childBirth })],
                {
                  relationships: [
                    parentLink("a", "b", {
                      kind: biological ? "biological_parent" : "adoptive_parent",
                    }),
                  ],
                }
              ),
              biological,
            });
          }
        }
      }
    }
  }
  // Every parent graph on three undated people, self-links included.
  const ids = ["a", "b", "c"];
  for (let bits = 0; bits < 512; bits++) {
    const links = ids.flatMap((from, i) =>
      ids.filter((_, j) => bits & (1 << (i * 3 + j))).map((to) => parentLink(from, to))
    );
    cases.push({
      name: `graph ${links.map((l) => l.fromId + l.toId).join(",")}`,
      archive: archive(ids.map((id) => person(id)), { relationships: links }),
      biological: true,
    });
  }
  return cases;
}

function chronologyLines(c: ChronologyCase, id: number): string[] {
  const { people, relationships } = c.archive;
  return [
    `A|${id}`,
    ...people.map((p) =>
      [
        "P",
        p.id,
        p.sex ?? "U",
        p.birth?.earliestYear ?? "",
        p.birth?.latestYear ?? "",
        p.death?.earliestYear ?? "",
        p.death?.latestYear ?? "",
      ].join("|")
    ),
    ...relationships.map((r) => `E|${r.fromId}|${r.toId}`),
    "Z",
  ];
}

interface ChronologyVerdict {
  /** The person each contradiction is about, sorted, with repeats. */
  contradictions: string[];
  cycle: string[];
}

function coreChronology(c: ChronologyCase): ChronologyVerdict {
  const report = auditArchive(c.archive, REFERENCE_YEAR);
  const verdict: ChronologyVerdict = { contradictions: [], cycle: [] };
  for (const { code, personId, message } of report.errors) {
    if (code === "chronology" && personId) verdict.contradictions.push(personId);
    else if (code === "cycle" && personId) verdict.cycle.push(personId);
    else throw new Error(`core reported an unexpected ${code}: ${message}`);
  }
  if (report.ok !== (report.errors.length === 0)) throw new Error("core's ok contradicts its errors");
  verdict.contradictions.sort();
  return verdict;
}

function oracleChronology(findings: string[], biological: boolean): ChronologyVerdict {
  const verdict: ChronologyVerdict = { contradictions: [], cycle: [] };
  for (const finding of findings) {
    const [, , code, subject, related] = finding.split("|") as [string, string, string, string, string];
    if (code === "PARENT_CYCLE") verdict.cycle.push(subject);
    else if (code === "BIRTH_AFTER_DEATH") verdict.contradictions.push(subject);
    // Core files both parent rules under the child, for biological links only.
    else if (code === "PARENT_TOO_YOUNG" || code === "PARENT_DEAD_BEFORE_BIRTH") {
      if (biological) verdict.contradictions.push(related);
    } else throw new Error(`oracle reported an unknown code ${code}`);
  }
  verdict.contradictions.sort();
  return verdict;
}

/** Core names one person per cycle it meets; the oracle names everyone on one. */
function sameVerdict(core: ChronologyVerdict, oracle: ChronologyVerdict): boolean {
  return (
    core.contradictions.join() === oracle.contradictions.join() &&
    core.cycle.length > 0 === oracle.cycle.length > 0 &&
    core.cycle.every((id) => oracle.cycle.includes(id))
  );
}

// --- Gate ---

export interface NVersionResult {
  ok: boolean;
  livingCases: number;
  chronologyCases: number;
  discrepancies: string[];
}

function attempt<T>(run: () => T): T | string {
  try {
    return run();
  } catch (error) {
    return `threw ${String(error)}`;
  }
}

export function checkNVersion(): NVersionResult {
  const living = livingCases();
  const chronology = chronologyCases();
  const output = runOracle(
    [...living.map(livingLine), ...chronology.flatMap(chronologyLines)],
    living.length + chronology.length
  );
  const discrepancies: string[] = [];

  living.forEach((c, id) => {
    const core = attempt(() => coreLiving(c, id));
    if (core !== output[id]) {
      discrepancies.push(`living: ${c.name}\n    core:   ${core}\n    oracle: ${output[id]}`);
    }
  });

  let at = living.length;
  chronology.forEach((c, id) => {
    const findings: string[] = [];
    while (output[at]?.startsWith(`F|${id}|`)) findings.push(output[at++]!);
    if (output[at++] !== `Z|${id}|${findings.length}`) {
      throw new Error(`MoonBit oracle output is out of step at chronology case ${id}`);
    }
    const oracle = oracleChronology(findings, c.biological);
    const core = attempt(() => coreChronology(c));
    if (typeof core === "string" || !sameVerdict(core, oracle)) {
      discrepancies.push(
        `chronology: ${c.name}\n    core:   ${JSON.stringify(core)}\n    oracle: ${JSON.stringify(oracle)}`
      );
    }
  });
  if (at !== output.length) throw new Error("MoonBit oracle printed more than was asked");

  return {
    ok: discrepancies.length === 0,
    livingCases: living.length,
    chronologyCases: chronology.length,
    discrepancies,
  };
}
