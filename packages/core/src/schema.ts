/**
 * @found/core — Versioned Privacy-by-Construction Genealogy Schemas
 *
 * Architectural invariants:
 * 1. Zero runtime dependencies and zero I/O globals (lib: ["ES2023"], types: []).
 * 2. Monotonic SCHEMA_VERSION with explicit downgrade refusal.
 * 3. Strict two-schema separation: PrivateArchive -> PublishedBundle (branded).
 *    Public output is constructed strictly via approved-fields-only whitelist projection.
 * 4. Permanent person IDs are independent of display layout (Ahnentafel is optional research metadata).
 */

export const SCHEMA_VERSION = 1 as const;

export class SchemaDowngradeError extends Error {
  readonly fileVersion: number;
  readonly supportedVersion: number;

  constructor(fileVersion: number, supportedVersion: number = SCHEMA_VERSION) {
    super(
      `Refusing to open schemaVersion ${fileVersion}: this version of Found only supports up to schemaVersion ${supportedVersion}. Upgrade Found before opening newer archives.`
    );
    this.name = "SchemaDowngradeError";
    this.fileVersion = fileVersion;
    this.supportedVersion = supportedVersion;
  }
}

export function assertSupportedSchemaVersion(version: unknown): asserts version is number {
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new Error(`Invalid schemaVersion: ${String(version)}`);
  }
  if (version > SCHEMA_VERSION) {
    throw new SchemaDowngradeError(version, SCHEMA_VERSION);
  }
}

// --- Core Enums & Value Types ---

export type EpistemicGrade =
  | "verified"
  | "documented"
  | "strongly_supported"
  | "likely"
  | "candidate"
  | "disputed";

export type ResearchStatus =
  | "complete"
  | "partial"
  | "cold"
  | "low_confidence"
  | "living"
  | "open";

export type ConfidenceLevel = "high" | "medium" | "low" | "unverified";

export type LivingStatus = "living" | "deceased" | "presumed_living" | "unknown";

export type PlacePrecision = "exact" | "city" | "county" | "region" | "country";

export type DateQualifier = "exact" | "about" | "before" | "after" | "between" | "calculated" | "unknown";

export type CalendarSystem = "gregorian" | "julian" | "dual_dated";

export interface FuzzyDate {
  /** Exact raw date string as recorded in source (e.g. "17 Jun 1908", "ABT 1850", "1750/51", "BEF 1628") */
  raw: string;
  qualifier: DateQualifier;
  calendar?: CalendarSystem;
  /** Conservative earliest possible year (inclusive) */
  earliestYear?: number;
  /** Conservative latest possible year (inclusive) */
  latestYear?: number;
  /** Representative display/sort year (e.g. midpoint or exact year) */
  sortYear?: number;
  month?: number;
  day?: number;
}

export type PublishLifecycleState =
  | "proposed"
  | "cited"
  | "reviewed"
  | "publishable"
  | "published";

export interface ReviewedText {
  text: string;
  reviewedBy: string;
  reviewedAt: string;
  /** FNV-1a / SHA-256 hex digest of `text`; stale hashes fail closed on publish */
  contentHash: string;
  state?: PublishLifecycleState;
}

export interface PrivateIdentifier {
  kind: "historical_ssn" | "draft_serial" | "passport" | "other";
  value: string;
  sourceNote?: string;
}

export interface Place {
  id: string;
  canonicalName: string;
  historicalNames?: string[];
  locality?: string;
  county?: string;
  region?: string;
  country: string;
  lat?: number;
  lng?: number;
  precision: PlacePrecision;
  /** Calibrated uncertainty halo radius in km derived from precision tier */
  uncertaintyRadiusKm: number;
}

export type EventKind =
  | "birth"
  | "baptism"
  | "census"
  | "marriage"
  | "marriage_banns"
  | "residence"
  | "migration"
  | "occupation"
  | "military"
  | "will"
  | "notarial_deed"
  | "death"
  | "burial"
  | "other";

export interface PrivateEvent {
  id: string;
  personIds: string[];
  kind: EventKind;
  date?: FuzzyDate;
  placeId?: string;
  placeLabel?: string;
  privateDescription?: string;
  privateOnly?: boolean;
  reviewedDescription?: ReviewedText;
  epistemic: EpistemicGrade;
  sourceIds?: string[];
}

export interface PublicEvent {
  id: string;
  personIds: string[];
  kind: EventKind;
  date?: FuzzyDate;
  placeId?: string;
  placeLabel?: string;
  description?: string;
  epistemic: EpistemicGrade;
  sourceIds?: string[];
}

export type RelationshipKind =
  | "biological_parent"
  | "adoptive_parent"
  | "step_parent"
  | "spouse"
  | "partner";

