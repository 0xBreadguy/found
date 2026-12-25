import maplibregl, {
	type GeoJSONSource,
	type Map as MapLibreMap,
	type StyleSpecification,
	type LayerSpecification
} from 'maplibre-gl';
import { FileSource, PMTiles, Protocol } from 'pmtiles';
import type {
	EpistemicGrade,
	MigrationCorridor,
	Place,
	PublishedBundle
} from '@found/core/schema';
import {
	CLUSTER_HALO_MULTIPLIER,
	buildZoomScaledClusterRadius,
	buildZoomScaledPropertyRadius,
	buildZoomScaledStrokeWidth,
	haloBaseRadius,
	placeBaseRadius
} from './map-scale';

export type AtlasMapTheme = 'paper' | 'obsidian';
export type AtlasMapProjection = 'globe' | 'mercator';

export interface AtlasMapFilters {
	yearRange?: [number, number] | null;
	branch?: string | null;
	epistemic?: EpistemicGrade | null;
	selectedPersonId?: string | null;
	selectedPlaceId?: string | null;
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
	haloFill: string;
	haloStroke: string;
	haloExactStroke: string;
	arcCasing: string;
	arcStart: string;
	arcMid: string;
	arcEnd: string;
	clusterOuter: string;
	clusterInner: string;
	pointFill: string;
	pointStroke: string;
	pointHighlight: string;
	pmtilesLine: string;
	pmtilesWater: string;
}

const PALETTES: Record<AtlasMapTheme, MapPalette> = {
	// Paper: a cool drafting sheet, archival-ink points, one cyanotype blue. Arcs
	// run from faint ink at the origin to full blue at the destination. The blue
	// is the app's `--accent` (#1D549F); MapLibre paint cannot read CSS variables.
	paper: {
		ocean: '#f5f6f8',
		landFill: '#e6e8ec',
		landBorder: '#a3a8b1',
		graticule: 'rgba(29, 33, 41, 0.08)',
		haloFill: 'rgba(29, 84, 159, 0.024)',
		haloStroke: 'rgba(29, 33, 41, 0.22)',
		haloExactStroke: 'rgba(29, 33, 41, 0.42)',
		arcCasing: 'rgba(245, 246, 248, 0.82)',
		arcStart: 'rgba(29, 33, 41, 0.2)',
		arcMid: 'rgba(40, 100, 180, 0.74)',
		arcEnd: '#1d549f',
		clusterOuter: 'rgba(29, 33, 41, 0.12)',
		clusterInner: '#1d2129',
		pointFill: '#1d2129',
		pointStroke: '#f5f6f8',
		pointHighlight: '#1d549f',
		pmtilesLine: 'rgba(29, 33, 41, 0.24)',
		pmtilesWater: 'rgba(176, 194, 218, 0.42)'
	},
	// Obsidian: blue-black sheet, the same blue lifted for contrast (#6BA3F5).
	obsidian: {
		ocean: '#111318',
		landFill: '#1c1f26',
		landBorder: '#424855',
		graticule: 'rgba(230, 234, 242, 0.07)',
		haloFill: 'rgba(107, 163, 245, 0.032)',
		haloStroke: 'rgba(230, 234, 242, 0.22)',
		haloExactStroke: 'rgba(230, 234, 242, 0.42)',
		arcCasing: 'rgba(17, 19, 24, 0.84)',
		arcStart: 'rgba(230, 234, 242, 0.2)',
		arcMid: 'rgba(84, 136, 214, 0.76)',
		arcEnd: '#6ba3f5',
		clusterOuter: 'rgba(230, 234, 242, 0.15)',
		clusterInner: '#e6eaf2',
		pointFill: '#e6eaf2',
		pointStroke: '#111318',
		pointHighlight: '#6ba3f5',
		pmtilesLine: 'rgba(230, 234, 242, 0.22)',
		pmtilesWater: 'rgba(38, 48, 66, 0.55)'
	}
};

// --- Procedural Graticules (100% offline, zero external tiles) ---

function createGraticulesGeoJson(): GeoJSON.FeatureCollection<GeoJSON.LineString> {
	const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];

	// Meridians every 20 deg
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

	// Parallels every 20 deg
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

// --- Spherical Geodesic Helpers ---

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EARTH_RADIUS_KM = 6371;

