import type {
	ContradictionRecord,
	EpistemicGrade,
	EventKind,
	FamilyStory,
	MediaCategory,
	MigrationCorridor,
	OpenMystery,
	Place,
	PublishedBundle,
	PublicEvent,
	PublicMediaItem,
	PublicPerson,
	ResearchStatus,
	SourceRecord,
	SourceTier
} from '@found/core/schema';
import { buildPersonYearSpans, matchesPersonYearRange } from './person-spans';
import {
	computeLineageSides,
	matchesLineageSide,
	type LineageSide,
	type LineageSideIndex
} from './lineage-sides';

export interface OverviewMetrics {
	title: string;
	subtitle?: string;
	totalPeople: number;
	deceasedCount: number;
	livingRedactedCount: number;
	maxGeneration: number;
	earliestYear?: number;
	latestYear?: number;
	centurySpanLabel: string;
	countryCount: number;
	topCountries: Array<{ country: string; count: number }>;
	verifiedOrDocumentedCount: number;
	verifiedRatio: number;
	mysteryCount: number;
	highPriorityMysteryCount: number;
	sourceCount: number;
	mediaCount: number;
	storyCount: number;
	corridorCount: number;
	eventCount: number;
	byGeneration: Array<{ generation: number; count: number }>;
	byEpistemic: Array<{ grade: EpistemicGrade; count: number }>;
	byStatus: Array<{ status: ResearchStatus; count: number }>;
}

export interface TimelineItem {
	id: string;
	year?: number;
	dateRaw: string;
	kind: EventKind;
	description?: string;
	epistemic: EpistemicGrade;
	people: Array<{ id: string; displayName: string; branch?: string }>;
	place?: Place;
	placeLabel?: string;
	sourceIds: string[];
	century?: number;
	decade?: number;
}

export interface TimelineDecadeBucket {
	decade: number;
	label: string;
	items: TimelineItem[];
}

export interface TimelineCenturyBucket {
	century: number;
	label: string;
	count: number;
	decades: TimelineDecadeBucket[];
}

export interface TimelineFilter {
	yearRange?: [number, number] | null;
	kinds?: EventKind[];
	branch?: string | null;
	side?: LineageSide | null;
	sideRootPersonId?: string;
	lineageSides?: LineageSideIndex | null;
	epistemic?: EpistemicGrade | null;
	search?: string;
}

export interface RankedCorridor extends MigrationCorridor {
	distanceKm: number;
	isTransatlantic: boolean;
	spanLabel: string;
	people: Array<{ id: string; displayName: string; birthYear?: number; deathYear?: number }>;
}

export interface NamesakeChain {
	name: string;
	people: Array<{ id: string; displayName: string; generation?: number; birthYear?: number }>;
}

export interface StoriesViewModel {
	allStories: FamilyStory[];
	byTag: Record<FamilyStory['tag'], FamilyStory[]>;
	notablePeople: PublicPerson[];
	contradictions: Array<{ personId: string; personName: string; record: ContradictionRecord }>;
	namesakeChains: NamesakeChain[];
}

export interface EnrichedMystery extends OpenMystery {
	person?: PublicPerson;
	birthPlace?: Place;
	deathPlace?: Place;
}

export interface MysteriesViewModel {
	all: EnrichedMystery[];
	highPriority: EnrichedMystery[];
	byBranch: Array<{ branch: string; items: EnrichedMystery[] }>;
	byRegion: Array<{ region: string; items: EnrichedMystery[] }>;
	byEra: Array<{ era: string; items: EnrichedMystery[] }>;
}

export interface EvidenceFilter {
	category?: MediaCategory | 'all';
	sourceTier?: SourceTier | 'all';
	personId?: string | null;
	search?: string;
}

export interface EvidenceViewModel {
	sources: SourceRecord[];
	media: PublicMediaItem[];
	mediaCountsByCategory: Record<MediaCategory, number>;
	sourceCountsByTier: Record<SourceTier, number>;
}

export type LedgerSortField =
	| 'displayName'
	| 'generation'
	| 'birthYear'
	| 'deathYear'
	| 'epistemic'
	| 'researchStatus'
	| 'sourceCount'
	| 'branch';

export interface LedgerOptions {
	search?: string;
	branch?: string | null;
	side?: LineageSide | null;
	sideRootPersonId?: string;
	lineageSides?: LineageSideIndex | null;
	epistemic?: EpistemicGrade | null;
	status?: ResearchStatus | null;
	yearRange?: [number, number] | null;
	sortBy?: LedgerSortField;
	sortDir?: 'asc' | 'desc';
}

export interface LedgerRow {
	id: string;
	displayName: string;
	surname: string;
	generation?: number;
	branch?: string;
	birthRaw: string;
	birthYear?: number;
	birthPlaceName: string;
	deathRaw: string;
	deathYear?: number;
	deathPlaceName: string;
	occupation?: string;
	epistemic: EpistemicGrade;
	researchStatus: ResearchStatus;
	confidence: PublicPerson['confidence'];
	sourceCount: number;
	isLiving: boolean;
	isRedactedPlaceholder?: boolean;
	notableHighlight?: string;
}

export interface PersonProfile {
	person: PublicPerson;
	birthPlace?: Place;
	deathPlace?: Place;
	burialPlace?: Place;
	parents: Array<{ person: PublicPerson; kind: string; epistemic: EpistemicGrade }>;
	spouses: Array<{ person: PublicPerson; kind: string; epistemic: EpistemicGrade }>;
	children: Array<{ person: PublicPerson; kind: string; epistemic: EpistemicGrade }>;
	siblings: PublicPerson[];
	events: TimelineItem[];
	sources: SourceRecord[];
	media: PublicMediaItem[];
	stories: FamilyStory[];
	mysteries: OpenMystery[];
	contradictions: ContradictionRecord[];
}

