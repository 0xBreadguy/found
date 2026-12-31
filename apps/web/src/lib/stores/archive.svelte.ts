import {
	applyContentOverlay,
	createDemoBundle,
	validatePublishedBundle,
	type EpistemicGrade,
	type Place,
	type PublishedBundle,
	type PublishedContentOverlay,
	type ResearchStatus
} from '@found/core';
import { DEFAULT_LOCALE, type LocaleCode } from '$lib/i18n';
import { fetchValidatedOverlay, resolveOverlayUrl } from '$lib/i18n/overlay';
import {
	clearOpfs,
	computeLedgerRows,
	computeMysteriesView,
	computeNodeConfidence,
	computeOverviewMetrics,
	computeRankedCorridors,
	computeSignificanceHierarchy,
	computeStoriesView,
	computeTimelineBuckets,
	computeTreeLayout,
	fetchIntakeStatus,
	findRelationshipPath,
	getPersonProfile,
	isOpfsSupported,
	loadBundleFromFile,
	loadFromOpfs,
	registerAtlasDebugHook,
	registerDebugMapHandle,
	revokeActiveMediaUrls,
	saveToOpfs,
	searchArchive,
	type ArchiveSearchResults,
	type AtlasMapHandle,
	type AtlasMapProjection,
	type AtlasMapTheme,
	type EvidenceViewModel,
	type IntakeStatus,
	type LedgerRow,
	type LedgerSortField,
	type MysteriesViewModel,
	type NodeConfidenceStrength,
	type OverviewMetrics,
	type PersonProfile,
	type RankedCorridor,
	type RankedSignificantNode,
	type RelationshipPathResult,
	type SignificanceHierarchyView,
	type StoriesViewModel,
	type TimelineCenturyBucket,
	type TimelineItem,
	type TreeLayoutResult,
	type TreeOrientation,
	type TreePerspective,
	computeEvidenceView,
	computeLineageSides,
	type LineageSide,
	type LineageSideIndex
} from '$lib/engine';
import { withAncestralLines } from '$lib/ui/lines';

export type ArchiveSourceKind = 'family' | 'demo' | 'local-file';

export type ActiveView =
	| 'overview'
	| 'tree'
	| 'map'
	| 'timeline'
	| 'stories'
	| 'mysteries'
	| 'evidence'
	| 'ledger';

export type AppTheme = 'light' | 'dark';

export type ModalState =
	| null
	| 'drop-file'
	| 'submit-document'
	| 'dispute'
	| 'suggest-node'
	| 'passcode';

const VALID_VIEWS = new Set<ActiveView>([
	'overview',
	'tree',
	'map',
	'timeline',
	'stories',
	'mysteries',
	'evidence',
	'ledger'
]);

const VALID_TREE_MODES = new Set<TreePerspective>([
	'pedigree',
	'hourglass',
	'descendant',
	'fan',
	'path',
	'lines'
]);

/**
 * Validates that a `?data=` query override is strictly a same-origin relative path
 * (prevents external fetches or CSP violations).
 */
function sanitizeLocalDataPath(raw: string | null): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith('//')) return null;
	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return null;
	if (!trimmed.startsWith('/') && !trimmed.startsWith('./')) return null;
	return trimmed;
}

async function fetchValidatedBundle(url: string): Promise<PublishedBundle | null> {
	try {
		const res = await fetch(url, {
			method: 'GET',
			headers: { Accept: 'application/json' },
			credentials: 'same-origin'
		});
		if (!res.ok) return null;
		const contentType = res.headers.get('content-type') ?? '';
		if (!contentType.includes('json') && !url.endsWith('.json')) return null;
		const json = (await res.json()) as unknown;
		return resolveMediaPaths(validatePublishedBundle(json), res.url || url);
	} catch {
		return null;
	}
}

/**
 * A bundle names its evidence relative to itself (`evidence/census/a.jpg`), so
 * the same file works from `/family/`, `/local-preview/` or a `?data=` path.
 * Root-absolute and `https:` sources are left exactly as published.
 */