function createGeodesicCircleRing(
	lng: number,
	lat: number,
	radiusKm: number,
	steps = 40
): [number, number][] {
	const clampedRadius = Math.max(2, Math.min(radiusKm, 2500));
	const angularDist = clampedRadius / EARTH_RADIUS_KM;
	const lat1 = lat * DEG_TO_RAD;
	const lng1 = lng * DEG_TO_RAD;
	const ring: [number, number][] = [];

	for (let i = 0; i <= steps; i++) {
		const bearing = (i / steps) * Math.PI * 2;
		const sinLat2 =
			Math.sin(lat1) * Math.cos(angularDist) +
			Math.cos(lat1) * Math.sin(angularDist) * Math.cos(bearing);
		const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
		const y = Math.sin(bearing) * Math.sin(angularDist) * Math.cos(lat1);
		const x = Math.cos(angularDist) - Math.sin(lat1) * Math.sin(lat2);
		let lng2 = (lng1 + Math.atan2(y, x)) * RAD_TO_DEG;
		if (lng2 > 180) lng2 -= 360;
		if (lng2 < -180) lng2 += 360;
		ring.push([Number(lng2.toFixed(4)), Number((lat2 * RAD_TO_DEG).toFixed(4))]);
	}

	return ring;
}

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

function buildOfflineStyle(
	theme: AtlasMapTheme,
	projection: AtlasMapProjection,
	worldGeoJsonUrl: string
): StyleSpecification {
	const p = PALETTES[theme];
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
		// Precision halos: zoom-scaled proportional circles so inspecting an area
		// scales bubbles down smoothly instead of flooding the viewport.
		{
			id: 'found-halos-fill',
			type: 'circle',
			source: 'found-halos',
			paint: {
				'circle-color': p.haloFill,
				'circle-radius': buildZoomScaledPropertyRadius('haloRadius'),
				'circle-stroke-color': [
					'case',
					['==', ['get', 'isSelected'], true],
					p.pointHighlight,
					['match', ['get', 'precision'], ['exact', 'city'], p.haloExactStroke, p.haloStroke]
				],
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.0, 0.65),
				'circle-stroke-opacity': [
					'interpolate',
					['linear'],
					['zoom'],
					1.5,
					['case', ['==', ['get', 'isSelected'], true], 0.9, 0.34],
					5.0,
					['case', ['==', ['get', 'isSelected'], true], 0.92, 0.56],
					8.0,
					['case', ['==', ['get', 'isSelected'], true], 0.95, 0.68]
				]
			}
		},
		// Selected place only: calibrated geodesic precision ring (±km footprint)
		{
			id: 'found-selected-halo-stroke',
			type: 'line',
			source: 'found-selected-halo',
			paint: {
				'line-color': p.pointHighlight,
				'line-width': 1.45,
				'line-opacity': 0.75,
				'line-dasharray': [3, 2.5]
			}
		},
		// Great-circle migration arcs (casing + directional gradient)
		{
			id: 'found-corridors-casing',
			type: 'line',
			source: 'found-corridors',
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
					3.2,
					5,
					5.5,
					15,
					8.0
				],
				'line-opacity': ['case', ['==', ['get', 'isHighlighted'], true], 0.9, 0.55]
			}
		},
		{
			id: 'found-corridors-line',
			type: 'line',
			source: 'found-corridors',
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
					1.6,
					5,
					3.2,
					15,
					5.0
				],
				'line-opacity': ['case', ['==', ['get', 'isHighlighted'], true], 0.95, 0.78],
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
		// Clustered place markers (scale down with zoom while preserving proportions)
		{
			id: 'found-places-cluster-halo',
			type: 'circle',
			source: 'found-places',
			filter: ['has', 'point_count'],
			paint: {
				'circle-color': p.clusterOuter,
				'circle-radius': buildZoomScaledClusterRadius(CLUSTER_HALO_MULTIPLIER)
			}
		},
		{
			id: 'found-places-cluster',
			type: 'circle',
			source: 'found-places',
			filter: ['has', 'point_count'],
			paint: {
				'circle-color': p.clusterInner,
				'circle-radius': buildZoomScaledClusterRadius(1),
				'circle-stroke-color': p.pointStroke,
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.6, 0.9)
			}
		},
		// Individual place points (scale down with zoom, proportional to personCount)
		{
			id: 'found-places-point',
			type: 'circle',
			source: 'found-places',
			filter: ['!', ['has', 'point_count']],
			paint: {
				'circle-color': [
					'case',
					['==', ['get', 'isSelected'], true],
					p.pointHighlight,
					['==', ['get', 'isPersonMatch'], true],
					p.pointHighlight,
					p.pointFill
				],
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius'),
				'circle-stroke-color': p.pointStroke,
				'circle-stroke-width': buildZoomScaledStrokeWidth(1.6, 0.85)
			}
		},
		// Invisible hit target so scaled-down city dots remain easy to hover and click
		{
			id: 'found-places-point-hit',
			type: 'circle',
			source: 'found-places',
			filter: ['!', ['has', 'point_count']],
			paint: {
				'circle-color': 'rgba(0, 0, 0, 0)',
				'circle-radius': buildZoomScaledPropertyRadius('pointRadius', 9)
			}
		}
	];

	return {
		version: 8,
		projection: { type: projection },
		sources: {
			'found-world': {
				type: 'geojson',
				data: worldGeoJsonUrl
			},
			'found-graticules': {
				type: 'geojson',
				data: createGraticulesGeoJson()
			},
			'found-halos': {
				type: 'geojson',
				data: EMPTY_FC
			},
			'found-selected-halo': {
				type: 'geojson',
				data: EMPTY_FC
			},
			'found-corridors': {
				type: 'geojson',
				data: EMPTY_FC,
				lineMetrics: true
			},
			'found-places': {
				type: 'geojson',
				data: EMPTY_FC,
				cluster: true,
				clusterMaxZoom: 5,
				clusterRadius: 26,
				clusterProperties: {
					totalPeople: ['+', ['get', 'personCount']]
				}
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
	halosFc: GeoJSON.FeatureCollection<GeoJSON.Point>;
	selectedHaloFc: GeoJSON.FeatureCollection<GeoJSON.Polygon>;
	corridorsFc: GeoJSON.FeatureCollection<GeoJSON.LineString>;
	corridorCoords: [number, number][];
} {
	const yearRange = filters.yearRange ?? null;
	const branchFilter = filters.branch?.trim().toLowerCase() || null;
	const epistemicFilter = filters.epistemic ?? null;
	const selectedPersonId = filters.selectedPersonId ?? null;
	const selectedPlaceId = filters.selectedPlaceId ?? null;

	// Filter matching people first
	const matchingPeopleIds = new Set<string>();
	for (const person of bundle.people) {
		if (branchFilter && (person.branch ?? '').toLowerCase() !== branchFilter) continue;
		if (epistemicFilter && person.epistemic !== epistemicFilter) continue;

		if (yearRange) {
			const [minY, maxY] = yearRange;
			const bY = person.birth?.sortYear ?? person.birth?.earliestYear;
			const dY = person.death?.sortYear ?? person.death?.latestYear;
			if (bY !== undefined && dY !== undefined) {
				if (dY < minY || bY > maxY) continue;
			} else if (bY !== undefined) {
				if (bY < minY - 90 || bY > maxY) continue;
			} else if (dY !== undefined) {
				if (dY < minY || dY > maxY + 90) continue;
			}
		}

		matchingPeopleIds.add(person.id);
	}

	// Count people per place + track selected person's places
	const placePersonCounts = new Map<string, Set<string>>();
	const selectedPersonPlaces = new Set<string>();

	const recordPlace = (placeId: string | undefined, personId: string) => {
		if (!placeId) return;
		if (!matchingPeopleIds.has(personId)) return;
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

	for (const person of bundle.people) {
		recordPlace(person.birthPlaceId, person.id);
		recordPlace(person.deathPlaceId, person.id);
		recordPlace(person.burialPlaceId, person.id);
	}

	for (const ev of bundle.events) {
		if (!ev.placeId) continue;
		if (yearRange && ev.date?.sortYear !== undefined) {
			if (ev.date.sortYear < yearRange[0] || ev.date.sortYear > yearRange[1]) continue;
		}
		for (const pid of ev.personIds) {
			recordPlace(ev.placeId, pid);
		}
	}

	const hasActiveFilters = Boolean(yearRange || branchFilter || epistemicFilter);

	const placeFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
	const haloFeatures: GeoJSON.Feature<GeoJSON.Point>[] = [];
	const selectedHaloFeatures: GeoJSON.Feature<GeoJSON.Polygon>[] = [];

	for (const place of bundle.places) {
		if (typeof place.lat !== 'number' || typeof place.lng !== 'number') continue;
		const personSet = placePersonCounts.get(place.id);
		const personCount = personSet?.size ?? 0;

		if (hasActiveFilters && personCount === 0 && place.id !== selectedPlaceId) continue;

		const isSelected = place.id === selectedPlaceId;
		const isPersonMatch = selectedPersonPlaces.has(place.id);
		const effectiveCount = Math.max(1, personCount);
		const emphasis = isSelected ? 'selected' : isPersonMatch ? 'personMatch' : 'default';
		const pointRadius = placeBaseRadius(effectiveCount, emphasis);
		const haloRadius = haloBaseRadius(place.uncertaintyRadiusKm, place.precision);

		placeFeatures.push({
			type: 'Feature',
			properties: {
				placeId: place.id,
				canonicalName: place.canonicalName,
				country: place.country,
				precision: place.precision,
				uncertaintyRadiusKm: place.uncertaintyRadiusKm,
				personCount: effectiveCount,
				pointRadius,
				isSelected,
				isPersonMatch
			},
			geometry: {
				type: 'Point',
				coordinates: [place.lng, place.lat]
			}
		});

		haloFeatures.push({
			type: 'Feature',
			properties: {
				placeId: place.id,
				canonicalName: place.canonicalName,
				precision: place.precision,
				uncertaintyRadiusKm: place.uncertaintyRadiusKm,
				haloRadius,
				isSelected
			},
			geometry: {
				type: 'Point',
				coordinates: [place.lng, place.lat]
			}
		});

		if (isSelected) {
			const visualRadiusKm =
				place.precision === 'exact'
					? Math.max(4, place.uncertaintyRadiusKm)
					: place.precision === 'city'
						? Math.max(12, place.uncertaintyRadiusKm)
						: Math.max(25, place.uncertaintyRadiusKm);

			selectedHaloFeatures.push({
				type: 'Feature',
				properties: {
					placeId: place.id,
					canonicalName: place.canonicalName,
					precision: place.precision,
					uncertaintyRadiusKm: place.uncertaintyRadiusKm
				},
				geometry: {
					type: 'Polygon',
					coordinates: [createGeodesicCircleRing(place.lng, place.lat, visualRadiusKm)]
				}
			});
		}
	}

	const corridorFeatures: GeoJSON.Feature<GeoJSON.LineString>[] = [];
	const corridorCoords: [number, number][] = [];

	for (const corridor of bundle.corridors) {
		const matchingInCorridor = corridor.personIds.filter((pid) => matchingPeopleIds.has(pid));
		if (hasActiveFilters && matchingInCorridor.length === 0) continue;

		if (yearRange) {
			const [minY, maxY] = yearRange;
			if (corridor.latestYear !== undefined && corridor.latestYear < minY) continue;
			if (corridor.earliestYear !== undefined && corridor.earliestYear > maxY) continue;
		}

		const isHighlighted = Boolean(
			(selectedPersonId && corridor.personIds.includes(selectedPersonId)) ||
				(selectedPlaceId &&
					(corridor.fromPlaceId === selectedPlaceId || corridor.toPlaceId === selectedPlaceId))
		);

		corridorCoords.push(corridor.fromCoords, corridor.toCoords);
		const segments = interpolateGreatCircle(corridor.fromCoords, corridor.toCoords, 48);
		segments.forEach((coords, segIdx) => {
			corridorFeatures.push({
				type: 'Feature',
				properties: {
					corridorId: corridor.id,
					segmentIndex: segIdx,
					fromLabel: corridor.fromLabel,
					toLabel: corridor.toLabel,
					count: hasActiveFilters ? matchingInCorridor.length : corridor.count,
					earliestYear: corridor.earliestYear ?? null,
					latestYear: corridor.latestYear ?? null,
					isHighlighted
				},
				geometry: {
					type: 'LineString',
					coordinates: coords
				}
			});
		});
	}

	return {
		placesFc: { type: 'FeatureCollection', features: placeFeatures },
		halosFc: { type: 'FeatureCollection', features: haloFeatures },
		selectedHaloFc: { type: 'FeatureCollection', features: selectedHaloFeatures },
		corridorsFc: { type: 'FeatureCollection', features: corridorFeatures },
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
	let lastCounts = { places: 0, corridors: 0, halos: 0 };
	let lastCorridorCoords: [number, number][] = [];
	let activePmtilesArchive: PMTiles | null = null;
	let activePmtilesUrl: string | null = options.pmtilesUrl ?? null;
	let activePmtilesName: string | null = options.pmtilesUrl ? 'hosted-extract.pmtiles' : null;
	let activePmtilesLayers: string[] = [];
	/** Keys this map registered on the shared protocol, so it can take them back. */
	const ownedPmtilesKeys = new Set<string>();
	/** Data arrived before the style's sources existed, or the style was just replaced. */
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

	const syncSources = () => {
		if (!latestBundle) return;
		const placesSrc = map.getSource('found-places') as GeoJSONSource | undefined;
		const halosSrc = map.getSource('found-halos') as GeoJSONSource | undefined;
		const selectedHaloSrc = map.getSource('found-selected-halo') as GeoJSONSource | undefined;
		const corridorsSrc = map.getSource('found-corridors') as GeoJSONSource | undefined;
		// `isStyleLoaded()` is also false while tiles or a previous `setData` are
		// still settling, so it cannot gate updates: during a filter drag or
		// playback that dropped frames and left the map a step behind. A source
		// that exists accepts data; only a missing one has to wait.
		if (!placesSrc || !halosSrc || !selectedHaloSrc || !corridorsSrc) {
			pendingSync = true;
			return;
		}
		pendingSync = false;

		const { placesFc, halosFc, selectedHaloFc, corridorsFc, corridorCoords } =
			buildFilteredMapGeoJson(latestBundle, latestFilters);

		lastCounts = {
			places: placesFc.features.length,
			corridors: corridorsFc.features.length,
			halos: halosFc.features.length
		};
		lastCorridorCoords = corridorCoords;

		placesSrc.setData(placesFc);
		halosSrc.setData(halosFc);
		selectedHaloSrc.setData(selectedHaloFc);
		corridorsSrc.setData(corridorsFc);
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
				// TileType: 1 = MVT, 2 = PNG, 3 = JPEG, 4 = WEBP, 5 = AVIF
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

		// The awaits above can interleave with a theme change or a newer file.
		if (pmtilesKeyUrl !== activePmtilesUrl) return;
		detachPmtilesLayers();
		const beforeLayerId = map.getLayer('found-halos-fill') ? 'found-halos-fill' : undefined;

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
		// Cluster click zooms into cluster
		map.on('click', 'found-places-cluster', async (e) => {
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

		map.on('click', 'found-places-point-hit', (e) => {
			const placeId = e.features?.[0]?.properties?.placeId;
			if (typeof placeId === 'string') {
				options.onPlaceSelect?.(placeId);
			}
		});

		map.on('click', 'found-corridors-line', (e) => {
			const corridorId = e.features?.[0]?.properties?.corridorId;
			if (typeof corridorId === 'string') {
				options.onCorridorSelect?.(corridorId);
			}
		});

		map.on('mouseenter', 'found-places-point-hit', (e) => {
			map.getCanvas().style.cursor = 'pointer';
			const placeId = e.features?.[0]?.properties?.placeId;
			if (typeof placeId === 'string') options.onPlaceHover?.(placeId);
		});

		map.on('mousemove', 'found-places-point-hit', (e) => {
			const placeId = e.features?.[0]?.properties?.placeId;
			if (typeof placeId === 'string') options.onPlaceHover?.(placeId);
		});

		map.on('mouseleave', 'found-places-point-hit', () => {
			map.getCanvas().style.cursor = '';
			options.onPlaceHover?.(null);
		});

		map.on('mouseenter', 'found-places-cluster', () => {
			map.getCanvas().style.cursor = 'pointer';
		});

		map.on('mouseleave', 'found-places-cluster', () => {
			map.getCanvas().style.cursor = '';
		});

		map.on('mouseenter', 'found-corridors-line', () => {
			map.getCanvas().style.cursor = 'pointer';
		});

		map.on('mouseleave', 'found-corridors-line', () => {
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

	// Reconcile data that could not be applied when it arrived.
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
			map.setStyle(buildOfflineStyle(currentTheme, currentProjection, worldGeoJsonUrl));
			// The new style declares its sources empty; refill them once it settles.
			pendingSync = true;
		},

		setProjection(projection: AtlasMapProjection) {
			if (projection === currentProjection) return;
			currentProjection = projection;
			applyProjectionSafe(currentProjection);
		},

		async loadLocalPmtiles(file: File) {
			const archive = new PMTiles(new FileSource(file));
			// Reading the header proves this is a PMTiles archive. Anything else
			// throws here, before it is registered or replaces a working basemap.
			const header = await archive.getHeader();
			const bounds: [number, number, number, number] = [
				header.minLon,
				header.minLat,
				header.maxLon,
				header.maxLat
			];

			// The protocol resolves `pmtiles://<key>` by the archive's own key.
			const key = archive.source.getKey();
			detachPmtilesLayers();
			releasePmtiles();
			protocol.add(archive);
			ownedPmtilesKeys.add(key);
			activePmtilesArchive = archive;
			activePmtilesUrl = key;
			activePmtilesName = file.name;

			try {
				// Layers can only be added to a settled style; mid-load, wait for it.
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