export interface ArchiveSearchResults {
	people: PublicPerson[];
	places: Place[];
	stories: FamilyStory[];
	mysteries: OpenMystery[];
	sources: SourceRecord[];
}

// --- Helpers ---

const EPISTEMIC_ORDER: EpistemicGrade[] = [
	'verified',
	'documented',
	'strongly_supported',
	'likely',
	'candidate',
	'disputed'
];

const STATUS_ORDER: ResearchStatus[] = [
	'complete',
	'partial',
	'cold',
	'low_confidence',
	'open',
	'living'
];

const MEDIA_CATEGORIES: MediaCategory[] = [
	'portrait',
	'census',
	'vital-record',
	'headstone',
	'obituary',
	'military',
	'document'
];

const SOURCE_TIERS: SourceTier[] = ['direct', 'secondary', 'interpretation', 'inference'];

function haversineKm(a: [number, number], b: [number, number]): number {
	const toRad = Math.PI / 180;
	const dLat = (b[1] - a[1]) * toRad;
	const dLng = (b[0] - a[0]) * toRad;
	const lat1 = a[1] * toRad;
	const lat2 = b[1] * toRad;
	const h =
		Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
	return Math.round(2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h))));
}

function centuryLabel(century: number): string {
	const mod100 = century % 100;
	const suffix =
		mod100 >= 11 && mod100 <= 13
			? 'th'
			: century % 10 === 1
				? 'st'
				: century % 10 === 2
					? 'nd'
					: century % 10 === 3
						? 'rd'
						: 'th';
	return `${century}${suffix} Century`;
}

function isAmericanCountry(country: string): boolean {
	const c = country.toLowerCase();
	return c.includes('united states') || c === 'usa' || c === 'us' || c.includes('canada');
}

function isEuropeanCountry(country: string): boolean {
	const c = country.toLowerCase();
	return [
		'italy',
		'ireland',
		'england',
		'scotland',
		'wales',
		'united kingdom',
		'uk',
		'germany',
		'france',
		'poland',
		'spain',
		'portugal',
		'netherlands',
		'switzerland',
		'austria',
		'sweden',
		'norway',
		'denmark',
		'greece',
		'hungary',
		'czech',
		'slovakia',
		'russia',
		'ukraine',
		'belgium'
	].some((k) => c.includes(k));
}

function indexBundle(bundle: PublishedBundle) {
	const peopleById = new Map<string, PublicPerson>();
	for (const p of bundle.people) peopleById.set(p.id, p);

	const placesById = new Map<string, Place>();
	for (const pl of bundle.places) placesById.set(pl.id, pl);

	const sourcesById = new Map<string, SourceRecord>();
	for (const s of bundle.sources) sourcesById.set(s.id, s);

	return { peopleById, placesById, sourcesById };
}

// --- 1. Overview Metrics ---

export function computeOverviewMetrics(bundle: PublishedBundle): OverviewMetrics {
	const { stats } = bundle;
	const assessable = bundle.people.filter((p) => !p.isRedactedPlaceholder);
	const verifiedOrDocumentedCount = assessable.filter(
		(p) => p.epistemic === 'verified' || p.epistemic === 'documented'
	).length;

	const deceasedCount = bundle.people.filter((p) => !p.isLiving).length;
	const totalPeople = bundle.people.length;

	const earliestYear = stats.earliestYear;
	const latestYear = stats.latestYear;
	const centurySpanLabel =
		earliestYear !== undefined && latestYear !== undefined
			? `${earliestYear}–${latestYear} (${Math.max(1, Math.ceil((latestYear - earliestYear) / 100))} centuries)`
			: 'Undated span';

	const topCountries = Object.entries(stats.byCountry)
		.map(([country, count]) => ({ country, count }))
		.sort((a, b) => b.count - a.count || a.country.localeCompare(b.country));

	const byGeneration = Object.entries(stats.byGeneration)
		.map(([gen, count]) => ({ generation: Number(gen), count }))
		.filter((g) => Number.isFinite(g.generation))
		.sort((a, b) => a.generation - b.generation);

	const epistemicCounts = new Map<EpistemicGrade, number>();
	for (const p of assessable) {
		epistemicCounts.set(p.epistemic, (epistemicCounts.get(p.epistemic) ?? 0) + 1);
	}
	const byEpistemic = EPISTEMIC_ORDER.map((grade) => ({
		grade,
		count: epistemicCounts.get(grade) ?? 0
	})).filter((g) => g.count > 0);

	const byStatus = STATUS_ORDER.map((status) => ({
		status,
		count: stats.byStatus[status] ?? 0
	})).filter((s) => s.count > 0);

	return {
		title: bundle.title,
		subtitle: bundle.subtitle,
		totalPeople,
		deceasedCount,
		livingRedactedCount: stats.livingRedactedCount,
		maxGeneration: stats.maxGeneration,
		earliestYear,
		latestYear,
		centurySpanLabel,
		countryCount: topCountries.length,
		topCountries,
		verifiedOrDocumentedCount,
		verifiedRatio: assessable.length > 0 ? verifiedOrDocumentedCount / assessable.length : 0,
		mysteryCount: bundle.mysteries.length,
		highPriorityMysteryCount: bundle.mysteries.filter((m) => m.priority === 'high').length,
		sourceCount: bundle.sources.length,
		mediaCount: bundle.media.length,
		storyCount: bundle.stories.length,
		corridorCount: bundle.corridors.length,
		eventCount: bundle.events.length,
		byGeneration,
		byEpistemic,
		byStatus
	};
}

// --- 2. Timeline Buckets ---

