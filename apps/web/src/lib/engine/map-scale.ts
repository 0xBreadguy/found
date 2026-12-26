import type { ExpressionSpecification } from 'maplibre-gl';
import type { PlacePrecision } from '@found/core/schema';

/**
 * Monotonic zoom -> scale-factor stops shared by globe/atlas node layers.
 *
 * Nodes scale down gently as you zoom in, clamped to legible floors so
 * pinpointed discs (●), coarse ring-core markers (⊙), and cluster numerals
 * remain crisp and distinguishable at every zoom level.
 */
export const BUBBLE_ZOOM_STOPS: ReadonlyArray<readonly [zoom: number, scale: number]> = [
	[1.5, 1.0],
	[3.5, 0.84],
	[5.5, 0.72],
	[8.0, 0.64],
	[11.0, 0.58]
];

export const MIN_PRECISE_NODE_RADIUS = 4.2;
export const MIN_COARSE_NODE_RADIUS = 5.4;
export const MIN_CLUSTER_RADIUS = 9.0;
export const COARSE_CORE_RATIO = 0.34;
export const MIN_COARSE_CORE_RADIUS = 1.65;
export const SELECTION_COLLAR_GAP = 3.2;

const CLUSTER_PLACE_STOPS: ReadonlyArray<readonly [placeCount: number, baseRadius: number]> = [
	[2, 9.2],
	[4, 10.6],
	[8, 12.2],
	[16, 14.2],
	[32, 16.5],
	[64, 19.0]
];

export const PRECISION_DEFAULT_KM: Record<PlacePrecision, number> = {
	exact: 0.25,
	city: 8,
	county: 35,
	region: 140,
	country: 450
};

/** Whether a place represents an approximate area centroid rather than a pinpointed locality. */
export function isCoarsePrecision(precision: PlacePrecision): boolean {
	return precision === 'county' || precision === 'region' || precision === 'country';
}

/** Resolve the stored uncertainty radius in km, falling back to the tier calibration if absent. */
export function resolveUncertaintyRadiusKm(
	uncertaintyRadiusKm: number,
	precision: PlacePrecision
): number {
	return Number.isFinite(uncertaintyRadiusKm) && uncertaintyRadiusKm > 0
		? uncertaintyRadiusKm
		: PRECISION_DEFAULT_KM[precision];
}

/** Evaluate the piecewise-linear bubble zoom scale factor at any zoom level. */
export function bubbleZoomScale(zoom: number): number {
	const first = BUBBLE_ZOOM_STOPS[0]!;
	if (zoom <= first[0]) return first[1];
	for (let i = 1; i < BUBBLE_ZOOM_STOPS.length; i++) {
		const prev = BUBBLE_ZOOM_STOPS[i - 1]!;
		const curr = BUBBLE_ZOOM_STOPS[i]!;
		if (zoom <= curr[0]) {
			const t = (zoom - prev[0]) / (curr[0] - prev[0]);
			return prev[1] + (curr[1] - prev[1]) * t;
		}
	}
	return BUBBLE_ZOOM_STOPS[BUBBLE_ZOOM_STOPS.length - 1]![1];
}

/**
 * Base radius (px at overview zoom <= 1.5) for a pinpointed locality (exact / city).
 * Uses a square-root progression so perceived area tracks person count while
 * single-person towns stay legible.
 */
export function placeBaseRadius(
	personCount: number,
	emphasis: 'default' | 'personMatch' | 'selected' = 'default'
): number {
	const clamped = Math.max(1, Math.min(personCount, 120));
	const base = 3.8 + 0.95 * Math.sqrt(clamped);
	const factor = emphasis === 'selected' ? 1.12 : emphasis === 'personMatch' ? 1.08 : 1.0;
	return Number((base * factor).toFixed(3));
}

/**
 * Base radius (px at overview zoom <= 1.5) for an approximate area centroid
 * (county / region / country) rendered as a ring-core (⊙) marker.
 */
export function coarseBaseRadius(
	personCount: number,
	emphasis: 'default' | 'personMatch' | 'selected' = 'default'
): number {
	const clamped = Math.max(1, Math.min(personCount, 120));
	const base = 5.4 + 0.75 * Math.sqrt(clamped);
	const factor = emphasis === 'selected' ? 1.08 : emphasis === 'personMatch' ? 1.05 : 1.0;
	return Number((base * factor).toFixed(3));
}

/** Base inner-dot radius for a coarse ring-core (⊙) marker. */
export function coarseCoreBaseRadius(outerBaseRadius: number): number {
	return Number(Math.max(MIN_COARSE_CORE_RADIUS, outerBaseRadius * COARSE_CORE_RATIO).toFixed(3));
}

