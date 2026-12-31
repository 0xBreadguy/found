import { describe, expect, test } from 'bun:test';
import { createDemoBundle, type PublishedBundle, type PublicPerson, type Relationship } from '@found/core';
import {
	FAN_EQUAL_SLOT_MAX_GEN,
	buildFanArcTextPath,
	computeFanLabelLayout,
	computeTreeLayout,
	type TreeDisplayNode
} from '../src/lib/engine/tree-layout';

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

	test('keeps exact equal 2^gen slots for unbalanced fans up to 7 generations', () => {
		// Unbalanced 7-gen tree: father has 6 generations of pairs (deep), mother has 0 parents (leaf)
		const people: PublicPerson[] = [makePerson('root', 0), makePerson('f', 1), makePerson('m', 1)];
		const relationships: Relationship[] = [
			{ id: 'rf', fromId: 'f', toId: 'root', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
			{ id: 'rm', fromId: 'm', toId: 'root', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] }
		];
		let prevIds = ['f'];
		for (let g = 2; g <= FAN_EQUAL_SLOT_MAX_GEN; g++) {
			const nextIds: string[] = [];
			for (const childId of prevIds) {
				const p1 = `${childId}_a`;
				const p2 = `${childId}_b`;
				people.push(makePerson(p1, g), makePerson(p2, g));
				relationships.push(
					{ id: `r_${p1}`, fromId: p1, toId: childId, kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
					{ id: `r_${p2}`, fromId: p2, toId: childId, kind: 'biological_parent', epistemic: 'documented', sourceIds: [] }
				);
				if (nextIds.length < 4) nextIds.push(p1, p2);
			}
			prevIds = nextIds;
		}

		const layout = computeTreeLayout(makeBundle(people, relationships), {
			perspective: 'fan',
			rootPersonId: 'root',
			maxGenerationsUp: FAN_EQUAL_SLOT_MAX_GEN
		});

		expect(layout.maxGenerationUp).toBe(FAN_EQUAL_SLOT_MAX_GEN);
		const father = layout.nodes.find((n) => n.personId === 'f')!;
		const mother = layout.nodes.find((n) => n.personId === 'm')!;
		expect(father.fan!.proportional).toBe(false);
		expect(mother.fan!.proportional).toBe(false);
		// Equal slots: both father and mother get exactly π radians (180°)
		expect(father.fan!.endAngle - father.fan!.startAngle).toBeCloseTo(Math.PI, 6);
		expect(mother.fan!.endAngle - mother.fan!.startAngle).toBeCloseTo(Math.PI, 6);
		assertRingNonOverlapping(layout.nodes);
	});

	test('allocates proportional angular widths by known lines past generation 7 while keeping radial nesting and legibility floor', () => {
		// Deep 10-gen unbalanced tree:
		// father branches into 8 known terminal lines reaching gen 10; mother stops at gen 1 (1 known line)
		const people: PublicPerson[] = [makePerson('root', 0), makePerson('f', 1), makePerson('m', 1)];
		const relationships: Relationship[] = [
			{ id: 'rf', fromId: 'f', toId: 'root', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
			{ id: 'rm', fromId: 'm', toId: 'root', kind: 'biological_parent', epistemic: 'documented', sourceIds: [] }
		];
		let frontier = ['f'];
		for (let g = 2; g <= 10; g++) {
			const next: string[] = [];
			for (const cid of frontier) {
				if (g <= 4) {
					// Double for gens 2..4 -> 8 lines
					const a = `${cid}_a`;
					const b = `${cid}_b`;
					people.push(makePerson(a, g), makePerson(b, g));
					relationships.push(
						{ id: `r_${a}`, fromId: a, toId: cid, kind: 'biological_parent', epistemic: 'documented', sourceIds: [] },
						{ id: `r_${b}`, fromId: b, toId: cid, kind: 'biological_parent', epistemic: 'documented', sourceIds: [] }
					);
					next.push(a, b);
				} else {
					// Single-parent continuation from gen 5..10
					const a = `${cid}_p`;
					people.push(makePerson(a, g));
					relationships.push({
						id: `r_${a}`,
						fromId: a,
						toId: cid,
						kind: 'biological_parent',
						epistemic: 'documented',
						sourceIds: []
					});
					next.push(a);
				}
			}
			frontier = next;
		}

		const layout = computeTreeLayout(makeBundle(people, relationships), {
			perspective: 'fan',
			rootPersonId: 'root',
			maxGenerationsUp: 10
		});

		expect(layout.maxGenerationUp).toBe(10);
		assertRingNonOverlapping(layout.nodes);

		const father = layout.nodes.find((n) => n.personId === 'f')!;
		const mother = layout.nodes.find((n) => n.personId === 'm')!;
		expect(father.fan!.proportional).toBe(true);
		expect(father.fan!.knownLines).toBe(8);
		expect(mother.fan!.knownLines).toBe(1);

		const fatherSpan = father.fan!.endAngle - father.fan!.startAngle;
		const motherSpan = mother.fan!.endAngle - mother.fan!.startAngle;
		// 8:1 weight ratio -> father gets 8/9 of 2π, mother gets 1/9 of 2π (well above 20px floor)
		expect(fatherSpan).toBeCloseTo((Math.PI * 2 * 8) / 9, 4);
		expect(motherSpan).toBeCloseTo((Math.PI * 2 * 1) / 9, 4);
		expect(fatherSpan).toBeGreaterThan(motherSpan * 7);

		// Every parent slice sits radially inside its child's [startAngle, endAngle]
		const byOcc = new Map(layout.nodes.map((n) => [n.occurrenceId, n]));
		for (const node of layout.nodes) {
			if (node.generation <= 1 || !node.fan) continue;
			const child = byOcc.get(node.childOccurrenceIds[0]!)!;
			expect(node.fan.startAngle).toBeGreaterThanOrEqual(child.fan!.startAngle - 1e-9);
			expect(node.fan.endAngle).toBeLessThanOrEqual(child.fan!.endAngle + 1e-9);
		}
	});

	test('keeps sparse gen-11 continuation strictly nested inside its dense gen-10 child slice', () => {
		const people: PublicPerson[] = [makePerson('n1', 0)];
		const relationships: Relationship[] = [];
		for (let g = 1; g <= 10; g++) {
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
		// One sparse ancestor beyond the dense 10-gen ring
		people.push(makePerson('extra11', 11));
		relationships.push({
			id: 'rextra11',
			fromId: 'extra11',
			toId: 'n1024',
			kind: 'biological_parent',
			epistemic: 'documented',
			sourceIds: []
		});

		const layout = computeTreeLayout(makeBundle(people, relationships), {
			perspective: 'fan',
			rootPersonId: 'n1',
			maxGenerationsUp: 11
		});

		assertRingNonOverlapping(layout.nodes);
		const parent11 = layout.nodes.find((n) => n.personId === 'extra11')!;
		const child10 = layout.nodes.find((n) => n.personId === 'n1024')!;
		expect(parent11.fan!.startAngle).toBeGreaterThanOrEqual(child10.fan!.startAngle - 1e-9);
		expect(parent11.fan!.endAngle).toBeLessThanOrEqual(child10.fan!.endAngle + 1e-9);
	});

	test('builds upright curved ring labels on wide slices and falls back cleanly to radial or hidden on narrow slices', () => {
		const topWideFan = {
			innerRadius: 146,
			outerRadius: 224,
			startAngle: -Math.PI * 0.75,
			endAngle: -Math.PI * 0.25,
			midAngle: -Math.PI * 0.5, // 12 o'clock (top half)
			slotIndex: 0,
			slotCount: 4
		};
		const bottomWideFan = {
			innerRadius: 146,
			outerRadius: 224,
			startAngle: Math.PI * 0.25,
			endAngle: Math.PI * 0.75,
			midAngle: Math.PI * 0.5, // 6 o'clock (bottom half)
			slotIndex: 2,
			slotCount: 4
		};
		const narrowRadialFan = {
			innerRadius: 458,
			outerRadius: 536,
			startAngle: 0,
			endAngle: 0.04, // ~20px arc at r=497, fits radially in 78px ring at k=1
			midAngle: 0.02,
			slotIndex: 0,
			slotCount: 128
		};
		const tinyFan = {
			innerRadius: 614,
			outerRadius: 692,
			startAngle: 0,
			endAngle: 0.005, // ~3px arc -> should be skipped cleanly
			midAngle: 0.0025,
			slotIndex: 0,
			slotCount: 512
		};

		const placements = computeFanLabelLayout(
			[
				{
					id: 'top',
					fan: topWideFan,
					x: 0,
					y: -185,
					fullName: 'Eleanor Vance',
					shortName: 'E. Vance',
					dark: true,
					isMarquee: false
				},
				{
					id: 'bottom',
					fan: bottomWideFan,
					x: 0,
					y: 185,
					fullName: 'Arthur Mercer',
					shortName: 'A. Mercer',
					dark: false,
					isMarquee: true
				},
				{
					id: 'radial',
					fan: narrowRadialFan,
					x: 497,
					y: 10,
					fullName: 'Long Ancestor Name',
					shortName: 'A. Name',
					dark: false,
					isMarquee: false
				},
				{
					id: 'tiny',
					fan: tinyFan,
					x: 653,
					y: 1,
					fullName: 'Hidden',
					shortName: 'Hidden',
					dark: false,
					isMarquee: false
				}
			],
			1
		);

		const top = placements.find((p) => p.id === 'top')!;
		const bottom = placements.find((p) => p.id === 'bottom')!;
		const radial = placements.find((p) => p.id === 'radial')!;
		const tiny = placements.find((p) => p.id === 'tiny');

		expect(top.mode).toBe('curved');
		expect(top.uprightReversed).toBe(false);
		expect(top.arcPath).toContain('A185.000 185.000 0 0 1 ');

		expect(bottom.mode).toBe('curved');
		expect(bottom.uprightReversed).toBe(true);
		expect(bottom.arcPath).toContain('A185.000 185.000 0 0 0 ');
		expect(bottom.fontSizeWorld).toBe(12.5);

		expect(radial.mode).toBe('radial');
		expect(radial.text).toBe('A. Name');
		expect(tiny).toBeUndefined();

		expect(buildFanArcTextPath(topWideFan, 0.02)?.reversed).toBe(false);
		expect(buildFanArcTextPath(bottomWideFan, 0.02)?.reversed).toBe(true);
	});
});
