import { collectProtectedLivingNames, scanner, isPublicMediaPath } from "./pii";
export { scanTextForPii } from "./pii";
import {
  assertSupportedSchemaVersion,
  type BundleStats,
  type FuzzyDate,
  type LivingStatus,
  type PrivateArchive,
  type PrivatePerson,
  type ProjectionPolicy,
  type PublicPerson,
  type PublishedBundle,
  type PublishedBundleData,
  type ReviewedText,
} from "./schema";
import { computeMigrationCorridors } from "./places";
import { validatePublishedBundle } from "./validate";

export { validatePublishedBundle };

/** FNV-1a over UTF-8 bytes. Detects edits, not proof of reviewer identity. */
export function computeContentHash(text: string): string {
  let hash = 0xcbf29ce484222325n;
  function feed(byte: number) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  for (const char of text) {
    let n = char.codePointAt(0)!;
    if (n >= 0xd800 && n <= 0xdfff) n = 0xfffd;
    if (n < 128) {
      feed(n);
      continue;
    }
    if (n < 2048) feed(192 | (n >> 6));
    else {
      if (n < 65536) feed(224 | (n >> 12));
      else {
        feed(240 | (n >> 18));
        feed(128 | ((n >> 12) & 63));
      }
      feed(128 | ((n >> 6) & 63));
    }
    feed(128 | (n & 63));
  }
  return hash.toString(16).padStart(16, "0");
}

export function createReviewedText(
  text: string,
  reviewedBy: string,
  reviewedAt = new Date().toISOString(),
): ReviewedText {
  return { text, reviewedBy, reviewedAt, contentHash: computeContentHash(text), state: "reviewed" };
}

export function verifyReviewedText(rt: ReviewedText): boolean {
  return (
    typeof rt?.text === "string" &&
    typeof rt.reviewedBy === "string" &&
    !!rt.reviewedBy.trim() &&
    typeof rt.reviewedAt === "string" &&
    Number.isFinite(Date.parse(rt.reviewedAt)) &&
    (rt.state === undefined || ["reviewed", "publishable", "published"].includes(rt.state)) &&
    rt.contentHash === computeContentHash(rt.text)
  );
}

export type LivingReason =
  | "marked_living"
  | "restricted"
  | "marked_deceased"
  | "death_recorded"
  | "age_over_limit"
  | "birth_within_limit"
  | "birth_unknown"
  | "conflicting_dates"
  | "parent_cycle";

export interface LivingDecision {
  status: LivingStatus;
  protected: boolean;
  reason: LivingReason;
}

