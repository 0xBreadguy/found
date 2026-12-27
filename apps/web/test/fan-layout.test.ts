import { describe, expect, test } from 'bun:test';
import { createDemoBundle, type PublishedBundle, type PublicPerson, type Relationship } from '@found/core';
import { computeTreeLayout, type TreeDisplayNode } from '../src/lib/engine/tree-layout';

function makePerson(id: string, generation: number, name = `Person ${id}`): PublicPerson {
	return {
		id,
		displayName: name,
		givenName: name,
		surname: 'Line',
		generation,
		epistemic: 'documented',
		researchStatus: 'complete',
		confidence: 'high',
		sourceIds: [],
		isLiving: false
	};
}

function makeBundle(people: PublicPerson[], relationships: Relationship[]): PublishedBundle {
	const demo = createDemoBundle();
	return {
		...demo,
		probandId: people[0]!.id,
		people,
		relationships,
		events: [],
		corridors: [],
		mysteries: [],
		stories: []
	};
}

function assertRingNonOverlapping(nodes: TreeDisplayNode[], sweep = Math.PI * 2) {
	const byGen = new Map<number, TreeDisplayNode[]>();
	for (const n of nodes) {
		if (n.generation === 0 || !n.fan) continue;
		const list = byGen.get(n.generation) ?? [];
		list.push(n);
		byGen.set(n.generation, list);
	}
	const eps = 1e-9;
	for (const [, ring] of byGen) {
		ring.sort((a, b) => a.fan!.startAngle - b.fan!.startAngle);
		for (let i = 0; i < ring.length; i++) {
			const curr = ring[i]!.fan!;
			expect(Number.isFinite(curr.startAngle)).toBe(true);
			expect(Number.isFinite(curr.endAngle)).toBe(true);
			expect(curr.endAngle).toBeGreaterThan(curr.startAngle);
			if (i > 0) {
				const prev = ring[i - 1]!.fan!;
				expect(curr.startAngle).toBeGreaterThanOrEqual(prev.endAngle - eps);
			}
		}
		if (ring.length >= 2 && sweep >= Math.PI * 2 - 1e-6) {
			const first = ring[0]!.fan!;
			const last = ring[ring.length - 1]!.fan!;
			expect(last.endAngle).toBeLessThanOrEqual(first.startAngle + sweep + eps);
		}
	}
}

