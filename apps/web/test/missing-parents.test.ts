import { describe, expect, test } from 'bun:test';
import type { PublicPerson } from '@found/core/schema';
import type { TreeDisplayNode } from '../src/lib/engine/tree-layout';
import { getMissingParentSlot } from '../src/lib/ui/missing-parents';

function person(id: string, overrides: Partial<PublicPerson> = {}): PublicPerson {
	return {
		id,
		displayName: id,
		epistemic: 'documented',
		researchStatus: 'partial',
		confidence: 'medium',
		sourceIds: [],
		isLiving: false,
		...overrides
	};
}

function node(p: PublicPerson, overrides: Partial<TreeDisplayNode> = {}): TreeDisplayNode {
	return {
		occurrenceId: `occ:${p.id}`,
		personId: p.id,
		person: p,
		generation: 1,
		depth: 1,
		x: 0,
		y: 0,
		width: 220,
		height: 76,
		isRepeatOccurrence: false,
		parentOccurrenceIds: [],
		childOccurrenceIds: [],
		spouseOccurrenceIds: [],
		side: 'ancestor',
		...overrides
	};
}

describe('tappable missing-parent ancestor slots', () => {
	const father = person('f', { sex: 'M' });
	const mother = person('m', { sex: 'F' });
	const unknownParent = person('u', { sex: 'U' });
	const subject = person('s', { sex: 'F' });
	const redacted = person('r', { isLiving: true, isRedactedPlaceholder: true });
	const peopleById = new Map<string, PublicPerson>([
		['f', father],
		['m', mother],
		['u', unknownParent],
		['s', subject],
		['r', redacted]
	]);

	test('offers Parents when 0 parents are known, Mother when only father is known, and Father when only mother is known', () => {
		expect(
			getMissingParentSlot({
				mode: 'hourglass',
				node: node(subject, { generation: 2 }),
				beyondCount: 0,
				knownParentIds: [],
				peopleById
			})
		).toEqual({ role: 'parent', chipLabel: 'Parents', roleLabel: 'parents', hasOneParent: false });

		expect(
			getMissingParentSlot({
				mode: 'pedigree',
				node: node(subject, { generation: 2 }),
				beyondCount: 0,
				knownParentIds: ['f'],
				peopleById
			})
		).toEqual({ role: 'mother', chipLabel: 'Mother', roleLabel: 'mother', hasOneParent: true });

		expect(
			getMissingParentSlot({
				mode: 'pedigree',
				node: node(subject, { generation: 2 }),
				beyondCount: 0,
				knownParentIds: ['m'],
				peopleById
			})
		).toEqual({ role: 'father', chipLabel: 'Father', roleLabel: 'father', hasOneParent: true });

		expect(
			getMissingParentSlot({
				mode: 'pedigree',
				node: node(subject, { generation: 2 }),
				beyondCount: 0,
				knownParentIds: ['u'],
				peopleById
			})
		).toEqual({ role: 'parent', chipLabel: 'Parent', roleLabel: 'other parent', hasOneParent: true });
	});

	test('stays quiet when both parents exist, parents are beyond the depth window, or node is deep/repeat/redacted/descendant', () => {
		expect(
			getMissingParentSlot({
				mode: 'hourglass',
				node: node(subject, { generation: 2 }),
				beyondCount: 0,
				knownParentIds: ['f', 'm'],
				peopleById
			})
		).toBeNull();

		expect(
			getMissingParentSlot({
				mode: 'hourglass',
				node: node(subject, { generation: 2 }),
				beyondCount: 3,
				knownParentIds: [],
				peopleById
			})
		).toBeNull();

		expect(
			getMissingParentSlot({
				mode: 'hourglass',
				node: node(subject, { generation: 5 }),
				beyondCount: 0,
				knownParentIds: [],
				peopleById
			})
		).toBeNull();

		expect(
			getMissingParentSlot({
				mode: 'hourglass',
				node: node(subject, { isRepeatOccurrence: true }),
				beyondCount: 0,
				knownParentIds: [],
				peopleById
			})
		).toBeNull();

		expect(
			getMissingParentSlot({
				mode: 'hourglass',
				node: node(redacted),
				beyondCount: 0,
				knownParentIds: [],
				peopleById
			})
		).toBeNull();

		expect(
			getMissingParentSlot({
				mode: 'descendant',
				node: node(subject, { side: 'descendant' }),
				beyondCount: 0,
				knownParentIds: [],
				peopleById
			})
		).toBeNull();
	});
});