function resolveMediaPaths(bundle: PublishedBundle, bundleUrl: string): PublishedBundle {
	if (typeof window === 'undefined') return bundle;
	let base: URL;
	try {
		base = new URL(bundleUrl, window.location.href);
	} catch {
		return bundle;
	}
	if (!bundle.media.some((m) => !/^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(m.src))) return bundle;
	const media = bundle.media.map((m) => {
		if (/^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(m.src)) return m;
		try {
			const resolved = new URL(m.src, base);
			return resolved.origin === base.origin ? { ...m, src: resolved.pathname } : m;
		} catch {
			return m;
		}
	});
	return { ...bundle, media } as PublishedBundle;
}

export class ArchiveStore {
	// --- Core archive state ---
	// Raw on purpose: a bundle is replaced whole, never edited in place, and the
	// derived views walk it millions of times. Deep proxies made significance
	// ranking on a 450-person archive take seconds instead of milliseconds.
	private canonicalBundle = $state.raw<PublishedBundle | null>(null);
	private bundleUrl: string | null = null;
	activeOverlay = $state.raw<PublishedContentOverlay | null>(null);
	sourceKind = $state<ArchiveSourceKind>('demo');
	sourceLabel = $state<string>('');
	loading = $state<boolean>(false);
	error = $state<string | null>(null);
	warnings = $state<string[]>([]);

	readonly bundle = $derived<PublishedBundle | null>(
		this.canonicalBundle
			? applyContentOverlay(this.canonicalBundle, this.activeOverlay)
			: null
	);

	readonly activeOverlayLocale = $derived<string | null>(this.activeOverlay?.locale ?? null);

	// --- Navigation & perspective state ---
	activeView = $state<ActiveView>('overview');
	perspectiveRootId = $state<string>('');
	treeMode = $state<TreePerspective>('hourglass');
	treeOrientation = $state<TreeOrientation>('horizontal');
	pathTargetPersonId = $state<string | null>(null);

	// --- Active selections ---
	selectedPersonId = $state<string | null>(null);
	selectedPlaceId = $state<string | null>(null);
	selectedMysteryId = $state<string | null>(null);
	selectedStoryId = $state<string | null>(null);

	// --- Filters & ledger sorting ---
	searchQuery = $state<string>('');
	yearRange = $state<[number, number] | null>(null);
	branchFilter = $state<string | null>(null);
	sideFilter = $state<LineageSide | null>(null);
	epistemicFilter = $state<EpistemicGrade | null>(null);
	statusFilter = $state<ResearchStatus | null>(null);
	ledgerSortBy = $state<LedgerSortField>('generation');
	ledgerSortDir = $state<'asc' | 'desc'>('asc');

	// --- Appearance, map, intake & modals ---
	theme = $state<AppTheme>('light');
	mapProjection = $state<AtlasMapProjection>('globe');
	intakeStatus = $state<IntakeStatus>({
		intakeEnabled: false,
		authRequired: false,
		authenticated: false,
		mode: 'static'
	});
	modalState = $state<ModalState>(null);
	opfsAvailable = $state<boolean>(false);
	hasOpfsSaved = $state<boolean>(false);
	lastOpfsSaveSucceeded = $state<boolean>(false);

	private initialized = false;
	private requestedLocale: LocaleCode = DEFAULT_LOCALE;
	private overlayCache = new Map<string, PublishedContentOverlay>();
	private overlayRequestSeq = 0;

	// --- Derived computed views ---

	readonly mapTheme = $derived<AtlasMapTheme>(this.theme === 'dark' ? 'obsidian' : 'paper');

	readonly overview = $derived<OverviewMetrics | null>(
		this.bundle ? computeOverviewMetrics(this.bundle) : null
	);

	readonly significanceHierarchy = $derived<SignificanceHierarchyView | null>(
		this.bundle ? computeSignificanceHierarchy(this.bundle, this.canonicalBundle) : null
	);

	readonly lineageSides = $derived<LineageSideIndex | null>(
		this.bundle
			? computeLineageSides(this.bundle, this.perspectiveRootId || this.bundle.probandId)
			: null
	);