describe('uncapped fan chart layout', () => {
	test('scales past 13 and 31 generations without capping or 31-bit shift overflow', () => {
		const depth = 35;
		const people: PublicPerson[] = [];
		const relationships: Relationship[] = [];
		for (let g = 0; g <= depth; g++) {
			people.push(makePerson(`p${g}`, g));
			if (g > 0) {
				relationships.push({
					id: `r${g}`,
					fromId: `p${g}`,
					toId: `p${g - 1}`,
					kind: 'biological_parent',
					epistemic: 'documented',
					sourceIds: []
				});
			}
		}

		const layout = computeTreeLayout(makeBundle(people, relationships), {
			perspective: 'fan',
			rootPersonId: 'p0',
			maxGenerationsUp: depth
		});

		expect(layout.maxGenerationUp).toBe(depth);
		expect(layout.nodes.length).toBe(depth + 1);
		assertRingNonOverlapping(layout.nodes);

		// Deep sparse outer wedge stays visible (~20px arc) without overflowing
		const outer = layout.nodes.find((n) => n.personId === `p${depth}`)!;
		const fan = outer.fan!;
		const midR = (fan.innerRadius + fan.outerRadius) / 2;
		const arcPx = (fan.endAngle - fan.startAngle) * midR;
		expect(arcPx).toBeGreaterThanOrEqual(19.5);
	});

	test('keeps dense rings past generation 8 completely overlap-free', () => {
		const depth = 9; // 2^9 = 512 outer ancestors
		const people: PublicPerson[] = [makePerson('n1', 0)];
		const relationships: Relationship[] = [];
		for (let g = 1; g <= depth; g++) {
			const start = 1 << g;
			const end = (1 << (g + 1)) - 1;
			for (let idx = start; idx <= end; idx++) {
				people.push(makePerson(`n${idx}`, g));
				relationships.push({
					id: `r${idx}`,
					fromId: `n${idx}`,
					toId: `n${Math.floor(idx / 2)}`,
					kind: 'biological_parent',
					epistemic: 'documented',
					sourceIds: []
				});
			}
		}

		const layout = computeTreeLayout(makeBundle(people, relationships), {
			perspective: 'fan',
			rootPersonId: 'n1',
			maxGenerationsUp: depth
		});

		expect(layout.maxGenerationUp).toBe(depth);
		expect(layout.nodes.filter((n) => n.generation === depth).length).toBe(512);
		assertRingNonOverlapping(layout.nodes);
	});

	test('widens sparse outer couples into empty adjacent space without touching or overlapping', () => {
		const people: PublicPerson[] = [];
		const relationships: Relationship[] = [];
		for (let g = 0; g <= 11; g++) {
			people.push(makePerson(`p${g}`, g));
			if (g > 0) {
				relationships.push({
					id: `r${g}`,
					fromId: `p${g}`,
					toId: `p${g - 1}`,
					kind: 'biological_parent',
					epistemic: 'documented',
					sourceIds: []
				});
			}
		}
		// Add both parents at generation 12 to form an adjacent sparse pair
		people.push(makePerson('f12', 12, 'Father 12'), makePerson('m12', 12, 'Mother 12'));
		relationships.push(
			{ id: 'rf12', fromId: 'f12', toId: 'p11', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
			{ id: 'rm12', fromId: 'm12', toId: 'p11', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] }
		);

		const layout = computeTreeLayout(makeBundle(people, relationships), {
			perspective: 'fan',
			rootPersonId: 'p0',
			maxGenerationsUp: 12
		});

		const ring12 = layout.nodes
			.filter((n) => n.generation === 12)
			.sort((a, b) => a.fan!.startAngle - b.fan!.startAngle);
		expect(ring12.length).toBe(2);
		assertRingNonOverlapping(layout.nodes);

		for (const n of ring12) {
			const fan = n.fan!;
			const midR = (fan.innerRadius + fan.outerRadius) / 2;
			expect((fan.endAngle - fan.startAngle) * midR).toBeGreaterThanOrEqual(19.5);
		}
		expect(ring12[1]!.fan!.startAngle).toBeGreaterThanOrEqual(ring12[0]!.fan!.endAngle - 1e-9);
	});

	test('respects partial semicircle sweep bounds and never re-expands repeat ancestors', () => {
		// Pedigree collapse: shared ancestor `shared` is at gen 2 (father's side) AND gen 3 (mother's side),
		// with an upstream parent `upstream` who must only appear once (above the shallowest occurrence).
		const people = [
			makePerson('root', 0),
			makePerson('f', 1),
			makePerson('m', 1),
			makePerson('shared', 2),
			makePerson('mgf', 2),
			makePerson('upstream', 3)
		];
		const relationships: Relationship[] = [
			{ id: 'r1', fromId: 'f', toId: 'root', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
			{ id: 'r2', fromId: 'm', toId: 'root', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
			{ id: 'r3', fromId: 'shared', toId: 'f', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
			{ id: 'r4', fromId: 'mgf', toId: 'm', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
			{ id: 'r5', fromId: 'shared', toId: 'mgf', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
			{ id: 'r6', fromId: 'upstream', toId: 'shared', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] }
		];

		const start = -Math.PI;
		const sweep = Math.PI;
		const layout = computeTreeLayout(makeBundle(people, relationships), {
			perspective: 'fan',
			rootPersonId: 'root',
			maxGenerationsUp: 10,
			fanStartAngle: start,
			fanSweepRadians: sweep
		});

		assertRingNonOverlapping(layout.nodes, sweep);
		for (const n of layout.nodes) {
			if (n.generation === 0 || !n.fan) continue;
			expect(n.fan.startAngle).toBeGreaterThanOrEqual(start - 1e-9);
			expect(n.fan.endAngle).toBeLessThanOrEqual(start + sweep + 1e-9);
		}

		const sharedNodes = layout.nodes.filter((n) => n.personId === 'shared');
		expect(sharedNodes.length).toBe(2);
		const primary = sharedNodes.find((n) => !n.isRepeatOccurrence)!;
		const repeat = sharedNodes.find((n) => n.isRepeatOccurrence)!;
		expect(primary.generation).toBe(2);
		expect(repeat.generation).toBe(3);
		expect(repeat.parentOccurrenceIds.length).toBe(0);
		expect(layout.nodes.filter((n) => n.personId === 'upstream').length).toBe(1);
	});
});