function livingSolver(archive: PrivateArchive, referenceYear: number, maxAge: number) {
  const earliest = new Map<string, number>(),
    latest = new Map<string, number>(),
    deaths = new Set<string>();
  const childYear = new Map<string, number>();
  function record(id: string, birth?: FuzzyDate) {
    if (birth?.earliestYear != null)
      earliest.set(id, Math.max(earliest.get(id) ?? 0, birth.earliestYear));
    if (birth?.latestYear != null)
      latest.set(id, Math.max(latest.get(id) ?? 0, birth.latestYear, birth.earliestYear ?? 0));
  }
  for (const person of archive.people) record(person.id, person.birth);
  for (const event of archive.events)
    for (const id of event.personIds) {
      if (event.privateOnly) continue;
      if (event.personIds.length !== 1) continue;
      if (event.kind === "birth" && !["disputed", "candidate"].includes(event.epistemic))
        record(id, event.date);
      if (
        (event.kind === "death" || (event.kind === "burial" && event.date)) &&
        !["disputed", "candidate"].includes(event.epistemic) &&
        (!event.date || (event.date.latestYear != null && event.date.latestYear <= referenceYear))
      )
        deaths.add(id);
    }
  // Work from leaves up. The youngest known child gives the most conservative
  // bound. Use the same 12-year biological minimum as the chronology audit.
  const parents = new Map<string, string[]>(),
    pending = new Map<string, number>();
  for (const r of archive.relationships) {
    if (r.kind !== "biological_parent" || ["candidate", "disputed"].includes(r.epistemic)) continue;
    if (!parents.has(r.toId)) parents.set(r.toId, []);
    parents.get(r.toId)!.push(r.fromId);
    pending.set(r.fromId, (pending.get(r.fromId) ?? 0) + 1);
  }
  const ready = archive.people.filter((p) => !pending.has(p.id)).map((p) => p.id);
  for (const id of ready) {
    const child = childYear.get(id);
    const earliestBirth = earliest.get(id);
    if (!latest.has(id) && child != null)
      latest.set(id, Math.max(earliestBirth ?? 0, child - 12));
    else if (latest.has(id) && earliestBirth != null && earliestBirth > latest.get(id)!)
      latest.set(id, earliestBirth);
    const bound = latest.get(id);
    for (const parent of parents.get(id) ?? []) {
      if (bound != null) childYear.set(parent, Math.max(childYear.get(parent) ?? 0, bound));
      pending.set(parent, pending.get(parent)! - 1);
      if (!pending.get(parent)) ready.push(parent);
    }
  }
  return (person: PrivatePerson): LivingDecision => {
    const restricted = Boolean(person.restriction);
    if (person.livingStatus === "living")
      return { status: "living", protected: true, reason: restricted ? "restricted" : "marked_living" };
    if (person.livingStatus === "deceased")
      return { status: "deceased", protected: restricted, reason: restricted ? "restricted" : "marked_deceased" };
    if (
      deaths.has(person.id) ||
      (person.death?.latestYear != null && person.death.latestYear <= referenceYear)
    )
      return { status: "deceased", protected: restricted, reason: restricted ? "restricted" : "death_recorded" };
    if (pending.get(person.id))
      return { status: "presumed_living", protected: true, reason: restricted ? "restricted" : "parent_cycle" };
    const birth = latest.get(person.id) ?? person.birth?.latestYear;
    if (birth == null)
      return { status: "presumed_living", protected: true, reason: restricted ? "restricted" : "birth_unknown" };
    if ((childYear.get(person.id) ?? birth) - birth > maxAge)
      return { status: "presumed_living", protected: true, reason: restricted ? "restricted" : "conflicting_dates" };
    if (referenceYear - birth > maxAge)
      return { status: "deceased", protected: restricted, reason: restricted ? "restricted" : "age_over_limit" };
    return { status: "presumed_living", protected: true, reason: restricted ? "restricted" : "birth_within_limit" };
  };
}

export function explainLivingStatuses(
  archive: PrivateArchive,
  referenceYear: number,
  maxAge = 110,
): Map<string, LivingDecision> {
  const decide = livingSolver(archive, referenceYear, maxAge);
  return new Map(archive.people.map((person) => [person.id, decide(person)]));
}

export function resolveLivingStatus(
  person: PrivatePerson,
  archive: PrivateArchive,
  referenceYear: number,
  maxAge = 110,
): LivingStatus {
  return livingSolver(archive, referenceYear, maxAge)(person).status;
}

