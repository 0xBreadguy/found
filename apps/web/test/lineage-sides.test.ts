import { describe, expect, test } from 'bun:test';
import { createDemoBundle, type PublishedBundle, type PublicPerson, type Relationship } from '@found/core';
import { computeLineageSides, matchesLineageSide } from '../src/lib/engine/lineage-sides';
import {
	computeLedgerRows,
	computeMysteriesView,
	computeRankedCorridors,
	computeTimelineBuckets
} from '../src/lib/engine/dataset-views';

function person(
	id: string,
	overrides: Partial<PublicPerson> = {}
): PublicPerson {
	return {
		id,
		displayName: overrides.displayName ?? id,
		givenName: overrides.givenName ?? id,
		surname: overrides.surname ?? 'Test',
		generation: overrides.generation ?? 0,
		epistemic: 'documented',
		researchStatus: 'complete',
		confidence: 'high',
		sourceIds: [],
		isLiving: false,
		...overrides
	};
}

function rel(
	id: string,
	fromId: string,
	toId: string,
	kind: Relationship['kind'] = 'biological_parent'
): Relationship {
	return {
		id,
		fromId,
		toId,
		kind,
		epistemic: 'documented',
		sourceIds: []
	};
}

function makeBundle(
	people: PublicPerson[],
	relationships: Relationship[],
	extras: Partial<PublishedBundle> = {}
): PublishedBundle {
	const demo = createDemoBundle();
	return {
		...demo,
		probandId: people[0]!.id,
		people,
		relationships,
		events: extras.events ?? [],
		corridors: extras.corridors ?? [],
		mysteries: extras.mysteries ?? [],
		stories: []
	};
}

