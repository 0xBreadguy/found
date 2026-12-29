import maplibregl, {
	type ExpressionSpecification,
	type GeoJSONSource,
	type Map as MapLibreMap,
	type StyleSpecification,
	type LayerSpecification
} from 'maplibre-gl';
import { FileSource, PMTiles, Protocol } from 'pmtiles';
import type {
	EpistemicGrade,
	Place,
	PublishedBundle
} from '@found/core/schema';
import { buildPersonYearSpans, matchesPersonYearRange } from './person-spans';
import {
	computeLineageSides,
	matchesLineageSide,
	type LineageSide,
	type LineageSideIndex
} from './lineage-sides';
import {
	MIN_COARSE_CORE_RADIUS,
	MIN_COARSE_NODE_RADIUS,
	MIN_PRECISE_NODE_RADIUS,
	SELECTION_COLLAR_GAP,
	buildZoomScaledClusterRadius,
	buildZoomScaledPropertyRadius,
	buildZoomScaledStrokeWidth,
	coarseBaseRadius,
	coarseCoreBaseRadius,
	createGeodesicCircleGeometry,
	isCoarsePrecision,
	minZoomForGeodesicArea,
	placeBaseRadius,
	resolveUncertaintyRadiusKm
} from './map-scale';

export type AtlasMapTheme = 'paper' | 'obsidian';
export type AtlasMapProjection = 'globe' | 'mercator';

export interface AtlasMapFilters {
	yearRange?: [number, number] | null;
	branch?: string | null;
	side?: LineageSide | null;
	sideRootPersonId?: string;
	lineageSides?: LineageSideIndex | null;
	epistemic?: EpistemicGrade | null;
	selectedPersonId?: string | null;
	selectedPlaceId?: string | null;
	selectedCorridorId?: string | null;
}

export interface AtlasMapOptions {
	theme?: AtlasMapTheme;
	projection?: AtlasMapProjection;
	worldGeoJsonUrl?: string;
	/** Optional self-hosted .pmtiles URL (same-origin) */
	pmtilesUrl?: string;
	initialCenter?: [number, number];
	initialZoom?: number;
	onPlaceSelect?: (placeId: string | null) => void;
	onPlaceHover?: (placeId: string | null) => void;
	onCorridorSelect?: (corridorId: string | null) => void;
	onReady?: () => void;
}

export interface AtlasMapDebugState {
	ready: boolean;
	theme: AtlasMapTheme;
	projection: AtlasMapProjection;
	center: [number, number];
	zoom: number;
	visiblePlaceCount: number;
	visibleCorridorCount: number;
	/** Count of rendered selected geodesic estimated-area polygons (0 at rest, 1 when a place is selected). */
	visibleHaloCount: number;
	pmtilesLoaded: boolean;
	pmtilesName: string | null;
}

export interface AtlasMapHandle {
	readonly map: MapLibreMap;
	setData(bundle: PublishedBundle, filters?: AtlasMapFilters): void;
	flyToPlace(place: Place, options?: { zoom?: number; duration?: number }): void;
	fitToCorridors(padding?: number): void;
	resetView(): void;
	setTheme(theme: AtlasMapTheme): void;
	setProjection(projection: AtlasMapProjection): void;
	loadLocalPmtiles(file: File): Promise<{ name: string; bounds?: [number, number, number, number] }>;
	getRenderedDebugState(): AtlasMapDebugState;
	destroy(): void;
}

// --- Singleton PMTiles protocol registration ---
let sharedPmtilesProtocol: Protocol | null = null;
let pmtilesProtocolRegistered = false;

function ensurePmtilesProtocol(): Protocol {
	if (!sharedPmtilesProtocol) {
		sharedPmtilesProtocol = new Protocol();
	}
	if (!pmtilesProtocolRegistered) {
		maplibregl.addProtocol('pmtiles', sharedPmtilesProtocol.tile);
		pmtilesProtocolRegistered = true;
	}
	return sharedPmtilesProtocol;
}

// --- Theme Palettes (Editorial Paper & Deep Obsidian) ---

interface MapPalette {
	ocean: string;
	landFill: string;
	landBorder: string;
	graticule: string;
	selectedAreaFill: string;
	arcCasing: string;
	arcRestStart: string;
	arcRestEnd: string;
	arcStart: string;
	arcMid: string;
	arcEnd: string;
	clusterInner: string;
	pointFill: string;
	pointWeakFill: string;
	pointStroke: string;
	pointHighlight: string;
	hoverCollar: string;
	pmtilesLine: string;
	pmtilesWater: string;
}

const PALETTES: Record<AtlasMapTheme, MapPalette> = {
	// Paper: cool drafting sheet, archival-ink nodes (● exact/city, ⊙ county/region/country),
	// and cyanotype blue (#1D549F) reserved strictly for selection, active routes, and Tier I.
	paper: {
		ocean: '#f5f6f8',
		landFill: '#e6e8ec',
		landBorder: '#a3a8b1',
		graticule: 'rgba(29, 33, 41, 0.08)',
		selectedAreaFill: 'rgba(29, 84, 159, 0.068)',
		arcCasing: 'rgba(245, 246, 248, 0.84)',
		arcRestStart: 'rgba(29, 33, 41, 0.14)',
		arcRestEnd: 'rgba(29, 33, 41, 0.40)',
		arcStart: 'rgba(29, 33, 41, 0.22)',
		arcMid: 'rgba(40, 100, 180, 0.78)',
		arcEnd: '#1d549f',
		clusterInner: '#1d2129',
		pointFill: '#1d2129',
		pointWeakFill: '#6d7482',
		pointStroke: '#f5f6f8',
		pointHighlight: '#1d549f',
		hoverCollar: 'rgba(29, 33, 41, 0.30)',
		pmtilesLine: 'rgba(29, 33, 41, 0.24)',
		pmtilesWater: 'rgba(176, 194, 218, 0.42)'
	},
	// Obsidian: blue-black sheet, lifted archival ink, cyanotype blue (#6BA3F5).
	obsidian: {
		ocean: '#111318',
		landFill: '#1c1f26',
		landBorder: '#424855',
		graticule: 'rgba(230, 234, 242, 0.07)',
		selectedAreaFill: 'rgba(107, 163, 245, 0.105)',
		arcCasing: 'rgba(17, 19, 24, 0.86)',
		arcRestStart: 'rgba(230, 234, 242, 0.13)',
		arcRestEnd: 'rgba(230, 234, 242, 0.38)',
		arcStart: 'rgba(230, 234, 242, 0.24)',
		arcMid: 'rgba(84, 136, 214, 0.80)',
		arcEnd: '#6ba3f5',
		clusterInner: '#e6eaf2',
		pointFill: '#e6eaf2',
		pointWeakFill: '#8b94a5',
		pointStroke: '#111318',
		pointHighlight: '#6ba3f5',
		hoverCollar: 'rgba(230, 234, 242, 0.34)',
		pmtilesLine: 'rgba(230, 234, 242, 0.22)',
		pmtilesWater: 'rgba(38, 48, 66, 0.55)'
	}
};

