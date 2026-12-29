import type { PublishedBundle, PublicPerson, RelationshipKind } from '@found/core/schema';

export type LineageSide = 'paternal' | 'maternal';

export interface LineageSideIndex {
	rootPersonId: string;
	fatherId: string | null;
	motherId: string | null;
	/** Person IDs on the paternal side (paternal ancestors + exclusive paternal collaterals/spouses). */
	paternalIds: ReadonlySet<string>;
	/** Person IDs on the maternal side (maternal ancestors + exclusive maternal collaterals/spouses). */
	maternalIds: ReadonlySet<string>;
}

const PARENT_RANK: Record<RelationshipKind, number> = {
	biological_parent: 0,
	adoptive_parent: 1,
	step_parent: 2,
	spouse: 99,
	partner: 99
};

function resolveParentSides(
	bundle: PublishedBundle,
	rootId: string,
	peopleById: Map<string, PublicPerson>,
	parentsByChild: Map<string, string[]>
): { fatherId: string | null; motherId: string | null } {
	const directParents = parentsByChild.get(rootId) ?? [];
	if (directParents.length === 0) return { fatherId: null, motherId: null };

	let fatherId: string | null = null;
	let motherId: string | null = null;

	const rootPerson = peopleById.get(rootId);
	const rootAhn =
		typeof rootPerson?.ahnentafel === 'number' && rootPerson.ahnentafel >= 1
			? rootPerson.ahnentafel
			: rootId === bundle.probandId
				? 1
				: undefined;

	const classify = (pid: string): LineageSide | null => {
		const person = peopleById.get(pid);
		if (!person) return null;
		if (person.sex === 'M') return 'paternal';
		if (person.sex === 'F') return 'maternal';
		// Redacted living parents strip `sex` during privacy projection, but keep `ahnentafel`
		// (2 * a = father, 2 * a + 1 = mother) when numbered from the proband.
		if (rootAhn !== undefined) {
			if (person.ahnentafel === rootAhn * 2) return 'paternal';
			if (person.ahnentafel === rootAhn * 2 + 1) return 'maternal';
			// Fallback to grandparents' Ahnentafel slots if parent itself wasn't numbered.
			for (const gpId of parentsByChild.get(pid) ?? []) {
				const gpAhn = peopleById.get(gpId)?.ahnentafel;
				if (gpAhn === rootAhn * 4 || gpAhn === rootAhn * 4 + 1) return 'paternal';
				if (gpAhn === rootAhn * 4 + 2 || gpAhn === rootAhn * 4 + 3) return 'maternal';
			}
		}
		return null;
	};

	const unresolved: string[] = [];
	for (const pid of directParents) {
		const side = classify(pid);
		if (side === 'paternal' && !fatherId) {
			fatherId = pid;
		} else if (side === 'maternal' && !motherId) {
			motherId = pid;
		} else if (side === null) {
			unresolved.push(pid);
		}
	}

	// If exactly two parents exist and one was classified while the other has unknown/redacted
	// sex (never overriding an explicit same-sex parent), assign the complementary side.
	if (directParents.length === 2 && unresolved.length === 1) {
		const other = peopleById.get(unresolved[0]!);
		if (!other?.sex || other.sex === 'U') {
			if (fatherId && !motherId) motherId = unresolved[0]!;
			else if (motherId && !fatherId) fatherId = unresolved[0]!;
		}
	}

	return { fatherId, motherId };
}

function collectAncestors(
	startId: string | null,
	parentsByChild: Map<string, string[]>
): Set<string> {
	const result = new Set<string>();
	if (!startId) return result;
	const stack = [startId];
	while (stack.length > 0) {
		const id = stack.pop()!;
		if (result.has(id)) continue;
		result.add(id);
		for (const parentId of parentsByChild.get(id) ?? []) {
			if (!result.has(parentId)) stack.push(parentId);
		}
	}
	return result;
}

