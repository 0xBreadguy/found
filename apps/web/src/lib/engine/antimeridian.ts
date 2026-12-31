export type Position2D = [number, number];

const EPS = 1e-10;
const MIN_RING_AREA = 1e-10;

function roundCoord(n: number, decimals = 6): number {
	const factor = 10 ** decimals;
	const rounded = Math.round(n * factor) / factor;
	return Object.is(rounded, -0) ? 0 : rounded;
}

function samePoint(a: Position2D, b: Position2D, eps = EPS): boolean {
	return Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;
}

function dedupeConsecutive(pts: Position2D[]): Position2D[] {
	const out: Position2D[] = [];
	for (const pt of pts) {
		const prev = out[out.length - 1];
		if (!prev || !samePoint(prev, pt)) {
			out.push(pt);
		}
	}
	return out;
}

function closeRing(pts: Position2D[]): Position2D[] {
	const cleaned = dedupeConsecutive(pts);
	if (cleaned.length > 1 && samePoint(cleaned[0]!, cleaned[cleaned.length - 1]!)) {
		cleaned.pop();
	}
	if (cleaned.length < 3) return [];
	return [...cleaned, [cleaned[0]![0], cleaned[0]![1]]];
}

function signedArea(ring: Position2D[]): number {
	if (ring.length < 4) return 0;
	let sum = 0;
	for (let i = 0; i < ring.length - 1; i++) {
		const a = ring[i]!;
		const b = ring[i + 1]!;
		sum += a[0] * b[1] - b[0] * a[1];
	}
	return sum / 2;
}

function intersectAtX(a: Position2D, b: Position2D, cutX: number): Position2D {
	const dx = b[0] - a[0];
	if (Math.abs(dx) <= EPS) return [cutX, a[1]];
	const t = (cutX - a[0]) / dx;
	return [cutX, a[1] + t * (b[1] - a[1])];
}

/**
 * Unwrap a ring's longitudes sequentially so consecutive vertices stay within 180°
 * of each other. Returns the unwrapped vertices (including closing vertex) along
 * with the net longitude delta between first and last vertex.
 */
function unwrapRingLongitudes(ring: GeoJSON.Position[]): {
	unwrapped: Position2D[];
	minLng: number;
	maxLng: number;
	netDeltaLng: number;
	hasRawJump: boolean;
} {
	if (ring.length === 0) {
		return { unwrapped: [], minLng: 0, maxLng: 0, netDeltaLng: 0, hasRawJump: false };
	}

	const first = ring[0]!;
	let prevLng = first[0]!;
	let prevRawLng = first[0]!;
	const unwrapped: Position2D[] = [[prevLng, first[1]!]];
	let minLng = prevLng;
	let maxLng = prevLng;
	let hasRawJump = false;

	for (let i = 1; i < ring.length; i++) {
		const rawLng = ring[i]![0]!;
		const lat = ring[i]![1]!;
		if (Math.abs(rawLng - prevRawLng) > 180) {
			hasRawJump = true;
		}
		prevRawLng = rawLng;

		let lng = rawLng;
		while (lng - prevLng > 180) lng -= 360;
		while (lng - prevLng < -180) lng += 360;
		prevLng = lng;

		if (lng < minLng) minLng = lng;
		if (lng > maxLng) maxLng = lng;
		unwrapped.push([lng, lat]);
	}

	const lastLng = unwrapped[unwrapped.length - 1]![0];
	return {
		unwrapped,
		minLng,
		maxLng,
		netDeltaLng: lastLng - unwrapped[0]![0],
		hasRawJump
	};
}

/** Fallback Sutherland-Hodgman half-plane clip for degenerate/self-touching rings. */
function sutherlandHodgmanHalfPlane(
	openVerts: Position2D[],
	cutX: number,
	keepSide: 'left' | 'right'
): Position2D[][] {
	const isInside = (p: Position2D) => (keepSide === 'left' ? p[0] <= cutX : p[0] >= cutX);
	const out: Position2D[] = [];
	for (let i = 0; i < openVerts.length; i++) {
		const curr = openVerts[i]!;
		const prev = openVerts[(i + openVerts.length - 1) % openVerts.length]!;
		const cIn = isInside(curr);
		const pIn = isInside(prev);
		if (cIn) {
			if (!pIn) out.push(intersectAtX(prev, curr, cutX));
			out.push(curr);
		} else if (pIn) {
			out.push(intersectAtX(prev, curr, cutX));
		}
	}
	const closed = closeRing(out);
	return closed.length >= 4 && Math.abs(signedArea(closed)) > MIN_RING_AREA ? [closed] : [];
}

