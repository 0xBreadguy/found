import { assertSupportedSchemaVersion, type PrivateArchive } from "./schema";

export interface AuditIssue {
  code: string;
  message: string;
  id?: string;
  personId?: string;
}

export function auditArchive(archive: PrivateArchive, referenceYear = new Date().getUTCFullYear()) {
  assertSupportedSchemaVersion(archive.schemaVersion);
  const errors: AuditIssue[] = [],
    warnings: AuditIssue[] = [];
  const summary = {
    people: archive.people.length,
    cycles: 0,
    chronologyErrors: 0,
    danglingRefs: 0,
  };
  const ids = new Set<string>();
  for (const records of [
    archive.people,
    archive.places,
    archive.relationships,
    archive.sources,
    archive.events,
    archive.media,
    archive.stories,
    archive.mysteries ?? [],
  ]) {
    for (const { id } of records) {
      if (ids.has(id)) errors.push({ code: "duplicate_id", id, message: "Duplicate ID " + id });
      ids.add(id);
    }
  }
  const people = new Map(archive.people.map((p) => [p.id, p]));
  const places = new Set(archive.places.map((p) => p.id));
  const sources = new Set(archive.sources.map((p) => p.id));
  function check(
    owner: string,
    collection: { has(id: string): boolean },
    ...refs: (string | undefined)[]
  ) {
    for (const ref of refs)
      if (ref !== undefined && !collection.has(ref)) {
        summary.danglingRefs++;
        errors.push({
          code: "dangling_ref",
          id: owner,
          message: owner + " refers to missing " + ref,
        });
      }
  }
  function chronology(personId: string, message: string) {
    summary.chronologyErrors++;
    errors.push({ code: "chronology", personId, message: personId + ": " + message });
  }
  check(archive.archiveId, people, archive.probandId);
  const births = new Map(archive.people.map((p) => [p.id, p.birth]));
  const deaths = new Map(archive.people.map((p) => [p.id, p.death]));
  for (const e of archive.events) {
    check(e.id, people, ...e.personIds);
    check(e.id, places, e.placeId);
    check(e.id, sources, ...(e.sourceIds ?? []));
    const dates = e.kind === "birth" ? births : e.kind === "death" ? deaths : undefined;
    for (const id of e.personIds) if (dates && !dates.get(id)) dates.set(id, e.date);
  }
  for (const p of archive.people) {
    check(p.id, places, p.birthPlaceId, p.deathPlaceId, p.burialPlaceId);
    check(p.id, sources, ...(p.sourceIds ?? []));
    for (const item of p.contradictions ?? []) check(item.id, sources, ...(item.sourceIds ?? []));
    const birth = births.get(p.id),
      death = deaths.get(p.id);
    if (
      birth?.earliestYear != null &&
      death?.latestYear != null &&
      (birth.earliestYear > death.latestYear ||
        (birth.earliestYear === death.latestYear &&
          (birth.month ?? 1) * 32 + (birth.day ?? 1) >
            (death.month ?? 12) * 32 + (death.day ?? 31)))
    )
      chronology(p.id, "Birth after death");
    if ((birth?.earliestYear ?? 0) > referenceYear || (death?.earliestYear ?? 0) > referenceYear)
      warnings.push({ code: "future_date", personId: p.id, message: "Date after reference year" });
  }
  for (const item of archive.media) {
    check(item.id, people, ...item.mentions);
    check(item.id, places, item.placeId);
    check(item.id, sources, item.sourceId);
    if (!item.mentions.length)
      warnings.push({ code: "missing_mentions", id: item.id, message: "No media mentions" });
  }
  for (const story of archive.stories) {
    check(story.id, people, ...story.personIds);
    check(story.id, places, ...story.placeIds);
  }
  for (const source of archive.sources) check(source.id, people, ...(source.personIds ?? []));
  for (const m of archive.mysteries ?? []) check(m.id, people, m.personId);
  const children = new Map<string, string[]>();
  for (const r of archive.relationships) {
    check(r.id, people, r.fromId, r.toId);
    check(r.id, places, r.placeId);
    check(r.id, sources, ...(r.sourceIds ?? []));
    if (!r.kind.endsWith("_parent")) continue;
    if (!children.has(r.fromId)) children.set(r.fromId, []);
    children.get(r.fromId)!.push(r.toId);
    if (r.kind !== "biological_parent") continue;
    const parentBirth = births.get(r.fromId)?.earliestYear;
    const parentDeath = deaths.get(r.fromId)?.latestYear;
    const child = births.get(r.toId);
    if (parentBirth != null && child?.latestYear != null && child.latestYear < parentBirth + 12)
      chronology(r.toId, "Parent " + r.fromId + " younger than 12 at birth");
    const grace = people.get(r.fromId)?.sex === "F" ? 0 : 1;
    if (
      parentDeath != null &&
      child?.earliestYear != null &&
      child.earliestYear > parentDeath + grace
    )
      chronology(r.toId, "Birth too long after death of parent " + r.fromId);
  }

  // Iterative depth-first traversal keeps deep imports safe and distinguishes
  // back edges from a shared ancestor reached through two branches.
  const active = new Set<string>(),
    done = new Set<string>();
  for (const root of people.keys()) {
    const stack = [{ id: root, exit: false }];
    while (stack.length) {
      const { id, exit } = stack.pop()!;
      if (exit) {
        active.delete(id);
        done.add(id);
        continue;
      }
      if (done.has(id)) continue;
      if (active.has(id)) {
        summary.cycles++;
        errors.push({ code: "cycle", personId: id, message: "Parent cycle through " + id });
        continue;
      }
      active.add(id);
      stack.push({ id, exit: true });
      for (const child of children.get(id) ?? []) stack.push({ id: child, exit: false });
    }
  }
  return { ok: errors.length === 0, errors, warnings, summary };
}