describe('structural paternal/maternal side filtering', () => {
	test('walks upstream from both parents, includes exclusive collaterals/spouses, and ignores branch names', () => {
		const people = [
			person('root', { generation: 0, ahnentafel: 1, sex: 'U' }),
			// Redacted living parents (sex stripped by privacy projection, ahnentafel kept)
			person('dad', { generation: 1, ahnentafel: 2, isLiving: true, isRedactedPlaceholder: true }),
			person('mom', { generation: 1, ahnentafel: 3, isLiving: true, isRedactedPlaceholder: true }),
			// Non-English arbitrary branch labels — side filter must not rely on strings
			person('pgf', { generation: 2, sex: 'M', branch: 'Franken' }),
			person('pgm', { generation: 2, sex: 'F', branch: 'Böhmen' }),
			person('mgf', { generation: 2, sex: 'M', branch: 'Schwaben' }),
			person('mgm', { generation: 2, sex: 'F', branch: 'Schlesien' }),
			// Collaterals + spouse
			person('pat-aunt', { generation: 1, sex: 'F', branch: 'Franken' }),
			person('pat-aunt-husband', { generation: 1, sex: 'M' }),
			person('mat-uncle', { generation: 1, sex: 'M', branch: 'Schlesien' }),
			// Root's own child must not appear on either parent side
			person('root-child', { generation: -1, sex: 'F' })
		];
		const relationships = [
			rel('r1', 'dad', 'root'),
			rel('r2', 'mom', 'root'),
			rel('r3', 'pgf', 'dad'),
			rel('r4', 'pgm', 'dad'),
			rel('r5', 'mgf', 'mom'),
			rel('r6', 'mgm', 'mom'),
			rel('r7', 'pgf', 'pat-aunt'),
			rel('r8', 'pgm', 'pat-aunt'),
			rel('r9', 'pat-aunt', 'pat-aunt-husband', 'spouse'),
			rel('r10', 'mgf', 'mat-uncle'),
			rel('r11', 'mgm', 'mat-uncle'),
			rel('r12', 'root', 'root-child')
		];

		const bundle = makeBundle(people, relationships);
		const sides = computeLineageSides(bundle, 'root');

		expect(sides.fatherId).toBe('dad');
		expect(sides.motherId).toBe('mom');

		expect(matchesLineageSide('dad', 'paternal', sides)).toBe(true);
		expect(matchesLineageSide('pgf', 'paternal', sides)).toBe(true);
		expect(matchesLineageSide('pgm', 'paternal', sides)).toBe(true);
		expect(matchesLineageSide('pat-aunt', 'paternal', sides)).toBe(true);
		expect(matchesLineageSide('pat-aunt-husband', 'paternal', sides)).toBe(true);
		expect(matchesLineageSide('mom', 'paternal', sides)).toBe(false);
		expect(matchesLineageSide('mgf', 'paternal', sides)).toBe(false);
		expect(matchesLineageSide('mat-uncle', 'paternal', sides)).toBe(false);
		expect(matchesLineageSide('root', 'paternal', sides)).toBe(false);
		expect(matchesLineageSide('root-child', 'paternal', sides)).toBe(false);

		expect(matchesLineageSide('mom', 'maternal', sides)).toBe(true);
		expect(matchesLineageSide('mgf', 'maternal', sides)).toBe(true);
		expect(matchesLineageSide('mgm', 'maternal', sides)).toBe(true);
		expect(matchesLineageSide('mat-uncle', 'maternal', sides)).toBe(true);
		expect(matchesLineageSide('dad', 'maternal', sides)).toBe(false);
		expect(matchesLineageSide('pat-aunt', 'maternal', sides)).toBe(false);

		// Re-rooting on `dad` splits cleanly into pgf (paternal) vs pgm (maternal)
		const dadSides = computeLineageSides(bundle, 'dad');
		expect(dadSides.fatherId).toBe('pgf');
		expect(dadSides.motherId).toBe('pgm');
		expect(matchesLineageSide('pgf', 'paternal', dadSides)).toBe(true);
		expect(matchesLineageSide('pgm', 'paternal', dadSides)).toBe(false);
		expect(matchesLineageSide('pgm', 'maternal', dadSides)).toBe(true);
	});

	test('handles pedigree collapse so shared ancestors match both sides without leaking exclusive relatives', () => {
		const people = [
			person('root', { generation: 0 }),
			person('dad', { generation: 1, sex: 'M' }),
			person('mom', { generation: 1, sex: 'F' }),
			person('pgf', { generation: 2, sex: 'M' }),
			person('mgf', { generation: 2, sex: 'M' }),
			person('shared-ggf', { generation: 3, sex: 'M' }),
			person('pat-only-ggm', { generation: 3, sex: 'F' }),
			person('mat-only-ggm', { generation: 3, sex: 'F' })
		];
		const relationships = [
			rel('r1', 'dad', 'root'),
			rel('r2', 'mom', 'root'),
			rel('r3', 'pgf', 'dad'),
			rel('r4', 'mgf', 'mom'),
			rel('r5', 'shared-ggf', 'pgf'),
			rel('r6', 'shared-ggf', 'mgf'),
			rel('r7', 'pat-only-ggm', 'pgf'),
			rel('r8', 'mat-only-ggm', 'mgf')
		];

		const sides = computeLineageSides(makeBundle(people, relationships), 'root');

		// Shared ancestor appears on BOTH sides
		expect(matchesLineageSide('shared-ggf', 'paternal', sides)).toBe(true);
		expect(matchesLineageSide('shared-ggf', 'maternal', sides)).toBe(true);

		// Exclusive lines do NOT leak across the shared ancestor
		expect(matchesLineageSide('pat-only-ggm', 'paternal', sides)).toBe(true);
		expect(matchesLineageSide('pat-only-ggm', 'maternal', sides)).toBe(false);
		expect(matchesLineageSide('mat-only-ggm', 'maternal', sides)).toBe(true);
		expect(matchesLineageSide('mat-only-ggm', 'paternal', sides)).toBe(false);
		expect(matchesLineageSide('mgf', 'paternal', sides)).toBe(false);
		expect(matchesLineageSide('pgf', 'maternal', sides)).toBe(false);
	});

	test('handles single parent and missing parents gracefully', () => {
		const singleParentBundle = makeBundle(
			[
				person('root', { generation: 0 }),
				person('mom', { generation: 1, sex: 'F' }),
				person('mgm', { generation: 2, sex: 'F' })
			],
			[rel('r1', 'mom', 'root'), rel('r2', 'mgm', 'mom')]
		);
		const singleSides = computeLineageSides(singleParentBundle, 'root');
		expect(singleSides.fatherId).toBeNull();
		expect(singleSides.motherId).toBe('mom');
		expect(singleSides.paternalIds.size).toBe(0);
		expect(singleSides.maternalIds.has('mgm')).toBe(true);

		const orphanSides = computeLineageSides(singleParentBundle, 'mgm');
		expect(orphanSides.paternalIds.size).toBe(0);
		expect(orphanSides.maternalIds.size).toBe(0);
	});

	test('filters Timeline, Corridors, Mysteries, and Ledger consistently by structural side', () => {
		const demo = createDemoBundle();
		const pl1 = demo.places.find((p) => typeof p.lat === 'number' && typeof p.lng === 'number')!;
		const pl2 = demo.places.find(
			(p) => p.id !== pl1.id && typeof p.lat === 'number' && typeof p.lng === 'number'
		)!;

		const bundle = makeBundle(
			[
				person('root', { generation: 0 }),
				person('dad', { generation: 1, sex: 'M', birth: { raw: '1920', sortYear: 1920 } }),
				person('mom', { generation: 1, sex: 'F', birth: { raw: '1922', sortYear: 1922 } })
			],
			[rel('r1', 'dad', 'root'), rel('r2', 'mom', 'root')],
			{
				events: [
					{
						id: 'e-dad',
						personIds: ['dad'],
						kind: 'residence',
						date: { raw: '1945', sortYear: 1945 },
						placeId: pl1.id,
						epistemic: 'documented',
						sourceIds: []
					},
					{
						id: 'e-mom',
						personIds: ['mom'],
						kind: 'residence',
						date: { raw: '1946', sortYear: 1946 },
						placeId: pl2.id,
						epistemic: 'documented',
						sourceIds: []
					}
				],
				corridors: [
					{
						id: 'c-dad',
						fromPlaceId: pl1.id,
						toPlaceId: pl2.id,
						fromLabel: pl1.canonicalName,
						toLabel: pl2.canonicalName,
						fromCountry: pl1.country,
						toCountry: pl2.country,
						fromCoords: [pl1.lng!, pl1.lat!],
						toCoords: [pl2.lng!, pl2.lat!],
						count: 1,
						personIds: ['dad'],
						earliestYear: 1945,
						latestYear: 1945
					},
					{
						id: 'c-mom',
						fromPlaceId: pl2.id,
						toPlaceId: pl1.id,
						fromLabel: pl2.canonicalName,
						toLabel: pl1.canonicalName,
						fromCountry: pl2.country,
						toCountry: pl1.country,
						fromCoords: [pl2.lng!, pl2.lat!],
						toCoords: [pl1.lng!, pl1.lat!],
						count: 1,
						personIds: ['mom'],
						earliestYear: 1946,
						latestYear: 1946
					}
				],
				mysteries: [
					{
						id: 'm-dad',
						personId: 'dad',
						personName: 'dad',
						prompt: 'Paternal lead',
						whatWouldUnlock: 'Record',
						priority: 'high'
					},
					{
						id: 'm-mom',
						personId: 'mom',
						personName: 'mom',
						prompt: 'Maternal lead',
						whatWouldUnlock: 'Record',
						priority: 'high'
					}
				]
			}
		);

		expect(computeLedgerRows(bundle, { side: 'paternal' }).map((r) => r.id)).toEqual(['dad']);
		expect(computeLedgerRows(bundle, { side: 'maternal' }).map((r) => r.id)).toEqual(['mom']);
		expect(computeRankedCorridors(bundle, { side: 'paternal' }).map((c) => c.id)).toEqual(['c-dad']);
		expect(computeMysteriesView(bundle, { side: 'maternal' }).all.map((m) => m.id)).toEqual(['m-mom']);

		const tlPat = computeTimelineBuckets(bundle, { side: 'paternal' });
		expect(tlPat.totalCount).toBe(2); // dad birth + dad residence
		expect(tlPat.centuries.every((c) => c.decades.every((d) => d.items.every((it) => it.people.every((p) => p.id === 'dad'))))).toBe(true);
	});
});
