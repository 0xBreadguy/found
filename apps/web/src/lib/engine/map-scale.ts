import type { ExpressionSpecification } from 'maplibre-gl';
import type { PlacePrecision } from '@found/core/schema';

/**
 * Monotonic zoom -> scale-factor stops shared by all globe/atlas bubble layers.
 *
 * Every bubble layer (clusters, cluster halos, individual places, and precision
 * halos) multiplies its base radius by the same piecewise-linear zoom factor so
 * bubbles scale down smoothly as you zoom in while preserving the exact ratio
 * `r(A, z) / r(B, z) === base(A) / base(B)` at every zoom level.
 */
export const BUBBLE_ZOOM_STOPS: ReadonlyArray<readonly [zoom: number, scale: number]> = [
	[1.5, 1.0],
	[3.5, 0.78],
	[5.5, 0.58],
	[8.0, 0.44],
	[11.0, 0.35]
];

const CLUSTER_PEOPLE_STOPS: ReadonlyArray<readonly [totalPeople: number, baseRadius: number]> = [
	[2, 5.3],
	[6, 6.4],
	[16, 8.0],
	[40, 10.4],
	[100, 14.3],
	[240, 18.0]
];

export const CLUSTER_HALO_MULTIPLIER = 1.55;

const PRECISION_DEFAULT_KM: Record<PlacePrecision, number> = {
	exact: 0.25,
	city: 8,
	county: 35,
	region: 140,
	country: 450
};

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
 * Base radius (px at overview zoom <= 1.5) for an individual place bubble.
 * Uses a square-root progression so perceived bubble area tracks person count
 * while keeping single-person places legible.
 */
export function placeBaseRadius(
	personCount: number,
	emphasis: 'default' | 'personMatch' | 'selected' = 'default'
): number {
	const clamped = Math.max(1, Math.min(personCount, 120));
	const base = 3.2 + 1.05 * Math.sqrt(clamped);
	const factor = emphasis === 'selected' ? 1.18 : emphasis === 'personMatch' ? 1.1 : 1.0;
	return Number((base * factor).toFixed(3));
}

/** Base radius (px at overview zoom <= 1.5) for a clustered bubble by total people. */
export function clusterBaseRadius(totalPeople: number): number {
	const first = CLUSTER_PEOPLE_STOPS[0]!;
	if (totalPeople <= first[0]) return first[1];
	for (let i = 1; i < CLUSTER_PEOPLE_STOPS.length; i++) {
		const prev = CLUSTER_PEOPLE_STOPS[i - 1]!;
		const curr = CLUSTER_PEOPLE_STOPS[i]!;
		if (totalPeople <= curr[0]) {
			const t = (totalPeople - prev[0]) / (curr[0] - prev[0]);
			return prev[1] + (curr[1] - prev[1]) * t;
		}
	}
	return CLUSTER_PEOPLE_STOPS[CLUSTER_PEOPLE_STOPS.length - 1]![1];
}

/**
 * Base radius (px at overview zoom <= 1.5) for a place's precision halo.
 * Strictly monotonic with uncertainty radius so country > region > county > city > exact
 * at every zoom level without exploding across the screen when zoomed in.
 */
export function haloBaseRadius(uncertaintyRadiusKm: number, precision: PlacePrecision): number {
	const km =
		Number.isFinite(uncertaintyRadiusKm) && uncertaintyRadiusKm > 0
			? Math.min(uncertaintyRadiusKm, 1000)
			: PRECISION_DEFAULT_KM[precision];
	const base = 5.0 + 7.2 * Math.log10(1 + km / 2);
	return Number(base.toFixed(3));
}

/** Evaluate a scaled radius at a given zoom level. */
export function scaledRadiusAtZoom(baseRadius: number, zoom: number): number {
	return baseRadius * bubbleZoomScale(zoom);
}

/**
 * MapLibre camera+data expression: multiplies a numeric feature property by the
 * shared zoom scale curve so ratios between features stay invariant across zoom.
 * When `minRadius` is provided, each zoom stop clamps the output at `minRadius`
 * (used for invisible hit targets while keeping `['zoom']` at the top level).
 */
export function buildZoomScaledPropertyRadius(
	propertyName: string,
	minRadius?: number
): ExpressionSpecification {
	const expr: unknown[] = ['interpolate', ['linear'], ['zoom']];
	for (const [zoom, scale] of BUBBLE_ZOOM_STOPS) {
		const scaled: unknown[] = ['*', ['get', propertyName], scale];
		expr.push(zoom, minRadius !== undefined ? ['max', minRadius, scaled] : scaled);
	}
	return expr as ExpressionSpecification;
}

/**
 * MapLibre camera+data expression for clustered place bubbles (and their outer
 * halo when `multiplier > 1`). Every zoom stop scales the exact same piecewise
 * curve by `scale`, keeping clusters strictly proportionate to each other.
 */
export function buildZoomScaledClusterRadius(multiplier = 1): ExpressionSpecification {
	const countExpr = ['coalesce', ['get', 'totalPeople'], ['get', 'point_count'], 2];
	const expr: unknown[] = ['interpolate', ['linear'], ['zoom']];
	for (const [zoom, scale] of BUBBLE_ZOOM_STOPS) {
		const stopExpr: unknown[] = ['interpolate', ['linear'], countExpr];
		for (const [people, baseRadius] of CLUSTER_PEOPLE_STOPS) {
			stopExpr.push(people, Number((baseRadius * multiplier * scale).toFixed(3)));
		}
		expr.push(zoom, stopExpr);
	}
	return expr as ExpressionSpecification;
}

/**
 * MapLibre zoom expression for circle stroke widths so strokes stay balanced
 * as bubbles scale down.
 */
export function buildZoomScaledStrokeWidth(
	baseWidth: number,
	minWidth = 0.75
): ExpressionSpecification {
	const expr: unknown[] = ['interpolate', ['linear'], ['zoom']];
	for (const [zoom, scale] of BUBBLE_ZOOM_STOPS) {
		const w = Math.max(minWidth, baseWidth * (0.45 + 0.55 * scale));
		expr.push(zoom, Number(w.toFixed(2)));
	}
	return expr as ExpressionSpecification;
}