function enrichEvent(
	ev: PublicEvent,
	peopleById: Map<string, PublicPerson>,
	placesById: Map<string, Place>
): TimelineItem {
	const year = ev.date?.sortYear ?? ev.date?.earliestYear;
	const century = year !== undefined ? Math.floor((year - 1) / 100) + 1 : undefined;
	const decade = year !== undefined ? Math.floor(year / 10) * 10 : undefined;
	const place = ev.placeId ? placesById.get(ev.placeId) : undefined;

	return {
		id: ev.id,
		year,
		dateRaw: ev.date?.raw ?? (year !== undefined ? String(year) : 'Undated'),
		kind: ev.kind,
		description: ev.description,
		epistemic: ev.epistemic,
		people: ev.personIds
			.map((id) => peopleById.get(id))
			.filter((p): p is PublicPerson => Boolean(p))
			.map((p) => ({ id: p.id, displayName: p.displayName, branch: p.branch })),
		place,
		placeLabel: ev.placeLabel ?? place?.canonicalName,
		sourceIds: ev.sourceIds ?? [],
		century,
		decade
	};
}

export function computeTimelineBuckets(
	bundle: PublishedBundle,
	filter: TimelineFilter = {}
): { centuries: TimelineCenturyBucket[]; undated: TimelineItem[]; totalCount: number } {
	const { peopleById, placesById } = indexBundle(bundle);
	const kindSet = filter.kinds && filter.kinds.length > 0 ? new Set(filter.kinds) : null;
	const branchLower = filter.branch?.trim().toLowerCase() || null;
	const sideFilter = filter.side ?? null;
	const sides = sideFilter
		? (filter.lineageSides ?? computeLineageSides(bundle, filter.sideRootPersonId))
		: null;
	const searchLower = filter.search?.trim().toLowerCase() || null;

	const items: TimelineItem[] = [];

	// Include explicit events + synthesize birth/death events if no matching event exists for a person
	const coveredBirth = new Set<string>();
	const coveredDeath = new Set<string>();

	for (const ev of bundle.events) {
		if (ev.kind === 'birth') ev.personIds.forEach((id) => coveredBirth.add(id));
		if (ev.kind === 'death') ev.personIds.forEach((id) => coveredDeath.add(id));
		items.push(enrichEvent(ev, peopleById, placesById));
	}

	for (const person of bundle.people) {
		if (person.birth && !coveredBirth.has(person.id)) {
			items.push(
				enrichEvent(
					{
						id: `synth-birth:${person.id}`,
						personIds: [person.id],
						kind: 'birth',
						date: person.birth,
						placeId: person.birthPlaceId,
						description: `Birth of ${person.displayName}`,
						epistemic: person.epistemic,
						sourceIds: person.sourceIds
					},
					peopleById,
					placesById
				)
			);
		}
		if (person.death && !coveredDeath.has(person.id)) {
			items.push(
				enrichEvent(
					{
						id: `synth-death:${person.id}`,
						personIds: [person.id],
						kind: 'death',
						date: person.death,
						placeId: person.deathPlaceId,
						description: `Death of ${person.displayName}`,
						epistemic: person.epistemic,
						sourceIds: person.sourceIds
					},
					peopleById,
					placesById
				)
			);
		}
	}

	const filtered = items.filter((item) => {
		if (kindSet && !kindSet.has(item.kind)) return false;
		if (filter.epistemic && item.epistemic !== filter.epistemic) return false;
		if (
			branchLower &&
			!item.people.some((p) => (p.branch ?? '').trim().toLowerCase() === branchLower)
		) {
			return false;
		}
		if (sideFilter && !item.people.some((p) => matchesLineageSide(p.id, sideFilter, sides))) {
			return false;
		}
		if (filter.yearRange) {
			if (item.year === undefined) return false;
			if (item.year < filter.yearRange[0] || item.year > filter.yearRange[1]) return false;
		}
		if (searchLower) {
			const hay = [
				item.description ?? '',
				item.placeLabel ?? '',
				item.dateRaw,
				item.kind,
				...item.people.map((p) => p.displayName)
			]
				.join(' ')
				.toLowerCase();
			if (!hay.includes(searchLower)) return false;
		}
		return true;
	});

	filtered.sort((a, b) => {
		const ya = a.year ?? Number.MAX_SAFE_INTEGER;
		const yb = b.year ?? Number.MAX_SAFE_INTEGER;
		if (ya !== yb) return ya - yb;
		return a.id.localeCompare(b.id);
	});

	const centuryMap = new Map<number, Map<number, TimelineItem[]>>();
	const undated: TimelineItem[] = [];

	for (const item of filtered) {
		if (item.century === undefined || item.decade === undefined) {
			undated.push(item);
			continue;
		}
		let decMap = centuryMap.get(item.century);
		if (!decMap) {
			decMap = new Map();
			centuryMap.set(item.century, decMap);
		}
		const list = decMap.get(item.decade) ?? [];
		list.push(item);
		decMap.set(item.decade, list);
	}

	const centuries: TimelineCenturyBucket[] = Array.from(centuryMap.entries())
		.sort((a, b) => a[0] - b[0])
		.map(([century, decMap]) => {
			const decades: TimelineDecadeBucket[] = Array.from(decMap.entries())
				.sort((a, b) => a[0] - b[0])
				.map(([decade, decItems]) => ({
					decade,
					label: `${decade}s`,
					items: decItems
				}));
			return {
				century,
				label: centuryLabel(century),
				count: decades.reduce((sum, d) => sum + d.items.length, 0),
				decades
			};
		});

	return { centuries, undated, totalCount: filtered.length };
}

// --- 3. Migration Corridors ---