export interface Relationship {
  id: string;
  /** For parent relationships, fromId is the parent and toId is the child */
  fromId: string;
  toId: string;
  kind: RelationshipKind;
  startDate?: FuzzyDate;
  endDate?: FuzzyDate;
  placeId?: string;
  epistemic: EpistemicGrade;
  sourceIds?: string[];
}

export type SourceTier = "direct" | "secondary" | "interpretation" | "inference";

export interface SourceRecord {
  id: string;
  title: string;
  tier: SourceTier;
  archive?: string;
  citation: string;
  url?: string;
  quote?: string;
  date?: string;
  personIds?: string[];
}

export type MediaCategory =
  | "portrait"
  | "census"
  | "vital-record"
  | "headstone"
  | "obituary"
  | "military"
  | "document";

export interface PrivateMediaItem {
  id: string;
  category: MediaCategory;
  src: string;
  mimeType: string;
  privateCaption: string;
  reviewedCaption?: ReviewedText;
  /** Mandatory manifest of every person depicted or named in the media */
  mentions: string[];
  consentedForFamilyView?: boolean;
  exifStripped?: boolean;
  sourceId?: string;
  date?: FuzzyDate;
  placeId?: string;
}

export interface PublicMediaItem {
  id: string;
  category: MediaCategory;
  src: string;
  mimeType: string;
  caption: string;
  mentions: string[];
  sourceId?: string;
  date?: FuzzyDate;
  placeId?: string;
}

export interface ContradictionRecord {
  id: string;
  title: string;
  claim: string;
  resolution: string;
  status: "resolved" | "refuted" | "open";
  sourceIds?: string[];
}

export interface OpenMystery {
  id: string;
  personId: string;
  personName: string;
  generation?: number;
  branch?: string;
  prompt: string;
  whatWouldUnlock: string;
  priority: "high" | "medium" | "low";
  regionHint?: string;
  eraHint?: string;
}

export interface FamilyStory {
  id: string;
  title: string;
  subtitle: string;
  era: string;
  region: string;
  tag: "historical-figure" | "mystery" | "migration" | "namesake" | "myth-busted" | "discovery";
  personIds: string[];
  placeIds: string[];
  summary: string;
  body: string;
  citations?: string[];
}

export type SignificanceTier = 1 | 2 | 3 | 4;

export interface SignificanceInfo {
  /** 1 = Marquee Historical Figure, 2 = Pivotal Ancestor / Turning Point, 3 = Documented Anchor, 4 = Open Frontier / Mystery */
  tier: SignificanceTier;
  label: string;
  reason: string;
  /** 0-100 deterministic ranking score for sorting & visual hierarchy */
  score: number;
}

export interface PrivatePerson {
  id: string;
  /** Optional Ahnentafel research slot (never the primary identity key) */
  ahnentafel?: number;
  generation?: number;
  branch?: string;
  displayName: string;
  givenName?: string;
  surname?: string;
  maidenName?: string;
  nameVariants?: string[];
  sex?: "M" | "F" | "U";
  livingStatus: LivingStatus;
  restriction?: "CONFIDENTIAL" | "PRIVACY";
  consentedForFamilyView?: boolean;
  birth?: FuzzyDate;
  birthPlaceId?: string;
  death?: FuzzyDate;
  deathPlaceId?: string;
  burialPlaceId?: string;
  occupation?: string;
  epistemic: EpistemicGrade;
  researchStatus: ResearchStatus;
  confidence: ConfidenceLevel;
  /** Reviewed public-safe biography text (required for publication) */
  publicSummary?: ReviewedText;
  /** Unreviewed working research summary (never auto-published) */
  privateSummary?: string;
  privateNotes?: string[];
  /** Deceased-only historical identifiers (SSN from death cert, draft serial) — NEVER projected */
  privateIdentifiers?: PrivateIdentifier[];
  warmWith?: string;
  reviewedWarmWith?: ReviewedText;
  tags?: string[];
  notableHighlight?: string;
  reviewedHighlight?: ReviewedText;
  significance?: SignificanceInfo;
  contradictions?: (ContradictionRecord & { reviewedClaim?: ReviewedText; reviewedResolution?: ReviewedText })[];
  sourceIds?: string[];
}

export interface PublicPerson {
  id: string;
  ahnentafel?: number;
  generation?: number;
  branch?: string;
  displayName: string;
  givenName?: string;
  surname?: string;
  maidenName?: string;
  nameVariants?: string[];
  sex?: "M" | "F" | "U";
  isLiving: boolean;
  isRedactedPlaceholder?: boolean;
  birth?: FuzzyDate;
  birthPlaceId?: string;
  death?: FuzzyDate;
  deathPlaceId?: string;
  burialPlaceId?: string;
  occupation?: string;
  epistemic: EpistemicGrade;
  researchStatus: ResearchStatus;
  confidence: ConfidenceLevel;
  summary?: string;
  warmWith?: string;
  tags?: string[];
  notableHighlight?: string;
  significance?: SignificanceInfo;
  contradictions?: ContradictionRecord[];
  sourceIds?: string[];
}

