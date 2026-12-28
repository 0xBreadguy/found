import type { PublicPerson } from '@found/core/schema';
import type { TreeDisplayNode, TreePerspective } from '$lib/engine';

export type MissingParentRole = 'father' | 'mother' | 'parent';

export interface MissingParentSlot {
	role: MissingParentRole;
	/** Compact chip label rendered on the tree card edge (e.g. "Father", "Mother", "Parents"). */
	chipLabel: string;
	/** Phrase for tooltips and accessible labels (e.g. "father", "mother", "parents"). */
	roleLabel: string;
	/** True when one parent is already recorded and only the second parent is missing. */
	hasOneParent: boolean;
}

/**
 * Maximum generation distance from the focal root where subtle missing-parent
 * affordances are shown, keeping deep sparse trees calm and uncluttered.
 */
export const MAX_MISSING_PARENT_GEN = 4;

/**
 * Determines whether a visible tree card should offer a subtle tappable
 * "suggest missing parent" chip. Only applies in Pedigree / Hourglass views,
 * within recent generations, on non-repeat, non-redacted ancestor/root cards
 * that are not already hiding recorded parents beyond the active depth window.
 */
export function getMissingParentSlot(options: {
	mode: TreePerspective;
	node: TreeDisplayNode;
	beyondCount: number;
	knownParentIds: readonly string[];
	peopleById: ReadonlyMap<string, PublicPerson>;
	maxGeneration?: number;
}): MissingParentSlot | null {
	const { mode, node, beyondCount, knownParentIds, peopleById } = options;
	const maxGen = options.maxGeneration ?? MAX_MISSING_PARENT_GEN;

	if (mode !== 'pedigree' && mode !== 'hourglass') return null;
	if (node.side !== 'root' && node.side !== 'ancestor') return null;
	if (node.isRepeatOccurrence) return null;
	if (node.person.isRedactedPlaceholder) return null;
	if (beyondCount > 0) return null;
	if (node.generation < 0 || node.generation > maxGen) return null;

	const uniqueParents = Array.from(new Set(knownParentIds));
	if (uniqueParents.length >= 2) return null;

	if (uniqueParents.length === 1) {
		const onlyParent = peopleById.get(uniqueParents[0]!);
		if (onlyParent?.sex === 'M') {
			return {
				role: 'mother',
				chipLabel: 'Mother',
				roleLabel: 'mother',
				hasOneParent: true
			};
		}
		if (onlyParent?.sex === 'F') {
			return {
				role: 'father',
				chipLabel: 'Father',
				roleLabel: 'father',
				hasOneParent: true
			};
		}
		return {
			role: 'parent',
			chipLabel: 'Parent',
			roleLabel: 'other parent',
			hasOneParent: true
		};
	}

	return {
		role: 'parent',
		chipLabel: 'Parents',
		roleLabel: 'parents',
		hasOneParent: false
	};
}