// --- Procedural Graticules (100% offline, zero external tiles) ---

function createGraticulesGeoJson(): GeoJSON.FeatureCollection<GeoJSON.LineString> {
	const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];

	for (let lng = -180; lng <= 180; lng += 20) {
		const coords: [number, number][] = [];
		for (let lat = -80; lat <= 80; lat += 4) {
			coords.push([lng, lat]);
		}
		features.push({
			type: 'Feature',
			properties: { kind: 'meridian', value: lng },
			geometry: { type: 'LineString', coordinates: coords }
		});
	}

	for (let lat = -60; lat <= 80; lat += 20) {
		const coords: [number, number][] = [];
		for (let lng = -180; lng <= 180; lng += 6) {
			coords.push([lng, lat]);
		}
		features.push({
			type: 'Feature',
			properties: { kind: 'parallel', value: lat },
			geometry: { type: 'LineString', coordinates: coords }
		});
	}

	return { type: 'FeatureCollection', features };
}

// --- Great-Circle Corridor Interpolation ---

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

function interpolateGreatCircle(
	fromCoords: [number, number],
	toCoords: [number, number],
	segments = 48
): [number, number][][] {
	const [lng1Deg, lat1Deg] = fromCoords;
	const [lng2Deg, lat2Deg] = toCoords;

	const lat1 = lat1Deg * DEG_TO_RAD;
	const lng1 = lng1Deg * DEG_TO_RAD;
	const lat2 = lat2Deg * DEG_TO_RAD;
	const lng2 = lng2Deg * DEG_TO_RAD;

	const v1: [number, number, number] = [
		Math.cos(lat1) * Math.cos(lng1),
		Math.cos(lat1) * Math.sin(lng1),
		Math.sin(lat1)
	];
	const v2: [number, number, number] = [
		Math.cos(lat2) * Math.cos(lng2),
		Math.cos(lat2) * Math.sin(lng2),
		Math.sin(lat2)
	];

	const dot = Math.max(-1, Math.min(1, v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2]));
	const omega = Math.acos(dot);

	const rawPoints: [number, number][] = [];
	for (let i = 0; i <= segments; i++) {
		const t = i / segments;
		let x: number;
		let y: number;
		let z: number;

		if (omega < 1e-5) {
			x = v1[0] + (v2[0] - v1[0]) * t;
			y = v1[1] + (v2[1] - v1[1]) * t;
			z = v1[2] + (v2[2] - v1[2]) * t;
		} else {
			const sinOmega = Math.sin(omega);
			const a = Math.sin((1 - t) * omega) / sinOmega;
			const b = Math.sin(t * omega) / sinOmega;
			x = a * v1[0] + b * v2[0];
			y = a * v1[1] + b * v2[1];
			z = a * v1[2] + b * v2[2];
		}

		const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD_TO_DEG;
		const lng = Math.atan2(y, x) * RAD_TO_DEG;
		rawPoints.push([Number(lng.toFixed(4)), Number(lat.toFixed(4))]);
	}

	// Split cleanly across antimeridian jumps to avoid wrapping bands
	const lines: [number, number][][] = [];
	let current: [number, number][] = [];
	for (const pt of rawPoints) {
		const prev = current[current.length - 1];
		if (prev && Math.abs(pt[0] - prev[0]) > 180) {
			if (current.length >= 2) lines.push(current);
			current = [pt];
		} else {
			current.push(pt);
		}
	}
	if (current.length >= 2) lines.push(current);
	return lines;
}

const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

const STRONG_EPISTEMIC: ReadonlySet<EpistemicGrade> = new Set([
	'verified',
	'documented',
	'strongly_supported'
]);