	readonly availableSides = $derived.by<LineageSide[]>(() => {
		const sides = this.lineageSides;
		if (!sides) return [];
		const out: LineageSide[] = [];
		if (sides.paternalIds.size > 0) out.push('paternal');
		if (sides.maternalIds.size > 0) out.push('maternal');
		return out;
	});

	readonly timeline = $derived<{
		centuries: TimelineCenturyBucket[];
		undated: TimelineItem[];
		totalCount: number;
	}>(
		this.bundle
			? computeTimelineBuckets(this.bundle, {
					yearRange: this.yearRange,
					branch: this.branchFilter,
					side: this.sideFilter,
					lineageSides: this.lineageSides,
					epistemic: this.epistemicFilter,
					search: this.searchQuery
				})
			: { centuries: [], undated: [], totalCount: 0 }
	);

	readonly corridors = $derived<RankedCorridor[]>(
		this.bundle
			? computeRankedCorridors(this.bundle, {
					yearRange: this.yearRange,
					branch: this.branchFilter,
					epistemic: this.epistemicFilter,
					side: this.sideFilter,
					lineageSides: this.lineageSides,
					canonicalBundle: this.canonicalBundle
				})
			: []
	);

	readonly storiesView = $derived<StoriesViewModel | null>(
		this.bundle ? computeStoriesView(this.bundle) : null
	);

	readonly mysteriesView = $derived<MysteriesViewModel | null>(
		this.bundle
			? computeMysteriesView(this.bundle, {
					branch: this.branchFilter,
					side: this.sideFilter,
					lineageSides: this.lineageSides
				})
			: null
	);

	readonly evidenceView = $derived<EvidenceViewModel | null>(
		this.bundle
			? computeEvidenceView(this.bundle, {
					personId: this.selectedPersonId,
					search: this.searchQuery
				})
			: null
	);

	readonly ledgerRows = $derived<LedgerRow[]>(
		this.bundle
			? computeLedgerRows(this.bundle, {
					search: this.searchQuery,
					branch: this.branchFilter,
					side: this.sideFilter,
					lineageSides: this.lineageSides,
					epistemic: this.epistemicFilter,
					status: this.statusFilter,
					yearRange: this.yearRange,
					sortBy: this.ledgerSortBy,
					sortDir: this.ledgerSortDir
				})
			: []
	);

	readonly treeLayout = $derived<TreeLayoutResult | null>(
		this.bundle
			? computeTreeLayout(this.bundle, {
					perspective: this.treeMode,
					rootPersonId: this.perspectiveRootId || this.bundle.probandId,
					targetPersonId:
						this.pathTargetPersonId ?? this.selectedPersonId ?? this.bundle.probandId,
					orientation: this.treeOrientation
				})
			: null
	);

	readonly relationshipPath = $derived<RelationshipPathResult | null>(
		this.bundle && this.selectedPersonId && this.perspectiveRootId
			? findRelationshipPath(this.bundle, this.perspectiveRootId, this.selectedPersonId)
			: null
	);

	readonly selectedPersonProfile = $derived<PersonProfile | null>(
		this.bundle && this.selectedPersonId
			? getPersonProfile(this.bundle, this.selectedPersonId)
			: null
	);

	readonly selectedPlace = $derived<Place | null>(
		this.bundle && this.selectedPlaceId
			? (this.bundle.places.find((p) => p.id === this.selectedPlaceId) ?? null)
			: null
	);

	readonly searchResults = $derived<ArchiveSearchResults>(
		this.bundle && this.searchQuery.trim()
			? searchArchive(this.bundle, this.searchQuery)
			: { people: [], places: [], stories: [], mysteries: [], sources: [] }
	);

	readonly availableBranches = $derived<string[]>(
		this.bundle
			? Array.from(
					new Set(
						this.bundle.people
							.map((p) => p.branch?.trim())
							.filter((b): b is string => Boolean(b))
					)
				).sort((a, b) => a.localeCompare(b))
			: []
	);