/**
 * Exact vertical-line half-plane split for simple (including non-convex, multi-lobe)
 * rings. Traces inside boundary chains and pairs seam crossings along `x = cutX`
 * sorted by latitude so disjoint lobes become independent closed rings without
 * degenerate zero-width seam bridges.
 */
function clipRingHalfPlane(
	closedRing: Position2D[],
	cutX: number,
	keepSide: 'left' | 'right'
): Position2D[][] {
	const open = dedupeConsecutive(closedRing);
	if (open.length > 1 && samePoint(open[0]!, open[open.length - 1]!)) {
		open.pop();
	}
	if (open.length < 3) return [];

	// Strictly partition vertices at x = cutX using consistent tie-breaking:
	// vertices on x === cutX belong to the left side (x <= cutX), while right is x > cutX.
	const isInside = (p: Position2D) => (keepSide === 'left' ? p[0] <= cutX : p[0] > cutX);

	let insideCount = 0;
	let firstOutside = -1;
	for (let i = 0; i < open.length; i++) {
		if (isInside(open[i]!)) insideCount++;
		else if (firstOutside === -1) firstOutside = i;
	}

	if (insideCount === 0) return [];
	if (insideCount === open.length) {
		const closed = closeRing(open);
		return closed.length >= 4 && Math.abs(signedArea(closed)) > MIN_RING_AREA ? [closed] : [];
	}

	interface Chain {
		points: Position2D[];
		entryY: number;
		exitY: number;
	}

	const chains: Chain[] = [];
	const n = open.length;
	let activePoints: Position2D[] | null = null;
	let activeEntryY = 0;

	for (let step = 0; step < n; step++) {
		const prev = open[(firstOutside + step) % n]!;
		const curr = open[(firstOutside + step + 1) % n]!;
		const pIn = isInside(prev);
		const cIn = isInside(curr);

		if (!pIn && cIn) {
			const hit = intersectAtX(prev, curr, cutX);
			activeEntryY = hit[1];
			activePoints = [hit];
			if (!samePoint(hit, curr)) activePoints.push(curr);
		} else if (pIn && cIn) {
			if (activePoints && !samePoint(activePoints[activePoints.length - 1]!, curr)) {
				activePoints.push(curr);
			}
		} else if (pIn && !cIn) {
			const hit = intersectAtX(prev, curr, cutX);
			if (activePoints) {
				if (!samePoint(activePoints[activePoints.length - 1]!, hit)) {
					activePoints.push(hit);
				}
				chains.push({
					points: activePoints,
					entryY: activeEntryY,
					exitY: hit[1]
				});
				activePoints = null;
			}
		}
	}

	if (chains.length === 0) return [];
	if (chains.length === 1) {
		const closed = closeRing(chains[0]!.points);
		return closed.length >= 4 && Math.abs(signedArea(closed)) > MIN_RING_AREA ? [closed] : [];
	}

	// Pair seam crossings along x = cutX in ascending latitude order.
	// Interior intervals on x = cutX are [events[2k], events[2k+1]].
	interface SeamEndpoint {
		chainIdx: number;
		kind: 'entry' | 'exit';
		y: number;
	}
	const events: SeamEndpoint[] = [];
	chains.forEach((chain, chainIdx) => {
		events.push({ chainIdx, kind: 'entry', y: chain.entryY });
		events.push({ chainIdx, kind: 'exit', y: chain.exitY });
	});
	events.sort((a, b) => a.y - b.y || (a.chainIdx === b.chainIdx ? 0 : a.kind.localeCompare(b.kind)));

	const nextChainByExit = new Map<number, number>();
	for (let i = 0; i < events.length; i += 2) {
		const a = events[i]!;
		const b = events[i + 1];
		if (!b || a.kind === b.kind) {
			return sutherlandHodgmanHalfPlane(open, cutX, keepSide);
		}
		if (a.kind === 'exit') {
			nextChainByExit.set(a.chainIdx, b.chainIdx);
		} else {
			nextChainByExit.set(b.chainIdx, a.chainIdx);
		}
	}

	const visited = new Set<number>();
	const result: Position2D[][] = [];

	for (let start = 0; start < chains.length; start++) {
		if (visited.has(start)) continue;
		const loopPts: Position2D[] = [];
		let curr: number | undefined = start;
		let guard = 0;
		while (curr !== undefined && !visited.has(curr) && guard <= chains.length) {
			visited.add(curr);
			guard++;
			for (const pt of chains[curr]!.points) {
				loopPts.push(pt);
			}
			curr = nextChainByExit.get(curr);
		}
		const closed = closeRing(loopPts);
		if (closed.length >= 4 && Math.abs(signedArea(closed)) > MIN_RING_AREA) {
			result.push(closed);
		}
	}

	return result;
}