function buildOfflineStyle(
	theme: AtlasMapTheme,
	projection: AtlasMapProjection,
	worldGeoJsonUrl: string
): StyleSpecification {
	const p = PALETTES[theme];
	const inkToneExpr = (): ExpressionSpecification => [
		'case',
		['==', ['get', 'isWeakEvidence'], true],
		p.pointWeakFill,
		p.pointFill
	];

	const layers: LayerSpecification[] = [
		{
			id: 'found-ocean',
			type: 'background',
			paint: {
				'background-color': p.ocean
			}
		},
		{
			id: 'found-graticules',
			type: 'line',
			source: 'found-graticules',
			paint: {
				'line-color': p.graticule,
				'line-width': 0.75
			}
		},
		{
			id: 'found-land-fill',
			type: 'fill',
			source: 'found-world',
			paint: {
				'fill-color': p.landFill
			}
		},
		{
			id: 'found-land-border',
			type: 'line',
			source: 'found-world',
			paint: {
				'line-color': p.landBorder,
				'line-width': ['interpolate', ['linear'], ['zoom'], 1, 0.55, 5, 1.1, 9, 1.4]
			}
		},
		// Selected place only: true-radius geodesic estimated area (hidden at rest,
		// and suppressed below minAreaZoom when smaller than the selection collar).
		{
			id: 'found-selected-halo-fill',
			type: 'fill',
			source: 'found-selected-halo',
			paint: {
				'fill-color': p.selectedAreaFill
			}
		},
		{
			id: 'found-selected-halo-stroke-solid',
			type: 'line',
			source: 'found-selected-halo',
			filter: ['!=', ['get', 'isCoarse'], true],
			paint: {
				'line-color': p.pointHighlight,
				'line-width': 1.35,
				'line-opacity': 0.8
			}
		},
		{
			id: 'found-selected-halo-stroke-dashed',
			type: 'line',
			source: 'found-selected-halo',
			filter: ['==', ['get', 'isCoarse'], true],
			paint: {
				'line-color': p.pointHighlight,
				'line-width': 1.35,
				'line-opacity': 0.82,
				'line-dasharray': [4, 3]
			}
		},
		// Resting great-circle migration arcs: quiet archival ink so cyanotype blue
		// belongs strictly to active routes, selection, and Tier I significance.
		{
			id: 'found-corridors-rest',
			type: 'line',
			source: 'found-corridors-rest',
			layout: {
				'line-cap': 'round',
				'line-join': 'round'
			},
			paint: {
				'line-width': [
					'interpolate',
					['linear'],
					['get', 'count'],
					1,
					1.2,
					5,
					2.2,
					15,
					3.4
				],
				'line-opacity': ['case', ['==', ['get', 'isDimmed'], true], 0.36, 0.82],
				'line-gradient': [
					'interpolate',
					['linear'],
					['line-progress'],
					0,
					p.arcRestStart,
					1,
					p.arcRestEnd
				]
			}
		},
		// Active/connected migration arcs: cyanotype blue directional gradient
		{
			id: 'found-corridors-highlight-casing',
			type: 'line',
			source: 'found-corridors-highlight',
			layout: {
				'line-cap': 'round',
				'line-join': 'round'
			},
			paint: {
				'line-color': p.arcCasing,
				'line-width': [
					'interpolate',
					['linear'],
					['get', 'count'],
					1,
					3.6,
					5,
					5.6,
					15,
					8.0
				],
				'line-opacity': 0.88
			}
		},
		{
			id: 'found-corridors-highlight-line',
			type: 'line',
			source: 'found-corridors-highlight',
			layout: {
				'line-cap': 'round',
				'line-join': 'round'
			},
			paint: {
				'line-width': [
					'interpolate',
					['linear'],
					['get', 'count'],
					1,
					1.8,
					5,
					3.2,
					15,
					4.8
				],
				'line-opacity': 0.94,
				'line-gradient': [
					'interpolate',
					['linear'],
					['line-progress'],
					0,
					p.arcStart,
					0.5,
					p.arcMid,
					1,
					p.arcEnd
				]
			}
		},
		// Clustered place badges: flat archival ink disc sized by grouped place count
		// (no decorative outer halo that mimics uncertainty).
		{
			id: 'found-places-cluster',
			type: 'circle',
			source: 'found-places',
			filter: ['has', 'point_count'],
			paint: {
				'circle-color': p.clusterInner,
				'circle-radius': buildZoomScaledClusterRadius(0),
				'circle-stroke-color': p.pointStroke,
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.6, 1.1)
			}
		},
		// Hover collar (O(1) filter update on pointer move, no GeoJSON rebuild)
		{
			id: 'found-places-hover-collar',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'placeId'], '']],
			paint: {
				'circle-color': 'rgba(0, 0, 0, 0)',
				'circle-radius': buildZoomScaledPropertyRadius(
					'pointRadius',
					['case', ['==', ['get', 'isCoarse'], true], MIN_COARSE_NODE_RADIUS, MIN_PRECISE_NODE_RADIUS],
					3.0
				),
				'circle-stroke-color': p.hoverCollar,
				'circle-stroke-width': 1.6
			}
		},
		// Approximate area centroids (county / region / country): ring-core ⊙ rendered
		// beneath pinpointed localities so exact/city anchors stay crisp on top.
		{
			id: 'found-places-coarse-knockout',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'isCoarse'], true]],
			paint: {
				'circle-color': p.pointStroke,
				'circle-opacity': 0.92,
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_COARSE_NODE_RADIUS, 1.15)
			}
		},
		{
			id: 'found-places-coarse-ring',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'isCoarse'], true]],
			paint: {
				'circle-color': p.pointStroke,
				'circle-opacity': 0.88,
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_COARSE_NODE_RADIUS),
				'circle-stroke-color': inkToneExpr(),
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.45, 1.15)
			}
		},
		{
			id: 'found-places-coarse-core',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'isCoarse'], true]],
			paint: {
				'circle-color': inkToneExpr(),
				'circle-radius': buildZoomScaledPropertyRadius('coreRadius', MIN_COARSE_CORE_RADIUS)
			}
		},
		// Pinpointed localities (exact / city): solid archival ink disc ●
		{
			id: 'found-places-point',
			type: 'circle',
			source: 'found-places',
			filter: ['all', ['!', ['has', 'point_count']], ['!=', ['get', 'isCoarse'], true]],
			paint: {
				'circle-color': inkToneExpr(),
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_PRECISE_NODE_RADIUS),
				'circle-stroke-color': p.pointStroke,
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.5, 1.0)
			}
		},
		// Unclustered top layer for selected / active-person places so selection
		// never disappears inside a cluster at regional/country zoom levels.
		{
			id: 'found-selected-place-collar',
			type: 'circle',
			source: 'found-selected-place',
			paint: {
				'circle-color': p.pointStroke,
				'circle-opacity': 0.94,
				'circle-radius': buildZoomScaledPropertyRadius(
					'pointRadius',
					['case', ['==', ['get', 'isCoarse'], true], MIN_COARSE_NODE_RADIUS, MIN_PRECISE_NODE_RADIUS],
					SELECTION_COLLAR_GAP
				),
				'circle-stroke-color': p.pointHighlight,
				'circle-stroke-width': 1.9
			}
		},
		{
			id: 'found-selected-place-coarse-ring',
			type: 'circle',
			source: 'found-selected-place',
			filter: ['==', ['get', 'isCoarse'], true],
			paint: {
				'circle-color': p.pointStroke,
				'circle-opacity': 0.9,
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_COARSE_NODE_RADIUS),
				'circle-stroke-color': inkToneExpr(),
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.5, 1.2)
			}
		},
		{
			id: 'found-selected-place-coarse-core',
			type: 'circle',
			source: 'found-selected-place',
			filter: ['==', ['get', 'isCoarse'], true],
			paint: {
				'circle-color': inkToneExpr(),
				'circle-radius': buildZoomScaledPropertyRadius('coreRadius', MIN_COARSE_CORE_RADIUS)
			}
		},
		{
			id: 'found-selected-place-precise',
			type: 'circle',
			source: 'found-selected-place',
			filter: ['!=', ['get', 'isCoarse'], true],
			paint: {
				'circle-color': inkToneExpr(),
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', MIN_PRECISE_NODE_RADIUS),
				'circle-stroke-color': p.pointStroke,
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.4, 1.0)
			}
		},
		// Invisible hit targets so every node remains effortless to hover and click
		{
			id: 'found-places-point-hit',
			type: 'circle',
			source: 'found-places',
			filter: ['!', ['has', 'point_count']],
			paint: {
				'circle-color': 'rgba(0, 0, 0, 0)',
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', 11)
			}
		},
		{
			id: 'found-selected-place-hit',
			type: 'circle',
			source: 'found-selected-place',
			paint: {
				'circle-color': 'rgba(0, 0, 0, 0)',
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', 12)
			}
		}
	];

	return {
		version: 8,
		projection: { type: projection },
		transition: { duration: 0, delay: 0 },
		sources: {
			'found-world': {
				type: 'geojson',
				data: worldGeoJsonUrl
			},
			'found-graticules': {
				type: 'geojson',
				data: createGraticulesGeoJson()
			},
			'found-selected-halo': {
				type: 'geojson',
				data: EMPTY_FC
			},
			'found-corridors-rest': {
				type: 'geojson',
				data: EMPTY_FC,
				lineMetrics: true
			},
			'found-corridors-highlight': {
				type: 'geojson',
				data: EMPTY_FC,
				lineMetrics: true
			},
			'found-places': {
				type: 'geojson',
				data: EMPTY_FC,
				cluster: true,
				clusterMaxZoom: 4,
				clusterRadius: 28
			},
			'found-selected-place': {
				type: 'geojson',
				data: EMPTY_FC
			}
		},
		layers
	};
}

