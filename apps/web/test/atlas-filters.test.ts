import { describe, expect, test } from 'bun:test';
import { createDemoBundle, type PublishedBundle } from '@found/core';
import {
	buildPersonYearSpans,
	countHiddenUndatedPeople,
	matchesPersonYearRange
} from '../src/lib/engine/person-spans';
import {
	computeLedgerRows,
	computeRankedCorridors,
	computeTimelineBuckets
} from '../src/lib/engine/dataset-views';

function makeFixtureBundle(): PublishedBundle {
	const demo = createDemoBundle();
	const firstPlace = demo.places.find((p) => typeof p.lat === 'number' && typeof p.lng === 'number')!;
	const secondPlace = demo.places.find(
		(p) => p.id !== firstPlace.id && typeof p.lat === 'number' && typeof p.lng === 'number'
	)!;

	return {
		...demo,
		people: [
			{
				id: 'p-dated',
				displayName: 'Clara Voss',
				givenName: 'Clara',
				surname: 'Voss',
				generation: 2,
				branch: 'Voss',
				birth: { raw: '1880', sortYear: 1880 },
				death: { raw: '1950', sortYear: 1950 },
				birthPlaceId: firstPlace.id,
				deathPlaceId: secondPlace.id,
				epistemic: 'verified',
				researchStatus: 'complete',
				confidence: 'high',
				sourceIds: [],
				isLiving: false
			},
			{
				id: 'p-event-only',
				displayName: 'Martin Voss',
				givenName: 'Martin',
				surname: 'Voss',
				generation: 3,
				branch: 'Voss',
				birthPlaceId: firstPlace.id,
				epistemic: 'documented',
				researchStatus: 'partial',
				confidence: 'medium',
				sourceIds: [],
				isLiving: false
			},
			{
				id: 'p-undated-mapped',
				displayName: 'Anna Klein',
				givenName: 'Anna',
				surname: 'Klein',
				generation: 3,
				branch: 'Klein',
				birthPlaceId: firstPlace.id,
				epistemic: 'candidate',
				researchStatus: 'open',
				confidence: 'low',
				sourceIds: [],
				isLiving: false
			},
			{
				id: 'p-undated-unmapped',
				displayName: 'Unknown Klein',
				givenName: 'Unknown',
				surname: 'Klein',
				generation: 4,
				branch: 'Klein',
				epistemic: 'candidate',
				researchStatus: 'open',
				confidence: 'low',
				sourceIds: [],
				isLiving: false
			}
		],
		events: [
			{
				id: 'ev-martin-marriage',
				personIds: ['p-event-only'],
				kind: 'marriage',
				date: { raw: '1855', sortYear: 1855 },
				placeId: firstPlace.id,
				epistemic: 'documented',
				sourceIds: []
			},
			{
				id: 'ev-anna-undated',
				personIds: ['p-undated-mapped'],
				kind: 'residence',
				placeId: firstPlace.id,
				epistemic: 'candidate',
				sourceIds: []
			}
		],
		corridors: [
			{
				id: 'cor-dated',
				fromPlaceId: firstPlace.id,
				toPlaceId: secondPlace.id,
				fromLabel: firstPlace.canonicalName,
				toLabel: secondPlace.canonicalName,
				fromCountry: firstPlace.country,
				toCountry: secondPlace.country,
				fromCoords: [firstPlace.lng!, firstPlace.lat!],
				toCoords: [secondPlace.lng!, secondPlace.lat!],
				count: 1,
				personIds: ['p-dated'],
				earliestYear: 1880,
				latestYear: 1950
			},
			{
				id: 'cor-undated',
				fromPlaceId: firstPlace.id,
				toPlaceId: secondPlace.id,
				fromLabel: firstPlace.canonicalName,
				toLabel: secondPlace.canonicalName,
				fromCountry: firstPlace.country,
				toCountry: secondPlace.country,
				fromCoords: [firstPlace.lng!, firstPlace.lat!],
				toCoords: [secondPlace.lng!, secondPlace.lat!],
				count: 1,
				personIds: ['p-undated-mapped']
			}
		]
	};
}

describe('atlas year-span and undated filtering', () => {
	test('derives person year spans from vital dates and dated events, omitting truly undated people', () => {
		const bundle = makeFixtureBundle();
		const spans = buildPersonYearSpans(bundle);

		expect(spans.get('p-dated')).toEqual([1880, 1950]);
		expect(spans.get('p-event-only')).toEqual([1855, 1855]);
		expect(spans.has('p-undated-mapped')).toBe(false);
		expect(spans.has('p-undated-unmapped')).toBe(false);

		expect(matchesPersonYearRange(spans.get('p-dated'), [1800, 1890])).toBe(true);
		expect(matchesPersonYearRange(spans.get('p-dated'), [1700, 1879])).toBe(false);
		expect(matchesPersonYearRange(spans.get('p-event-only'), [1850, 1860])).toBe(true);
		expect(matchesPersonYearRange(spans.get('p-undated-mapped'), [1800, 1900])).toBe(false);
		expect(matchesPersonYearRange(spans.get('p-undated-mapped'), null)).toBe(true);
	});

	test('counts hidden undated people honestly for Atlas and respects branch/epistemic filters', () => {
		const bundle = makeFixtureBundle();
		expect(countHiddenUndatedPeople(bundle)).toBe(2);
		expect(countHiddenUndatedPeople(bundle, { mappedOnly: true })).toBe(1);
		expect(countHiddenUndatedPeople(bundle, { mappedOnly: true, branch: 'Klein' })).toBe(1);
		expect(countHiddenUndatedPeople(bundle, { mappedOnly: true, branch: 'Voss' })).toBe(0);
		expect(countHiddenUndatedPeople(bundle, { mappedOnly: true, epistemic: 'verified' })).toBe(0);
	});

	test('filters corridors, timeline events, and ledger rows consistently across yearRange and epistemic grade', () => {
		const bundle = makeFixtureBundle();

		expect(computeRankedCorridors(bundle, { yearRange: [1850, 1900] }).map((c) => c.id)).toEqual([
			'cor-dated'
		]);
		expect(computeRankedCorridors(bundle, { epistemic: 'candidate' }).map((c) => c.id)).toEqual([
			'cor-undated'
		]);

		const tlFiltered = computeTimelineBuckets(bundle, { yearRange: [1850, 1900] });
		expect(tlFiltered.undated.length).toBe(0);
		expect(tlFiltered.totalCount).toBe(2); // Clara birth (1880) + Martin marriage (1855)

		const ledgerFiltered = computeLedgerRows(bundle, { yearRange: [1850, 1900] });
		expect(ledgerFiltered.map((r) => r.id).sort()).toEqual(['p-dated', 'p-event-only']);
	});
});
