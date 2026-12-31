import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, test } from 'bun:test';
import {
	interpolateGreatCircle,
	splitAntimeridianGeometry,
	splitAntimeridianLineString,
	splitAntimeridianPolygon,
	type Position2D
} from '../src/lib/engine/antimeridian';

function ringSignedArea(ring: GeoJSON.Position[]): number {
	let sum = 0;
	for (let i = 0; i < ring.length - 1; i++) {
		sum += ring[i]![0]! * ring[i + 1]![1]! - ring[i + 1]![0]! * ring[i]![1]!;
	}
	return sum / 2;
}

function maxRingLngJump(ring: GeoJSON.Position[]): number {
	let maxJump = 0;
	for (let i = 1; i < ring.length; i++) {
		maxJump = Math.max(maxJump, Math.abs(ring[i]![0]! - ring[i - 1]![0]!));
	}
	return maxJump;
}

describe('antimeridian geometry splitting', () => {
	test('splits a simple polygon crossing ±180° into eastern and western polygons strictly inside [-180, 180]', () => {
		const rawRing: Position2D[] = [
			[178, 66],
			[-178, 66],
			[-178, 68],
			[178, 68],
			[178, 66]
		];

		const parts = splitAntimeridianPolygon([rawRing]);
		expect(parts.length).toBe(2);

		let totalAbsArea = 0;
		for (const poly of parts) {
			const outer = poly[0]!;
			expect(outer.length).toBeGreaterThanOrEqual(4);
			expect(outer[0]).toEqual(outer[outer.length - 1]);
			expect(maxRingLngJump(outer)).toBeLessThanOrEqual(180);
			for (const [lng, lat] of outer) {
				expect(lng).toBeGreaterThanOrEqual(-180);
				expect(lng).toBeLessThanOrEqual(180);
				expect(lat).toBeGreaterThanOrEqual(66);
				expect(lat).toBeLessThanOrEqual(68);
			}
			totalAbsArea += Math.abs(ringSignedArea(outer));
		}

		// Original unwrapped rectangle is 4° wide × 2° tall = area 8
		expect(totalAbsArea).toBeCloseTo(8, 4);
	});

	test('splits a non-convex C-shaped polygon crossing ±180° twice into separate rings with no bridge', () => {
		// Trunk in Eastern Hemisphere (175..179), two lobes poking into Western Hemisphere (-178)
		const cShape: Position2D[] = [
			[175, 10],
			[-178, 10],
			[-178, 12],
			[178, 12],
			[178, 18],
			[-178, 18],
			[-178, 20],
			[175, 20],
			[175, 10]
		];

		const parts = splitAntimeridianPolygon([cShape]);
		// 1 trunk polygon on the east (175..180) + 2 independent lobe polygons on the west (-180..-178)
		expect(parts.length).toBe(3);

		const westPolys = parts.filter((poly) => poly[0]!.every(([lng]) => lng <= 0));
		const eastPolys = parts.filter((poly) => poly[0]!.every(([lng]) => lng >= 0));
		expect(westPolys.length).toBe(2);
		expect(eastPolys.length).toBe(1);

		for (const poly of parts) {
			expect(maxRingLngJump(poly[0]!)).toBeLessThanOrEqual(180);
			expect(Math.abs(ringSignedArea(poly[0]!))).toBeGreaterThan(1);
		}
	});

	test('preserves holes assigned to the correct side of the ±180° cut', () => {
		const outer: Position2D[] = [
			[176, 50],
			[-178, 50],
			[-178, 56],
			[176, 56],
			[176, 50]
		];
		const eastHole: Position2D[] = [
			[177, 52],
			[179, 52],
			[179, 54],
			[177, 54],
			[177, 52]
		];

		const parts = splitAntimeridianPolygon([outer, eastHole]);
		expect(parts.length).toBe(2);

		const east = parts.find((p) => p[0]!.every(([lng]) => lng >= 0))!;
		const west = parts.find((p) => p[0]!.every(([lng]) => lng <= 0))!;
		expect(east.length).toBe(2);
		expect(west.length).toBe(1);
	});

	test('preserves polar cap rings (Antarctica-style -180..+180 ring) without corrupting them', () => {
		const polarRing: Position2D[] = [
			[-180, -85],
			[-90, -72],
			[0, -70],
			[90, -68],
			[180, -85],
			[-180, -85]
		];

		const parts = splitAntimeridianPolygon([polarRing]);
		expect(parts.length).toBe(1);
		expect(parts[0]![0]).toEqual(polarRing);
	});

	test('splits LineStrings and great-circle corridors cleanly at exact ±180° seam endpoints', () => {
		const simple = splitAntimeridianLineString([
			[178, 40],
			[-178, 44]
		]);
		expect(simple.length).toBe(2);
		expect(simple[0]).toEqual([
			[178, 40],
			[180, 42]
		]);
		expect(simple[1]).toEqual([
			[-180, 42],
			[-178, 44]
		]);

		// Trans-Pacific corridor: Tokyo -> San Francisco crosses +180 -> -180
		const eastbound = interpolateGreatCircle([139.6917, 35.6895], [-122.4194, 37.7749], 48);
		expect(eastbound.length).toBe(2);
		expect(eastbound[0]![eastbound[0]!.length - 1]![0]).toBe(180);
		expect(eastbound[1]![0]![0]).toBe(-180);
		expect(eastbound[0]![eastbound[0]!.length - 1]![1]).toBeCloseTo(eastbound[1]![0]![1], 3);

		// Westbound: San Francisco -> Tokyo crosses -180 -> +180
		const westbound = interpolateGreatCircle([-122.4194, 37.7749], [139.6917, 35.6895], 48);
		expect(westbound.length).toBe(2);
		expect(westbound[0]![westbound[0]!.length - 1]![0]).toBe(-180);
		expect(westbound[1]![0]![0]).toBe(180);
		expect(westbound[0]![westbound[0]!.length - 1]![1]).toBeCloseTo(westbound[1]![0]![1], 3);

		for (const seg of [...eastbound, ...westbound]) {
			expect(maxRingLngJump(seg)).toBeLessThanOrEqual(180);
		}
	});

	test('world-land.geojson has zero antimeridian wraparound bands for Russia, Fiji, and all non-polar landmasses', () => {
		const geoPath = path.resolve(import.meta.dir, '../static/maps/world-land.geojson');
		const geo = JSON.parse(fs.readFileSync(geoPath, 'utf8')) as GeoJSON.FeatureCollection<
			GeoJSON.Geometry,
			{ name?: string }
		>;

		expect(geo.features.length).toBeGreaterThan(150);

		const russia = geo.features.find((f) => f.properties?.name === 'Russia');
		const fiji = geo.features.find((f) => f.properties?.name === 'Fiji');
		const antarctica = geo.features.find((f) => f.properties?.name === 'Antarctica');
		expect(russia?.geometry.type).toBe('MultiPolygon');
		expect(fiji?.geometry.type).toBe('MultiPolygon');
		expect(antarctica?.geometry.type).toBe('MultiPolygon');

		// Both Russia and Fiji should span both hemispheres via separate split polygons
		if (russia?.geometry.type === 'MultiPolygon') {
			const hasEast = russia.geometry.coordinates.some((p) => p[0]!.every(([lng]) => lng! >= 0));
			const hasWest = russia.geometry.coordinates.some((p) => p[0]!.every(([lng]) => lng! <= 0));
			expect(hasEast).toBe(true);
			expect(hasWest).toBe(true);
		}
		if (fiji?.geometry.type === 'MultiPolygon') {
			const hasEast = fiji.geometry.coordinates.some((p) => p[0]!.every(([lng]) => lng! >= 0));
			const hasWest = fiji.geometry.coordinates.some((p) => p[0]!.every(([lng]) => lng! <= 0));
			expect(hasEast).toBe(true);
			expect(hasWest).toBe(true);
		}

		// Every non-Antarctica feature must have strictly zero |Δlng| > 180° edges and valid closed rings
		for (const feat of geo.features) {
			if (feat.properties?.name === 'Antarctica') continue;
			const geom = feat.geometry;
			const polys =
				geom.type === 'Polygon'
					? [geom.coordinates]
					: geom.type === 'MultiPolygon'
						? geom.coordinates
						: [];
			for (const poly of polys) {
				for (const ring of poly) {
					expect(ring.length).toBeGreaterThanOrEqual(4);
					expect(ring[0]).toEqual(ring[ring.length - 1]);
					expect(maxRingLngJump(ring)).toBeLessThanOrEqual(180);
					for (const [lng, lat] of ring) {
						expect(Number.isFinite(lng)).toBe(true);
						expect(Number.isFinite(lat)).toBe(true);
						expect(lng!).toBeGreaterThanOrEqual(-180);
						expect(lng!).toBeLessThanOrEqual(180);
						expect(lat!).toBeGreaterThanOrEqual(-90);
						expect(lat!).toBeLessThanOrEqual(90);
					}
				}
			}
		}

		// Splitting an already-split MultiPolygon is idempotent
		const resplit = splitAntimeridianGeometry(russia!.geometry);
		expect(resplit).toEqual(russia!.geometry);
	});
});
