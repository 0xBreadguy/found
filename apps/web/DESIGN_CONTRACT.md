# Found Web Engine & Visual Design Contract

This document covers the visual system, reactive store, and headless engine contract for `apps/web/`. Everything under `src/lib/engine/` and `src/lib/stores/archive.svelte.ts` is headless, privacy-safe, and 100% offline-capable under strict `CSP: connect-src 'self'`.

---

## 0. Visual System & Layout ("Elegant Research")

Defined in `src/app.css` and mirrored in `src/lib/engine/map-engine.ts`:

- **Two-channel visual encoding:**
  - **Archival ink density** (`--ink`, `--conf-1`..`--conf-5`) encodes **epistemic confidence** (bar count, line weight, opacity).
  - **Cyanotype blue** encodes **historical significance** and active selection: `#1D549F` (`oklch(0.453 0.135 257.4)`, lit `#2864B4`) on light drafting paper, lifted to `#6BA3F5` (`oklch(0.712 0.134 257.8)`) on dark obsidian. Tier I Marquee figures own full cyanotype blue; Tier II Turning Points use low-chroma `--accent-quiet`.
  - **Errors only** borrow brick red (`--danger`), so a form error never reads as historical significance.
- **Self-hosted typography (SIL OFL, `src/lib/assets/fonts/`):** `Newsreader Variable` serif for editorial display and biography prose, `Geist Variable` sans for UI controls, and `Geist Mono Variable` (`tabular-nums`) for dates, kickers, and archive telemetry. Zero third-party font requests.
- **Breathable Lifespan Horizon (`OverviewView.svelte` + `Lifelines.svelte`):** Above the fold, every dated deceased ancestor is plotted as one horizontal hairline on a shared chronological axis with the earliest ancestor at the foot. The masthead sits in a measured open corner (`reserve`), keeping labels clear of the title, followed by open-rhythm bands for evidence strength, four-tier significance, migration corridors, and urgent mysteries.

---

## 1. Reactive Store (`$lib/stores/archive.svelte`)

Import the singleton `archiveStore` (or construct an isolated instance with `createArchiveStore()`). Call `archiveStore.initialize()` once inside `+layout.svelte`'s `onMount`.

### Boot Priority Order
1. `?data=<same-origin-relative-path>` (strictly validated: must start with `/` or `./`; external URLs rejected)
2. In dev (`import.meta.env.DEV`): `/local-preview/published-bundle.json` (gitignored private local preview, taking priority over any stale local `static/family/` export → `sourceKind = 'family'`)
3. `/family/published-bundle.json` (deployed family archive → `sourceKind = 'family'`)
4. `/demo/published-bundle.json` (bundled static fictional demo → `sourceKind = 'demo'`)
5. In-memory `createDemoBundle()` fallback (`@found/core`) so the app never boots empty.

### Reactive State (`$state`)
| Property | Type | Description |
|---|---|---|
| `bundle` | `PublishedBundle \| null` | Validated public/family archive bundle |
| `sourceKind` | `'family' \| 'demo' \| 'local-file'` | Active data provenance |
| `sourceLabel` | `string` | Human-readable label/filename of loaded source |
| `loading` | `boolean` | True during fetch or Web Worker parse |
| `error` | `string \| null` | Last user-facing load/parse error |
| `warnings` | `string[]` | Non-fatal import/redaction notices |
| `activeView` | `'overview' \| 'tree' \| 'map' \| 'timeline' \| 'stories' \| 'mysteries' \| 'evidence' \| 'ledger'` | Active top-level research lens |
| `perspectiveRootId` | `string` | Focal person ID for all tree layouts & kinship paths |
| `treeMode` | `'pedigree' \| 'hourglass' \| 'descendant' \| 'fan' \| 'path'` | Active tree perspective |
| `treeOrientation` | `'horizontal' \| 'vertical'` | Rectangular tree axis |
| `pathTargetPersonId` | `string \| null` | Target person when `treeMode === 'path'` |
| `selectedPersonId` | `string \| null` | Active person dossier selection |
| `selectedPlaceId` | `string \| null` | Active map place selection |
| `selectedMysteryId` | `string \| null` | Active mystery selection |
| `selectedStoryId` | `string \| null` | Active story selection |
| `searchQuery` | `string` | Global archive search query |
| `yearRange` | `[number, number] \| null` | Inclusive timeline/map/ledger year filter |
| `branchFilter` | `string \| null` | Family branch filter |
| `epistemicFilter` | `EpistemicGrade \| null` | Epistemic grade filter |
| `statusFilter` | `ResearchStatus \| null` | Research status filter |
| `ledgerSortBy` | `LedgerSortField` | Active Research Ledger sort column |
| `ledgerSortDir` | `'asc' \| 'desc'` | Active Research Ledger sort direction |
| `theme` | `'light' \| 'dark'` | Global theme (maps to `'paper'` / `'obsidian'` on map) |
| `mapProjection` | `'globe' \| 'mercator'` | MapLibre v5 projection |
| `intakeStatus` | `IntakeStatus` | `{ intakeEnabled, authRequired, authenticated, mode, maxUploadBytes? }` |
| `modalState` | `null \| 'drop-file' \| 'submit-document' \| 'dispute' \| 'suggest-node' \| 'passcode'` | Active modal overlay |
| `opfsAvailable` | `boolean` | Whether browser supports OPFS local persistence |
| `hasOpfsSaved` | `boolean` | Whether a previously dropped archive exists in OPFS |