function clipRingToStandardBand(unwrappedRing: Position2D[], shift: number): Position2D[][] {
	const shifted: Position2D[] = unwrappedRing.map(([x, y]) => [x + shift, y]);
	const rightOfWest = clipRingHalfPlane(shifted, -180, 'right');
	const insideBand: Position2D[][] = [];
	for (const r of rightOfWest) {
		for (const piece of clipRingHalfPlane(r, 180, 'left')) {
			insideBand.push(
				piece.map(([x, y]): Position2D => [
					Math.max(-180, Math.min(180, roundCoord(x))),
					roundCoord(y)
				])
			);
		}
	}
	return insideBand;
}

function pointInRing(pt: Position2D, ring: Position2D[]): boolean {
	const [px, py] = pt;
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const xi = ring[i]![0];
		const yi = ring[i]![1];
		const xj = ring[j]![0];
		const yj = ring[j]![1];
		const intersects = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
		if (intersects) inside = !inside;
	}
	return inside;
}

function ringInteriorProbe(ring: Position2D[]): Position2D {
	let sx = 0;
	let sy = 0;
	const count = Math.max(1, ring.length - 1);
	for (let i = 0; i < count; i++) {
		sx += ring[i]![0];
		sy += ring[i]![1];
	}
	const centroid: Position2D = [sx / count, sy / count];
	if (pointInRing(centroid, ring)) return centroid;
	// Fallback to a vertex if centroid falls outside a crescent hole
	return ring[0]!;
}

/**
 * Split a LineString at every ±180° antimeridian crossing, inserting exact
 * boundary intersection points on both sides (`±180°`) so flat Mercator maps
 * draw continuous edges up to the seam without horizontal wraparound bands.
 */
export function splitAntimeridianLineString(coords: readonly Position2D[]): Position2D[][] {
	if (coords.length === 0) return [];
	if (coords.length === 1) return [[coords[0]!]];

	const segments: Position2D[][] = [];
	let current: Position2D[] = [[coords[0]![0], coords[0]![1]]];

	const pushPoint = (seg: Position2D[], pt: Position2D) => {
		const prev = seg[seg.length - 1];
		if (!prev || !samePoint(prev, pt)) {
			seg.push(pt);
		}
	};

	for (let i = 1; i < coords.length; i++) {
		const prev = coords[i - 1]!;
		const curr = coords[i]!;
		const dx = curr[0] - prev[0];

		if (Math.abs(dx) > 180) {
			const crossingEast = dx < -180; // prev > 0, curr < 0 (e.g. +178 -> -179)
			const exitLng = crossingEast ? 180 : -180;
			const enterLng = crossingEast ? -180 : 180;
			const unwrappedCurrLng = crossingEast ? curr[0] + 360 : curr[0] - 360;
			const denom = unwrappedCurrLng - prev[0];
			const t = Math.abs(denom) <= EPS ? 0.5 : (exitLng - prev[0]) / denom;
			const crossLat = roundCoord(prev[1] + t * (curr[1] - prev[1]), 4);

			pushPoint(current, [exitLng, crossLat]);
			if (current.length >= 2) {
				segments.push(current);
			}
			current = [[enterLng, crossLat]];
			pushPoint(current, [curr[0], curr[1]]);
		} else {
			pushPoint(current, [curr[0], curr[1]]);
		}
	}

	if (current.length >= 2) {
		segments.push(current);
	}
	return segments;
}

/**
 * Split a GeoJSON Polygon (outer ring + optional holes) cleanly at ±180° into
 * one or more Polygons whose rings stay strictly within `[-180, 180]` with no
 * horizontal antimeridian jumps. Polar cap rings (e.g., Antarctica's full
 * `-180..+180` Mercator ring) are detected and preserved unchanged.
 */
