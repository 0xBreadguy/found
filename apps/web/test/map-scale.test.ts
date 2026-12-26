import { describe, expect, test } from "bun:test";
import {
	BUBBLE_ZOOM_STOPS,
	MIN_CLUSTER_RADIUS,
	MIN_COARSE_CORE_RADIUS,
	MIN_COARSE_NODE_RADIUS,
	MIN_PRECISE_NODE_RADIUS,
	SELECTION_COLLAR_GAP,
	bubbleZoomScale,
	buildZoomScaledClusterRadius,
	buildZoomScaledPropertyRadius,
	buildZoomScaledStrokeWidth,
	clusterBaseRadius,
	coarseBaseRadius,
	coarseCoreBaseRadius,
	createGeodesicCircleGeometry,
	geodesicRadiusToScreenPx,
	isCoarsePrecision,
	minZoomForGeodesicArea,
	placeBaseRadius,
	resolveUncertaintyRadiusKm,
	scaledRadiusAtZoom
} from "../src/lib/engine/map-scale";

describe("atlas node-quality scaling and geodesic areas", () => {
	test("scales down monotonically as zoom increases and clamps cleanly at bounds", () => {
		const zooms = [0.5, 1.5, 2.2, 3.5, 4.5, 5.5, 6.75, 8.0, 9.5, 11.0, 14.0];
		const scales = zooms.map((z) => bubbleZoomScale(z));

		expect(scales[0]).toBe(scales[1]);
		expect(scales[scales.length - 1]).toBe(scales[scales.length - 2]);

		for (let i = 2; i < scales.length - 1; i++) {
			expect(scales[i]!).toBeLessThan(scales[i - 1]!);
		}
		expect(bubbleZoomScale(11.0)).toBeGreaterThan(0.5);
		expect(bubbleZoomScale(11.0)).toBeLessThan(0.75);
	});

	test("classifies coarse vs pinpointed precisions and preserves legible node floors", () => {
		expect(isCoarsePrecision("exact")).toBe(false);
		expect(isCoarsePrecision("city")).toBe(false);
		expect(isCoarsePrecision("county")).toBe(true);
		expect(isCoarsePrecision("region")).toBe(true);
		expect(isCoarsePrecision("country")).toBe(true);

		const counts = [1, 4, 16, 48, 100];
		const preciseRadii = counts.map((n) => placeBaseRadius(n));
		const coarseRadii = counts.map((n) => coarseBaseRadius(n));

		for (let i = 1; i < counts.length; i++) {
			expect(preciseRadii[i]!).toBeGreaterThan(preciseRadii[i - 1]!);
			expect(coarseRadii[i]!).toBeGreaterThan(coarseRadii[i - 1]!);
		}

		// Coarse ring-core outer radius stays wider than precise disc for a 1-person node
		// so the ring + core remain distinct at every zoom level.
		expect(coarseRadii[0]!).toBeGreaterThan(preciseRadii[0]!);
		expect(coarseCoreBaseRadius(coarseRadii[0]!)).toBeGreaterThanOrEqual(MIN_COARSE_CORE_RADIUS);
		expect(coarseCoreBaseRadius(coarseRadii[0]!)).toBeLessThan(coarseRadii[0]! * 0.5);

		// Floor clamps keep single-person nodes legible at detail zoom
		expect(scaledRadiusAtZoom(preciseRadii[0]!, 11, MIN_PRECISE_NODE_RADIUS)).toBeGreaterThanOrEqual(
			MIN_PRECISE_NODE_RADIUS
		);
		expect(scaledRadiusAtZoom(coarseRadii[0]!, 11, MIN_COARSE_NODE_RADIUS)).toBeGreaterThanOrEqual(
			MIN_COARSE_NODE_RADIUS
		);
	});

	test("cluster expression keeps top-level zoom interpolation and legible numeral floor", () => {
		const core = buildZoomScaledClusterRadius(0) as unknown[];

		expect(core.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);

		const smallBase = clusterBaseRadius(2);
		const bigBase = clusterBaseRadius(64);
		expect(bigBase).toBeGreaterThan(smallBase);

		for (let i = 0; i < BUBBLE_ZOOM_STOPS.length; i++) {
			const [expectedZoom, scale] = BUBBLE_ZOOM_STOPS[i]!;
			const stopZoom = core[3 + i * 2];
			const stopExpr = core[4 + i * 2] as unknown[];

			expect(stopZoom).toBe(expectedZoom);
			expect(stopExpr[0]).toBe("interpolate");

			const rSmall = stopExpr[4] as number;
			const rBig = stopExpr[14] as number;

			expect(rSmall).toBeCloseTo(Math.max(MIN_CLUSTER_RADIUS, smallBase * scale), 2);
			expect(rBig).toBeCloseTo(Math.max(MIN_CLUSTER_RADIUS, bigBase * scale), 2);
			expect(rSmall).toBeGreaterThanOrEqual(MIN_CLUSTER_RADIUS);
		}
	});

	test("property radius, collar offset, and hit-target expressions keep zoom at top level", () => {
		const visual = buildZoomScaledPropertyRadius("pointRadius", MIN_PRECISE_NODE_RADIUS) as unknown[];
		const collar = buildZoomScaledPropertyRadius(
			"pointRadius",
			MIN_COARSE_NODE_RADIUS,
			SELECTION_COLLAR_GAP
		) as unknown[];
		const hit = buildZoomScaledPropertyRadius("pointRadius", 11) as unknown[];
		const stroke = buildZoomScaledStrokeWidth(1.5, 1.0) as unknown[];

		expect(visual.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);
		expect(collar.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);
		expect(hit.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);
		expect(stroke.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);

		expect((hit[4] as unknown[])[0]).toBe("max");
		expect((hit[4] as unknown[])[1]).toBe(11);
		expect((collar[4] as unknown[])[0]).toBe("+");
		expect((collar[4] as unknown[])[2]).toBe(SELECTION_COLLAR_GAP);

		const firstStroke = stroke[4] as number;
		const lastStroke = stroke[stroke.length - 1] as number;
		expect(lastStroke).toBeLessThan(firstStroke);
		expect(lastStroke).toBeGreaterThanOrEqual(1.0);
	});

	test("uses stored uncertainty radius without inflation and suppresses sub-collar areas", () => {
		// Stored radii are respected verbatim (no 4km/12km inflation)
		expect(resolveUncertaintyRadiusKm(0.25, "exact")).toBe(0.25);
		expect(resolveUncertaintyRadiusKm(8, "city")).toBe(8);
		expect(resolveUncertaintyRadiusKm(140, "region")).toBe(140);
		expect(resolveUncertaintyRadiusKm(0, "county")).toBe(35);

		// True geodesic pixel radius grows exponentially with zoom
		const rOverview = geodesicRadiusToScreenPx(140, 50.8, 1.85);
		const rRegional = geodesicRadiusToScreenPx(140, 50.8, 5.0);
		const rDetail = geodesicRadiusToScreenPx(140, 50.8, 7.0);
		expect(rRegional).toBeGreaterThan(rOverview * 5);
		expect(rDetail).toBeGreaterThan(rRegional * 3.5);

		// A city (±8 km) needs higher zoom than a region (±140 km) before clearing the collar
		const collarR = 9;
		const cityMinZ = minZoomForGeodesicArea(8, 52.37, collarR);
		const regionMinZ = minZoomForGeodesicArea(140, 50.8, collarR);
		expect(cityMinZ).toBeGreaterThan(regionMinZ + 3);
		expect(geodesicRadiusToScreenPx(8, 52.37, cityMinZ)).toBeGreaterThanOrEqual(collarR + 2);
	});

	test("splits wide geodesic circles cleanly across the ±180° antimeridian", () => {
		const europe = createGeodesicCircleGeometry(-2.4, 50.8, 140);
		expect(europe.type).toBe("Polygon");

		const pacific = createGeodesicCircleGeometry(179.5, -17.8, 450);
		expect(pacific.type).toBe("MultiPolygon");
		if (pacific.type === "MultiPolygon") {
			expect(pacific.coordinates.length).toBe(2);
			for (const poly of pacific.coordinates) {
				const ring = poly[0]!;
				expect(ring.length).toBeGreaterThanOrEqual(4);
				for (let i = 0; i < ring.length; i++) {
					const [lng] = ring[i]!;
					expect(lng!).toBeGreaterThanOrEqual(-180);
					expect(lng!).toBeLessThanOrEqual(180);
					if (i > 0) {
						expect(Math.abs(lng! - ring[i - 1]![0]!)).toBeLessThan(180);
					}
				}
			}
		}
	});
});
