import { collectProtectedLivingNames, scanner, isPublicMediaPath } from "./pii";
export { scanTextForPii } from "./pii";
import {
  assertSupportedSchemaVersion,
  type BundleStats,
  type FuzzyDate,
  type LivingStatus,
  type PrivateArchive,
  type PrivateContentOverlay,
  type PrivatePerson,
  type ProjectionPolicy,
  type PublicContradictionOverlay,
  type PublicEventOverlay,
  type PublicMediaOverlay,
  type PublicMysteryOverlay,
  type PublicPerson,
  type PublicPersonOverlay,
  type PublicPlaceOverlay,
  type PublicStoryOverlay,
  type PublishedBundle,
  type PublishedBundleData,
  type PublishedContentOverlay,
  type PublishedContentOverlayData,
  type ReviewedText,
} from "./schema";
import { computeMigrationCorridors } from "./places";
import {
  isValidOverlayLocale,
  validateContentOverlay,
  validatePublishedBundle,
} from "./validate";

export { isValidOverlayLocale, validateContentOverlay, validatePublishedBundle };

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

function createPrivacyContext(archive: PrivateArchive, policy: ProjectionPolicy) {
  assertSupportedSchemaVersion(archive.schemaVersion);
  const maxAge = policy.presumedLivingMaxAge ?? 110;
  if (!Number.isInteger(policy.referenceYear) || !Number.isFinite(maxAge) || maxAge < 0)
    throw new Error("Invalid living policy");
  const resolve = livingSolver(archive, policy.referenceYear, maxAge);
  const living = new Set<string>(),
    hidden = new Set<string>(),
    names: string[] = [],
    idSafeNames: string[] = [];
  const visible = new Set<string>(),
    historical = new Set<string>();
  for (const p of archive.people) {
    for (const identifier of p.privateIdentifiers ?? []) {
      const value = identifier.value.trim();
      if (!value) continue;
      names.push(value);
      if (value.length >= 4 || !/^\d+$/.test(value)) idSafeNames.push(value);
    }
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
  const hiddenLivingNames = collectProtectedLivingNames(archive.people, hidden);
  const scan = scanner(names.concat(hiddenLivingNames));
  const idScan = scanner(idSafeNames.concat(hiddenLivingNames));
  const clean = (s?: string): s is string => typeof s === "string" && !!s.trim() && scan(s).clean;
  const cleanId = (s?: string): s is string => typeof s === "string" && !!s.trim() && idScan(s).clean;
  const text = (s?: string) => (clean(s) ? s : undefined);
  const reviewed = (r?: ReviewedText) => (r && verifyReviewedText(r) ? text(r.text) : undefined);
  return { living, hidden, names, visible, historical, scan, clean, cleanId, text, reviewed };
}

export function projectToPublicBundle(
  archive: PrivateArchive,
  policy: ProjectionPolicy,
): PublishedBundle {
  const { living, hidden, names, visible, historical, clean, cleanId, text, reviewed } =
    createPrivacyContext(archive, policy);
  // Provably deceased ancestors' own structured identity fields are keyed by person ID,
  // so they must still pass PII & private-identifier checks without being redacted just
  // because a hidden living descendant happens to share the same full name (homonym).
  const scanDeceasedIdentity = scanner(names);
  const cleanDeceasedIdentity = (s?: string): s is string =>
    typeof s === "string" && !!s.trim() && scanDeceasedIdentity(s).clean;
  const deceasedIdentityText = (s?: string) => (cleanDeceasedIdentity(s) ? s : undefined);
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
            cleanId(c.id) &&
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
    if (records.some((item) => !cleanId(item.id)))
      throw new Error("Unsafe identifier in public data");
  }
  if (!cleanId(bundle.archiveId)) throw new Error("Unsafe archive identifier");
  return validatePublishedBundle(bundle);
}

function cleanStringList(
  values: readonly string[] | undefined,
  clean: (s?: string) => s is string,
): string[] | undefined {
  if (!Array.isArray(values)) return undefined;
  const out = values.filter(clean);
  return out.length > 0 ? out : undefined;
}