export function computeRankedCorridors(
	bundle: PublishedBundle,
	filter: {
		yearRange?: [number, number] | null;
		branch?: string | null;
		epistemic?: EpistemicGrade | null;
		side?: LineageSide | null;
		sideRootPersonId?: string;
		lineageSides?: LineageSideIndex | null;
		canonicalBundle?: PublishedBundle | null;
	} = {}
): RankedCorridor[] {
	const { peopleById } = indexBundle(bundle);
	const canonicalCorridorsById = filter.canonicalBundle
		? new Map(filter.canonicalBundle.corridors.map((c) => [c.id, c]))
		: null;
	const branchLower = filter.branch?.trim().toLowerCase() || null;
	const epistemicFilter = filter.epistemic ?? null;
	const sideFilter = filter.side ?? null;
	const sides = sideFilter
		? (filter.lineageSides ?? computeLineageSides(bundle, filter.sideRootPersonId))
		: null;
	const personSpans = filter.yearRange ? buildPersonYearSpans(bundle) : null;
	const hasFilters = Boolean(branchLower || sideFilter || epistemicFilter || filter.yearRange);

	const ranked: RankedCorridor[] = [];

	for (const corridor of bundle.corridors) {
		const people = corridor.personIds
			.map((id) => peopleById.get(id))
			.filter((p): p is PublicPerson => Boolean(p))
			.filter((p) => !branchLower || (p.branch ?? '').trim().toLowerCase() === branchLower)
			.filter((p) => !sideFilter || matchesLineageSide(p.id, sideFilter, sides))
			.filter((p) => !epistemicFilter || p.epistemic === epistemicFilter)
			.filter((p) => !filter.yearRange || matchesPersonYearRange(personSpans?.get(p.id), filter.yearRange));

		if (hasFilters && people.length === 0) continue;

		if (filter.yearRange) {
			const [minY, maxY] = filter.yearRange;
			if (corridor.earliestYear === undefined && corridor.latestYear === undefined) continue;
			if (corridor.latestYear !== undefined && corridor.latestYear < minY) continue;
			if (corridor.earliestYear !== undefined && corridor.earliestYear > maxY) continue;
		}

		const canonicalCorridor = canonicalCorridorsById?.get(corridor.id) ?? corridor;
		const isTransatlantic =
			(isEuropeanCountry(canonicalCorridor.fromCountry) &&
				isAmericanCountry(canonicalCorridor.toCountry)) ||
			(isAmericanCountry(canonicalCorridor.fromCountry) &&
				isEuropeanCountry(canonicalCorridor.toCountry));

		const spanLabel =
			corridor.earliestYear !== undefined && corridor.latestYear !== undefined
				? corridor.earliestYear === corridor.latestYear
					? `${corridor.earliestYear}`
					: `${corridor.earliestYear}–${corridor.latestYear}`
				: 'Undated';

		ranked.push({
			...corridor,
			count: hasFilters ? people.length : corridor.count,
			distanceKm: haversineKm(corridor.fromCoords, corridor.toCoords),
			isTransatlantic,
			spanLabel,
			people: people.map((p) => ({
				id: p.id,
				displayName: p.displayName,
				birthYear: p.birth?.sortYear ?? p.birth?.earliestYear,
				deathYear: p.death?.sortYear ?? p.death?.latestYear
			}))
		});
	}

	ranked.sort((a, b) => {
		if (b.count !== a.count) return b.count - a.count;
		if (a.isTransatlantic !== b.isTransatlantic) return a.isTransatlantic ? -1 : 1;
		return b.distanceKm - a.distanceKm;
	});

	return ranked;
}

// --- 4. Notable Figures, Stories, Contradictions & Namesakes ---

export function computeStoriesView(bundle: PublishedBundle): StoriesViewModel {
	const byTag: Record<FamilyStory['tag'], FamilyStory[]> = {
		'historical-figure': [],
		mystery: [],
		migration: [],
		namesake: [],
		'myth-busted': [],
		discovery: []
	};

	for (const story of bundle.stories) {
		byTag[story.tag].push(story);
	}

	const notablePeople = bundle.people
		.filter((p) => Boolean(p.notableHighlight) || (p.tags ?? []).includes('notable'))
		.sort((a, b) => (a.generation ?? 99) - (b.generation ?? 99));

	const contradictions: StoriesViewModel['contradictions'] = [];
	for (const p of bundle.people) {
		for (const record of p.contradictions ?? []) {
			contradictions.push({ personId: p.id, personName: p.displayName, record });
		}
	}

	// Detect recurring given+surname or distinctive given names across >= 2 generations
	const nameGroups = new Map<string, PublicPerson[]>();
	for (const p of bundle.people) {
		if (p.isRedactedPlaceholder) continue;
		const key = p.givenName && p.surname ? `${p.givenName.trim()} ${p.surname.trim()}` : p.displayName.trim();
		if (!key) continue;
		const list = nameGroups.get(key) ?? [];
		list.push(p);
		nameGroups.set(key, list);
	}

	const namesakeChains: NamesakeChain[] = Array.from(nameGroups.entries())
		.filter(([, list]) => list.length >= 2)
		.map(([name, list]) => ({
			name,
			people: list
				.sort(
					(a, b) =>
						(a.birth?.sortYear ?? Number.MAX_SAFE_INTEGER) -
						(b.birth?.sortYear ?? Number.MAX_SAFE_INTEGER)
				)
				.map((p) => ({
					id: p.id,
					displayName: p.displayName,
					generation: p.generation,
					birthYear: p.birth?.sortYear ?? p.birth?.earliestYear
				}))
		}))
		.sort((a, b) => b.people.length - a.people.length || a.name.localeCompare(b.name));

	return {
		allStories: bundle.stories,
		byTag,
		notablePeople,
		contradictions,
		namesakeChains
	};
}

// --- 5. Open Mysteries ("Help Us Solve This") ---

const PRIORITY_RANK: Record<OpenMystery['priority'], number> = {
	high: 0,
	medium: 1,
	low: 2
};

