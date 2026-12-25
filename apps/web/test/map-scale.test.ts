import { describe, expect, test } from "bun:test";
import {
	BUBBLE_ZOOM_STOPS,
	CLUSTER_HALO_MULTIPLIER,
	bubbleZoomScale,
	buildZoomScaledClusterRadius,
	buildZoomScaledPropertyRadius,
	buildZoomScaledStrokeWidth,
	clusterBaseRadius,
	haloBaseRadius,
	placeBaseRadius,
	scaledRadiusAtZoom
} from "../src/lib/engine/map-scale";

describe("globe bubble zoom scaling", () => {
	test("scales down monotonically as zoom increases and clamps cleanly at bounds", () => {
		const zooms = [0.5, 1.5, 2.2, 3.5, 4.5, 5.5, 6.75, 8.0, 9.5, 11.0, 14.0];
		const scales = zooms.map((z) => bubbleZoomScale(z));

		expect(scales[0]).toBe(scales[1]);
		expect(scales[scales.length - 1]).toBe(scales[scales.length - 2]);

		for (let i = 2; i < scales.length - 1; i++) {
			expect(scales[i]!).toBeLessThan(scales[i - 1]!);
		}
		expect(bubbleZoomScale(11.0)).toBeLessThan(0.5);
		expect(bubbleZoomScale(11.0)).toBeGreaterThan(0.2);
	});

	test("preserves exact proportionality between place bubbles at every zoom level", () => {
		const counts = [1, 4, 16, 48, 100];
		const baseRadii = counts.map((n) => placeBaseRadius(n));

		// Monotonic by person count
		for (let i = 1; i < baseRadii.length; i++) {
			expect(baseRadii[i]!).toBeGreaterThan(baseRadii[i - 1]!);
		}

		// Ratios stay identical across all zooms
		const baseRatio = baseRadii[3]! / baseRadii[0]!;
		for (const zoom of [1.5, 2.75, 4.2, 5.5, 7.1, 8.0, 10.2, 13.0]) {
			const rLarge = scaledRadiusAtZoom(baseRadii[3]!, zoom);
			const rSmall = scaledRadiusAtZoom(baseRadii[0]!, zoom);
			expect(rLarge / rSmall).toBeCloseTo(baseRatio, 9);
		}
	});

	test("preserves exact proportionality across precision halos without exploding on zoom", () => {
		const tiers = [
			["exact", 0.25],
			["city", 8],
			["county", 35],
			["region", 140],
			["country", 450]
		] as const;

		const baseHalos = tiers.map(([precision, km]) => haloBaseRadius(km, precision));
		for (let i = 1; i < baseHalos.length; i++) {
			expect(baseHalos[i]!).toBeGreaterThan(baseHalos[i - 1]!);
		}

		const countryToCityRatio = baseHalos[4]! / baseHalos[1]!;
		for (const zoom of [1.5, 3.5, 5.5, 7.5, 11.0]) {
			const rCountry = scaledRadiusAtZoom(baseHalos[4]!, zoom);
			const rCity = scaledRadiusAtZoom(baseHalos[1]!, zoom);
			expect(rCountry / rCity).toBeCloseTo(countryToCityRatio, 9);
		}
		// Zoomed-in halos must shrink below overview size rather than expanding
		expect(scaledRadiusAtZoom(baseHalos[4]!, 7.5)).toBeLessThan(
			scaledRadiusAtZoom(baseHalos[4]!, 1.85)
		);
	});

	test("cluster expression keeps top-level zoom interpolation and constant ratios", () => {
		const core = buildZoomScaledClusterRadius(1) as unknown[];
		const halo = buildZoomScaledClusterRadius(CLUSTER_HALO_MULTIPLIER) as unknown[];

		expect(core.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);
		expect(halo.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);

		// Extract stop pairs and verify each zoom stop is strictly scaled by BUBBLE_ZOOM_STOPS
		const smallBase = clusterBaseRadius(2);
		const bigBase = clusterBaseRadius(100);
		expect(bigBase).toBeGreaterThan(smallBase);

		for (let i = 0; i < BUBBLE_ZOOM_STOPS.length; i++) {
			const [expectedZoom, scale] = BUBBLE_ZOOM_STOPS[i]!;
			const stopZoom = core[3 + i * 2];
			const stopExpr = core[4 + i * 2] as unknown[];
			const haloExpr = halo[4 + i * 2] as unknown[];

			expect(stopZoom).toBe(expectedZoom);
			expect(stopExpr[0]).toBe("interpolate");

			// Compare first (totalPeople=2) and fifth (totalPeople=100) radius outputs
			const rSmall = stopExpr[4] as number;
			const rBig = stopExpr[12] as number;
			const hBig = haloExpr[12] as number;

			expect(rSmall).toBeCloseTo(smallBase * scale, 2);
			expect(rBig).toBeCloseTo(bigBase * scale, 2);
			expect(rBig / rSmall).toBeCloseTo(bigBase / smallBase, 2);
			expect(hBig / rBig).toBeCloseTo(CLUSTER_HALO_MULTIPLIER, 2);
		}
	});

	test("property radius and hit-target expressions keep zoom at top level", () => {
		const visual = buildZoomScaledPropertyRadius("pointRadius") as unknown[];
		const hit = buildZoomScaledPropertyRadius("pointRadius", 9) as unknown[];
		const stroke = buildZoomScaledStrokeWidth(1.6, 0.85) as unknown[];

		expect(visual.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);
		expect(hit.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);
		expect(stroke.slice(0, 3)).toEqual(["interpolate", ["linear"], ["zoom"]]);

		// Each hit-target stop wraps the scaled property in ['max', 9, ...]
		expect((hit[4] as unknown[])[0]).toBe("max");
		expect((hit[4] as unknown[])[1]).toBe(9);
		// Stroke width narrows monotonically with zoom and respects minWidth
		const firstStroke = stroke[4] as number;
		const lastStroke = stroke[stroke.length - 1] as number;
		expect(lastStroke).toBeLessThan(firstStroke);
		expect(lastStroke).toBeGreaterThanOrEqual(0.85);
	});
});
