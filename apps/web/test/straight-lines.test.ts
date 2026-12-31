import { describe, expect, test } from 'bun:test';
import {
	createDemoBundle,
	type Place,
	type PublicPerson,
	type PublishedBundle,
	type Relationship
} from '@found/core';
import { computeStraightLines } from '../src/lib/engine/straight-lines';
import { computeLineageSides } from '../src/lib/engine/lineage-sides';

function makePerson(
	id: string,
	overrides: Partial<PublicPerson> = {}
): PublicPerson {
	return {
		id,
		displayName: overrides.displayName ?? `Person ${id}`,
		givenName: overrides.givenName ?? `Person`,
		surname: overrides.surname ?? id,
		generation: overrides.generation ?? 0,
		epistemic: overrides.epistemic ?? 'documented',
		researchStatus: overrides.researchStatus ?? 'complete',
		confidence: overrides.confidence ?? 'high',
		sourceIds: overrides.sourceIds ?? [],
		isLiving: overrides.isLiving ?? false,
		...overrides
	};
}

function makePlace(id: string, name: string, lng: number, lat: number): Place {
	return {
		id,
		canonicalName: name,
		country: 'Testland',
		lat,
		lng,
		precision: 'city',
		uncertaintyRadiusKm: 8
	};
}

function makeBundle(
	people: PublicPerson[],
	relationships: Relationship[],
	places: Place[] = []
): PublishedBundle {
	const demo = createDemoBundle();
	return {
		...demo,
		probandId: people[0]!.id,
		people,
		relationships,
		places,
		events: [],
		corridors: [],
		mysteries: [],
		stories: []
	};
}

function parentRel(id: string, parentId: string, childId: string): Relationship {
	return {
		id,
		fromId: parentId,
		toId: childId,
		kind: 'biological_parent',
		epistemic: 'documented',
		sourceIds: []
	};
}