/** Base radius (px at overview zoom <= 1.5) for a clustered badge by grouped place count. */
export function clusterBaseRadius(placeCount: number): number {
	const first = CLUSTER_PLACE_STOPS[0]!;
	if (placeCount <= first[0]) return first[1];
	for (let i = 1; i < CLUSTER_PLACE_STOPS.length; i++) {
		const prev = CLUSTER_PLACE_STOPS[i - 1]!;
		const curr = CLUSTER_PLACE_STOPS[i]!;
		if (placeCount <= curr[0]) {
			const t = (placeCount - prev[0]) / (curr[0] - prev[0]);
			return prev[1] + (curr[1] - prev[1]) * t;
		}
	}
	return CLUSTER_PLACE_STOPS[CLUSTER_PLACE_STOPS.length - 1]![1];
}

/** Evaluate a scaled radius at a given zoom level, with an optional legible floor. */
export function scaledRadiusAtZoom(baseRadius: number, zoom: number, minRadius = 0): number {
	return Math.max(minRadius, baseRadius * bubbleZoomScale(zoom));
}

/**
 * Approximate screen pixel radius of a geodesic circle of `radiusKm` at `latDeg`
 * and Web Mercator zoom `zoom` (MapLibre uses 512px world tiles at zoom 0).
 */
export function geodesicRadiusToScreenPx(radiusKm: number, latDeg: number, zoom: number): number {
	if (!Number.isFinite(radiusKm) || radiusKm <= 0) return 0;
	const clampedLat = Math.max(-85, Math.min(85, latDeg));
	const cosLat = Math.cos((clampedLat * Math.PI) / 180);
	const kmPerPixelAtZ0 = (40075.016686 * cosLat) / 512;
	return (radiusKm / kmPerPixelAtZ0) * Math.pow(2, zoom);
}

/**
 * Minimum MapLibre zoom at which a selected place's true geodesic footprint
 * extends cleanly beyond its selection collar (`collarRadiusPx + marginPx`).
 * Below this zoom, the collar carries selection without drawing a sub-pixel blob.
 */
export function minZoomForGeodesicArea(
	radiusKm: number,
	latDeg: number,
	collarRadiusPx: number,
	marginPx = 2.5
): number {
	if (!Number.isFinite(radiusKm) || radiusKm <= 0) return 24;
	const targetPx = collarRadiusPx + marginPx;
	const clampedLat = Math.max(-85, Math.min(85, latDeg));
	const cosLat = Math.cos((clampedLat * Math.PI) / 180);
	const kmPerPixelAtZ0 = (40075.016686 * cosLat) / 512;
	const z = Math.log2((targetPx * kmPerPixelAtZ0) / radiusKm);
	return Number(Math.max(0, Math.min(22, z)).toFixed(2));
}

/**
 * MapLibre camera+data expression: multiplies a numeric feature property by the
 * shared zoom scale curve, clamping each stop at `minRadius` when supplied and
 * adding an optional pixel `offset` (for selection/hover collars and knockouts).
 */
export function buildZoomScaledPropertyRadius(
	propertyName: string,
	minRadius?: number | ExpressionSpecification,
	offset = 0
): ExpressionSpecification {
	const expr: unknown[] = ['interpolate', ['linear'], ['zoom']];
	for (const [zoom, scale] of BUBBLE_ZOOM_STOPS) {
		const scaled: unknown[] = ['*', ['get', propertyName], scale];
		const clamped: unknown = minRadius !== undefined ? ['max', minRadius, scaled] : scaled;
		const finalStop: unknown = offset !== 0 ? ['+', clamped, offset] : clamped;
		expr.push(zoom, finalStop);
	}
	return expr as ExpressionSpecification;
}

/**
 * MapLibre camera+data expression for clustered place badges (flat ink discs
 * sized by grouped place count, clamped to keep numerals legible).
 */
export function buildZoomScaledClusterRadius(offset = 0): ExpressionSpecification {
	const countExpr = ['coalesce', ['get', 'point_count'], 2];
	const expr: unknown[] = ['interpolate', ['linear'], ['zoom']];
	for (const [zoom, scale] of BUBBLE_ZOOM_STOPS) {
		const stopExpr: unknown[] = ['interpolate', ['linear'], countExpr];
		for (const [places, baseRadius] of CLUSTER_PLACE_STOPS) {
			const r = Math.max(MIN_CLUSTER_RADIUS, baseRadius * scale) + offset;
			stopExpr.push(places, Number(r.toFixed(3)));
		}
		expr.push(zoom, stopExpr);
	}
	return expr as ExpressionSpecification;
}

/**
 * MapLibre zoom expression for circle stroke widths so strokes stay balanced
 * as markers scale gently with zoom.
 */