export interface PrivateArchive {
  kind: "private-archive";
  schemaVersion: number;
  archiveId: string;
  title: string;
  subtitle?: string;
  probandId: string;
  generatedAt: string;
  people: PrivatePerson[];
  relationships: Relationship[];
  events: PrivateEvent[];
  places: Place[];
  sources: SourceRecord[];
  media: PrivateMediaItem[];
  stories: (FamilyStory & { reviewedSummary?: ReviewedText; reviewedBody?: ReviewedText })[];
  mysteries?: (OpenMystery & { reviewedPrompt?: ReviewedText })[];
}

export interface MigrationCorridor {
  id: string;
  fromPlaceId: string;
  toPlaceId: string;
  fromLabel: string;
  toLabel: string;
  fromCountry: string;
  toCountry: string;
  fromCoords: [number, number];
  toCoords: [number, number];
  personIds: string[];
  earliestYear?: number;
  latestYear?: number;
  count: number;
}

export interface BundleStats {
  totalPeople: number;
  livingRedactedCount: number;
  maxGeneration: number;
  earliestYear?: number;
  latestYear?: number;
  byGeneration: Record<string, number>;
  byStatus: Record<string, number>;
  byEpistemic: Record<string, number>;
  byCountry: Record<string, number>;
  byCentury: Record<string, number>;
  placeCount: number;
  eventCount: number;
  sourceCount: number;
  mediaCount: number;
  mysteryCount: number;
  storyCount: number;
}

export type ProjectionMode = "public-strict" | "family-passcode";

export interface ProjectionPolicy {
  mode: ProjectionMode;
  /** Reference year for conservative >110-year presumed-living boundary */
  referenceYear: number;
  /** Threshold age above which an undated/no-death ancestor is still presumed living (default 110) */
  presumedLivingMaxAge?: number;
  /** Whether to include opaque "Living Relative" placeholders in public-strict mode (default true for tree continuity) */
  keepRedactedPlaceholders?: boolean;
}

declare const PUBLIC_BUNDLE_BRAND: unique symbol;

export interface PublishedBundleData {
  kind: "published-bundle";
  schemaVersion: number;
  archiveId: string;
  title: string;
  subtitle?: string;
  probandId: string;
  projectionMode: ProjectionMode;
  generatedAt: string;
  people: PublicPerson[];
  relationships: Relationship[];
  events: PublicEvent[];
  places: Place[];
  sources: SourceRecord[];
  media: PublicMediaItem[];
  stories: FamilyStory[];
  mysteries: OpenMystery[];
  corridors: MigrationCorridor[];
  stats: BundleStats;
}

/**
 * Branded type ensuring site builders and renderers only accept data produced
 * through the verified approved-fields-only projection pipeline (or validated JSON loader).
 */
export type PublishedBundle = PublishedBundleData & {
  readonly [PUBLIC_BUNDLE_BRAND]: "verified-projection";
};

// --- Optional Localized Archive Content Overlays ---

export interface PrivateContradictionOverlay {
  title?: string;
  claim?: ReviewedText;
  resolution?: ReviewedText;
  /** Unreviewed draft fields — never auto-published */
  privateClaim?: string;
  privateResolution?: string;
}

export interface PrivatePersonOverlay {
  summary?: ReviewedText;
  notableHighlight?: ReviewedText;
  warmWith?: ReviewedText;
  /** Unreviewed draft fields — never auto-published */
  privateSummary?: string;
  privateHighlight?: string;
  privateWarmWith?: string;
  occupation?: string;
  branch?: string;
  significance?: {
    label?: string;
    reason?: string;
  };
  contradictions?: Record<string, PrivateContradictionOverlay>;
}

export interface PrivateStoryOverlay {
  title?: string;
  subtitle?: string;
  era?: string;
  region?: string;
  summary?: ReviewedText;
  body?: ReviewedText;
  /** Unreviewed draft fields — never auto-published */
  privateSummary?: string;
  privateBody?: string;
  citations?: string[];
}

export interface PrivateMysteryOverlay {
  prompt?: ReviewedText;
  whatWouldUnlock?: ReviewedText;
  /** Unreviewed draft fields — never auto-published */
  privatePrompt?: string;
  privateWhatWouldUnlock?: string;
  branch?: string;
  regionHint?: string;
  eraHint?: string;
}

export interface PrivatePlaceOverlay {
  canonicalName?: string;
  historicalNames?: string[];
  locality?: string;
  county?: string;
  region?: string;
  country?: string;
}

