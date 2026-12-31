import {
  assertSupportedSchemaVersion,
  type PublishedBundle,
  type PublishedContentOverlay,
} from "./schema";
import { isPublicMediaPath, scanner } from "./pii";

const OVERLAY_LOCALE_RE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/;

export function isValidOverlayLocale(locale: unknown): locale is string {
  return typeof locale === "string" && OVERLAY_LOCALE_RE.test(locale);
}

// This boundary accepts JSON from outside the process. Reject unknown keys
// even deep inside otherwise valid records before granting the public brand.
type Rule = (value: unknown) => boolean;
const baseScan = scanner([]);
const string: Rule = (v) => typeof v === "string" && baseScan(v).clean;
const number: Rule = (v) => Number.isFinite(v);
const bool: Rule = (v) => typeof v === "boolean";
const array =
  (rule: Rule): Rule =>
  (v) =>
    Array.isArray(v) && v.every(rule);
const one = (values: string): Rule => {
  const allowed = new Set(values.split(" "));
  return (v) => typeof v === "string" && allowed.has(v);
};
function record(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}
function shape(required: Record<string, Rule>, optional: Record<string, Rule> = {}): Rule {
  const requiredEntries = Object.entries(required);
  return (v) =>
    record(v) &&
    requiredEntries.every(([k, rule]) => Object.hasOwn(v, k) && rule(v[k])) &&
    Object.keys(v).every(
      (k) =>
        Object.hasOwn(required, k) ||
        (Object.hasOwn(optional, k) && (v[k] === undefined || optional[k]!(v[k]))),
    );
}
const id: Rule = (v) => string(v) && !!v;
const ids = array(id),
  strings = array(string);
const date = shape(
  { raw: string, qualifier: one("exact about before after between calculated unknown") },
  {
    calendar: one("gregorian julian dual_dated"),
    earliestYear: number,
    latestYear: number,
    sortYear: number,
    month: number,
    day: number,
  },
);
const epistemic = one("verified documented strongly_supported likely candidate disputed");
const person = shape(
  {
    id,
    displayName: string,
    isLiving: bool,
    epistemic,
    researchStatus: one("complete partial cold low_confidence living open"),
    confidence: one("high medium low unverified"),
  },
  {
    ahnentafel: number,
    generation: number,
    branch: string,
    givenName: string,
    surname: string,
    maidenName: string,
    nameVariants: strings,
    sex: one("M F U"),
    isRedactedPlaceholder: bool,
    birth: date,
    birthPlaceId: id,
    death: date,
    deathPlaceId: id,
    burialPlaceId: id,
    occupation: string,
    summary: string,
    warmWith: string,
    tags: strings,
    notableHighlight: string,
    significance: shape({
      tier: (v) => v === 1 || v === 2 || v === 3 || v === 4,
      label: string,
      reason: string,
      score: number,
    }),
    sourceIds: ids,
    contradictions: array(
      shape(
        {
          id,
          title: string,
          claim: string,
          resolution: string,
          status: one("open refuted resolved"),
        },
        { sourceIds: ids },
      ),
    ),
  },
);
const counts: Rule = (v) =>
  record(v) &&
  Object.entries(v).every(
    ([k, n]) => string(k) && number(n) && !Object.hasOwn(Object.prototype, k),
  );