export function computeMysteriesView(
	bundle: PublishedBundle,
	filter: {
		branch?: string | null;
		side?: LineageSide | null;
		sideRootPersonId?: string;
		lineageSides?: LineageSideIndex | null;
		priority?: OpenMystery['priority'] | null;
	} = {}
): MysteriesViewModel {
	const { peopleById, placesById } = indexBundle(bundle);
	const branchLower = filter.branch?.trim().toLowerCase() || null;
	const sideFilter = filter.side ?? null;
	const sides = sideFilter
		? (filter.lineageSides ?? computeLineageSides(bundle, filter.sideRootPersonId))
		: null;

	const enriched: EnrichedMystery[] = bundle.mysteries
		.filter((m) => {
			if (filter.priority && m.priority !== filter.priority) return false;
			if (branchLower && (m.branch ?? '').trim().toLowerCase() !== branchLower) return false;
			if (sideFilter && !matchesLineageSide(m.personId, sideFilter, sides)) return false;
			return true;
		})
		.map((m) => {
			const person = peopleById.get(m.personId);
			return {
				...m,
				person,
				birthPlace: person?.birthPlaceId ? placesById.get(person.birthPlaceId) : undefined,
				deathPlace: person?.deathPlaceId ? placesById.get(person.deathPlaceId) : undefined
			};
		})
		.sort((a, b) => {
			const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
			if (pr !== 0) return pr;
			return (a.generation ?? 99) - (b.generation ?? 99);
		});

	const groupBy = <K extends string>(
		items: EnrichedMystery[],
		fn: (m: EnrichedMystery) => string,
		keyName: K
	) => {
		const map = new Map<string, EnrichedMystery[]>();
		for (const item of items) {
			const k = fn(item);
			const list = map.get(k) ?? [];
			list.push(item);
			map.set(k, list);
		}
		return Array.from(map.entries())
			.sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
			.map(([key, list]) => ({ [keyName]: key, items: list }) as Record<K, string> & { items: EnrichedMystery[] });
	};

	return {
		all: enriched,
		highPriority: enriched.filter((m) => m.priority === 'high'),
		byBranch: groupBy(enriched, (m) => m.branch || 'General', 'branch'),
		byRegion: groupBy(enriched, (m) => m.regionHint || m.birthPlace?.country || 'Unspecified region', 'region'),
		byEra: groupBy(enriched, (m) => m.eraHint || 'Unspecified era', 'era')
	};
}

// --- 6. Evidence & Sources Archive ---

export function computeEvidenceView(
	bundle: PublishedBundle,
	filter: EvidenceFilter = {}
): EvidenceViewModel {
	const searchLower = filter.search?.trim().toLowerCase() || null;

	const mediaCountsByCategory = Object.fromEntries(
		MEDIA_CATEGORIES.map((c) => [c, 0])
	) as Record<MediaCategory, number>;
	for (const m of bundle.media) {
		mediaCountsByCategory[m.category] = (mediaCountsByCategory[m.category] ?? 0) + 1;
	}

	const sourceCountsByTier = Object.fromEntries(
		SOURCE_TIERS.map((t) => [t, 0])
	) as Record<SourceTier, number>;
	for (const s of bundle.sources) {
		sourceCountsByTier[s.tier] = (sourceCountsByTier[s.tier] ?? 0) + 1;
	}

	const media = bundle.media.filter((m) => {
		if (filter.category && filter.category !== 'all' && m.category !== filter.category) return false;
		if (filter.personId && !m.mentions.includes(filter.personId)) return false;
		if (searchLower) {
			const hay = `${m.caption} ${m.category} ${m.date?.raw ?? ''}`.toLowerCase();
			if (!hay.includes(searchLower)) return false;
		}
		return true;
	});

	const sources = bundle.sources.filter((s) => {
		if (filter.sourceTier && filter.sourceTier !== 'all' && s.tier !== filter.sourceTier) return false;
		if (filter.personId && !(s.personIds ?? []).includes(filter.personId)) return false;
		if (searchLower) {
			const hay = `${s.title} ${s.citation} ${s.archive ?? ''} ${s.quote ?? ''}`.toLowerCase();
			if (!hay.includes(searchLower)) return false;
		}
		return true;
	});

	return {
		sources,
		media,
		mediaCountsByCategory,
		sourceCountsByTier
	};
}

// --- 7. Research Ledger ---