export function splitAntimeridianPolygon(rings: GeoJSON.Position[][]): GeoJSON.Position[][][] {
	if (rings.length === 0) return [];
	const outerInfo = unwrapRingLongitudes(rings[0]!);
	if (outerInfo.unwrapped.length < 4) return [];

	// Polar cap rings encircle a pole and wrap monotonically by ±360° (e.g. Antarctica).
	// They are already cut at ±180° for Mercator; leave them untouched.
	if (Math.abs(outerInfo.netDeltaLng) > 180) {
		return [rings];
	}

	// Fast path: outer ring stays strictly within [-180, 180] and has no ±180° jumps.
	if (!outerInfo.hasRawJump && outerInfo.minLng >= -180 && outerInfo.maxLng <= 180) {
		return [rings];
	}

	// Determine every 360° shift whose shifted outer bounds overlap (-180, 180).
	const minShiftIdx = Math.ceil((-180 - outerInfo.maxLng) / 360);
	const maxShiftIdx = Math.floor((180 - outerInfo.minLng) / 360);

	const outPolygons: GeoJSON.Position[][][] = [];
	const holesInfo = rings.slice(1).map((hole) => unwrapRingLongitudes(hole));

	for (let k = minShiftIdx; k <= maxShiftIdx; k++) {
		const shift = k * 360;
		const outerPieces = clipRingToStandardBand(outerInfo.unwrapped, shift);
		if (outerPieces.length === 0) continue;

		const clippedHoles: Position2D[][] = [];
		for (const hole of holesInfo) {
			if (hole.unwrapped.length < 4) continue;
			// Align hole longitudes with outer ring before applying the same shift
			let holeOffset = 0;
			const holeCenter = (hole.minLng + hole.maxLng) / 2;
			const outerCenter = (outerInfo.minLng + outerInfo.maxLng) / 2;
			while (holeCenter + holeOffset - outerCenter > 180) holeOffset -= 360;
			while (holeCenter + holeOffset - outerCenter < -180) holeOffset += 360;

			for (const piece of clipRingToStandardBand(hole.unwrapped, shift + holeOffset)) {
				clippedHoles.push(piece);
			}
		}

		for (const outerPiece of outerPieces) {
			const assignedHoles = clippedHoles.filter((h) => pointInRing(ringInteriorProbe(h), outerPiece));
			outPolygons.push([outerPiece, ...assignedHoles]);
		}
	}

	return outPolygons.length > 0 ? outPolygons : [rings];
}

/**
 * Split any antimeridian-crossing GeoJSON geometry into RFC 7946 compliant
 * geometries strictly inside `[-180, 180]` without horizontal wraparound bands.
 */
export function splitAntimeridianGeometry(geometry: GeoJSON.Geometry): GeoJSON.Geometry {
	switch (geometry.type) {
		case 'LineString': {
			const pts = geometry.coordinates.map((c): Position2D => [c[0]!, c[1]!]);
			const parts = splitAntimeridianLineString(pts);
			if (parts.length <= 1) {
				return { type: 'LineString', coordinates: parts[0] ?? geometry.coordinates };
			}
			return { type: 'MultiLineString', coordinates: parts };
		}
		case 'MultiLineString': {
			const allParts: Position2D[][] = [];
			for (const line of geometry.coordinates) {
				const pts = line.map((c): Position2D => [c[0]!, c[1]!]);
				allParts.push(...splitAntimeridianLineString(pts));
			}
			return { type: 'MultiLineString', coordinates: allParts };
		}
		case 'Polygon': {
			const polys = splitAntimeridianPolygon(geometry.coordinates);
			if (polys.length === 1) {
				return { type: 'Polygon', coordinates: polys[0]! };
			}
			return { type: 'MultiPolygon', coordinates: polys };
		}
		case 'MultiPolygon': {
			const allPolys: GeoJSON.Position[][][] = [];
			for (const poly of geometry.coordinates) {
				allPolys.push(...splitAntimeridianPolygon(poly));
			}
			return { type: 'MultiPolygon', coordinates: allPolys };
		}
		case 'GeometryCollection':
			return {
				type: 'GeometryCollection',
				geometries: geometry.geometries.map(splitAntimeridianGeometry)
			};
		default:
			return geometry;
	}
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

/**
 * Interpolate a spherical great-circle path between two `[lng, lat]` points and
 * split cleanly at ±180° with exact boundary crossings so flat Mercator maps
 * never draw horizontal wraparound bands or gaps across the antimeridian.
 */
export function interpolateGreatCircle(
	fromCoords: Position2D,
	toCoords: Position2D,
	segments = 48
): Position2D[][] {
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

	const rawPoints: Position2D[] = [];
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

	return splitAntimeridianLineString(rawPoints);
}