export function projectToPublicBundle(
  archive: PrivateArchive,
  policy: ProjectionPolicy,
): PublishedBundle {
  assertSupportedSchemaVersion(archive.schemaVersion);
  const maxAge = policy.presumedLivingMaxAge ?? 110;
  if (!Number.isInteger(policy.referenceYear) || !Number.isFinite(maxAge) || maxAge < 0)
    throw new Error("Invalid living policy");
  const resolve = livingSolver(archive, policy.referenceYear, maxAge);
  const living = new Set<string>(),
    hidden = new Set<string>(),
    names: string[] = [];
  const visible = new Set<string>(),
    historical = new Set<string>();
  for (const p of archive.people) {
    for (const identifier of p.privateIdentifiers ?? [])
      if (identifier.value.length >= 4) names.push(identifier.value);
    if (!resolve(p).protected) historical.add(p.id);
    else {
      living.add(p.id);
      if (p.restriction || policy.mode !== "family-passcode" || p.consentedForFamilyView !== true) {
        hidden.add(p.id);
        continue;
      }
    }
    visible.add(p.id);
  }
  const scan = scanner(names.concat(collectProtectedLivingNames(archive.people, hidden)));
  const clean = (s?: string): s is string => typeof s === "string" && !!s.trim() && scan(s).clean;
  const text = (s?: string) => (clean(s) ? s : undefined);
  // Provably deceased ancestors' own structured identity fields are keyed by person ID,
  // so they must still pass PII & private-identifier checks without being redacted just
  // because a hidden living descendant happens to share the same full name (homonym).
  const scanDeceasedIdentity = scanner(names);
  const cleanDeceasedIdentity = (s?: string): s is string =>
    typeof s === "string" && !!s.trim() && scanDeceasedIdentity(s).clean;
  const deceasedIdentityText = (s?: string) => (cleanDeceasedIdentity(s) ? s : undefined);
  const reviewed = (r?: ReviewedText) => (r && verifyReviewedText(r) ? text(r.text) : undefined);
  const date = (d?: FuzzyDate): FuzzyDate | undefined =>
    d && clean(d.raw)
      ? {
          raw: d.raw,
          calendar: d.calendar,
          qualifier: d.qualifier,
          earliestYear: d.earliestYear,
          latestYear: d.latestYear,
          sortYear: d.sortYear,
          month: d.month,
          day: d.day,
        }
      : undefined;
  const people: PublicPerson[] = [];
  const sources = archive.sources
    .filter(
      (s) =>
        clean(s.title) &&
        clean(s.citation) &&
        (!s.personIds || s.personIds.every((id) => historical.has(id))),
    )
    .map((s) => ({
      id: s.id,
      title: s.title,
      citation: s.citation,
      tier: s.tier,
      archive: text(s.archive),
      date: text(s.date),
      url: clean(s.url) && /^https?:\/\/[^?#\s]+$/i.test(s.url) ? s.url : undefined,
      personIds: s.personIds?.slice(),
    }));
  const sourceIds = new Set(sources.map((s) => s.id));
  const refs = (ids?: string[]) => ids?.filter((id) => sourceIds.has(id));
  const validPlaces = new Map(
    archive.places.filter((p) => clean(p.canonicalName) && clean(p.country)).map((p) => [p.id, p]),
  );
  const used = new Set<string>();
  function place(id?: string) {
    if (id && validPlaces.has(id)) {
      used.add(id);
      return id;
    }
    return undefined;
  }
  for (const p of archive.people) {
    if (hidden.has(p.id) && policy.keepRedactedPlaceholders === false) continue;
    const base = { id: p.id, generation: p.generation, ahnentafel: p.ahnentafel };
    if (living.has(p.id)) {
      const redact = hidden.has(p.id);
      people.push({
        ...base,
        displayName: redact ? "Living Relative" : (text(p.displayName) ?? "Living Relative"),
        givenName: redact ? undefined : text(p.givenName),
        surname: redact ? undefined : text(p.surname),
        isLiving: true,
        isRedactedPlaceholder: redact || undefined,
        epistemic: "candidate",
        confidence: "unverified",
        researchStatus: "living",
      });
      continue;
    }
    people.push({
      ...base,
      displayName: deceasedIdentityText(p.displayName) ?? "Unnamed Relative",
      givenName: deceasedIdentityText(p.givenName),
      surname: deceasedIdentityText(p.surname),
      maidenName: deceasedIdentityText(p.maidenName),
      nameVariants: p.nameVariants?.filter(cleanDeceasedIdentity),
      sex: p.sex,
      branch: text(p.branch),
      isLiving: false,
      birth: date(p.birth),
      death: date(p.death),
      birthPlaceId: place(p.birthPlaceId),
      deathPlaceId: place(p.deathPlaceId),
      burialPlaceId: place(p.burialPlaceId),
      occupation: text(p.occupation),
      epistemic: p.epistemic,
      researchStatus: p.researchStatus,
      confidence: p.confidence,
      summary: reviewed(p.publicSummary),
      warmWith: reviewed(p.reviewedWarmWith),
      tags: p.tags?.filter(clean),
      sourceIds: refs(p.sourceIds),
      notableHighlight: reviewed(p.reviewedHighlight),
      significance:
        p.significance && clean(p.significance.label) && clean(p.significance.reason)
          ? {
              tier: p.significance.tier,
              label: p.significance.label,
              reason: p.significance.reason,
              score: p.significance.score,
            }
          : undefined,
      contradictions: p.contradictions
        ?.filter(
          (c) =>
            clean(c.title) &&
            reviewed(c.reviewedClaim) === c.claim &&
            reviewed(c.reviewedResolution) === c.resolution,
        )
        .map((c) => ({
          id: c.id,
          title: c.title,
          claim: c.claim,
          resolution: c.resolution,
          status: c.status,
          sourceIds: refs(c.sourceIds),
        })),
    });
  }

  const publishedIds = new Set(people.map((p) => p.id));
  const relationships = archive.relationships
    .filter((r) => publishedIds.has(r.fromId) && publishedIds.has(r.toId))
    .map((r) => {
      const link = {
        id: r.id,
        fromId: r.fromId,
        toId: r.toId,
        kind: r.kind,
        epistemic: r.epistemic,
      };
      if (living.has(r.fromId) || living.has(r.toId)) return link;
      return {
        ...link,
        startDate: date(r.startDate),
        endDate: date(r.endDate),
        placeId: place(r.placeId),
        sourceIds: refs(r.sourceIds),
      };
    });
  const events = archive.events
    .filter((e) => !e.privateOnly && e.personIds.length && e.personIds.every((id) => historical.has(id)))
    .map((e) => ({
      id: e.id,
      personIds: e.personIds.slice(),
      kind: e.kind,
      date: date(e.date),
      placeId: place(e.placeId),
      placeLabel: text(e.placeLabel),
      description: reviewed(e.reviewedDescription),
      epistemic: e.epistemic,
      sourceIds: refs(e.sourceIds),
    }));
  const media = archive.media.flatMap((m) => {
    const caption = reviewed(m.reviewedCaption);
    if (
      !caption ||
      !m.mentions?.length ||
      !m.mentions.every((id) => visible.has(id)) ||
      !clean(m.src) ||
      !isPublicMediaPath(m.src) ||
      m.exifStripped !== true
    )
      return [];
    const hasLiving = m.mentions.some((id) => living.has(id));
    if (hasLiving && m.consentedForFamilyView !== true) return [];
    return [
      {
        id: m.id,
        category: m.category,
        src: m.src,
        mimeType: m.mimeType,
        caption,
        mentions: m.mentions.slice(),
        sourceId: m.sourceId && sourceIds.has(m.sourceId) ? m.sourceId : undefined,
        date: hasLiving ? undefined : date(m.date),
        placeId: hasLiving ? undefined : place(m.placeId),
      },
    ];
  });
  const stories = archive.stories
    .filter(
      (s) =>
        s.personIds.every((id) => historical.has(id)) &&
        [s.title, s.subtitle, s.era, s.region, s.summary, s.body].every(clean) &&
        reviewed(s.reviewedBody) === s.body &&
        reviewed(s.reviewedSummary) === s.summary,
    )
    .map((s) => ({
      id: s.id,
      title: s.title,
      subtitle: s.subtitle,
      era: s.era,
      region: s.region,
      tag: s.tag,
      personIds: s.personIds.slice(),
      placeIds: s.placeIds.filter((id) => place(id)),
      summary: s.summary,
      body: s.body,
      citations: s.citations?.filter(clean),
    }));
  const prompts = new Map(archive.mysteries?.map((m) => [m.personId, reviewed(m.reviewedPrompt)]));
  const mysteries = people
    .filter((p) => p.warmWith && (p.researchStatus === "cold" || p.researchStatus === "partial"))
    .map((p) => ({
      id: "m_" + p.id,
      personId: p.id,
      generation: p.generation,
      personName: p.displayName,
      branch: p.branch,
      prompt: prompts.get(p.id) ?? "What can we establish about " + p.displayName + "?",
      whatWouldUnlock: p.warmWith!,
      priority: p.researchStatus === "cold" ? ("high" as const) : ("medium" as const),
      regionHint: p.birthPlaceId ? validPlaces.get(p.birthPlaceId)?.canonicalName : undefined,
      eraHint: p.birth?.raw,
    }));
  const places = [...validPlaces.values()]
    .filter((p) => used.has(p.id))
    .map((p) => ({
      id: p.id,
      canonicalName: p.canonicalName,
      historicalNames: p.historicalNames?.filter(clean),
      locality: text(p.locality),
      county: text(p.county),
      region: text(p.region),
      country: p.country,
      lat: p.lat,
      lng: p.lng,
      precision: p.precision,
      uncertaintyRadiusKm: p.uncertaintyRadiusKm,
    }));
  const corridors = computeMigrationCorridors(people, events, places, relationships);
  const stats: BundleStats = {
    totalPeople: people.length,
    livingRedactedCount: hidden.size,
    maxGeneration: 0,
    byGeneration: {},
    byStatus: {},
    byEpistemic: {},
    byCountry: {},
    byCentury: {},
    placeCount: places.length,
    eventCount: events.length,
    mediaCount: media.length,
    sourceCount: sources.length,
    mysteryCount: mysteries.length,
    storyCount: stories.length,
  };
  function count(record: Record<string, number>, key?: string | number) {
    if (key != null) record[key] = Object.hasOwn(record, key) ? record[key]! + 1 : 1;
  }
  function include(d?: FuzzyDate) {
    const lo = d?.earliestYear ?? d?.sortYear,
      hi = d?.latestYear ?? d?.sortYear;
    if (lo != null) stats.earliestYear = Math.min(stats.earliestYear ?? lo, lo);
    if (hi != null) stats.latestYear = Math.max(stats.latestYear ?? hi, hi);
  }
  for (const p of people) {
    count(stats.byGeneration, p.generation);
    stats.maxGeneration = Math.max(stats.maxGeneration, p.generation ?? 0);
    count(stats.byStatus, p.researchStatus);
    count(stats.byEpistemic, p.epistemic);
    count(stats.byCountry, validPlaces.get(p.birthPlaceId ?? "")?.country);
    if (p.birth?.sortYear) count(stats.byCentury, Math.floor(p.birth.sortYear / 100) * 100 + "s");
    include(p.birth);
    include(p.death);
  }
  for (const e of events) include(e.date);
  const bundle: PublishedBundleData = {
    kind: "published-bundle",
    schemaVersion: archive.schemaVersion,
    archiveId: archive.archiveId,
    title: text(archive.title) ?? "Family archive",
    subtitle: text(archive.subtitle),
    probandId: publishedIds.has(archive.probandId) ? archive.probandId : (people[0]?.id ?? ""),
    projectionMode: policy.mode,
    generatedAt: archive.generatedAt,
    people,
    relationships,
    events,
    sources,
    places,
    media,
    stories,
    mysteries,
    corridors,
    stats,
  };
  // IDs cannot be silently stripped without breaking references. Refuse
  // the export if an opaque identifier itself contains a protected name.
  for (const records of [
    people,
    relationships,
    events,
    places,
    sources,
    media,
    stories,
    mysteries,
  ]) {
    if (records.some((item) => !clean(item.id)))
      throw new Error("Unsafe identifier in public data");
  }
  if (!clean(bundle.archiveId)) throw new Error("Unsafe archive identifier");
  return validatePublishedBundle(bundle);
}