export function computeLedgerRows(
	bundle: PublishedBundle,
	options: LedgerOptions = {}
): LedgerRow[] {
	const { placesById } = indexBundle(bundle);
	const searchLower = options.search?.trim().toLowerCase() || null;
	const branchLower = options.branch?.trim().toLowerCase() || null;
	const personSpans = options.yearRange ? buildPersonYearSpans(bundle) : null;
	const sideFilter = options.side ?? null;
	const sides = sideFilter
		? (options.lineageSides ?? computeLineageSides(bundle, options.sideRootPersonId))
		: null;

	const rows: LedgerRow[] = [];

	for (const p of bundle.people) {
		if (branchLower && (p.branch ?? '').trim().toLowerCase() !== branchLower) continue;
		if (sideFilter && !matchesLineageSide(p.id, sideFilter, sides)) continue;
		if (options.epistemic && p.epistemic !== options.epistemic) continue;
		if (options.status && p.researchStatus !== options.status) continue;
		if (options.yearRange && !matchesPersonYearRange(personSpans?.get(p.id), options.yearRange)) continue;

		const birthYear = p.birth?.sortYear ?? p.birth?.earliestYear;
		const deathYear = p.death?.sortYear ?? p.death?.latestYear;

		const birthPlaceName = p.birthPlaceId ? (placesById.get(p.birthPlaceId)?.canonicalName ?? '') : '';
		const deathPlaceName = p.deathPlaceId ? (placesById.get(p.deathPlaceId)?.canonicalName ?? '') : '';

		if (searchLower) {
			const hay = [
				p.displayName,
				p.surname ?? '',
				p.maidenName ?? '',
				...(p.nameVariants ?? []),
				p.branch ?? '',
				p.occupation ?? '',
				birthPlaceName,
				deathPlaceName
			]
				.join(' ')
				.toLowerCase();
			if (!hay.includes(searchLower)) continue;
		}

		rows.push({
			id: p.id,
			displayName: p.displayName,
			surname: p.surname ?? '',
			generation: p.generation,
			branch: p.branch,
			birthRaw: p.birth?.raw ?? (birthYear !== undefined ? String(birthYear) : '—'),
			birthYear,
			birthPlaceName: birthPlaceName || '—',
			deathRaw: p.isRedactedPlaceholder
				? 'Protected'
				: p.isLiving
					? 'Living'
					: (p.death?.raw ?? (deathYear !== undefined ? String(deathYear) : '—')),
			deathYear,
			deathPlaceName: p.isLiving ? '—' : deathPlaceName || '—',
			occupation: p.occupation,
			epistemic: p.epistemic,
			researchStatus: p.researchStatus,
			confidence: p.confidence,
			sourceCount: p.sourceIds?.length ?? 0,
			isLiving: p.isLiving,
			isRedactedPlaceholder: p.isRedactedPlaceholder,
			notableHighlight: p.notableHighlight
		});
	}

	const sortBy = options.sortBy ?? 'generation';
	const dir = options.sortDir === 'desc' ? -1 : 1;

	rows.sort((a, b) => {
		let cmp = 0;
		switch (sortBy) {
			case 'displayName':
				cmp = a.displayName.localeCompare(b.displayName);
				break;
			case 'generation':
				cmp = (a.generation ?? 999) - (b.generation ?? 999);
				break;
			case 'birthYear':
				cmp = (a.birthYear ?? 9999) - (b.birthYear ?? 9999);
				break;
			case 'deathYear':
				cmp = (a.deathYear ?? 9999) - (b.deathYear ?? 9999);
				break;
			case 'epistemic':
				cmp = EPISTEMIC_ORDER.indexOf(a.epistemic) - EPISTEMIC_ORDER.indexOf(b.epistemic);
				break;
			case 'researchStatus':
				cmp = STATUS_ORDER.indexOf(a.researchStatus) - STATUS_ORDER.indexOf(b.researchStatus);
				break;
			case 'sourceCount':
				cmp = a.sourceCount - b.sourceCount;
				break;
			case 'branch':
				cmp = (a.branch ?? 'zzz').localeCompare(b.branch ?? 'zzz');
				break;
		}
		if (cmp !== 0) return cmp * dir;
		return a.displayName.localeCompare(b.displayName);
	});

	return rows;
}

// --- 8. Person Dossier & Global Search ---

export function getPersonProfile(bundle: PublishedBundle, personId: string): PersonProfile | null {
	const { peopleById, placesById, sourcesById } = indexBundle(bundle);
	const person = peopleById.get(personId);
	if (!person) return null;

	const parents: PersonProfile['parents'] = [];
	const spouses: PersonProfile['spouses'] = [];
	const children: PersonProfile['children'] = [];
	const parentIds = new Set<string>();

	for (const rel of bundle.relationships) {
		if (
			rel.kind === 'biological_parent' ||
			rel.kind === 'adoptive_parent' ||
			rel.kind === 'step_parent'
		) {
			if (rel.toId === personId) {
				const p = peopleById.get(rel.fromId);
				if (p) {
					parents.push({ person: p, kind: rel.kind, epistemic: rel.epistemic });
					parentIds.add(p.id);
				}
			} else if (rel.fromId === personId) {
				const c = peopleById.get(rel.toId);
				if (c) children.push({ person: c, kind: rel.kind, epistemic: rel.epistemic });
			}
		} else if (rel.kind === 'spouse' || rel.kind === 'partner') {
			if (rel.fromId === personId) {
				const s = peopleById.get(rel.toId);
				if (s) spouses.push({ person: s, kind: rel.kind, epistemic: rel.epistemic });
			} else if (rel.toId === personId) {
				const s = peopleById.get(rel.fromId);
				if (s) spouses.push({ person: s, kind: rel.kind, epistemic: rel.epistemic });
			}
		}
	}

	const siblingIds = new Set<string>();
	if (parentIds.size > 0) {
		for (const rel of bundle.relationships) {
			if (
				(rel.kind === 'biological_parent' ||
					rel.kind === 'adoptive_parent' ||
					rel.kind === 'step_parent') &&
				parentIds.has(rel.fromId) &&
				rel.toId !== personId
			) {
				siblingIds.add(rel.toId);
			}
		}
	}

	const siblings = Array.from(siblingIds)
		.map((id) => peopleById.get(id))
		.filter((p): p is PublicPerson => Boolean(p));

	const events = bundle.events
		.filter((ev) => ev.personIds.includes(personId))
		.map((ev) => enrichEvent(ev, peopleById, placesById))
		.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));

	const sourceIdSet = new Set<string>(person.sourceIds ?? []);
	for (const s of bundle.sources) {
		if (s.personIds?.includes(personId)) sourceIdSet.add(s.id);
	}
	const sources = Array.from(sourceIdSet)
		.map((id) => sourcesById.get(id))
		.filter((s): s is SourceRecord => Boolean(s));

	const media = bundle.media.filter((m) => m.mentions.includes(personId));
	const stories = bundle.stories.filter((s) => s.personIds.includes(personId));
	const mysteries = bundle.mysteries.filter((m) => m.personId === personId);

	return {
		person,
		birthPlace: person.birthPlaceId ? placesById.get(person.birthPlaceId) : undefined,
		deathPlace: person.deathPlaceId ? placesById.get(person.deathPlaceId) : undefined,
		burialPlace: person.burialPlaceId ? placesById.get(person.burialPlaceId) : undefined,
		parents,
		spouses,
		children,
		siblings,
		events,
		sources,
		media,
		stories,
		mysteries,
		contradictions: person.contradictions ?? []
	};
}

