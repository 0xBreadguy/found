import type { EpistemicGrade, PublishedBundle } from '@found/core/schema';

/**
 * Computes each person's known active year span `[earliest, latest]` from birth,
 * death, and any dated events. People with zero dates anywhere are omitted so
 * an active year-range filter excludes undated records instead of letting them
 * leak into unrelated centuries.
 */
export function buildPersonYearSpans(
	bundle: PublishedBundle
): Map<string, [number, number]> {
	const evMin = new Map<string, number>();
	const evMax = new Map<string, number>();
	for (const ev of bundle.events) {
		const y = ev.date?.sortYear ?? ev.date?.earliestYear ?? ev.date?.latestYear;
		if (y === undefined) continue;
		for (const pid of ev.personIds) {
			const lo = evMin.get(pid);
			const hi = evMax.get(pid);
			if (lo === undefined || y < lo) evMin.set(pid, y);
			if (hi === undefined || y > hi) evMax.set(pid, y);
		}
	}

	const spans = new Map<string, [number, number]>();
	for (const p of bundle.people) {
		const bY = p.birth?.sortYear ?? p.birth?.earliestYear;
		const dY = p.death?.sortYear ?? p.death?.latestYear;
		const eLo = evMin.get(p.id);
		const eHi = evMax.get(p.id);
		let lo: number | undefined;
		let hi: number | undefined;

		if (bY !== undefined && dY !== undefined) {
			lo = bY;
			hi = dY;
		} else if (bY !== undefined) {
			lo = bY;
			hi = Math.max(bY + 80, eHi ?? bY + 80);
		} else if (dY !== undefined) {
			lo = Math.min(dY - 80, eLo ?? dY - 80);
			hi = dY;
		} else if (eLo !== undefined && eHi !== undefined) {
			lo = eLo;
			hi = eHi;
		}

		if (lo !== undefined && hi !== undefined) {
			if (eLo !== undefined && eLo < lo) lo = eLo;
			if (eHi !== undefined && eHi > hi) hi = eHi;
			spans.set(p.id, [lo, hi]);
		}
	}
	return spans;
}

export function matchesPersonYearRange(
	span: [number, number] | undefined,
	yearRange: [number, number] | null | undefined
): boolean {
	if (!yearRange) return true;
	if (!span) return false;
	return span[1] >= yearRange[0] && span[0] <= yearRange[1];
}

/**
 * Counts people who match the non-year filters (and optionally have at least one
 * mapped place) but have no recorded dates anywhere, so views can disclose how
 * many undated records are hidden while a year window or Play is active.
 */
export function countHiddenUndatedPeople(
	bundle: PublishedBundle,
	options: {
		branch?: string | null;
		epistemic?: EpistemicGrade | null;
		mappedOnly?: boolean;
		personSpans?: Map<string, [number, number]>;
	} = {}
): number {
	const branchLower = options.branch?.trim().toLowerCase() || null;
	const epistemicFilter = options.epistemic ?? null;
	const spans = options.personSpans ?? buildPersonYearSpans(bundle);

	let mappedPeople: Set<string> | null = null;
	if (options.mappedOnly) {
		const mappedPlaceIds = new Set<string>();
		for (const place of bundle.places) {
			if (typeof place.lat === 'number' && typeof place.lng === 'number') {
				mappedPlaceIds.add(place.id);
			}
		}
		mappedPeople = new Set<string>();
		for (const p of bundle.people) {
			if (
				(p.birthPlaceId && mappedPlaceIds.has(p.birthPlaceId)) ||
				(p.deathPlaceId && mappedPlaceIds.has(p.deathPlaceId)) ||
				(p.burialPlaceId && mappedPlaceIds.has(p.burialPlaceId))
			) {
				mappedPeople.add(p.id);
			}
		}
		for (const ev of bundle.events) {
			if (!ev.placeId || !mappedPlaceIds.has(ev.placeId)) continue;
			for (const pid of ev.personIds) mappedPeople.add(pid);
		}
	}

	let hidden = 0;
	for (const p of bundle.people) {
		if (branchLower && (p.branch ?? '').trim().toLowerCase() !== branchLower) continue;
		if (epistemicFilter && p.epistemic !== epistemicFilter) continue;
		if (mappedPeople && !mappedPeople.has(p.id)) continue;
		if (!spans.has(p.id)) hidden += 1;
	}
	return hidden;
}