const coords: Rule = (v) => Array.isArray(v) && v.length === 2 && v.every(number);
const fields: Record<string, Rule> = {
  kind: one("published-bundle"),
  schemaVersion: number,
  archiveId: id,
  title: string,
  probandId: string,
  projectionMode: one("family-passcode public-strict"),
  generatedAt: string,
  people: array(person),
  relationships: array(
    shape(
      {
        id,
        fromId: id,
        toId: id,
        kind: one("biological_parent adoptive_parent step_parent partner spouse"),
        epistemic,
      },
      { startDate: date, endDate: date, placeId: id, sourceIds: ids },
    ),
  ),
  events: array(
    shape(
      {
        id,
        personIds: ids,
        kind: one(
          "birth baptism census marriage marriage_banns residence migration occupation military will notarial_deed death burial other",
        ),
        epistemic,
      },
      { date, placeId: id, placeLabel: string, description: string, sourceIds: ids },
    ),
  ),
  places: array(
    shape(
      {
        id,
        canonicalName: string,
        country: string,
        precision: one("exact city county region country"),
        uncertaintyRadiusKm: number,
      },
      {
        historicalNames: strings,
        locality: string,
        county: string,
        region: string,
        lat: number,
        lng: number,
      },
    ),
  ),
  sources: array(
    shape(
      {
        id,
        title: string,
        citation: string,
        tier: one("direct secondary interpretation inference"),
      },
      {
        archive: string,
        url: (v) => string(v) && /^https?:\/\//i.test(String(v)),
        quote: string,
        date: string,
        personIds: ids,
      },
    ),
  ),
  media: array(
    shape(
      {
        id,
        category: one("portrait census vital-record headstone obituary military document"),
        src: (v) => string(v) && isPublicMediaPath(String(v)),
        mimeType: string,
        caption: string,
        mentions: ids,
      },
      { sourceId: id, date, placeId: id },
    ),
  ),
  stories: array(
    shape(
      {
        id,
        title: string,
        subtitle: string,
        era: string,
        region: string,
        tag: one("historical-figure mystery migration namesake myth-busted discovery"),
        personIds: ids,
        placeIds: ids,
        summary: string,
        body: string,
      },
      { citations: strings },
    ),
  ),
  mysteries: array(
    shape(
      {
        id,
        personId: id,
        personName: string,
        prompt: string,
        whatWouldUnlock: string,
        priority: one("high medium low"),
      },
      { generation: number, branch: string, regionHint: string, eraHint: string },
    ),
  ),
  corridors: array(
    shape(
      {
        id,
        fromPlaceId: id,
        toPlaceId: id,
        fromLabel: string,
        toLabel: string,
        fromCountry: string,
        toCountry: string,
        fromCoords: coords,
        toCoords: coords,
        personIds: ids,
        count: number,
      },
      { earliestYear: number, latestYear: number },
    ),
  ),
  stats: shape(
    {
      totalPeople: number,
      livingRedactedCount: number,
      maxGeneration: number,
      byGeneration: counts,
      byStatus: counts,
      byEpistemic: counts,
      byCountry: counts,
      byCentury: counts,
      placeCount: number,
      eventCount: number,
      sourceCount: number,
      mediaCount: number,
      mysteryCount: number,
      storyCount: number,
    },
    { earliestYear: number, latestYear: number },
  ),
};

