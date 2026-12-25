/** Smallest valid archive pieces, shared by the canary and the N-version checks. */
import type { FuzzyDate, PrivateArchive, PrivatePerson, Relationship } from "@found/core";

export function years(earliestYear?: number, latestYear?: number): FuzzyDate {
  const raw =
    earliestYear === latestYear
      ? String(earliestYear)
      : earliestYear === undefined
        ? `BEF ${latestYear}`
        : latestYear === undefined
          ? `AFT ${earliestYear}`
          : `BET ${earliestYear} AND ${latestYear}`;
  const qualifier =
    earliestYear === latestYear
      ? "exact"
      : earliestYear === undefined
        ? "before"
        : latestYear === undefined
          ? "after"
          : "between";
  return { raw, qualifier, earliestYear, latestYear };
}

export function person(id: string, fields: Partial<PrivatePerson> = {}): PrivatePerson {
  return {
    id,
    displayName: `Person ${id}`,
    livingStatus: "unknown",
    epistemic: "documented",
    researchStatus: "partial",
    confidence: "medium",
    ...fields,
  };
}

export function parentLink(
  fromId: string,
  toId: string,
  fields: Partial<Relationship> = {}
): Relationship {
  return {
    id: `r_${fromId}_${toId}`,
    fromId,
    toId,
    kind: "biological_parent",
    epistemic: "documented",
    ...fields,
  };
}

export function archive(
  people: PrivatePerson[],
  fields: Partial<PrivateArchive> = {}
): PrivateArchive {
  return {
    kind: "private-archive",
    schemaVersion: 1,
    archiveId: "verify",
    title: "Verification archive",
    probandId: people[0]?.id ?? "",
    generatedAt: "2026-01-01T00:00:00.000Z",
    people,
    relationships: [],
    events: [],
    places: [],
    sources: [],
    media: [],
    stories: [],
    ...fields,
  };
}