describe('straight lines computation', () => {
	test('lists direct ancestor lines shortest-first and surfaces both complete dead-ends and 1-parent partial frontiers', () => {
		const places = [
			makePlace('pl-nyc', 'New York, NY', -74.006, 40.7128),
			makePlace('pl-dublin', 'Dublin, Ireland', -6.2603, 53.3498),
			makePlace('pl-cork', 'Cork, Ireland', -8.4756, 51.8985),
			makePlace('pl-oslo', 'Oslo, Norway', 10.7522, 59.9139)
		];

		// Tree:
		// root (2 parents: father, mother)
		//   father (1 parent: pgf -> missing mother at gen 1!)
		//     pgf (0 parents -> dead end at gen 2)
		//   mother (0 parents -> dead end at gen 1)
		const people: PublicPerson[] = [
			makePerson('root', {
				generation: 0,
				birth: { raw: '1980', sortYear: 1980, qualifier: 'exact' },
				birthPlaceId: 'pl-nyc'
			}),
			makePerson('father', {
				sex: 'M',
				generation: 1,
				branch: 'Paternal Line',
				birth: { raw: '1950', sortYear: 1950, qualifier: 'exact' },
				birthPlaceId: 'pl-dublin'
			}),
			makePerson('mother', {
				sex: 'F',
				generation: 1,
				branch: 'Maternal Line',
				epistemic: 'likely',
				birth: { raw: '1952', sortYear: 1952, qualifier: 'exact' },
				birthPlaceId: 'pl-oslo'
			}),
			makePerson('pgf', {
				sex: 'M',
				generation: 2,
				branch: 'Paternal Line',
				birth: { raw: '1920', sortYear: 1920, qualifier: 'exact' },
				birthPlaceId: 'pl-cork'
			})
		];

		const rels = [
			parentRel('r1', 'father', 'root'),
			parentRel('r2', 'mother', 'root'),
			parentRel('r3', 'pgf', 'father')
		];

		const bundle = makeBundle(people, rels, places);
		const result = computeStraightLines(bundle, { rootPersonId: 'root', direction: 'ancestors' });

		expect(result.lines.length).toBe(3);

		// Shortest-first: gen 1 complete dead-end (mother) -> gen 1 partial frontier (father missing mother) -> gen 2 dead-end (pgf)
		expect(result.lines[0]!.personIds).toEqual(['root', 'mother']);
		expect(result.lines[0]!.generations).toBe(1);
		expect(result.lines[0]!.isPartialFrontier).toBe(false);
		expect(result.lines[0]!.missingParent).toEqual({ role: 'parent', knownParentCount: 0 });
		expect(result.lines[0]!.lineageSide).toBe('maternal');

		expect(result.lines[1]!.personIds).toEqual(['root', 'father']);
		expect(result.lines[1]!.generations).toBe(1);
		expect(result.lines[1]!.isPartialFrontier).toBe(true);
		expect(result.lines[1]!.missingParent).toEqual({ role: 'mother', knownParentCount: 1 });
		expect(result.lines[1]!.lineageSide).toBe('paternal');

		expect(result.lines[2]!.personIds).toEqual(['root', 'father', 'pgf']);
		expect(result.lines[2]!.generations).toBe(2);
		expect(result.lines[2]!.missingParent).toEqual({ role: 'parent', knownParentCount: 0 });
		// Places ordered chronologically: oldest ancestor (Cork) -> father (Dublin) -> root (NYC)
		expect(result.lines[2]!.places.map((p) => p.place.id)).toEqual([
			'pl-cork',
			'pl-dublin',
			'pl-nyc'
		]);
		expect(result.lines[2]!.earliestYear).toBe(1920);
		expect(result.lines[2]!.latestYear).toBe(1980);
	});

	test('filters cleanly by structural side, branch, yearRange, and epistemic grade', () => {
		const people = [
			makePerson('root', { generation: 0, birth: { raw: '1980', sortYear: 1980, qualifier: 'exact' } }),
			makePerson('father', {
				sex: 'M',
				generation: 1,
				branch: 'Alpha',
				epistemic: 'verified',
				birth: { raw: '1950', sortYear: 1950, qualifier: 'exact' }
			}),
			makePerson('mother', {
				sex: 'F',
				generation: 1,
				branch: 'Beta',
				epistemic: 'candidate',
				birth: { raw: '1955', sortYear: 1955, qualifier: 'exact' }
			}),
			makePerson('pgf', {
				sex: 'M',
				generation: 2,
				branch: 'Alpha',
				epistemic: 'verified',
				birth: { raw: '1915', sortYear: 1915, qualifier: 'exact' }
			}),
			makePerson('pgm', {
				sex: 'F',
				generation: 2,
				branch: 'Alpha',
				epistemic: 'documented',
				birth: { raw: '1918', sortYear: 1918, qualifier: 'exact' }
			})
		];
		const rels = [
			parentRel('r1', 'father', 'root'),
			parentRel('r2', 'mother', 'root'),
			parentRel('r3', 'pgf', 'father'),
			parentRel('r4', 'pgm', 'father')
		];
		const bundle = makeBundle(people, rels);
		const sides = computeLineageSides(bundle, 'root');

		const paternal = computeStraightLines(bundle, {
			rootPersonId: 'root',
			side: 'paternal',
			lineageSides: sides
		});
		expect(paternal.lines.length).toBe(2);
		expect(paternal.lines.every((l) => l.lineageSide === 'paternal')).toBe(true);

		const maternal = computeStraightLines(bundle, {
			rootPersonId: 'root',
			side: 'maternal',
			lineageSides: sides
		});
		expect(maternal.lines.length).toBe(1);
		expect(maternal.lines[0]!.terminalPerson.id).toBe('mother');

		const byBranch = computeStraightLines(bundle, {
			rootPersonId: 'root',
			branch: 'Beta'
		});
		expect(byBranch.lines.map((l) => l.terminalPerson.id)).toEqual(['mother']);

		const byGrade = computeStraightLines(bundle, {
			rootPersonId: 'root',
			epistemic: 'candidate'
		});
		expect(byGrade.lines.map((l) => l.terminalPerson.id)).toEqual(['mother']);

		const byYear = computeStraightLines(bundle, {
			rootPersonId: 'root',
			yearRange: [1910, 1925]
		});
		expect(byYear.lines.length).toBe(2);
		expect(byYear.lines.map((l) => l.terminalPerson.id).sort()).toEqual(['pgf', 'pgm']);
	});

	test('lists direct descendant lines shortest-first and returns empty when root has no children', () => {
		const people = [
			makePerson('anc', { generation: 2 }),
			makePerson('childA', { generation: 1, birth: { raw: '1920', sortYear: 1920, qualifier: 'exact' } }),
			makePerson('childB', { generation: 1, birth: { raw: '1922', sortYear: 1922, qualifier: 'exact' } }),
			makePerson('grandB', { generation: 0, birth: { raw: '1950', sortYear: 1950, qualifier: 'exact' } })
		];
		const rels = [
			parentRel('r1', 'anc', 'childA'),
			parentRel('r2', 'anc', 'childB'),
			parentRel('r3', 'childB', 'grandB')
		];
		const bundle = makeBundle(people, rels);

		const desc = computeStraightLines(bundle, {
			rootPersonId: 'anc',
			direction: 'descendants'
		});
		expect(desc.lines.length).toBe(2);
		expect(desc.lines[0]!.personIds).toEqual(['anc', 'childA']);
		expect(desc.lines[0]!.generations).toBe(1);
		expect(desc.lines[0]!.missingParent).toBeNull();
		expect(desc.lines[0]!.lineageSide).toBeNull();
		expect(desc.lines[1]!.personIds).toEqual(['anc', 'childB', 'grandB']);
		expect(desc.lines[1]!.generations).toBe(2);

		// Structural sideFilter applies to ancestors only; descendants below root are not emptied
		const descWithSide = computeStraightLines(bundle, {
			rootPersonId: 'anc',
			direction: 'descendants',
			side: 'paternal',
			lineageSides: computeLineageSides(bundle, 'anc')
		});
		expect(descWithSide.lines.length).toBe(2);

		const leafDesc = computeStraightLines(bundle, {
			rootPersonId: 'grandB',
			direction: 'descendants'
		});
		expect(leafDesc.lines).toEqual([]);
	});

	test('orders aggregated places chronologically even when parent and child lifetimes overlap', () => {
		const places = [
			makePlace('pl-1900', 'Old Town', 10, 50),
			makePlace('pl-1930', 'Mid City', 11, 51),
			makePlace('pl-1980', 'Final Town', 12, 52)
		];
		const people = [
			makePerson('child', {
				generation: 0,
				birth: { raw: '1930', sortYear: 1930, qualifier: 'exact' },
				birthPlaceId: 'pl-1930'
			}),
			makePerson('parent', {
				generation: 1,
				birth: { raw: '1900', sortYear: 1900, qualifier: 'exact' },
				death: { raw: '1980', sortYear: 1980, qualifier: 'exact' },
				birthPlaceId: 'pl-1900',
				deathPlaceId: 'pl-1980'
			})
		];
		const bundle = makeBundle(people, [parentRel('r1', 'parent', 'child')], places);
		const res = computeStraightLines(bundle, { rootPersonId: 'child', direction: 'ancestors' });
		const fullLine = res.lines.find((l) => l.personIds.includes('parent'))!;
		expect(fullLine.places.map((p) => p.place.id)).toEqual(['pl-1900', 'pl-1930', 'pl-1980']);
	});

	test('handles dense asymmetric 15p/16m pedigrees, cycle admissibility, and 42-generation chains', () => {
		// Asymmetric dense pedigree: paternal side has depth 15, maternal side has depth 16.
		// Maternal filter must defer the shallower paternal side and return 50 maternal lines instead of 0.
		const densePeople: PublicPerson[] = [
			makePerson('n1', { generation: 0 }),
			makePerson('n2', { generation: 1, sex: 'M' }),
			makePerson('n3', { generation: 1, sex: 'F' })
		];
		const denseRels: Relationship[] = [
			parentRel('r2', 'n2', 'n1'),
			parentRel('r3', 'n3', 'n1')
		];
		let nextId = 4;
		const expandSide = (rootNodeId: string, startGen: number, maxGen: number) => {
			let frontier = [rootNodeId];
			for (let g = startGen; g <= maxGen; g++) {
				const next: string[] = [];
				for (const childId of frontier) {
					const a = `n${nextId++}`;
					const b = `n${nextId++}`;
					densePeople.push(makePerson(a, { generation: g }), makePerson(b, { generation: g }));
					denseRels.push(parentRel(`r_${a}`, a, childId), parentRel(`r_${b}`, b, childId));
					next.push(a, b);
				}
				frontier = next;
			}
		};
		expandSide('n2', 2, 15);
		expandSide('n3', 2, 16);

		const denseBundle = makeBundle(densePeople, denseRels);
		const denseRes = computeStraightLines(denseBundle, {
			rootPersonId: 'n1',
			direction: 'ancestors',
			maxLines: 50
		});
		expect(denseRes.lines.length).toBe(50);
		expect(denseRes.truncated).toBe(true);
		expect(denseRes.lines.every((l) => l.generations === 15)).toBe(true);

		const denseMaternal = computeStraightLines(denseBundle, {
			rootPersonId: 'n1',
			direction: 'ancestors',
			side: 'maternal',
			maxLines: 50
		});
		expect(denseMaternal.lines.length).toBe(50);
		expect(denseMaternal.truncated).toBe(true);
		expect(denseMaternal.lines.every((l) => l.generations === 16 && l.lineageSide === 'maternal')).toBe(
			true
		);

		// Cycle admissibility: a and b are redacted (so neither emits a 1-parent partial frontier);
		// only the 1-gen cycle-stopped line (r -> a -> r) beats the 2-gen line (r -> b -> c) when maxLines: 1.
		const cycBundle = makeBundle(
			[
				makePerson('r', { generation: 0 }),
				makePerson('a', { generation: 1, isRedactedPlaceholder: true }),
				makePerson('b', { generation: 1, isRedactedPlaceholder: true }),
				makePerson('c', { generation: 2 })
			],
			[
				parentRel('ra', 'a', 'r'),
				parentRel('ar', 'r', 'a'),
				parentRel('rb', 'b', 'r'),
				parentRel('bc', 'c', 'b')
			]
		);
		const cycTop = computeStraightLines(cycBundle, {
			rootPersonId: 'r',
			direction: 'ancestors',
			maxLines: 1
		});
		expect(cycTop.lines.length).toBe(1);
		expect(cycTop.lines[0]!.personIds).toEqual(['r', 'a']);
		expect(cycTop.lines[0]!.generations).toBe(1);

		// 42-generation chain is uncapped by default and reports truncation only when explicit maxDepth is hit
		const chainPeople: PublicPerson[] = [];
		const chainRels: Relationship[] = [];
		for (let i = 0; i <= 42; i++) {
			chainPeople.push(makePerson(`c${i}`, { generation: 42 - i }));
			if (i > 0) chainRels.push(parentRel(`cr${i}`, `c${i - 1}`, `c${i}`));
		}
		const chainBundle = makeBundle(chainPeople, chainRels);
		const fullChain = computeStraightLines(chainBundle, {
			rootPersonId: 'c0',
			direction: 'descendants'
		});
		expect(fullChain.truncated).toBe(false);
		expect(fullChain.lines.length).toBe(1);
		expect(fullChain.lines[0]!.generations).toBe(42);

		const cappedChain = computeStraightLines(chainBundle, {
			rootPersonId: 'c0',
			direction: 'descendants',
			maxDepth: 20
		});
		expect(cappedChain.truncated).toBe(true);
		expect(cappedChain.lines[0]!.generations).toBe(20);
	});

	test('respects living-person privacy redaction and stops cleanly on cycles', () => {
		const place = makePlace('pl-1', 'Secret Town', 0, 51);
		const people = [
			makePerson('root', { generation: 0 }),
			makePerson('redacted', {
				generation: 1,
				displayName: 'Living Person',
				isLiving: true,
				isRedactedPlaceholder: true,
				birthPlaceId: 'pl-1',
				epistemic: 'disputed'
			}),
			makePerson('cycA', { generation: 1 }),
			makePerson('cycB', { generation: 2 })
		];
		const rels = [
			parentRel('r1', 'redacted', 'root'),
			parentRel('r2', 'cycA', 'root'),
			parentRel('r3', 'cycB', 'cycA'),
			parentRel('r4', 'cycA', 'cycB') // synthetic cycle
		];
		const bundle = makeBundle(people, rels, [place]);

		const res = computeStraightLines(bundle, { rootPersonId: 'root', direction: 'ancestors' });
		const redactedLine = res.lines.find((l) => l.terminalPerson.id === 'redacted');
		expect(redactedLine).toBeDefined();
		expect(redactedLine!.missingParent).toBeNull();
		expect(redactedLine!.places).toEqual([]);

		const cycleLine = res.lines.find((l) => l.personIds.includes('cycB'));
		expect(cycleLine).toBeDefined();
		expect(cycleLine!.personIds).toEqual(['root', 'cycA', 'cycB']);
	});

	test('produces valid shortest-first lines on the bundled fictional demo archive', () => {
		const demo = createDemoBundle();
		const res = computeStraightLines(demo, {
			rootPersonId: demo.probandId,
			direction: 'ancestors'
		});

		expect(res.lines.length).toBeGreaterThan(0);
		for (let i = 1; i < res.lines.length; i++) {
			expect(res.lines[i]!.generations).toBeGreaterThanOrEqual(res.lines[i - 1]!.generations);
		}
	});
});