function nonEmptyRecord<T>(entries: Record<string, T>): Record<string, T> | undefined {
  return Object.keys(entries).length > 0 ? entries : undefined;
}

function ownEntries<T>(record: Record<string, T> | undefined): [string, T][] {
  if (!record || typeof record !== "object" || Array.isArray(record)) return [];
  return Object.entries(record).filter(([key]) => !Object.hasOwn(Object.prototype, key));
}

function ownGet<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  if (!record || !Object.hasOwn(record, key)) return undefined;
  return record[key];
}

/**
 * Projects a PrivateContentOverlay through the exact same living-person,
 * private-identifier, PII, and ReviewedText gates as projectToPublicBundle().
 * Overlays never receive a homonym exemption: every string is scanned against
 * all hidden living names and private identifiers.
 */
export function projectContentOverlay(
  archive: PrivateArchive,
  overlay: PrivateContentOverlay,
  policy: ProjectionPolicy,
): PublishedContentOverlay {
  assertSupportedSchemaVersion(archive.schemaVersion);
  assertSupportedSchemaVersion(overlay.schemaVersion);
  if (overlay.kind !== "private-content-overlay") {
    throw new Error(`Invalid overlay kind: ${String(overlay.kind)}`);
  }
  if (!isValidOverlayLocale(overlay.locale)) {
    throw new Error(`Invalid overlay locale: ${String(overlay.locale)}`);
  }
  if (overlay.archiveId !== archive.archiveId) {
    throw new Error("Overlay archiveId does not match private archive");
  }

  const bundle = projectToPublicBundle(archive, policy);

  const { historical, clean, cleanId, text, reviewed } = createPrivacyContext(archive, policy);
  if (!cleanId(overlay.archiveId)) throw new Error("Unsafe archive identifier in overlay");

  const historicalPeople = new Map(
    bundle.people
      .filter((p) => !p.isLiving && !p.isRedactedPlaceholder && historical.has(p.id))
      .map((p) => [p.id, p]),
  );
  const storyIds = new Set(bundle.stories.map((s) => s.id));
  const mysteryIds = new Set(bundle.mysteries.map((m) => m.id));
  const placeIds = new Set(bundle.places.map((p) => p.id));
  const eventIds = new Set(bundle.events.map((e) => e.id));
  const mediaIds = new Set(bundle.media.map((m) => m.id));

  const peopleOut: Record<string, PublicPersonOverlay> = {};
  for (const [personId, entry] of ownEntries(overlay.people)) {
    const target = historicalPeople.get(personId);
    if (!target || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const out: PublicPersonOverlay = {};
    const summary = reviewed(entry.summary);
    if (summary !== undefined) out.summary = summary;
    const notableHighlight = reviewed(entry.notableHighlight);
    if (notableHighlight !== undefined) out.notableHighlight = notableHighlight;
    const warmWith = reviewed(entry.warmWith);
    if (warmWith !== undefined) out.warmWith = warmWith;
    const occupation = text(entry.occupation);
    if (occupation !== undefined) out.occupation = occupation;
    const branch = text(entry.branch);
    if (branch !== undefined) out.branch = branch;
    if (
      target.significance &&
      entry.significance &&
      typeof entry.significance === "object" &&
      !Array.isArray(entry.significance)
    ) {
      const sigOut: { label?: string; reason?: string } = {};
      const label = text(entry.significance.label);
      if (label !== undefined) sigOut.label = label;
      const reason = text(entry.significance.reason);
      if (reason !== undefined) sigOut.reason = reason;
      if (Object.keys(sigOut).length > 0) out.significance = sigOut;
    }
    if (entry.contradictions && target.contradictions?.length) {
      const allowedContradictions = new Set(target.contradictions.map((c) => c.id));
      const cOut: Record<string, PublicContradictionOverlay> = {};
      for (const [cid, cEntry] of ownEntries(entry.contradictions)) {
        if (
          !cleanId(cid) ||
          !allowedContradictions.has(cid) ||
          !cEntry ||
          typeof cEntry !== "object" ||
          Array.isArray(cEntry)
        ) {
          continue;
        }
        const projected: PublicContradictionOverlay = {};
        const title = text(cEntry.title);
        if (title !== undefined) projected.title = title;
        const claim = reviewed(cEntry.claim);
        if (claim !== undefined) projected.claim = claim;
        const resolution = reviewed(cEntry.resolution);
        if (resolution !== undefined) projected.resolution = resolution;
        if (Object.keys(projected).length > 0) cOut[cid] = projected;
      }
      const nonEmpty = nonEmptyRecord(cOut);
      if (nonEmpty) out.contradictions = nonEmpty;
    }
    if (Object.keys(out).length > 0) peopleOut[personId] = out;
  }

  const storiesOut: Record<string, PublicStoryOverlay> = {};
  for (const [storyId, entry] of ownEntries(overlay.stories)) {
    if (!storyIds.has(storyId) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const out: PublicStoryOverlay = {};
    const title = text(entry.title);
    if (title !== undefined) out.title = title;
    const subtitle = text(entry.subtitle);
    if (subtitle !== undefined) out.subtitle = subtitle;
    const era = text(entry.era);
    if (era !== undefined) out.era = era;
    const region = text(entry.region);
    if (region !== undefined) out.region = region;
    const summary = reviewed(entry.summary);
    if (summary !== undefined) out.summary = summary;
    const body = reviewed(entry.body);
    if (body !== undefined) out.body = body;
    const citations = cleanStringList(entry.citations, clean);
    if (citations !== undefined) out.citations = citations;
    if (Object.keys(out).length > 0) storiesOut[storyId] = out;
  }

  const mysteriesOut: Record<string, PublicMysteryOverlay> = {};
  for (const [mysteryId, entry] of ownEntries(overlay.mysteries)) {
    if (!mysteryIds.has(mysteryId) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const out: PublicMysteryOverlay = {};
    const prompt = reviewed(entry.prompt);
    if (prompt !== undefined) out.prompt = prompt;
    const whatWouldUnlock = reviewed(entry.whatWouldUnlock);
    if (whatWouldUnlock !== undefined) out.whatWouldUnlock = whatWouldUnlock;
    const branch = text(entry.branch);
    if (branch !== undefined) out.branch = branch;
    const regionHint = text(entry.regionHint);
    if (regionHint !== undefined) out.regionHint = regionHint;
    const eraHint = text(entry.eraHint);
    if (eraHint !== undefined) out.eraHint = eraHint;
    if (Object.keys(out).length > 0) mysteriesOut[mysteryId] = out;
  }

  const placesOut: Record<string, PublicPlaceOverlay> = {};
  for (const [placeId, entry] of ownEntries(overlay.places)) {
    if (!placeIds.has(placeId) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const out: PublicPlaceOverlay = {};
    const canonicalName = text(entry.canonicalName);
    if (canonicalName !== undefined) out.canonicalName = canonicalName;
    const historicalNames = cleanStringList(entry.historicalNames, clean);
    if (historicalNames !== undefined) out.historicalNames = historicalNames;
    const locality = text(entry.locality);
    if (locality !== undefined) out.locality = locality;
    const county = text(entry.county);
    if (county !== undefined) out.county = county;
    const region = text(entry.region);
    if (region !== undefined) out.region = region;
    const country = text(entry.country);
    if (country !== undefined) out.country = country;
    if (Object.keys(out).length > 0) placesOut[placeId] = out;
  }

  const eventsOut: Record<string, PublicEventOverlay> = {};
  for (const [eventId, entry] of ownEntries(overlay.events)) {
    if (!eventIds.has(eventId) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const out: PublicEventOverlay = {};
    const placeLabel = text(entry.placeLabel);
    if (placeLabel !== undefined) out.placeLabel = placeLabel;
    const description = reviewed(entry.description);
    if (description !== undefined) out.description = description;
    if (Object.keys(out).length > 0) eventsOut[eventId] = out;
  }

  const mediaOut: Record<string, PublicMediaOverlay> = {};
  for (const [mediaId, entry] of ownEntries(overlay.media)) {
    if (!mediaIds.has(mediaId) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const out: PublicMediaOverlay = {};
    const caption = reviewed(entry.caption);
    if (caption !== undefined) out.caption = caption;
    if (Object.keys(out).length > 0) mediaOut[mediaId] = out;
  }

  const isoTimestampRe = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
  const cleanTimestamp = (s?: string) =>
    typeof s === "string" && isoTimestampRe.test(s) && cleanId(s)
      ? s
      : text(s);
  const generatedAt = cleanTimestamp(overlay.generatedAt) ?? cleanTimestamp(bundle.generatedAt);
  if (!generatedAt) throw new Error("Unsafe generatedAt in overlay");
  const result: PublishedContentOverlayData = {
    kind: "published-content-overlay",
    schemaVersion: overlay.schemaVersion,
    archiveId: overlay.archiveId,
    locale: overlay.locale,
    projectionMode: policy.mode,
    generatedAt,
  };
  const title = text(overlay.title);
  if (title !== undefined) result.title = title;
  const subtitle = text(overlay.subtitle);
  if (subtitle !== undefined) result.subtitle = subtitle;
  const peopleMap = nonEmptyRecord(peopleOut);
  if (peopleMap) result.people = peopleMap;
  const storiesMap = nonEmptyRecord(storiesOut);
  if (storiesMap) result.stories = storiesMap;
  const mysteriesMap = nonEmptyRecord(mysteriesOut);
  if (mysteriesMap) result.mysteries = mysteriesMap;
  const placesMap = nonEmptyRecord(placesOut);
  if (placesMap) result.places = placesMap;
  const eventsMap = nonEmptyRecord(eventsOut);
  if (eventsMap) result.events = eventsMap;
  const mediaMap = nonEmptyRecord(mediaOut);
  if (mediaMap) result.media = mediaMap;

  return validateContentOverlay(result, bundle);
}

/**
 * Pure, non-mutating overlay application. Falls back field-by-field to canonical
 * bundle values and silently skips living/redacted people or incompatible overlays.
 */
export function applyContentOverlay(
  bundle: PublishedBundle,
  overlay: PublishedContentOverlay | null | undefined,
): PublishedBundle {
  if (!overlay) return bundle;
  if (overlay.archiveId !== bundle.archiveId) return bundle;
  if (bundle.projectionMode === "public-strict" && overlay.projectionMode === "family-passcode") {
    return bundle;
  }

  const originalPlacesById = new Map(bundle.places.map((p) => [p.id, p]));
  let countryChanged = false;
  const places = overlay.places
    ? bundle.places.map((place) => {
        const po = ownGet(overlay.places, place.id);
        if (!po) return place;
        if (po.country !== undefined && po.country !== place.country) countryChanged = true;
        return {
          ...place,
          canonicalName: po.canonicalName ?? place.canonicalName,
          historicalNames: po.historicalNames ?? place.historicalNames,
          locality: po.locality ?? place.locality,
          county: po.county ?? place.county,
          region: po.region ?? place.region,
          country: po.country ?? place.country,
        };
      })
    : bundle.places;
  const overlaidPlacesById = overlay.places ? new Map(places.map((p) => [p.id, p])) : originalPlacesById;

  const people = overlay.people
    ? bundle.people.map((person) => {
        if (person.isLiving || person.isRedactedPlaceholder) return person;
        const po = ownGet(overlay.people, person.id);
        if (!po) return person;
        const significance =
          person.significance && po.significance
            ? {
                ...person.significance,
                label: po.significance.label ?? person.significance.label,
                reason: po.significance.reason ?? person.significance.reason,
              }
            : person.significance;
        const contradictions =
          person.contradictions && po.contradictions
            ? person.contradictions.map((c) => {
                const co = ownGet(po.contradictions, c.id);
                if (!co) return c;
                return {
                  ...c,
                  title: co.title ?? c.title,
                  claim: co.claim ?? c.claim,
                  resolution: co.resolution ?? c.resolution,
                };
              })
            : person.contradictions;
        return {
          ...person,
          summary: po.summary ?? person.summary,
          notableHighlight: po.notableHighlight ?? person.notableHighlight,
          warmWith: po.warmWith ?? person.warmWith,
          occupation: po.occupation ?? person.occupation,
          branch: po.branch ?? person.branch,
          significance,
          contradictions,
        };
      })
    : bundle.people;
  const peopleById = new Map(people.map((p) => [p.id, p]));

  const corridors = overlay.places
    ? bundle.corridors.map((corridor) => {
        const fromPlace = overlaidPlacesById.get(corridor.fromPlaceId);
        const toPlace = overlaidPlacesById.get(corridor.toPlaceId);
        if (!ownGet(overlay.places, corridor.fromPlaceId) && !ownGet(overlay.places, corridor.toPlaceId)) {
          return corridor;
        }
        return {
          ...corridor,
          fromLabel: fromPlace?.canonicalName ?? corridor.fromLabel,
          toLabel: toPlace?.canonicalName ?? corridor.toLabel,
          fromCountry: fromPlace?.country ?? corridor.fromCountry,
          toCountry: toPlace?.country ?? corridor.toCountry,
        };
      })
    : bundle.corridors;

  const stories = overlay.stories
    ? bundle.stories.map((story) => {
        const so = ownGet(overlay.stories, story.id);
        if (!so) return story;
        return {
          ...story,
          title: so.title ?? story.title,
          subtitle: so.subtitle ?? story.subtitle,
          era: so.era ?? story.era,
          region: so.region ?? story.region,
          summary: so.summary ?? story.summary,
          body: so.body ?? story.body,
          citations: so.citations ?? story.citations,
        };
      })
    : bundle.stories;

  const mysteries =
    overlay.mysteries || overlay.people || overlay.places
      ? bundle.mysteries.map((mystery) => {
          const mo = ownGet(overlay.mysteries, mystery.id);
          const person = peopleById.get(mystery.personId);
          const po =
            person && !person.isLiving && !person.isRedactedPlaceholder
              ? ownGet(overlay.people, mystery.personId)
              : undefined;
          const birthPlaceId = person?.birthPlaceId;
          const origPlace = birthPlaceId ? originalPlacesById.get(birthPlaceId) : undefined;
          const nextPlace = birthPlaceId ? overlaidPlacesById.get(birthPlaceId) : undefined;
          const derivedRegionHint =
            nextPlace && origPlace && mystery.regionHint === origPlace.canonicalName
              ? nextPlace.canonicalName
              : mystery.regionHint;
          if (!mo && !po?.warmWith && !po?.branch && derivedRegionHint === mystery.regionHint) {
            return mystery;
          }
          return {
            ...mystery,
            prompt: mo?.prompt ?? mystery.prompt,
            whatWouldUnlock: mo?.whatWouldUnlock ?? po?.warmWith ?? mystery.whatWouldUnlock,
            branch: mo?.branch ?? po?.branch ?? mystery.branch,
            regionHint: mo?.regionHint ?? derivedRegionHint,
            eraHint: mo?.eraHint ?? mystery.eraHint,
          };
        })
      : bundle.mysteries;

  const events = overlay.events
    ? bundle.events.map((event) => {
        const eo = ownGet(overlay.events, event.id);
        if (!eo) return event;
        return {
          ...event,
          placeLabel: eo.placeLabel ?? event.placeLabel,
          description: eo.description ?? event.description,
        };
      })
    : bundle.events;

  const media = overlay.media
    ? bundle.media.map((item) => {
        const mo = ownGet(overlay.media, item.id);
        if (!mo) return item;
        return {
          ...item,
          caption: mo.caption ?? item.caption,
        };
      })
    : bundle.media;

  let stats = bundle.stats;
  if (countryChanged) {
    const byCountry: Record<string, number> = {};
    for (const p of people) {
      const country = p.birthPlaceId ? overlaidPlacesById.get(p.birthPlaceId)?.country : undefined;
      if (country != null) {
        byCountry[country] = Object.hasOwn(byCountry, country) ? byCountry[country]! + 1 : 1;
      }
    }
    stats = { ...bundle.stats, byCountry };
  }

  return {
    ...bundle,
    title: overlay.title ?? bundle.title,
    subtitle: overlay.subtitle ?? bundle.subtitle,
    people,
    places,
    corridors,
    stories,
    mysteries,
    events,
    media,
    stats,
  } as PublishedBundle;
}