export function searchArchive(bundle: PublishedBundle, query: string): ArchiveSearchResults {
	const q = query.trim().toLowerCase();
	if (!q) {
		return { people: [], places: [], stories: [], mysteries: [], sources: [] };
	}

	return {
		people: bundle.people.filter((p) =>
			[
				p.displayName,
				p.givenName ?? '',
				p.surname ?? '',
				p.maidenName ?? '',
				...(p.nameVariants ?? []),
				p.occupation ?? '',
				p.branch ?? '',
				p.summary ?? '',
				p.notableHighlight ?? ''
			]
				.join(' ')
				.toLowerCase()
				.includes(q)
		),
		places: bundle.places.filter((pl) =>
			[
				pl.canonicalName,
				...(pl.historicalNames ?? []),
				pl.locality ?? '',
				pl.county ?? '',
				pl.region ?? '',
				pl.country
			]
				.join(' ')
				.toLowerCase()
				.includes(q)
		),
		stories: bundle.stories.filter((s) =>
			`${s.title} ${s.subtitle} ${s.summary} ${s.body} ${s.era} ${s.region}`
				.toLowerCase()
				.includes(q)
		),
		mysteries: bundle.mysteries.filter((m) =>
			`${m.personName} ${m.prompt} ${m.whatWouldUnlock} ${m.branch ?? ''} ${m.regionHint ?? ''}`
				.toLowerCase()
				.includes(q)
		),
		sources: bundle.sources.filter((s) =>
			`${s.title} ${s.citation} ${s.archive ?? ''} ${s.quote ?? ''}`.toLowerCase().includes(q)
		)
	};
}

// --- Node Confidence Strength & Historical Significance Hierarchy ---

export interface NodeConfidenceStrength {
	epistemic: EpistemicGrade;
	confidence: PublicPerson['confidence'];
	researchStatus: ResearchStatus;
	/** 0..100 composite strength score for visual meters / line weights */
	score: number;
	/** 1..5 discrete strength bars */
	bars: 1 | 2 | 3 | 4 | 5;
	tierLabel: string;
	sourceCount: number;
	mediaCount: number;
	hasContradictions: boolean;
}

export interface RankedSignificantNode {
	person: PublicPerson;
	tier: 1 | 2 | 3 | 4;
	tierLabel: string;
	reason: string;
	score: number;
	confidence: NodeConfidenceStrength;
	birthYear?: number;
	deathYear?: number;
	placeLabel?: string;
	storyCount: number;
	mediaCount: number;
}

export interface SignificanceHierarchyView {
	all: RankedSignificantNode[];
	byTier: {
		tier1: RankedSignificantNode[];
		tier2: RankedSignificantNode[];
		tier3: RankedSignificantNode[];
		tier4: RankedSignificantNode[];
	};
	byPersonId: Map<string, RankedSignificantNode>;
}

const EPISTEMIC_BASE_SCORE: Record<EpistemicGrade, number> = {
	verified: 94,
	documented: 82,
	strongly_supported: 70,
	likely: 56,
	candidate: 36,
	disputed: 24
};

const EPISTEMIC_LABEL: Record<EpistemicGrade, string> = {
	verified: 'Verified Primary',
	documented: 'Documented',
	strongly_supported: 'Strongly Supported',
	likely: 'Likely',
	candidate: 'Candidate Lead',
	disputed: 'Disputed'
};

export function computeNodeConfidence(
	person: PublicPerson,
	bundle: PublishedBundle
): NodeConfidenceStrength {
	const sourceCount =
		(person.sourceIds?.length ?? 0) +
		bundle.sources.filter(
			(s) => s.personIds?.includes(person.id) && !(person.sourceIds ?? []).includes(s.id)
		).length;
	const mediaCount = bundle.media.filter((m) => m.mentions.includes(person.id)).length;
	const hasContradictions = (person.contradictions?.length ?? 0) > 0;

	let score = EPISTEMIC_BASE_SCORE[person.epistemic] ?? 40;
	if (person.confidence === 'high') score += 4;
	else if (person.confidence === 'low') score -= 12;
	else if (person.confidence === 'unverified') score -= 22;

	score += Math.min(8, sourceCount * 2);
	score += Math.min(4, mediaCount * 2);
	if (person.researchStatus === 'cold') score = Math.min(score, 32);
	if (person.isRedactedPlaceholder) score = 20;
	score = Math.max(5, Math.min(100, Math.round(score)));

	const bars: 1 | 2 | 3 | 4 | 5 =
		score >= 88 ? 5 : score >= 72 ? 4 : score >= 54 ? 3 : score >= 34 ? 2 : 1;

	return {
		epistemic: person.epistemic,
		confidence: person.confidence,
		researchStatus: person.researchStatus,
		score,
		bars,
		tierLabel: person.isRedactedPlaceholder ? 'Protected' : EPISTEMIC_LABEL[person.epistemic],
		sourceCount,
		mediaCount,
		hasContradictions
	};
}

const SIGNIFICANCE_TIER_LABELS: Record<1 | 2 | 3 | 4, string> = {
	1: 'Marquee Historical Figure',
	2: 'Pivotal Turning Point',
	3: 'Documented Anchor',
	4: 'Open Frontier'
};