function buildFilteredMapGeoJson(
	bundle: PublishedBundle,
	filters: AtlasMapFilters = {}
): {
	placesFc: GeoJSON.FeatureCollection<GeoJSON.Point>;
	selectedPlaceFc: GeoJSON.FeatureCollection<GeoJSON.Point>;
	selectedHaloFc: GeoJSON.FeatureCollection<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
	selectedAreaMinZoom: number;
	corridorsRestFc: GeoJSON.FeatureCollection<GeoJSON.LineString>;
	corridorsHighlightFc: GeoJSON.FeatureCollection<GeoJSON.LineString>;
	corridorCoords: [number, number][];
} {
	const yearRange = filters.yearRange ?? null;
	const branchFilter = filters.branch?.trim().toLowerCase() || null;
	const sideFilter = filters.side ?? null;
	const sides = sideFilter
		? (filters.lineageSides ?? computeLineageSides(bundle, filters.sideRootPersonId))
		: null;
	const epistemicFilter = filters.epistemic ?? null;
	const selectedPersonId = filters.selectedPersonId ?? null;
	const selectedPlaceId = filters.selectedPlaceId ?? null;
	const selectedCorridorId = filters.selectedCorridorId ?? null;

	const personSpans = yearRange ? buildPersonYearSpans(bundle) : null;

	// Filter matching people first
	const matchingPeople = new Map<string, EpistemicGrade>();
	for (const person of bundle.people) {
		if (branchFilter && (person.branch ?? '').trim().toLowerCase() !== branchFilter) continue;
		if (sideFilter && !matchesLineageSide(person.id, sideFilter, sides)) continue;
		if (epistemicFilter && person.epistemic !== epistemicFilter) continue;
		if (yearRange && !matchesPersonYearRange(personSpans?.get(person.id), yearRange)) continue;
		matchingPeople.set(person.id, person.epistemic);
	}

	// Track per-place people, selected person's places, and strongest evidence grade
	const placePersonCounts = new Map<string, Set<string>>();
	const selectedPersonPlaces = new Set<string>();
	const placeEventGrades = new Map<string, EpistemicGrade[]>();
	const placePersonEventCoverage = new Map<string, Set<string>>();
	const placeFallbackGrades = new Map<string, EpistemicGrade[]>();

	const recordPersonAtPlace = (placeId: string | undefined, personId: string) => {
		if (!placeId) return;
		if (!matchingPeople.has(personId)) return;
		let set = placePersonCounts.get(placeId);
		if (!set) {
			set = new Set<string>();
			placePersonCounts.set(placeId, set);
		}
		set.add(personId);
		if (personId === selectedPersonId) {
			selectedPersonPlaces.add(placeId);
		}
	};

	// Record event-level epistemic grades first (preferred over person-level fallback)
	for (const ev of bundle.events) {
		if (!ev.placeId) continue;
		if (yearRange) {
			const evYear = ev.date?.sortYear ?? ev.date?.earliestYear ?? ev.date?.latestYear;
			if (evYear === undefined || evYear < yearRange[0] || evYear > yearRange[1]) continue;
		}
		let matchedAny = false;
		for (const pid of ev.personIds) {
			if (!matchingPeople.has(pid)) continue;
			matchedAny = true;
			recordPersonAtPlace(ev.placeId, pid);
			let cov = placePersonEventCoverage.get(ev.placeId);
			if (!cov) {
				cov = new Set<string>();
				placePersonEventCoverage.set(ev.placeId, cov);
			}
			cov.add(pid);
		}
		if (matchedAny) {
			let list = placeEventGrades.get(ev.placeId);
			if (!list) {
				list = [];
				placeEventGrades.set(ev.placeId, list);
			}
			list.push(ev.epistemic);
		}
	}

	for (const person of bundle.people) {
		if (!matchingPeople.has(person.id)) continue;
		const personGrade = person.epistemic;
		const placeIds: Array<string | undefined> = [];
		if (!yearRange) {
			placeIds.push(person.birthPlaceId, person.deathPlaceId, person.burialPlaceId);
		} else {
			const [minY, maxY] = yearRange;
			const bY = person.birth?.sortYear ?? person.birth?.earliestYear;
			const dY = person.death?.sortYear ?? person.death?.latestYear;
			if (bY !== undefined && bY <= maxY && (dY ?? bY + 80) >= minY) {
				placeIds.push(person.birthPlaceId);
			}
			if (dY !== undefined && dY >= minY && dY <= maxY) {
				placeIds.push(person.deathPlaceId, person.burialPlaceId);
			}
		}
		for (const pid of placeIds) {
			if (!pid) continue;
			recordPersonAtPlace(pid, person.id);
			if (!placePersonEventCoverage.get(pid)?.has(person.id)) {
				let list = placeFallbackGrades.get(pid);
				if (!list) {
					list = [];
					placeFallbackGrades.set(pid, list);
				}
				list.push(personGrade);
			}
		}
	}

	const hasActiveFilters = Boolean(yearRange || branchFilter || sideFilter || epistemicFilter);

	const placeFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
	const selectedPlaceFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
	const selectedHaloFeatures: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] = [];
	let selectedAreaMinZoom = 0;

	for (const place of bundle.places) {
		if (typeof place.lat !== 'number' || typeof place.lng !== 'number') continue;
		const personSet = placePersonCounts.get(place.id);
		const personCount = personSet?.size ?? 0;

		if (hasActiveFilters && personCount === 0 && place.id !== selectedPlaceId) continue;

		const isSelected = place.id === selectedPlaceId;
		const isPersonMatch = selectedPersonPlaces.has(place.id);
		const coarse = isCoarsePrecision(place.precision);
		const effectiveCount = Math.max(1, personCount);
		const emphasis = isSelected ? 'selected' : isPersonMatch ? 'personMatch' : 'default';
		const pointRadius = coarse
			? coarseBaseRadius(effectiveCount, emphasis)
			: placeBaseRadius(effectiveCount, emphasis);
		const coreRadius = coarse ? coarseCoreBaseRadius(pointRadius) : 0;

		const grades = [
			...(placeEventGrades.get(place.id) ?? []),
			...(placeFallbackGrades.get(place.id) ?? [])
		];
		const isWeakEvidence =
			grades.length > 0 && !grades.some((g) => STRONG_EPISTEMIC.has(g));

		const feature: GeoJSON.Feature<GeoJSON.Point> = {
			type: 'Feature',
			properties: {
				placeId: place.id,
				canonicalName: place.canonicalName,
				country: place.country,
				precision: place.precision,
				isCoarse: coarse,
				isWeakEvidence,
				uncertaintyRadiusKm: resolveUncertaintyRadiusKm(place.uncertaintyRadiusKm, place.precision),
				personCount: effectiveCount,
				pointRadius,
				coreRadius,
				isSelected,
				isPersonMatch
			},
			geometry: {
				type: 'Point',
				coordinates: [place.lng, place.lat]
			}
		};

		placeFeatures.push(feature);
		if (isSelected || isPersonMatch) {
			selectedPlaceFeatures.push(feature);
		}

		if (isSelected) {
			const trueRadiusKm = resolveUncertaintyRadiusKm(place.uncertaintyRadiusKm, place.precision);
			const collarRadius =
				Math.max(coarse ? MIN_COARSE_NODE_RADIUS : MIN_PRECISE_NODE_RADIUS, pointRadius) +
				SELECTION_COLLAR_GAP;
			selectedAreaMinZoom = minZoomForGeodesicArea(trueRadiusKm, place.lat, collarRadius);

			selectedHaloFeatures.push({
				type: 'Feature',
				properties: {
					placeId: place.id,
					canonicalName: place.canonicalName,
					precision: place.precision,
					isCoarse: coarse,
					uncertaintyRadiusKm: trueRadiusKm
				},
				geometry: createGeodesicCircleGeometry(place.lng, place.lat, trueRadiusKm)
			});
		}
	}

	const hasAnyFocus = Boolean(selectedPlaceId || selectedPersonId || selectedCorridorId);
	const corridorsRestFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
	const corridorsHighlightFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
	const corridorCoords: [number, number][] = [];

	for (const corridor of bundle.corridors) {
		const matchingInCorridor = corridor.personIds.filter((pid) => matchingPeople.has(pid));
		if (hasActiveFilters && matchingInCorridor.length === 0) continue;

		if (yearRange) {
			const [minY, maxY] = yearRange;
			if (corridor.earliestYear === undefined && corridor.latestYear === undefined) continue;
			if (corridor.latestYear !== undefined && corridor.latestYear < minY) continue;
			if (corridor.earliestYear !== undefined && corridor.earliestYear > maxY) continue;
		}

		const isHighlighted = Boolean(
			(selectedCorridorId && corridor.id === selectedCorridorId) ||
				(selectedPersonId && corridor.personIds.includes(selectedPersonId)) ||
				(selectedPlaceId &&
					(corridor.fromPlaceId === selectedPlaceId || corridor.toPlaceId === selectedPlaceId))
		);

		corridorCoords.push(corridor.fromCoords, corridor.toCoords);
		const segments = interpolateGreatCircle(corridor.fromCoords, corridor.toCoords, 48);
		segments.forEach((coords, segIdx) => {
			const feat: GeoJSON.Feature<GeoJSON.LineString> = {
				type: 'Feature',
				properties: {
					corridorId: corridor.id,
					segmentIndex: segIdx,
					fromLabel: corridor.fromLabel,
					toLabel: corridor.toLabel,
					count: hasActiveFilters ? matchingInCorridor.length : corridor.count,
					earliestYear: corridor.earliestYear ?? null,
					latestYear: corridor.latestYear ?? null,
					isHighlighted,
					isDimmed: hasAnyFocus && !isHighlighted
				},
				geometry: {
					type: 'LineString',
					coordinates: coords
				}
			};
			if (isHighlighted) {
				corridorsHighlightFeatures.push(feat);
			} else {
				corridorsRestFeatures.push(feat);
			}
		});
	}

	return {
		placesFc: { type: 'FeatureCollection', features: placeFeatures },
		selectedPlaceFc: { type: 'FeatureCollection', features: selectedPlaceFeatures },
		selectedHaloFc: { type: 'FeatureCollection', features: selectedHaloFeatures },
		selectedAreaMinZoom,
		corridorsRestFc: { type: 'FeatureCollection', features: corridorsRestFeatures },
		corridorsHighlightFc: { type: 'FeatureCollection', features: corridorsHighlightFeatures },
		corridorCoords
	};
}