export function buildZoomScaledStrokeWidth(
	baseWidth: number,
	minWidth = 0.85
): ExpressionSpecification {
	const expr: unknown[] = ['interpolate', ['linear'], ['zoom']];
	for (const [zoom, scale] of BUBBLE_ZOOM_STOPS) {
		const w = Math.max(minWidth, baseWidth * (0.45 + 0.55 * scale));
		expr.push(zoom, Number(w.toFixed(2)));
	}
	return expr as ExpressionSpecification;
}

// --- Spherical Geodesic Ring (antimeridian-safe) ---

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const EARTH_RADIUS_KM = 6371;

/**
 * Build a geodesic circle polygon at `[lng, lat]` with radius `radiusKm`,
 * splitting cleanly across the ±180° antimeridian so wide Pacific footprints
 * never smear horizontally across the projection.
 */
export function createGeodesicCircleGeometry(
	lng: number,
	lat: number,
	radiusKm: number,
	steps = 56
): GeoJSON.Polygon | GeoJSON.MultiPolygon {
	const clampedRadius = Math.max(0.1, Math.min(radiusKm, 2500));
	const angularDist = clampedRadius / EARTH_RADIUS_KM;
	const lat1 = lat * DEG_TO_RAD;
	const lng1 = lng * DEG_TO_RAD;

	// Generate unwrapped longitudes relative to center lng so we can detect ±180° crossings cleanly
	const unwrapped: Array<[number, number]> = [];
	let minLng = Infinity;
	let maxLng = -Infinity;

	for (let i = 0; i <= steps; i++) {
		const bearing = (i / steps) * Math.PI * 2;
		const sinLat2 =
			Math.sin(lat1) * Math.cos(angularDist) +
			Math.cos(lat1) * Math.sin(angularDist) * Math.cos(bearing);
		const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));
		const y = Math.sin(bearing) * Math.sin(angularDist) * Math.cos(lat1);
		const x = Math.cos(angularDist) - Math.sin(lat1) * Math.sin(lat2);
		const dLng = Math.atan2(y, x) * RAD_TO_DEG;
		const uLng = lng + dLng;
		const latDeg = lat2 * RAD_TO_DEG;
		if (uLng < minLng) minLng = uLng;
		if (uLng > maxLng) maxLng = uLng;
		unwrapped.push([uLng, latDeg]);
	}

	// Fast path: ring stays strictly inside [-180, 180]
	if (minLng >= -180 && maxLng <= 180) {
		const ring = unwrapped.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]);
		return { type: 'Polygon', coordinates: [ring] };
	}

	// Antimeridian crossing: clip the unwrapped polygon against [-180, 180] and its shifted neighbor
	const clipX = (poly: Array<[number, number]>, minX: number, maxX: number): Array<[number, number]> => {
		const clipHalf = (
			pts: Array<[number, number]>,
			inside: (p: [number, number]) => boolean,
			intersect: (a: [number, number], b: [number, number]) => [number, number]
		) => {
			if (pts.length === 0) return [];
			const out: Array<[number, number]> = [];
			for (let i = 0; i < pts.length; i++) {
				const curr = pts[i]!;
				const prev = pts[(i + pts.length - 1) % pts.length]!;
				const cIn = inside(curr);
				const pIn = inside(prev);
				if (cIn) {
					if (!pIn) out.push(intersect(prev, curr));
					out.push(curr);
				} else if (pIn) {
					out.push(intersect(prev, curr));
				}
			}
			return out;
		};
		const atX = (bound: number) => (a: [number, number], b: [number, number]): [number, number] => {
			const dx = b[0] - a[0];
			const t = Math.abs(dx) < 1e-9 ? 0 : (bound - a[0]) / dx;
			return [bound, a[1] + (b[1] - a[1]) * t];
		};
		// Remove duplicated closing vertex before Sutherland-Hodgman clipping
		const open = poly.slice(0, -1);
		const step1 = clipHalf(open, (p) => p[0] >= minX, atX(minX));
		const step2 = clipHalf(step1, (p) => p[0] <= maxX, atX(maxX));
		if (step2.length < 3) return [];
		const closed = [...step2, step2[0]!];
		return closed.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]);
	};

	const polygons: number[][][][] = [];
	for (const shift of [-360, 0, 360]) {
		const shifted = unwrapped.map(([x, y]): [number, number] => [x + shift, y]);
		const clipped = clipX(shifted, -180, 180);
		if (clipped.length >= 4) {
			polygons.push([clipped]);
		}
	}

	if (polygons.length === 1) {
		return { type: 'Polygon', coordinates: polygons[0]! };
	}
	return { type: 'MultiPolygon', coordinates: polygons };
}