export interface PrivateEventOverlay {
  placeLabel?: string;
  description?: ReviewedText;
  /** Unreviewed draft field — never auto-published */
  privateDescription?: string;
}

export interface PrivateMediaOverlay {
  caption?: ReviewedText;
  /** Unreviewed draft field — never auto-published */
  privateCaption?: string;
}

export interface PrivateContentOverlay {
  kind: "private-content-overlay";
  schemaVersion: number;
  archiveId: string;
  /** Canonical lowercase BCP 47 locale tag matching overlay-<locale>.json (e.g. "de", "pt-br") */
  locale: string;
  generatedAt: string;
  title?: string;
  subtitle?: string;
  people?: Record<string, PrivatePersonOverlay>;
  stories?: Record<string, PrivateStoryOverlay>;
  mysteries?: Record<string, PrivateMysteryOverlay>;
  places?: Record<string, PrivatePlaceOverlay>;
  events?: Record<string, PrivateEventOverlay>;
  media?: Record<string, PrivateMediaOverlay>;
}

export interface PublicContradictionOverlay {
  title?: string;
  claim?: string;
  resolution?: string;
}

export interface PublicPersonOverlay {
  summary?: string;
  notableHighlight?: string;
  warmWith?: string;
  occupation?: string;
  branch?: string;
  significance?: {
    label?: string;
    reason?: string;
  };
  contradictions?: Record<string, PublicContradictionOverlay>;
}

export interface PublicStoryOverlay {
  title?: string;
  subtitle?: string;
  era?: string;
  region?: string;
  summary?: string;
  body?: string;
  citations?: string[];
}

export interface PublicMysteryOverlay {
  prompt?: string;
  whatWouldUnlock?: string;
  branch?: string;
  regionHint?: string;
  eraHint?: string;
}

export interface PublicPlaceOverlay {
  canonicalName?: string;
  historicalNames?: string[];
  locality?: string;
  county?: string;
  region?: string;
  country?: string;
}

export interface PublicEventOverlay {
  placeLabel?: string;
  description?: string;
}

export interface PublicMediaOverlay {
  caption?: string;
}

declare const PUBLIC_OVERLAY_BRAND: unique symbol;

export interface PublishedContentOverlayData {
  kind: "published-content-overlay";
  schemaVersion: number;
  archiveId: string;
  /** Canonical lowercase BCP 47 locale tag matching overlay-<locale>.json (e.g. "de", "pt-br") */
  locale: string;
  projectionMode: ProjectionMode;
  generatedAt: string;
  title?: string;
  subtitle?: string;
  people?: Record<string, PublicPersonOverlay>;
  stories?: Record<string, PublicStoryOverlay>;
  mysteries?: Record<string, PublicMysteryOverlay>;
  places?: Record<string, PublicPlaceOverlay>;
  events?: Record<string, PublicEventOverlay>;
  media?: Record<string, PublicMediaOverlay>;
}

/**
 * Branded type ensuring renderers only accept localized content overlays produced
 * through the verified privacy projection pipeline (or validated JSON loader).
 */
export type PublishedContentOverlay = PublishedContentOverlayData & {
  readonly [PUBLIC_OVERLAY_BRAND]: "verified-overlay-projection";
};

// --- Family Intake, Dispute & Suggestion Protocol ---

export type IntakeKind = "document" | "dispute" | "node_suggestion";

export interface IntakeAttachmentMeta {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  r2Key: string;
}

export interface BaseIntakeSubmission {
  id: string;
  kind: IntakeKind;
  status: "quarantined" | "pulled" | "merged" | "rejected";
  submittedAt: string;
  submitterName: string;
  submitterRelation?: string;
  attachments?: IntakeAttachmentMeta[];
}

export interface DocumentIntakeSubmission extends BaseIntakeSubmission {
  kind: "document";
  title: string;
  notes: string;
  associatedPersonIds: string[];
  associatedMysteryId?: string;
  eventKind?: EventKind;
  approximateDate?: string;
  location?: string;
}

export interface DisputeIntakeSubmission extends BaseIntakeSubmission {
  kind: "dispute";
  targetPersonId: string;
  targetField?: string;
  currentValue?: string;
  proposedValue?: string;
  reason: string;
  evidenceCitation?: string;
}

export interface NodeSuggestionSubmission extends BaseIntakeSubmission {
  kind: "node_suggestion";
  proposedName: string;
  relationToPersonId: string;
  relationKind: "parent" | "spouse" | "sibling" | "child" | "other";
  birthDate?: string;
  birthPlace?: string;
  deathDate?: string;
  deathPlace?: string;
  notes: string;
  evidenceCitation?: string;
}

export type IntakeSubmission =
  | DocumentIntakeSubmission
  | DisputeIntakeSubmission
  | NodeSuggestionSubmission;