### Derived Selectors (`$derived`)
- `overview`: `OverviewMetrics | null`
- `significanceHierarchy`: `SignificanceHierarchyView | null` (`all`, `byTier: { tier1, tier2, tier3, tier4 }`, `byPersonId` — Tier 1 Marquee Historical Figures → Tier 2 Pivotal Turning Points → Tier 3 Documented Anchors → Tier 4 Open Frontiers, each carrying `confidence: NodeConfidenceStrength` with `score` 0–100, `bars` 1–5, `epistemic`, `sourceCount`, `mediaCount`)
- `timeline`: `{ centuries: TimelineCenturyBucket[]; undated: TimelineItem[]; totalCount: number }`
- `corridors`: `RankedCorridor[]`
- `storiesView`: `StoriesViewModel | null` (`allStories`, `byTag`, `notablePeople`, `contradictions`, `namesakeChains`)
- `mysteriesView`: `MysteriesViewModel | null` (`all`, `highPriority`, `byBranch`, `byRegion`, `byEra`)
- `evidenceView`: `EvidenceViewModel | null` (`sources`, `media`, `mediaCountsByCategory`, `sourceCountsByTier`)
- `ledgerRows`: `LedgerRow[]`
- `treeLayout`: `TreeLayoutResult | null`
- `relationshipPath`: `RelationshipPathResult | null` (from `perspectiveRootId` → `selectedPersonId`)
- `selectedPersonProfile`: `PersonProfile | null`
- `selectedPlace`: `Place | null`
- `searchResults`: `ArchiveSearchResults`
- `availableBranches`: `string[]`
- `yearExtent`: `[number, number] | null`
- `mapTheme`: `'paper' | 'obsidian'`

### Store Actions
- `initialize()`, `loadDefaultBundle()`, `loadLocalFile(file, { persistToOpfs? })`
- `restoreFromOpfs()`, `clearSavedOpfs()`, `refreshIntakeStatus()`
- `setView(view)`, `selectPerson(id)`, `setPerspectiveRoot(id)`, `setTreeMode(mode)`, `setTreeOrientation(orientation)`, `setPathTarget(id)`
- `selectPlace(id)`, `selectMystery(id)`, `selectStory(id)`
- `setSearchQuery(q)`, `setYearRange(range)`, `setBranchFilter(branch)`, `setEpistemicFilter(grade)`, `setStatusFilter(status)`, `clearFilters()`
- `setLedgerSort(field, dir?)`
- `setTheme(theme)`, `toggleTheme()`, `setMapProjection(projection)`
- `openModal(modal)`, `closeModal()`
- `registerMapHandle(handle)` — **always call when mounting/unmounting MapLibre** so `window.__ATLAS_DEBUG__` exposes live map state.

### URL Sync
Reads and syncs `?view=...&person=...&root=...&mode=...` plus `/p/<id>` (routed through `src/routes/p/[id]/+page.svelte` and static SPA `index.html` fallback) and `#/p/<id>` shareable person links via `history.replaceState`.

---

## 2. Headless Engines (`$lib/engine`)

### `tree-layout.ts`
- `computeTreeLayout(bundle, options: TreeLayoutOptions): TreeLayoutResult`
  - Separates canonical `personId` from display occurrences (`occurrenceId`, `isRepeatOccurrence`, `primaryOccurrenceId`) to handle pedigree collapse without infinite loops or overlaps.
  - 5 perspectives: `'pedigree'`, `'descendant'`, `'hourglass'`, `'fan'`, `'path'`.
  - In `'fan'` mode, every node carries `node.fan = { innerRadius, outerRadius, startAngle, endAngle, midAngle, slotIndex, slotCount }` plus Cartesian label coordinates `(x, y)`.
- `findRelationshipPath(bundle, fromId, toId): RelationshipPathResult`
  - Returns shortest BFS path across parent/child/spouse edges plus English kinship label (`"Maternal Great-Grandfather"`, `"3rd Cousin"`, `"1st Cousin once removed"`, `"Spouse of Maternal Aunt"`, etc.).
- `getSemanticZoomTier(scale: number): 'detail' | 'compact' | 'galaxy'`
- `computeSafeCanvasTiling(bounds, scale, dpr, tileSizePx?)` — keeps mobile/iOS Safari canvases strictly below the 16.7 MP hardware limit (`MAX_SAFE_CANVAS_PIXELS = 16_000_000`).