export function computeSignificanceHierarchy(
	bundle: PublishedBundle,
	canonicalBundle?: PublishedBundle | null
): SignificanceHierarchyView {
	const placesById = new Map(bundle.places.map((p) => [p.id, p]));
	const canonicalPeopleById = canonicalBundle
		? new Map(canonicalBundle.people.map((p) => [p.id, p]))
		: null;
	const storiesByPerson = new Map<string, FamilyStory[]>();
	for (const story of bundle.stories) {
		for (const pid of story.personIds) {
			const list = storiesByPerson.get(pid) ?? [];
			list.push(story);
			storiesByPerson.set(pid, list);
		}
	}
	const corridorPersonIds = new Set<string>();
	for (const c of bundle.corridors) {
		for (const pid of c.personIds) corridorPersonIds.add(pid);
	}
	const mysteryPersonIds = new Set(bundle.mysteries.map((m) => m.personId));

	const all: RankedSignificantNode[] = [];
	const byPersonId = new Map<string, RankedSignificantNode>();

	for (const person of bundle.people) {
		if (person.isRedactedPlaceholder) continue;
		const canonical = canonicalPeopleById?.get(person.id) ?? person;
		const conf = computeNodeConfidence(person, bundle);
		const personStories = storiesByPerson.get(person.id) ?? [];
		const tags = new Set((canonical.tags ?? []).map((t) => t.toLowerCase()));
		const textBlob = `${canonical.displayName} ${canonical.occupation ?? ''} ${canonical.notableHighlight ?? ''} ${canonical.summary ?? ''}`.toLowerCase();

		let tier: 1 | 2 | 3 | 4;
		let label: string;
		let reason: string;
		let score: number;

		if (person.significance) {
			tier = person.significance.tier;
			label = person.significance.label;
			reason = person.significance.reason;
			score = person.significance.score;
		} else {
			const isHistoricalFigure =
				tags.has('historical-figure') ||
				personStories.some((s) => s.tag === 'historical-figure') ||
				/\b(member of parliament|mp for|lieutenant governor|lt\.?\s*gov|senator|rembrandt|uylenburgh|parliament|cambridge|westminster school|dorchester company|massachusetts bay|mayor of)\b/.test(
					textBlob
				);
			const isPivotal =
				tags.has('migration-pioneer') ||
				tags.has('namesake') ||
				tags.has('disputed-paternity') ||
				tags.has('myth-busted') ||
				personStories.length > 0 ||
				Boolean(canonical.notableHighlight) ||
				(person.contradictions?.length ?? 0) > 0 ||
				/\b(walloon|schönau|schonau|beulake|pinkerton|namesake|refugee|nun|glass painter|emigrat|pioneer)\b/.test(
					textBlob
				);
			const isFrontier =
				person.researchStatus === 'cold' ||
				person.researchStatus === 'low_confidence' ||
				(person.researchStatus === 'partial' && mysteryPersonIds.has(person.id));

			if (isHistoricalFigure) {
				tier = 1;
				label = SIGNIFICANCE_TIER_LABELS[1];
				reason =
					person.notableHighlight ??
					personStories[0]?.subtitle ??
					person.occupation ??
					'Documented historical figure in public archives';
				score = 90 + Math.min(10, Math.round(conf.score / 12) + personStories.length * 2);
			} else if (isPivotal) {
				tier = 2;
				label = SIGNIFICANCE_TIER_LABELS[2];
				reason =
					person.notableHighlight ??
					personStories[0]?.title ??
					(person.contradictions?.[0] ? `Audit catch: ${person.contradictions[0].title}` : undefined) ??
					'Key migration, namesake, or investigative turning point';
				score = 68 + Math.min(20, personStories.length * 6 + conf.mediaCount * 3 + Math.round(conf.score / 15));
			} else if (isFrontier) {
				tier = 4;
				label = SIGNIFICANCE_TIER_LABELS[4];
				reason = person.warmWith
					? `Open mystery: ${person.warmWith.slice(0, 110)}`
					: 'Unresolved terminal frontier awaiting primary records';
				score = 18 + Math.min(20, (person.generation ? Math.max(0, 12 - person.generation) : 5) * 2);
			} else {
				tier = 3;
				label = SIGNIFICANCE_TIER_LABELS[3];
				reason = corridorPersonIds.has(person.id)
					? 'Documented cross-regional migration anchor'
					: person.occupation
						? `${person.occupation} · ${conf.tierLabel}`
						: `${conf.tierLabel} ancestral anchor`;
				score = 40 + Math.min(25, Math.round(conf.score / 5) + conf.mediaCount * 3 + conf.sourceCount);
			}
		}

		const birthPlace = person.birthPlaceId ? placesById.get(person.birthPlaceId) : undefined;
		const deathPlace = person.deathPlaceId ? placesById.get(person.deathPlaceId) : undefined;
		const item: RankedSignificantNode = {
			person,
			tier,
			tierLabel: label,
			reason,
			score,
			confidence: conf,
			birthYear: person.birth?.sortYear ?? person.birth?.earliestYear,
			deathYear: person.death?.sortYear ?? person.death?.latestYear,
			placeLabel: birthPlace?.canonicalName ?? deathPlace?.canonicalName,
			storyCount: personStories.length,
			mediaCount: conf.mediaCount
		};
		all.push(item);
		byPersonId.set(person.id, item);
	}

	all.sort((a, b) => a.tier - b.tier || b.score - a.score || (a.person.generation ?? 99) - (b.person.generation ?? 99));

	return {
		all,
		byTier: {
			tier1: all.filter((n) => n.tier === 1),
			tier2: all.filter((n) => n.tier === 2),
			tier3: all.filter((n) => n.tier === 3),
			tier4: all.filter((n) => n.tier === 4)
		},
		byPersonId
	};
}