export function validatePublishedBundle(input: unknown): PublishedBundle {
  if (!record(input)) throw new Error("Expected a published bundle");
  assertSupportedSchemaVersion(input.schemaVersion);
  if (!shape(fields, { subtitle: string })(input)) {
    const key = Object.keys(fields).find((k) => !fields[k]!(input[k]));
    throw new Error("Invalid published bundle: " + (key ?? "unexpected field"));
  }
  const bundle = input as unknown as PublishedBundle;
  const visible = new Set<string>(),
    all = new Set<string>();
  for (const p of bundle.people) {
    if (all.has(p.id)) throw new Error("Duplicate public person");
    all.add(p.id);
    if (p.isRedactedPlaceholder) {
      if (
        !p.isLiving ||
        p.displayName !== "Living Relative" ||
        Object.entries(p).some(
          ([k, v]) =>
            v !== undefined &&
            ![
              "id",
              "generation",
              "ahnentafel",
              "displayName",
              "isLiving",
              "isRedactedPlaceholder",
              "epistemic",
              "confidence",
              "researchStatus",
            ].includes(k),
        )
      )
        throw new Error("Invalid redacted placeholder");
    } else {
      if (p.isLiving && bundle.projectionMode === "public-strict")
        throw new Error("Unredacted living person");
      visible.add(p.id);
    }
  }
  const placeIds = new Set(bundle.places.map((p) => p.id));
  const sourceIds = new Set(bundle.sources.map((s) => s.id));
  const missingPlace = (id?: string) => id !== undefined && !placeIds.has(id);
  const missingSource = (id: string) => !sourceIds.has(id);
  for (const group of [
    bundle.relationships,
    bundle.places,
    bundle.sources,
    bundle.events,
    bundle.media,
    bundle.stories,
    bundle.mysteries,
    bundle.corridors,
  ]) {
    if (group.length !== new Set(group.map((item) => item.id)).size)
      throw new Error("Duplicate published ID");
  }
  if (
    (all.size ? !all.has(bundle.probandId) : bundle.probandId !== "") ||
    bundle.people.some(
      (p) =>
        [p.birthPlaceId, p.deathPlaceId, p.burialPlaceId].some(missingPlace) ||
        p.sourceIds?.some(missingSource) ||
        p.contradictions?.some((c) => c.sourceIds?.some(missingSource)),
    ) ||
    bundle.stories.some((s) => s.placeIds.some(missingPlace)) ||
    bundle.corridors.some(
      (c) =>
        missingPlace(c.fromPlaceId) ||
        missingPlace(c.toPlaceId) ||
        c.personIds.some((id) => !visible.has(id)),
    ) ||
    [...bundle.relationships, ...bundle.events].some(
      (item) => missingPlace(item.placeId) || item.sourceIds?.some(missingSource),
    ) ||
    bundle.media.some(
      (m) => missingPlace(m.placeId) || (m.sourceId && missingSource(m.sourceId)),
    ) ||
    bundle.media.some((m) => !m.mentions.length || m.mentions.some((id) => !visible.has(id))) ||
    bundle.events.some((e) => e.personIds.some((id) => !visible.has(id))) ||
    bundle.stories.some((s) => s.personIds.some((id) => !visible.has(id))) ||
    bundle.sources.some((s) => s.personIds?.some((id) => !visible.has(id))) ||
    bundle.mysteries.some((m) => !visible.has(m.personId)) ||
    bundle.relationships.some((r) => !all.has(r.fromId) || !all.has(r.toId))
  )
    throw new Error("Invalid public reference");
  return bundle;
}

const nonEmptyText: Rule = (v) => string(v) && typeof v === "string" && v.trim().length > 0;
const nonEmptyStrings = (v: unknown) => Array.isArray(v) && v.length > 0 && v.every(nonEmptyText);
const recordMap =
  (entryRule: Rule): Rule =>
  (v) =>
    record(v) &&
    Object.entries(v).every(
      ([k, entry]) =>
        id(k) && !Object.hasOwn(Object.prototype, k) && entryRule(entry),
    );

const overlayContradiction = shape(
  {},
  {
    title: nonEmptyText,
    claim: nonEmptyText,
    resolution: nonEmptyText,
  },
);
const overlayPerson = shape(
  {},
  {
    summary: nonEmptyText,
    notableHighlight: nonEmptyText,
    warmWith: nonEmptyText,
    occupation: nonEmptyText,
    branch: nonEmptyText,
    significance: shape({}, { label: nonEmptyText, reason: nonEmptyText }),
    contradictions: recordMap(overlayContradiction),
  },
);
const overlayStory = shape(
  {},
  {
    title: nonEmptyText,
    subtitle: nonEmptyText,
    era: nonEmptyText,
    region: nonEmptyText,
    summary: nonEmptyText,
    body: nonEmptyText,
    citations: nonEmptyStrings,
  },
);
const overlayMystery = shape(
  {},
  {
    prompt: nonEmptyText,
    whatWouldUnlock: nonEmptyText,
    branch: nonEmptyText,
    regionHint: nonEmptyText,
    eraHint: nonEmptyText,
  },
);
const overlayPlace = shape(
  {},
  {
    canonicalName: nonEmptyText,
    historicalNames: nonEmptyStrings,
    locality: nonEmptyText,
    county: nonEmptyText,
    region: nonEmptyText,
    country: nonEmptyText,
  },
);
const overlayEvent = shape(
  {},
  {
    placeLabel: nonEmptyText,
    description: nonEmptyText,
  },
);
const overlayMedia = shape(
  {},
  {
    caption: nonEmptyText,
  },
);