function expandSide(
	parentId: string | null,
	ownAncestors: Set<string>,
	otherAncestors: Set<string>,
	rootId: string,
	rootParents: Set<string>,
	childrenByParent: Map<string, string[]>,
	spousesByPerson: Map<string, string[]>
): Set<string> {
	const side = new Set<string>(ownAncestors);
	if (!parentId) return side;

	// Descend only from ancestors exclusive to this side (never from shared pedigree-collapse
	// ancestors, and never across the focal root or opposite-side ancestors) so aunts, uncles,
	// cousins, and half-siblings stay on their true side without leaking across pedigree collapse.
	const queue: string[] = [];
	const seenDown = new Set<string>();
	for (const ancId of ownAncestors) {
		if (otherAncestors.has(ancId)) continue;
		queue.push(ancId);
		seenDown.add(ancId);
	}

	while (queue.length > 0) {
		const curr = queue.pop()!;
		for (const childId of childrenByParent.get(curr) ?? []) {
			if (childId === rootId || otherAncestors.has(childId) || seenDown.has(childId)) continue;
			seenDown.add(childId);
			side.add(childId);
			queue.push(childId);
		}
	}

	// Include spouses of non-root-parent relatives on this side (e.g. an aunt's husband),
	// excluding the root, the root's parents, and opposite-side direct ancestors.
	for (const id of [...side]) {
		if (id === parentId || otherAncestors.has(id)) continue;
		for (const spouseId of spousesByPerson.get(id) ?? []) {
			if (spouseId === rootId || rootParents.has(spouseId) || otherAncestors.has(spouseId)) continue;
			side.add(spouseId);
		}
	}

	return side;
}

/**
 * Structurally partitions an archive into paternal and maternal sides by walking
 * upstream (and safely collecting exclusive collaterals) from the active root
 * person's parents in the relationship graph. Language-independent and resilient
 * to missing/single parents and pedigree collapse.
 */
export function computeLineageSides(
	bundle: PublishedBundle,
	rootPersonId?: string
): LineageSideIndex {
	const peopleById = new Map<string, PublicPerson>();
	for (const p of bundle.people) peopleById.set(p.id, p);

	const rootId =
		rootPersonId && peopleById.has(rootPersonId)
			? rootPersonId
			: peopleById.has(bundle.probandId)
				? bundle.probandId
				: (bundle.people[0]?.id ?? '');

	const empty: LineageSideIndex = {
		rootPersonId: rootId,
		fatherId: null,
		motherId: null,
		paternalIds: new Set(),
		maternalIds: new Set()
	};
	if (!rootId) return empty;

	const parentLinks = new Map<string, Array<{ id: string; rank: number }>>();
	const childrenByParent = new Map<string, string[]>();
	const spousesByPerson = new Map<string, string[]>();

	for (const rel of bundle.relationships) {
		if (!peopleById.has(rel.fromId) || !peopleById.has(rel.toId)) continue;
		if (rel.kind === 'spouse' || rel.kind === 'partner') {
			const a = spousesByPerson.get(rel.fromId) ?? [];
			if (!a.includes(rel.toId)) a.push(rel.toId);
			spousesByPerson.set(rel.fromId, a);
			const b = spousesByPerson.get(rel.toId) ?? [];
			if (!b.includes(rel.fromId)) b.push(rel.fromId);
			spousesByPerson.set(rel.toId, b);
			continue;
		}
		const pList = parentLinks.get(rel.toId) ?? [];
		if (!pList.some((item) => item.id === rel.fromId)) {
			pList.push({ id: rel.fromId, rank: PARENT_RANK[rel.kind] ?? 50 });
			parentLinks.set(rel.toId, pList);
		}
		const cList = childrenByParent.get(rel.fromId) ?? [];
		if (!cList.includes(rel.toId)) cList.push(rel.toId);
		childrenByParent.set(rel.fromId, cList);
	}

	const parentsByChild = new Map<string, string[]>();
	for (const [childId, list] of parentLinks) {
		list.sort((a, b) => a.rank - b.rank);
		parentsByChild.set(
			childId,
			list.map((item) => item.id)
		);
	}

	const { fatherId, motherId } = resolveParentSides(bundle, rootId, peopleById, parentsByChild);
	if (!fatherId && !motherId) return empty;

	const paternalAncestors = collectAncestors(fatherId, parentsByChild);
	const maternalAncestors = collectAncestors(motherId, parentsByChild);
	const rootParents = new Set(parentsByChild.get(rootId) ?? []);

	const paternalIds = expandSide(
		fatherId,
		paternalAncestors,
		maternalAncestors,
		rootId,
		rootParents,
		childrenByParent,
		spousesByPerson
	);
	const maternalIds = expandSide(
		motherId,
		maternalAncestors,
		paternalAncestors,
		rootId,
		rootParents,
		childrenByParent,
		spousesByPerson
	);

	return {
		rootPersonId: rootId,
		fatherId,
		motherId,
		paternalIds,
		maternalIds
	};
}

export function matchesLineageSide(
	personId: string,
	side: LineageSide | null | undefined,
	index: LineageSideIndex | null | undefined
): boolean {
	if (!side) return true;
	if (!index) return false;
	return side === 'paternal' ? index.paternalIds.has(personId) : index.maternalIds.has(personId);
}