	readonly yearExtent = $derived<[number, number] | null>(
		this.bundle &&
			this.bundle.stats.earliestYear !== undefined &&
			this.bundle.stats.latestYear !== undefined
			? [this.bundle.stats.earliestYear, this.bundle.stats.latestYear]
			: null
	);

	// --- Lifecycle & Initialization ---

	async initialize(): Promise<void> {
		if (this.initialized) return;
		this.initialized = true;

		this.opfsAvailable = isOpfsSupported();
		this.applyInitialUrlState();
		this.installDebugHook();

		const [, savedOpfs] = await Promise.all([
			this.refreshIntakeStatus(),
			this.opfsAvailable ? loadFromOpfs() : Promise.resolve(null)
		]);
		this.hasOpfsSaved = Boolean(savedOpfs);

		await this.loadDefaultBundle();
	}

	private applyInitialUrlState(): void {
		if (typeof window === 'undefined') return;
		const url = new URL(window.location.href);
		const params = url.searchParams;

		// Support clean shareable paths like /p/<id> or #/p/<id>
		const pathMatch =
			url.pathname.match(/^\/p\/([^/]+)$/) ?? url.hash.match(/^#\/?p\/([^/?#]+)$/);
		if (pathMatch?.[1]) {
			// A malformed escape (`/p/%zz`) is a bad link, not a reason to fail startup.
			try {
				this.selectedPersonId = decodeURIComponent(pathMatch[1]);
			} catch {
				this.selectedPersonId = null;
			}
		}

		const viewParam = params.get('view') as ActiveView | null;
		if (viewParam && VALID_VIEWS.has(viewParam)) {
			this.activeView = viewParam;
		}

		const personParam = params.get('person');
		if (personParam) {
			this.selectedPersonId = personParam;
		}

		const rootParam = params.get('root');
		if (rootParam) {
			this.perspectiveRootId = rootParam;
		}

		const modeParam = params.get('mode') as TreePerspective | null;
		if (modeParam && VALID_TREE_MODES.has(modeParam)) {
			this.treeMode = modeParam;
		}

		const themeParam = params.get('theme');
		if (themeParam === 'dark' || themeParam === 'light') {
			this.theme = themeParam;
		}
	}

	private syncUrl(): void {
		if (typeof window === 'undefined') return;
		try {
			const url = new URL(window.location.href);
			// Preserve `?data=` if present
			const dataOverride = url.searchParams.get('data');
			const nextParams = new URLSearchParams();
			if (dataOverride) nextParams.set('data', dataOverride);
			if (this.activeView !== 'overview') nextParams.set('view', this.activeView);

			// Keep `/p/<id>` deep links coherent when switching people or closing the dossier.
			const isPersonPath = /^\/p\/[^/]+$/.test(url.pathname);
			let pathname = url.pathname;
			if (isPersonPath) {
				if (this.selectedPersonId) {
					pathname = `/p/${encodeURIComponent(this.selectedPersonId)}`;
				} else {
					pathname = '/';
				}
			} else if (this.selectedPersonId) {
				nextParams.set('person', this.selectedPersonId);
			}

			if (this.perspectiveRootId && this.bundle && this.perspectiveRootId !== this.bundle.probandId) {
				nextParams.set('root', this.perspectiveRootId);
			}
			if (this.activeView === 'tree' && this.treeMode !== 'hourglass') {
				nextParams.set('mode', this.treeMode);
			}

			const query = nextParams.toString();
			const target = `${pathname}${query ? `?${query}` : ''}`;
			window.history.replaceState(null, '', target);
		} catch {
			// Ignore history restrictions in sandboxed iframes
		}
	}

	private installDebugHook(): void {
		registerAtlasDebugHook(() => ({
			view: this.activeView,
			sourceKind: this.sourceKind,
			sourceLabel: this.sourceLabel,
			activeOverlayLocale: this.activeOverlayLocale,
			archiveId: this.bundle?.archiveId ?? null,
			archiveTitle: this.bundle?.title ?? null,
			schemaVersion: this.bundle?.schemaVersion ?? null,
			bundleStats: this.bundle?.stats ?? null,
			visibleNodeCount: this.treeLayout?.nodes.length ?? 0,
			repeatOccurrenceCount: this.treeLayout?.repeatOccurrenceCount ?? 0,
			perspectiveRootId: this.perspectiveRootId || null,
			treeMode: this.treeMode,
			selectedPersonId: this.selectedPersonId,
			selectedPlaceId: this.selectedPlaceId,
			selectedMysteryId: this.selectedMysteryId,
			activeFilters: {
				searchQuery: this.searchQuery,
				yearRange: this.yearRange,
				branchFilter: this.branchFilter,
				sideFilter: this.sideFilter,
				epistemicFilter: this.epistemicFilter
			}
		}));
	}

	private applyBundle(
		bundle: PublishedBundle,
		sourceKind: ArchiveSourceKind,
		sourceLabel: string,
		warnings: string[] = [],
		bundleUrl: string | null = null
	): void {
		// Trees imported without curated branches get one per grandparent line.
		bundle = withAncestralLines(bundle);
		this.canonicalBundle = bundle;
		this.bundleUrl = bundleUrl;
		this.activeOverlay = null;
		this.overlayCache.clear();
		this.overlayRequestSeq += 1;
		this.sourceKind = sourceKind;
		this.sourceLabel = sourceLabel;
		this.warnings = warnings;
		this.error = null;
		// A branch, grade or year window from the last archive means nothing in this one.
		this.clearFilters();

		const personIds = new Set(bundle.people.map((p) => p.id));
		if (!this.perspectiveRootId || !personIds.has(this.perspectiveRootId)) {
			this.perspectiveRootId = personIds.has(bundle.probandId)
				? bundle.probandId
				: (bundle.people[0]?.id ?? '');
		}
		if (this.selectedPersonId && !personIds.has(this.selectedPersonId)) {
			this.selectedPersonId = null;
		}
		if (this.pathTargetPersonId && !personIds.has(this.pathTargetPersonId)) {
			this.pathTargetPersonId = null;
		}
		this.selectedPlaceId = null;
		this.selectedMysteryId = null;
		this.selectedStoryId = null;

		if (bundleUrl && this.requestedLocale !== DEFAULT_LOCALE) {
			void this.loadOverlayForLocale(this.requestedLocale);
		}
	}

	private reconcileBranchFilter(): void {
		if (this.branchFilter && !this.availableBranches.includes(this.branchFilter)) {
			this.branchFilter = null;
		}
	}

	/**
	 * Reactively loads (or clears) the optional sibling content overlay for `locale`
	 * without mutating `canonicalBundle`. Missing files fail silently with zero UI noise.
	 */
	async loadOverlayForLocale(locale: LocaleCode): Promise<void> {
		this.requestedLocale = locale;
		const seq = ++this.overlayRequestSeq;
		const canonical = this.canonicalBundle;
		const url = resolveOverlayUrl(this.bundleUrl, locale);

		if (!canonical || !url) {
			if (this.activeOverlay !== null) {
				this.activeOverlay = null;
				this.reconcileBranchFilter();
			}
			return;
		}

		const cached = this.overlayCache.get(url);
		if (cached) {
			if (this.activeOverlay !== cached) {
				this.activeOverlay = cached;
				this.reconcileBranchFilter();
			}
			return;
		}

		// Never leave a different language's overlay active while fetching a new one.
		if (this.activeOverlay !== null && this.activeOverlay.locale !== locale) {
			this.activeOverlay = null;
			this.reconcileBranchFilter();
		}

		const overlay = await fetchValidatedOverlay(url, canonical, locale);
		if (seq !== this.overlayRequestSeq || this.canonicalBundle !== canonical) return;

		if (overlay) this.overlayCache.set(url, overlay);
		this.activeOverlay = overlay;
		this.reconcileBranchFilter();
	}

	/**
	 * Loads the archive in strict priority order:
	 * 1. `?data=<same-origin-relative-path>`
	 * 2. In dev only: `/local-preview/published-bundle.json` (gitignored private local preview)
	 * 3. `/family/published-bundle.json` (a deployed family archive)
	 * 4. `/demo/published-bundle.json` (bundled static fictional demo)
	 * 5. In-memory `createDemoBundle()` fallback (guaranteed zero-network boot)
	 */
	async loadDefaultBundle(): Promise<void> {
		this.loading = true;
		this.error = null;
		revokeActiveMediaUrls();

		try {
			const dataParam =
				typeof window !== 'undefined'
					? sanitizeLocalDataPath(new URL(window.location.href).searchParams.get('data'))
					: null;

			if (dataParam) {
				const overrideBundle = await fetchValidatedBundle(dataParam);
				if (overrideBundle) {
					this.applyBundle(overrideBundle, 'family', dataParam, [], dataParam);
					return;
				}
				this.warnings = [
					`Requested local data path "${dataParam}" could not be loaded or validated; falling back to default archive.`
				];
			}

			if (import.meta.env.DEV) {
				const localPreview = await fetchValidatedBundle('/local-preview/published-bundle.json');
				if (localPreview) {
					this.applyBundle(
						localPreview,
						'family',
						'/local-preview/published-bundle.json',
						[],
						'/local-preview/published-bundle.json'
					);
					return;
				}
			}

			const family = await fetchValidatedBundle('/family/published-bundle.json');
			if (family) {
				this.applyBundle(
					family,
					'family',
					'/family/published-bundle.json',
					[],
					'/family/published-bundle.json'
				);
				return;
			}

			const staticDemo = await fetchValidatedBundle('/demo/published-bundle.json');
			if (staticDemo) {
				this.applyBundle(
					staticDemo,
					'demo',
					'/demo/published-bundle.json',
					[],
					'/demo/published-bundle.json'
				);
				return;
			}

			const fallbackDemo = createDemoBundle();
			this.applyBundle(fallbackDemo, 'demo', 'Built-in fictional demo archive');
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
			// Still keep the app usable with the built-in demo bundle
			if (!this.bundle) {
				this.applyBundle(createDemoBundle(), 'demo', 'Built-in fictional demo archive', [
					`Fallback loaded after error: ${this.error}`
				]);
			}
		} finally {
			this.loading = false;
		}
	}

	async loadLocalFile(
		file: File,
		options: { persistToOpfs?: boolean } = {}
	): Promise<boolean> {
		this.loading = true;
		this.error = null;
		try {
			const result = await loadBundleFromFile(file);
			this.applyBundle(result.bundle, 'local-file', result.sourceLabel, result.warnings);
			this.lastOpfsSaveSucceeded = false;
			if (options.persistToOpfs && this.opfsAvailable) {
				// `blob:` pictures die with the tab and would fail validation on the
				// way back in, so the saved copy is the archive without them.
				const saved = await saveToOpfs(result.persistableBundle, result.sourceLabel);
				this.lastOpfsSaveSucceeded = saved;
				if (saved) this.hasOpfsSaved = true;
			}
			this.modalState = null;
			this.syncUrl();
			return true;
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
			return false;
		} finally {
			this.loading = false;
		}
	}

	async restoreFromOpfs(): Promise<boolean> {
		this.loading = true;
		this.error = null;
		try {
			const saved = await loadFromOpfs();
			if (!saved) {
				this.hasOpfsSaved = false;
				return false;
			}
			revokeActiveMediaUrls();
			// Re-run restored OPFS bundles through the local worker pipeline so older
			// saved snapshots cannot bypass strict local re-redaction or hosted-media stripping.
			let restoredBundle = saved.bundle;
			if (restoredBundle.projectionMode !== 'public-strict' || restoredBundle.media.length > 0) {
				const file = new File([JSON.stringify(restoredBundle)], 'restored.json', {
					type: 'application/json'
				});
				const sanitized = await loadBundleFromFile(file);
				restoredBundle = sanitized.bundle;
			}
			this.applyBundle(restoredBundle, 'local-file', `${saved.sourceLabel} (local browser storage)`);
			this.hasOpfsSaved = true;
			return true;
		} catch (err) {
			this.error = err instanceof Error ? err.message : String(err);
			return false;
		} finally {
			this.loading = false;
		}
	}

	async clearSavedOpfs(): Promise<void> {
		await clearOpfs();
		this.hasOpfsSaved = false;
	}

	async refreshIntakeStatus(): Promise<IntakeStatus> {
		const status = await fetchIntakeStatus();
		this.intakeStatus = status;
		return status;
	}

	// --- View, selection, filter & UI actions ---

	setView(view: ActiveView): void {
		this.activeView = view;
		this.syncUrl();
	}

	selectPerson(personId: string | null): void {
		this.selectedPersonId = personId;
		this.syncUrl();
	}

	setPerspectiveRoot(personId: string): void {
		if (!this.bundle?.people.some((p) => p.id === personId)) return;
		this.perspectiveRootId = personId;
		if (this.sideFilter) {
			const nextSides = computeLineageSides(this.bundle, personId);
			const nextCount =
				this.sideFilter === 'paternal'
					? nextSides.paternalIds.size
					: nextSides.maternalIds.size;
			if (nextCount === 0) this.sideFilter = null;
		}
		this.syncUrl();
	}

	setTreeMode(mode: TreePerspective): void {
		this.treeMode = mode;
		this.syncUrl();
	}

	setTreeOrientation(orientation: TreeOrientation): void {
		this.treeOrientation = orientation;
	}

	setPathTarget(personId: string | null): void {
		this.pathTargetPersonId = personId;
		if (personId) {
			this.treeMode = 'path';
			this.activeView = 'tree';
		}
		this.syncUrl();
	}

	selectPlace(placeId: string | null): void {
		this.selectedPlaceId = placeId;
	}

	selectMystery(mysteryId: string | null): void {
		this.selectedMysteryId = mysteryId;
		if (mysteryId && this.bundle) {
			const m = this.bundle.mysteries.find((item) => item.id === mysteryId);
			if (m) this.selectedPersonId = m.personId;
		}
	}

	selectStory(storyId: string | null): void {
		this.selectedStoryId = storyId;
	}

	setSearchQuery(query: string): void {
		this.searchQuery = query;
	}

	setYearRange(range: [number, number] | null): void {
		this.yearRange = range;
	}

	setBranchFilter(branch: string | null): void {
		this.branchFilter = branch;
		if (branch) this.sideFilter = null;
	}

	setSideFilter(side: LineageSide | null): void {
		this.sideFilter = side;
		if (side) this.branchFilter = null;
	}

	setEpistemicFilter(grade: EpistemicGrade | null): void {
		this.epistemicFilter = grade;
	}

	setStatusFilter(status: ResearchStatus | null): void {
		this.statusFilter = status;
	}

	clearFilters(): void {
		this.searchQuery = '';
		this.yearRange = null;
		this.branchFilter = null;
		this.sideFilter = null;
		this.epistemicFilter = null;
		this.statusFilter = null;
	}

	setLedgerSort(field: LedgerSortField, dir?: 'asc' | 'desc'): void {
		if (dir) {
			this.ledgerSortBy = field;
			this.ledgerSortDir = dir;
		} else if (this.ledgerSortBy === field) {
			this.ledgerSortDir = this.ledgerSortDir === 'asc' ? 'desc' : 'asc';
		} else {
			this.ledgerSortBy = field;
			this.ledgerSortDir = 'asc';
		}
	}

	setTheme(theme: AppTheme): void {
		this.theme = theme;
	}

	toggleTheme(): void {
		this.theme = this.theme === 'light' ? 'dark' : 'light';
	}

	setMapProjection(projection: AtlasMapProjection): void {
		this.mapProjection = projection;
	}

	openModal(modal: ModalState): void {
		this.modalState = modal;
	}

	closeModal(): void {
		this.modalState = null;
	}

	registerMapHandle(handle: AtlasMapHandle | null): void {
		registerDebugMapHandle(handle);
	}
}

export function createArchiveStore(): ArchiveStore {
	return new ArchiveStore();
}

export const archiveStore = createArchiveStore();