const overlayRequiredFields: Record<string, Rule> = {
  kind: one("published-content-overlay"),
  schemaVersion: number,
  archiveId: id,
  locale: isValidOverlayLocale,
  projectionMode: one("family-passcode public-strict"),
  generatedAt: nonEmptyText,
};

const overlayOptionalFields: Record<string, Rule> = {
  title: nonEmptyText,
  subtitle: nonEmptyText,
  people: recordMap(overlayPerson),
  stories: recordMap(overlayStory),
  mysteries: recordMap(overlayMystery),
  places: recordMap(overlayPlace),
  events: recordMap(overlayEvent),
  media: recordMap(overlayMedia),
};

export function validateContentOverlay(
  input: unknown,
  bundle?: PublishedBundle,
): PublishedContentOverlay {
  if (!record(input)) throw new Error("Expected a published content overlay");
  assertSupportedSchemaVersion(input.schemaVersion);
  if (!shape(overlayRequiredFields, overlayOptionalFields)(input)) {
    const key =
      Object.keys(overlayRequiredFields).find((k) => !overlayRequiredFields[k]!(input[k])) ??
      Object.keys(overlayOptionalFields).find(
        (k) => input[k] !== undefined && !overlayOptionalFields[k]!(input[k]),
      );
    throw new Error("Invalid published content overlay: " + (key ?? "unexpected field"));
  }
  const overlay = input as unknown as PublishedContentOverlay;
  if (bundle) {
    if (overlay.archiveId !== bundle.archiveId) {
      throw new Error("Overlay archiveId does not match bundle");
    }
    if (bundle.projectionMode === "public-strict" && overlay.projectionMode === "family-passcode") {
      throw new Error("Refusing family-passcode overlay for public-strict bundle");
    }
    const historicalPeople = new Map(
      bundle.people
        .filter((p) => !p.isLiving && !p.isRedactedPlaceholder)
        .map((p) => [p.id, p]),
    );
    const storyIds = new Set(bundle.stories.map((s) => s.id));
    const mysteryIds = new Set(bundle.mysteries.map((m) => m.id));
    const placeIds = new Set(bundle.places.map((p) => p.id));
    const eventIds = new Set(bundle.events.map((e) => e.id));
    const mediaIds = new Set(bundle.media.map((m) => m.id));

    for (const [personId, entry] of Object.entries(overlay.people ?? {})) {
      const person = historicalPeople.get(personId);
      if (!person) throw new Error("Invalid overlay person reference");
      if (entry.contradictions) {
        const contradictionIds = new Set((person.contradictions ?? []).map((c) => c.id));
        for (const contradictionId of Object.keys(entry.contradictions)) {
          if (!contradictionIds.has(contradictionId)) {
            throw new Error("Invalid overlay contradiction reference");
          }
        }
      }
    }
    for (const storyId of Object.keys(overlay.stories ?? {})) {
      if (!storyIds.has(storyId)) throw new Error("Invalid overlay story reference");
    }
    for (const mysteryId of Object.keys(overlay.mysteries ?? {})) {
      if (!mysteryIds.has(mysteryId)) throw new Error("Invalid overlay mystery reference");
    }
    for (const placeId of Object.keys(overlay.places ?? {})) {
      if (!placeIds.has(placeId)) throw new Error("Invalid overlay place reference");
    }
    for (const eventId of Object.keys(overlay.events ?? {})) {
      if (!eventIds.has(eventId)) throw new Error("Invalid overlay event reference");
    }
    for (const mediaId of Object.keys(overlay.media ?? {})) {
      if (!mediaIds.has(mediaId)) throw new Error("Invalid overlay media reference");
    }
  }
  return overlay;
}