### `map-engine.ts` + `$lib/components/AtlasMapCanvas.svelte`
- `createAtlasMap(container, options): AtlasMapHandle`
  - **100% offline**: renders `/maps/world-land.geojson` + procedural graticules with ZERO third-party tile, glyph, or sprite requests (`CSP: connect-src 'self'` compliant).
  - MapLibre GL JS v5 Globe projection by default (`setProjection('globe' | 'mercator')`).
  - Built-in `'paper'` (cool drafting paper, archival ink, `#1D549F` cyanotype blue) and `'obsidian'` (deep blue-black, `#6BA3F5` lifted cyanotype blue) styles.
  - Layers: node-quality-first resting markers (`●` solid archival ink disc for `exact`/`city`, `⊙` ring-core marker for `county`/`region`/`country`, attenuated ink when a place's strongest record is tentative, flat ink clusters with place counts and no outer halo), quiet archival-ink resting corridors that shift to cyanotype blue when connected to the active place/person/route, an unclustered top layer for the selected place's blue collar, and a single true-radius geodesic estimated area (`place.uncertaintyRadiusKm`, solid for exact/city and dashed for coarser tiers) revealed only on selection once larger than the selection collar.
  - Methods: `setData(bundle, filters)`, `flyToPlace(place)`, `fitToCorridors()`, `resetView()`, `setTheme(theme)`, `setProjection(proj)`, `loadLocalPmtiles(file: File)`, `getRenderedDebugState()`, `destroy()`.
  - Ready-to-use wrapper component: `$lib/components/AtlasMapCanvas.svelte`.

### `worker-loader.ts` & `parse.worker.ts`
- `loadBundleFromFile(file: File)` — parses `.json` (`published-bundle` or `private-archive`), `.ged`, and `.gdz` (unzipped via `fflate`) inside an isolated Web Worker with zero network requests. Automatically projects any private archive or GEDCOM strictly via `projectToPublicBundle(..., { mode: 'public-strict' })`, extracts `.gdz` media into managed `blob:` object URLs, and revokes old object URLs automatically.
- OPFS helpers: `isOpfsSupported()`, `saveToOpfs(bundle, label)`, `loadFromOpfs()`, `clearOpfs()` (gracefully degrades in private browsing).

### `intake-client.ts`
- `fetchIntakeStatus()`, `unlockFamilyAccess(passcode)`, `logoutFamilyAccess()`
- `submitDocument(formData | DocumentSubmissionPayload)`
- `submitDispute(payload)`
- `submitNodeSuggestion(payload)`
- `exportSubmissionPackage(kind, payload)` — offline/static fallback that downloads a self-contained JSON receipt (`found-submission-<kind>-<timestamp>.json`) when `intakeEnabled === false`.
- Host sign-in: a site that fronts the archive with its own sign-in (Cloudflare Access, an SSO proxy) and answers `/api/intake/status` itself reports `authRequired: false, authenticated: true`, so no passcode prompt appears. It may also send `signedInAs` (display string) and `links: [{ href, label, kind? }]`. The header renders those links, and the receipt shows the `kind: 'submissions'` link as "Track it on …". `parseHostLinks()` keeps only same-origin paths, at most 4, with labels of 40 characters or fewer.

### `dataset-views.ts`
Pure selector functions usable directly or via `archiveStore`:
- `computeOverviewMetrics(bundle)`
- `computeTimelineBuckets(bundle, filter?)`
- `computeRankedCorridors(bundle, filter?)`
- `computeStoriesView(bundle)`
- `computeMysteriesView(bundle, filter?)`
- `computeEvidenceView(bundle, filter?)`
- `computeLedgerRows(bundle, options?)`
- `getPersonProfile(bundle, personId)`
- `searchArchive(bundle, query)`

---

## 3. Verification Hook (`window.__ATLAS_DEBUG__`)

Automatically registered on `window.__ATLAS_DEBUG__` by `archiveStore.initialize()`:

```ts
window.__ATLAS_DEBUG__.getSnapshot();
// Returns:
// {
//   view, sourceKind, sourceLabel, archiveId, archiveTitle, schemaVersion,
//   bundleStats, visibleNodeCount, repeatOccurrenceCount,
//   perspectiveRootId, treeMode, selectedPersonId, selectedPlaceId, selectedMysteryId,
//   activeFilters: { searchQuery, yearRange, branchFilter, epistemicFilter },
//   map: { ready, theme, projection, center, zoom, visiblePlaceCount, visibleCorridorCount, visibleHaloCount, pmtilesLoaded, pmtilesName } | null
// }
```

Keep `archiveStore.registerMapHandle(handle)` wired in your Map view so Playwright verification checks can assert rendered map features and camera state cleanly.