export function createAtlasMap(
	container: HTMLElement,
	options: AtlasMapOptions = {}
): AtlasMapHandle {
	const worldGeoJsonUrl = options.worldGeoJsonUrl ?? '/maps/world-land.geojson';
	let currentTheme: AtlasMapTheme = options.theme ?? 'paper';
	let currentProjection: AtlasMapProjection = options.projection ?? 'globe';
	const defaultCenter: [number, number] = options.initialCenter ?? [-32, 39];
	const defaultZoom = options.initialZoom ?? 1.85;

	const protocol = ensurePmtilesProtocol();

	let isReady = false;
	let latestBundle: PublishedBundle | null = null;
	let latestFilters: AtlasMapFilters = {};
	let hoveredPlaceId: string | null = null;
	let lastCounts = { places: 0, corridors: 0, halos: 0 };
	let lastCorridorCoords: [number, number][] = [];
	let activePmtilesArchive: PMTiles | null = null;
	let activePmtilesUrl: string | null = options.pmtilesUrl ?? null;
	let activePmtilesName: string | null = options.pmtilesUrl ? 'hosted-extract.pmtiles' : null;
	let activePmtilesLayers: string[] = [];
	const ownedPmtilesKeys = new Set<string>();
	let pendingSync = false;

	const map = new maplibregl.Map({
		container,
		style: buildOfflineStyle(currentTheme, currentProjection, worldGeoJsonUrl),
		center: defaultCenter,
		zoom: defaultZoom,
		attributionControl: false
	});

	const applyProjectionSafe = (proj: AtlasMapProjection) => {
		try {
			map.setProjection({ type: proj });
		} catch {
			// Style may still be initializing; projection is already set in StyleSpecification
		}
	};

	const applyHoverFilter = (placeId: string | null) => {
		if (!map.getLayer('found-places-hover-collar')) return;
		map.setFilter('found-places-hover-collar', [
			'all',
			['!', ['has', 'point_count']],
			['==', ['get', 'placeId'], placeId ?? '']
		]);
	};

	const applyThemePalette = (theme: AtlasMapTheme) => {
		const p = PALETTES[theme];
		const inkTone: ExpressionSpecification = [
			'case',
			['==', ['get', 'isWeakEvidence'], true],
			p.pointWeakFill,
			p.pointFill
		];
		const setPaint = (layerId: string, prop: string, value: unknown) => {
			if (map.getLayer(layerId)) {
				map.setPaintProperty(layerId, prop, value);
			}
		};

		setPaint('found-ocean', 'background-color', p.ocean);
		setPaint('found-graticules', 'line-color', p.graticule);
		setPaint('found-land-fill', 'fill-color', p.landFill);
		setPaint('found-land-border', 'line-color', p.landBorder);
		setPaint('found-selected-halo-fill', 'fill-color', p.selectedAreaFill);
		setPaint('found-selected-halo-stroke-solid', 'line-color', p.pointHighlight);
		setPaint('found-selected-halo-stroke-dashed', 'line-color', p.pointHighlight);
		setPaint('found-corridors-rest', 'line-gradient', [
			'interpolate',
			['linear'],
			['line-progress'],
			0,
			p.arcRestStart,
			1,
			p.arcRestEnd
		]);
		setPaint('found-corridors-highlight-casing', 'line-color', p.arcCasing);
		setPaint('found-corridors-highlight-line', 'line-gradient', [
			'interpolate',
			['linear'],
			['line-progress'],
			0,
			p.arcStart,
			0.5,
			p.arcMid,
			1,
			p.arcEnd
		]);
		setPaint('found-places-cluster', 'circle-color', p.clusterInner);
		setPaint('found-places-cluster', 'circle-stroke-color', p.pointStroke);
		setPaint('found-places-hover-collar', 'circle-stroke-color', p.hoverCollar);
		setPaint('found-places-coarse-knockout', 'circle-color', p.pointStroke);
		setPaint('found-places-coarse-ring', 'circle-color', p.pointStroke);
		setPaint('found-places-coarse-ring', 'circle-stroke-color', inkTone);
		setPaint('found-places-coarse-core', 'circle-color', inkTone);
		setPaint('found-places-point', 'circle-color', inkTone);
		setPaint('found-places-point', 'circle-stroke-color', p.pointStroke);
		setPaint('found-selected-place-collar', 'circle-color', p.pointStroke);
		setPaint('found-selected-place-collar', 'circle-stroke-color', p.pointHighlight);
		setPaint('found-selected-place-coarse-ring', 'circle-color', p.pointStroke);
		setPaint('found-selected-place-coarse-ring', 'circle-stroke-color', inkTone);
		setPaint('found-selected-place-coarse-core', 'circle-color', inkTone);
		setPaint('found-selected-place-precise', 'circle-color', inkTone);
		setPaint('found-selected-place-precise', 'circle-stroke-color', p.pointStroke);

		for (const layerId of activePmtilesLayers) {
			if (!map.getLayer(layerId)) continue;
			if (layerId === 'found-pmtiles-raster') continue;
			if (layerId.toLowerCase().includes('water')) {
				setPaint(layerId, 'fill-color', p.pmtilesWater);
			} else {
				setPaint(layerId, 'line-color', p.pmtilesLine);
			}
		}
		map.triggerRepaint();
	};

	const syncSources = () => {
		if (!latestBundle) return;
		const placesSrc = map.getSource('found-places') as GeoJSONSource | undefined;
		const selectedPlaceSrc = map.getSource('found-selected-place') as GeoJSONSource | undefined;
		const selectedHaloSrc = map.getSource('found-selected-halo') as GeoJSONSource | undefined;
		const corridorsRestSrc = map.getSource('found-corridors-rest') as GeoJSONSource | undefined;
		const corridorsHiSrc = map.getSource('found-corridors-highlight') as GeoJSONSource | undefined;
		if (!placesSrc || !selectedPlaceSrc || !selectedHaloSrc || !corridorsRestSrc || !corridorsHiSrc) {
			pendingSync = true;
			return;
		}
		pendingSync = false;

		const {
			placesFc,
			selectedPlaceFc,
			selectedHaloFc,
			selectedAreaMinZoom,
			corridorsRestFc,
			corridorsHighlightFc,
			corridorCoords
		} = buildFilteredMapGeoJson(latestBundle, latestFilters);

		lastCounts = {
			places: placesFc.features.length,
			corridors: corridorsRestFc.features.length + corridorsHighlightFc.features.length,
			halos: selectedHaloFc.features.length
		};
		lastCorridorCoords = corridorCoords;

		placesSrc.setData(placesFc);
		selectedPlaceSrc.setData(selectedPlaceFc);
		selectedHaloSrc.setData(selectedHaloFc);
		corridorsRestSrc.setData(corridorsRestFc);
		corridorsHiSrc.setData(corridorsHighlightFc);

		// Gate selected geodesic area layers so sub-collar polygons stay hidden at low zoom
		for (const layerId of [
			'found-selected-halo-fill',
			'found-selected-halo-stroke-solid',
			'found-selected-halo-stroke-dashed'
		]) {
			if (map.getLayer(layerId)) {
				map.setLayerZoomRange(layerId, selectedAreaMinZoom, 24);
			}
		}
		applyHoverFilter(hoveredPlaceId);
	};

	const releasePmtiles = () => {
		for (const key of ownedPmtilesKeys) protocol.tiles.delete(key);
		ownedPmtilesKeys.clear();
	};

	const detachPmtilesLayers = () => {
		for (const layerId of activePmtilesLayers) {
			if (map.getLayer(layerId)) map.removeLayer(layerId);
		}
		activePmtilesLayers = [];
		if (map.getSource('found-pmtiles')) map.removeSource('found-pmtiles');
	};

	const attachPmtilesLayers = async (pmtilesKeyUrl: string, archive?: PMTiles) => {
		const palette = PALETTES[currentTheme];
		let vectorLayerIds: string[] = [];
		let isRaster = false;

		if (archive) {
			try {
				const header = await archive.getHeader();
				isRaster = header.tileType !== 1;
				if (!isRaster) {
					const meta = (await archive.getMetadata()) as {
						vector_layers?: Array<{ id: string }>;
					} | null;
					if (Array.isArray(meta?.vector_layers)) {
						vectorLayerIds = meta.vector_layers.map((v) => v.id);
					}
				}
			} catch {
				// Proceed with default vector layer detection
			}
		}

		if (pmtilesKeyUrl !== activePmtilesUrl) return;
		detachPmtilesLayers();
		// Always anchor custom basemaps below archive data layers
		const beforeLayerId = map.getLayer('found-selected-halo-fill')
			? 'found-selected-halo-fill'
			: map.getLayer('found-corridors-rest')
				? 'found-corridors-rest'
				: undefined;

		if (isRaster) {
			map.addSource('found-pmtiles', {
				type: 'raster',
				url: `pmtiles://${pmtilesKeyUrl}`,
				tileSize: 256
			});
			map.addLayer(
				{
					id: 'found-pmtiles-raster',
					type: 'raster',
					source: 'found-pmtiles',
					paint: { 'raster-opacity': 0.88 }
				},
				beforeLayerId
			);
			activePmtilesLayers.push('found-pmtiles-raster');
		} else {
			map.addSource('found-pmtiles', {
				type: 'vector',
				url: `pmtiles://${pmtilesKeyUrl}`
			});
			const targets =
				vectorLayerIds.length > 0
					? vectorLayerIds.slice(0, 8)
					: ['water', 'boundaries', 'roads', 'places'];

			for (const sourceLayer of targets) {
				const layerId = `found-pmtiles-${sourceLayer}`;
				const isWater = sourceLayer.toLowerCase().includes('water');
				map.addLayer(
					isWater
						? {
								id: layerId,
								type: 'fill',
								source: 'found-pmtiles',
								'source-layer': sourceLayer,
								paint: { 'fill-color': palette.pmtilesWater }
							}
						: {
								id: layerId,
								type: 'line',
								source: 'found-pmtiles',
								'source-layer': sourceLayer,
								paint: { 'line-color': palette.pmtilesLine, 'line-width': 0.9 }
							},
					beforeLayerId
				);
				activePmtilesLayers.push(layerId);
			}
		}
	};

	const bindInteractions = () => {
		const setHover = (placeId: string | null) => {
			if (hoveredPlaceId === placeId) return;
			hoveredPlaceId = placeId;
			applyHoverFilter(placeId);
			options.onPlaceHover?.(placeId);
		};

		// Cluster click zooms into cluster
		map.on('click', 'found-places-cluster', async (e) => {
			// If a selected unclustered node sits on top of the cluster, let its click win
			const topSelected = map.queryRenderedFeatures(e.point, {
				layers: map.getLayer('found-selected-place-hit') ? ['found-selected-place-hit'] : []
			});
			if (topSelected.length > 0) return;

			const feature = e.features?.[0];
			if (!feature || feature.geometry.type !== 'Point') return;
			const clusterId = feature.properties?.cluster_id;
			const src = map.getSource('found-places') as GeoJSONSource | undefined;
			if (!src || typeof clusterId !== 'number') return;
			try {
				const zoom = await src.getClusterExpansionZoom(clusterId);
				map.easeTo({
					center: feature.geometry.coordinates as [number, number],
					zoom: Math.min(zoom + 0.5, 11)
				});
			} catch {
				// Ignore transient cluster errors
			}
		});

		for (const hitLayer of ['found-selected-place-hit', 'found-places-point-hit'] as const) {
			map.on('click', hitLayer, (e) => {
				const placeId = e.features?.[0]?.properties?.placeId;
				if (typeof placeId === 'string') {
					options.onPlaceSelect?.(placeId);
				}
			});

			map.on('mouseenter', hitLayer, (e) => {
				map.getCanvas().style.cursor = 'pointer';
				const placeId = e.features?.[0]?.properties?.placeId;
				if (typeof placeId === 'string') setHover(placeId);
			});

			map.on('mousemove', hitLayer, (e) => {
				const placeId = e.features?.[0]?.properties?.placeId;
				if (typeof placeId === 'string') setHover(placeId);
			});

			map.on('mouseleave', hitLayer, () => {
				map.getCanvas().style.cursor = '';
				setHover(null);
			});
		}

		for (const corridorLayer of ['found-corridors-highlight-line', 'found-corridors-rest'] as const) {
			map.on('click', corridorLayer, (e) => {
				const placeHitLayers = ['found-selected-place-hit', 'found-places-point-hit'].filter((id) =>
					Boolean(map.getLayer(id))
				);
				if (placeHitLayers.length > 0 && map.queryRenderedFeatures(e.point, { layers: placeHitLayers }).length > 0) {
					return;
				}
				const corridorId = e.features?.[0]?.properties?.corridorId;
				if (typeof corridorId === 'string') {
					options.onCorridorSelect?.(corridorId);
				}
			});

			map.on('mouseenter', corridorLayer, () => {
				map.getCanvas().style.cursor = 'pointer';
			});

			map.on('mouseleave', corridorLayer, () => {
				map.getCanvas().style.cursor = '';
			});
		}

		map.on('mouseenter', 'found-places-cluster', () => {
			map.getCanvas().style.cursor = 'pointer';
		});

		map.on('mouseleave', 'found-places-cluster', () => {
			map.getCanvas().style.cursor = '';
		});
	};

	bindInteractions();

	map.on('style.load', () => {
		applyProjectionSafe(currentProjection);
		syncSources();
		if (activePmtilesUrl) {
			void attachPmtilesLayers(activePmtilesUrl, activePmtilesArchive ?? undefined);
		}
	});

	map.on('load', () => {
		isReady = true;
		applyProjectionSafe(currentProjection);
		syncSources();
		options.onReady?.();
	});

	const reconcile = () => {
		if (pendingSync) syncSources();
	};
	map.on('styledata', reconcile);
	map.on('idle', reconcile);

	return {
		map,

		setData(bundle: PublishedBundle, filters: AtlasMapFilters = {}) {
			latestBundle = bundle;
			latestFilters = filters;
			syncSources();
		},

		flyToPlace(place: Place, flyOptions = {}) {
			if (typeof place.lat !== 'number' || typeof place.lng !== 'number') return;
			const targetZoom =
				flyOptions.zoom ??
				(place.precision === 'exact'
					? 9.5
					: place.precision === 'city'
						? 7.5
						: place.precision === 'county'
							? 6.2
							: place.precision === 'region'
								? 5.0
								: 3.5);
			map.flyTo({
				center: [place.lng, place.lat],
				zoom: targetZoom,
				duration: flyOptions.duration ?? 900,
				essential: true
			});
		},

		fitToCorridors(padding = 64) {
			if (lastCorridorCoords.length === 0) return;
			const bounds = new maplibregl.LngLatBounds();
			for (const coord of lastCorridorCoords) {
				bounds.extend(coord);
			}
			map.fitBounds(bounds, { padding, maxZoom: 6.5, duration: 850 });
		},

		resetView() {
			map.flyTo({
				center: defaultCenter,
				zoom: defaultZoom,
				pitch: 0,
				bearing: 0,
				duration: 750
			});
		},

		setTheme(theme: AtlasMapTheme) {
			if (theme === currentTheme) return;
			currentTheme = theme;
			// Update paint properties in place instead of replacing the Globe style,
			// keeping sources, zoom ranges, and PMTiles layers flicker-free.
			if (map.getLayer('found-ocean')) {
				applyThemePalette(currentTheme);
			} else {
				map.setStyle(buildOfflineStyle(currentTheme, currentProjection, worldGeoJsonUrl), {
					diff: false
				});
				pendingSync = true;
			}
		},

		setProjection(projection: AtlasMapProjection) {
			if (projection === currentProjection) return;
			currentProjection = projection;
			applyProjectionSafe(currentProjection);
		},

		async loadLocalPmtiles(file: File) {
			const archive = new PMTiles(new FileSource(file));
			const header = await archive.getHeader();
			const bounds: [number, number, number, number] = [
				header.minLon,
				header.minLat,
				header.maxLon,
				header.maxLat
			];

			const key = archive.source.getKey();
			detachPmtilesLayers();
			releasePmtiles();
			protocol.add(archive);
			ownedPmtilesKeys.add(key);
			activePmtilesArchive = archive;
			activePmtilesUrl = key;
			activePmtilesName = file.name;

			try {
				if (!map.isStyleLoaded()) {
					await new Promise<void>((resolve) => void map.once('idle', () => resolve()));
				}
				await attachPmtilesLayers(key, archive);
			} catch (err) {
				detachPmtilesLayers();
				releasePmtiles();
				activePmtilesArchive = null;
				activePmtilesUrl = null;
				activePmtilesName = null;
				throw err;
			}

			if (
				Number.isFinite(bounds[0]) &&
				Number.isFinite(bounds[1]) &&
				Number.isFinite(bounds[2]) &&
				Number.isFinite(bounds[3])
			) {
				map.fitBounds(
					[
						[bounds[0], bounds[1]],
						[bounds[2], bounds[3]]
					],
					{ padding: 48, maxZoom: 11, duration: 900 }
				);
			}

			return { name: file.name, bounds };
		},

		getRenderedDebugState(): AtlasMapDebugState {
			const center = map.getCenter();
			return {
				ready: isReady,
				theme: currentTheme,
				projection: currentProjection,
				center: [Number(center.lng.toFixed(4)), Number(center.lat.toFixed(4))],
				zoom: Number(map.getZoom().toFixed(2)),
				visiblePlaceCount: lastCounts.places,
				visibleCorridorCount: lastCounts.corridors,
				visibleHaloCount: lastCounts.halos,
				pmtilesLoaded: Boolean(activePmtilesUrl),
				pmtilesName: activePmtilesName
			};
		},

		destroy() {
			releasePmtiles();
			map.remove();
		}
	};
}
