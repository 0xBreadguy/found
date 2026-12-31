import type {
	EpistemicGrade,
	Place,
	PublicPerson,
	PublishedBundle,
	RelationshipKind
} from '@found/core/schema';
import {
	computeLineageSides,
	matchesLineageSide,
	type LineageSide,
	type LineageSideIndex
} from './lineage-sides';
import { buildPersonYearSpans, matchesPersonYearRange } from './person-spans';

export type StraightLinesDirection = 'ancestors' | 'descendants';

export type MissingParentRole = 'father' | 'mother' | 'parent';

export interface StraightLineMissingParent {
	role: MissingParentRole;
	knownParentCount: 0 | 1;
}

export interface StraightLineStep {
	fromPersonId: string;
	toPersonId: string;
	kind: RelationshipKind;
	epistemic: EpistemicGrade;
}

export interface StraightLinePlace {
	place: Place;
	personIds: string[];
	earliestYear?: number;
	latestYear?: number;
}

export interface StraightLine {
	id: string;
	direction: StraightLinesDirection;
	/** Ordered from focal root [0] outward to the terminal ancestor or leaf descendant. */
	personIds: string[];
	people: PublicPerson[];
	steps: StraightLineStep[];
	/** Number of generational hops from focal root (0 when root itself is an open frontier). */
	generations: number;
	/** End of this direct line (person with missing parent(s) in ancestor mode, or leaf descendant). */
	terminalPerson: PublicPerson;
	/** Missing parent info at the end of an ancestor line (null for descendants, redacted placeholders, or cycles). */
	missingParent: StraightLineMissingParent | null;
	/** True when this ancestor line ends at a person who has 1 known parent and 1 missing parent. */
	isPartialFrontier: boolean;
	/** Structural side for ancestor lines; null for descendants (who descend from both parents). */
	lineageSide: LineageSide | null;
	/** Unique geocoded places along this line in chronological order (oldest -> newest). */
	places: StraightLinePlace[];
	earliestYear?: number;
	latestYear?: number;
}

export interface StraightLinesOptions {
	rootPersonId: string;
	direction?: StraightLinesDirection;
	/** Maximum number of matching lines to return (shortest first). */
	maxLines?: number;
	/** Optional explicit generation depth cap; omitted means uncapped (cycle-guarded). */
	maxDepth?: number;
	branch?: string | null;
	side?: LineageSide | null;
	lineageSides?: LineageSideIndex | null;
	yearRange?: [number, number] | null;
	epistemic?: EpistemicGrade | null;
}

export interface StraightLinesResult {
	rootPersonId: string;
	direction: StraightLinesDirection;
	lines: StraightLine[];
	totalUnfiltered: number;
	truncated: boolean;
}

interface ParentEdge {
	parentId: string;
	kind: RelationshipKind;
	epistemic: EpistemicGrade;
}

interface ChildEdge {
	childId: string;
	kind: RelationshipKind;
	epistemic: EpistemicGrade;
}

const PARENT_KINDS = new Set<RelationshipKind>([
	'biological_parent',
	'adoptive_parent',
	'step_parent'
]);

function parentKindRank(kind: RelationshipKind): number {
	if (kind === 'biological_parent') return 0;
	if (kind === 'adoptive_parent') return 1;
	return 2;
}

function sexRank(sex?: 'M' | 'F' | 'U'): number {
	if (sex === 'M') return 0;
	if (sex === 'F') return 1;
	return 2;
}

function personSortYear(person: PublicPerson | undefined): number | undefined {
	if (!person || person.isRedactedPlaceholder) return undefined;
	return (
		person.birth?.sortYear ??
		person.birth?.earliestYear ??
		person.death?.sortYear ??
		person.death?.latestYear
	);
}

function inferMissingParent(
	person: PublicPerson,
	knownParents: readonly ParentEdge[],
	peopleById: ReadonlyMap<string, PublicPerson>
): StraightLineMissingParent | null {
	if (person.isRedactedPlaceholder) return null;
	if (knownParents.length >= 2) return null;
	if (knownParents.length === 0) {
		return { role: 'parent', knownParentCount: 0 };
	}
	const only = peopleById.get(knownParents[0]!.parentId);
	if (only?.sex === 'M') return { role: 'mother', knownParentCount: 1 };
	if (only?.sex === 'F') return { role: 'father', knownParentCount: 1 };
	return { role: 'parent', knownParentCount: 1 };
}

function inferAncestorLineSide(
	personIds: readonly string[],
	missingParent: StraightLineMissingParent | null,
	sides: LineageSideIndex
): LineageSide | null {
	if (personIds.length >= 2) {
		const firstAnc = personIds[1]!;
		if (firstAnc === sides.fatherId) return 'paternal';
		if (firstAnc === sides.motherId) return 'maternal';
		const inPat = sides.paternalIds.has(firstAnc);
		const inMat = sides.maternalIds.has(firstAnc);
		if (inPat && !inMat) return 'paternal';
		if (inMat && !inPat) return 'maternal';
		return null;
	}
	if (missingParent?.role === 'father') return 'paternal';
	if (missingParent?.role === 'mother') return 'maternal';
	return null;
}

/**
 * Computes the exact minimum hops from every node to its nearest terminal/frontier
 * node via reverse multi-source BFS in O(V + E). Used as an admissible heuristic
 * for bucketed shortest-first expansion so deep dense pedigrees emit their shortest
 * lines immediately without exhausting the path budget on internal nodes.
 */
function computeMinFrontierDistance(
	peopleById: ReadonlyMap<string, PublicPerson>,
	direction: StraightLinesDirection,
	parentsByChild: ReadonlyMap<string, ParentEdge[]>,
	childrenByParent: ReadonlyMap<string, ChildEdge[]>
): Map<string, number> {
	const dist = new Map<string, number>();
	const queue: string[] = [];

	// Peel acyclic nodes (outDegree === 0) so any node involved in a cycle
	// is seeded at distance 0, keeping the lower-bound heuristic admissible even on cyclic data.
	const outDegree = new Map<string, number>();
	const peelQueue: string[] = [];
	for (const id of peopleById.keys()) {
		const deg =
			direction === 'ancestors'
				? (parentsByChild.get(id)?.length ?? 0)
				: (childrenByParent.get(id)?.length ?? 0);
		outDegree.set(id, deg);
		if (deg === 0) peelQueue.push(id);
	}
	let peelHead = 0;
	while (peelHead < peelQueue.length) {
		const curr = peelQueue[peelHead++]!;
		const predecessors =
			direction === 'ancestors'
				? (childrenByParent.get(curr) ?? []).map((e) => e.childId)
				: (parentsByChild.get(curr) ?? []).map((e) => e.parentId);
		for (const pred of predecessors) {
			const nextDeg = (outDegree.get(pred) ?? 0) - 1;
			outDegree.set(pred, nextDeg);
			if (nextDeg === 0) peelQueue.push(pred);
		}
	}

	for (const [id, person] of peopleById) {
		if ((outDegree.get(id) ?? 0) > 0) {
			// Member of (or blocked by) a directed cycle: can terminate at distance 0
			dist.set(id, 0);
			queue.push(id);
			continue;
		}
		if (direction === 'ancestors') {
			const parents = parentsByChild.get(id) ?? [];
			// 0-parent dead-end, or non-redacted 1-parent partial frontier
			if (parents.length === 0 || (parents.length === 1 && !person.isRedactedPlaceholder)) {
				dist.set(id, 0);
				queue.push(id);
			}
		} else {
			const children = childrenByParent.get(id) ?? [];
			if (children.length === 0) {
				dist.set(id, 0);
				queue.push(id);
			}
		}
	}

	let head = 0;
	while (head < queue.length) {
		const curr = queue[head++]!;
		const d = dist.get(curr)!;
		if (direction === 'ancestors') {
			// Reverse edge of child -> parent is parent -> child
			for (const cEdge of childrenByParent.get(curr) ?? []) {
				if (!dist.has(cEdge.childId)) {
					dist.set(cEdge.childId, d + 1);
					queue.push(cEdge.childId);
				}
			}
		} else {
			// Reverse edge of parent -> child is child -> parent
			for (const pEdge of parentsByChild.get(curr) ?? []) {
				if (!dist.has(pEdge.parentId)) {
					dist.set(pEdge.parentId, d + 1);
					queue.push(pEdge.parentId);
				}
			}
		}
	}

	return dist;
}

/**
 * Enumerates direct ancestor or descendant lines from `rootPersonId`, ordered
 * shortest-first using exact frontier-distance bucketed search so the nearest
 * missing parents (research frontiers) always surface first—even on deep dense
 * or collapsed trees.
 */
export function computeStraightLines(
	bundle: PublishedBundle,
	options: StraightLinesOptions
): StraightLinesResult {
	const direction: StraightLinesDirection = options.direction ?? 'ancestors';
	const maxLines = Math.max(1, options.maxLines ?? 500);
	const explicitMaxDepth = options.maxDepth !== undefined ? Math.max(1, options.maxDepth) : null;
	const maxDepth = explicitMaxDepth ?? Number.POSITIVE_INFINITY;
	const maxPathBudget = Math.max(maxLines * 32, 24_000);

	const peopleById = new Map<string, PublicPerson>();
	for (const p of bundle.people) peopleById.set(p.id, p);

	const rootId = peopleById.has(options.rootPersonId)
		? options.rootPersonId
		: peopleById.has(bundle.probandId)
			? bundle.probandId
			: (bundle.people[0]?.id ?? '');

	if (!rootId || !peopleById.has(rootId)) {
		return { rootPersonId: rootId, direction, lines: [], totalUnfiltered: 0, truncated: false };
	}

	const placesById = new Map<string, Place>();
	for (const pl of bundle.places) placesById.set(pl.id, pl);

	const parentsByChild = new Map<string, ParentEdge[]>();
	const childrenByParent = new Map<string, ChildEdge[]>();

	for (const rel of bundle.relationships) {
		if (!PARENT_KINDS.has(rel.kind)) continue;
		if (!peopleById.has(rel.fromId) || !peopleById.has(rel.toId)) continue;

		const pList = parentsByChild.get(rel.toId) ?? [];
		if (!pList.some((x) => x.parentId === rel.fromId)) {
			pList.push({ parentId: rel.fromId, kind: rel.kind, epistemic: rel.epistemic });
			parentsByChild.set(rel.toId, pList);
		}

		const cList = childrenByParent.get(rel.fromId) ?? [];
		if (!cList.some((x) => x.childId === rel.toId)) {
			cList.push({ childId: rel.toId, kind: rel.kind, epistemic: rel.epistemic });
			childrenByParent.set(rel.fromId, cList);
		}
	}

	for (const [, list] of parentsByChild) {
		list.sort((a, b) => {
			const kr = parentKindRank(a.kind) - parentKindRank(b.kind);
			if (kr !== 0) return kr;
			const pa = peopleById.get(a.parentId);
			const pb = peopleById.get(b.parentId);
			const sr = sexRank(pa?.sex) - sexRank(pb?.sex);
			if (sr !== 0) return sr;
			return a.parentId.localeCompare(b.parentId);
		});
	}

	for (const [, list] of childrenByParent) {
		list.sort((a, b) => {
			const ca = peopleById.get(a.childId);
			const cb = peopleById.get(b.childId);
			const ya = personSortYear(ca) ?? Number.MAX_SAFE_INTEGER;
			const yb = personSortYear(cb) ?? Number.MAX_SAFE_INTEGER;
			if (ya !== yb) return ya - yb;
			const nc = (ca?.displayName ?? '').localeCompare(cb?.displayName ?? '');
			if (nc !== 0) return nc;
			return a.childId.localeCompare(b.childId);
		});
	}

	// Pre-index dated events per person for place chronology along any selected line
	const eventsByPerson = new Map<string, Array<{ placeId: string; year?: number }>>();
	for (const ev of bundle.events) {
		if (!ev.placeId) continue;
		const year = ev.date?.sortYear ?? ev.date?.earliestYear ?? ev.date?.latestYear;
		for (const pid of ev.personIds) {
			const person = peopleById.get(pid);
			if (!person || person.isRedactedPlaceholder) continue;
			const list = eventsByPerson.get(pid) ?? [];
			list.push({ placeId: ev.placeId, year });
			eventsByPerson.set(pid, list);
		}
	}
	for (const [, list] of eventsByPerson) {
		list.sort((a, b) => (a.year ?? Number.MAX_SAFE_INTEGER) - (b.year ?? Number.MAX_SAFE_INTEGER));
	}

	const sides =
		direction === 'ancestors'
			? (options.lineageSides ?? computeLineageSides(bundle, rootId))
			: null;
	// Structural paternal/maternal sides partition ancestors above the focal root;
	// descendants below the focal root descend equally from both sides.
	const sideFilter = direction === 'ancestors' ? (options.side ?? null) : null;
	const branchFilter = options.branch?.trim().toLowerCase() || null;
	const yearRange = options.yearRange ?? null;
	const epistemicFilter = options.epistemic ?? null;
	const personSpans = yearRange ? buildPersonYearSpans(bundle) : null;

	const collectLinePlaces = (people: PublicPerson[]): StraightLinePlace[] => {
		const ordered = direction === 'ancestors' ? [...people].reverse() : people;
		const byId = new Map<string, StraightLinePlace>();
		const list: StraightLinePlace[] = [];

		const record = (placeId: string | undefined, personId: string, year?: number) => {
			if (!placeId) return;
			const place = placesById.get(placeId);
			if (!place || typeof place.lat !== 'number' || typeof place.lng !== 'number') return;
			let entry = byId.get(place.id);
			if (!entry) {
				entry = { place, personIds: [], earliestYear: year, latestYear: year };
				byId.set(place.id, entry);
				list.push(entry);
			}
			if (!entry.personIds.includes(personId)) {
				entry.personIds.push(personId);
			}
			if (year !== undefined) {
				entry.earliestYear =
					entry.earliestYear === undefined ? year : Math.min(entry.earliestYear, year);
				entry.latestYear =
					entry.latestYear === undefined ? year : Math.max(entry.latestYear, year);
			}
		};

		for (const person of ordered) {
			if (person.isRedactedPlaceholder) continue;
			const bYear = person.birth?.sortYear ?? person.birth?.earliestYear;
			const dYear = person.death?.sortYear ?? person.death?.latestYear;
			record(person.birthPlaceId, person.id, bYear);
			for (const ev of eventsByPerson.get(person.id) ?? []) {
				record(ev.placeId, person.id, ev.year);
			}
			record(person.deathPlaceId, person.id, dYear);
			record(person.burialPlaceId, person.id, dYear);
		}

		// Stable-sort dated places chronologically so overlapping parent/child
		// lifetimes (e.g. parent 1900–1980, child born 1930) stay in true time order
		// while preserving traversal positions for undated early places.
		const datedSlots: number[] = [];
		const datedEntries: Array<{ item: StraightLinePlace; origIdx: number }> = [];
		list.forEach((item, idx) => {
			if (item.earliestYear !== undefined) {
				datedSlots.push(idx);
				datedEntries.push({ item, origIdx: idx });
			}
		});
		datedEntries.sort(
			(a, b) => a.item.earliestYear! - b.item.earliestYear! || a.origIdx - b.origIdx
		);
		datedSlots.forEach((slotIdx, i) => {
			list[slotIdx] = datedEntries[i]!.item;
		});

		return list;
	};

	const matchesFilters = (
		personIds: readonly string[],
		people: readonly PublicPerson[],
		missingParent: StraightLineMissingParent | null
	): boolean => {
		if (sideFilter && sides) {
			if (personIds.length >= 2) {
				if (!matchesLineageSide(personIds[1]!, sideFilter, sides)) return false;
			} else {
				const roleMatches =
					(sideFilter === 'paternal' && missingParent?.role === 'father') ||
					(sideFilter === 'maternal' && missingParent?.role === 'mother');
				if (!roleMatches) return false;
			}
		}

		if (branchFilter) {
			const scope = people.length >= 2 ? people.slice(1) : people;
			const anyBranch = scope.some(
				(p) => (p.branch ?? '').trim().toLowerCase() === branchFilter
			);
			if (!anyBranch) return false;
		}

		if (yearRange && personSpans) {
			const anyInRange = people.some((p) =>
				matchesPersonYearRange(personSpans.get(p.id), yearRange)
			);
			if (!anyInRange) return false;
		}

		if (epistemicFilter) {
			const anyGrade = people.some(
				(p) => !p.isRedactedPlaceholder && p.epistemic === epistemicFilter
			);
			if (!anyGrade) return false;
		}

		return true;
	};

	const buildLine = (
		personIds: string[],
		steps: StraightLineStep[],
		missingParent: StraightLineMissingParent | null,
		isPartialFrontier: boolean
	): StraightLine => {
		const people = personIds.map((id) => peopleById.get(id)!);
		const terminalPerson = people[people.length - 1]!;
		const suffix = isPartialFrontier && missingParent ? `:missing-${missingParent.role}` : '';
		const id = `${direction === 'ancestors' ? 'anc' : 'desc'}:${personIds.join('>')}${suffix}`;

		let earliestYear: number | undefined;
		let latestYear: number | undefined;

		for (const p of people) {
			if (p.isRedactedPlaceholder) continue;
			const bY = p.birth?.sortYear ?? p.birth?.earliestYear;
			const dY = p.death?.sortYear ?? p.death?.latestYear;
			for (const y of [bY, dY]) {
				if (y === undefined) continue;
				earliestYear = earliestYear === undefined ? y : Math.min(earliestYear, y);
				latestYear = latestYear === undefined ? y : Math.max(latestYear, y);
			}
		}

		return {
			id,
			direction,
			personIds,
			people,
			steps,
			generations: personIds.length - 1,
			terminalPerson,
			missingParent,
			isPartialFrontier,
			lineageSide: sides ? inferAncestorLineSide(personIds, missingParent, sides) : null,
			places: collectLinePlaces(people),
			earliestYear,
			latestYear
		};
	};

	const minDist = computeMinFrontierDistance(peopleById, direction, parentsByChild, childrenByParent);

	interface QueueItem {
		personIds: string[];
		steps: StraightLineStep[];
	}

	// Bucketed best-first search ordered by exact minimum total line length `f = depth + h(node)`.
	// Within each length bucket, LIFO pops deepest partial paths first so dense deep trees
	// emit leaves immediately instead of exhausting the budget on internal nodes.
	const buckets = new Map<number, QueueItem[]>();
	let openCount = 0;

	const pushItem = (item: QueueItem) => {
		const currId = item.personIds[item.personIds.length - 1]!;
		const depth = item.personIds.length - 1;
		const h = minDist.get(currId) ?? 0;
		const f = Math.min(depth + h, maxDepth);
		const stack = buckets.get(f);
		if (stack) stack.push(item);
		else buckets.set(f, [item]);
		openCount++;
	};

	const popSmallest = (): QueueItem | undefined => {
		if (openCount === 0) return undefined;
		let bestKey = Number.POSITIVE_INFINITY;
		for (const [key, stack] of buckets) {
			if (stack.length > 0 && key < bestKey) bestKey = key;
		}
		if (!Number.isFinite(bestKey)) return undefined;
		const stack = buckets.get(bestKey)!;
		const item = stack.pop();
		if (stack.length === 0) buckets.delete(bestKey);
		if (item) openCount--;
		return item;
	};

	pushItem({ personIds: [rootId], steps: [] });
	const deferredRootItems: QueueItem[] = [];

	let totalUnfiltered = 0;
	let truncated = false;
	let visitedPaths = 0;
	const lines: StraightLine[] = [];

	const tryEmit = (
		personIds: string[],
		steps: StraightLineStep[],
		missingParent: StraightLineMissingParent | null,
		isPartialFrontier: boolean
	) => {
		totalUnfiltered++;
		const people = personIds.map((id) => peopleById.get(id)!);
		if (!matchesFilters(personIds, people, missingParent)) return;
		if (lines.length >= maxLines) {
			truncated = true;
			return;
		}
		lines.push(buildLine(personIds, steps, missingParent, isPartialFrontier));
	};

	while (openCount > 0 || deferredRootItems.length > 0) {
		if (openCount === 0 && deferredRootItems.length > 0) {
			while (deferredRootItems.length > 0) {
				pushItem(deferredRootItems.pop()!);
			}
		}
		if (lines.length >= maxLines) {
			truncated = true;
			break;
		}
		if (visitedPaths >= maxPathBudget) {
			truncated = true;
			break;
		}
		const current = popSmallest()!;
		visitedPaths++;

		const currId = current.personIds[current.personIds.length - 1]!;
		const currPerson = peopleById.get(currId)!;
		const depth = current.personIds.length - 1;
		const pathSet = new Set(current.personIds);

		if (direction === 'ancestors') {
			const allParents = parentsByChild.get(currId) ?? [];
			const expandable = allParents.filter((p) => !pathSet.has(p.parentId));

			if (allParents.length === 0) {
				tryEmit(
					current.personIds,
					current.steps,
					inferMissingParent(currPerson, allParents, peopleById),
					false
				);
				continue;
			}

			if (allParents.length === 1) {
				const partialMissing = inferMissingParent(currPerson, allParents, peopleById);
				if (partialMissing) {
					tryEmit(current.personIds, current.steps, partialMissing, true);
				}
			}

			if (expandable.length === 0) {
				// Stopped by cycle (only emit if not already emitted as partial frontier)
				if (allParents.length !== 1 || currPerson.isRedactedPlaceholder) {
					tryEmit(current.personIds, current.steps, null, false);
				}
				continue;
			}

			if (depth >= maxDepth) {
				truncated = true;
				if (allParents.length !== 1 || currPerson.isRedactedPlaceholder) {
					tryEmit(current.personIds, current.steps, null, false);
				}
				continue;
			}

			// When a sideFilter is active at the root, defer non-matching parent branches
			// until all matching branches are exhausted so shallower non-matching sides
			// never starve the search budget, while untruncated runs still compute exact totalUnfiltered.
			for (let i = expandable.length - 1; i >= 0; i--) {
				const pEdge = expandable[i]!;
				const nextItem: QueueItem = {
					personIds: [...current.personIds, pEdge.parentId],
					steps: [
						...current.steps,
						{
							fromPersonId: currId,
							toPersonId: pEdge.parentId,
							kind: pEdge.kind,
							epistemic: pEdge.epistemic
						}
					]
				};
				if (depth === 0 && sideFilter && sides && !matchesLineageSide(pEdge.parentId, sideFilter, sides)) {
					deferredRootItems.push(nextItem);
				} else {
					pushItem(nextItem);
				}
			}
		} else {
			const allChildren = childrenByParent.get(currId) ?? [];
			const expandable = allChildren.filter((c) => !pathSet.has(c.childId));

			if (expandable.length === 0) {
				if (depth > 0) {
					tryEmit(current.personIds, current.steps, null, false);
				}
				continue;
			}

			if (depth >= maxDepth) {
				truncated = true;
				if (depth > 0) {
					tryEmit(current.personIds, current.steps, null, false);
				}
				continue;
			}

			for (let i = expandable.length - 1; i >= 0; i--) {
				const cEdge = expandable[i]!;
				pushItem({
					personIds: [...current.personIds, cEdge.childId],
					steps: [
						...current.steps,
						{
							fromPersonId: currId,
							toPersonId: cEdge.childId,
							kind: cEdge.kind,
							epistemic: cEdge.epistemic
						}
					]
				});
			}
		}
	}

	// Shortest first; at equal length, complete dead-ends (0 known parents) ahead of partial
	// 1-parent frontiers, then deterministic terminal birth year and id.
	lines.sort((a, b) => {
		if (a.generations !== b.generations) return a.generations - b.generations;
		if (a.isPartialFrontier !== b.isPartialFrontier) {
			return a.isPartialFrontier ? 1 : -1;
		}
		const ya = personSortYear(a.terminalPerson) ?? Number.MAX_SAFE_INTEGER;
		const yb = personSortYear(b.terminalPerson) ?? Number.MAX_SAFE_INTEGER;
		if (ya !== yb) return ya - yb;
		return a.id.localeCompare(b.id);
	});

	return {
		rootPersonId: rootId,
		direction,
		lines,
		totalUnfiltered,
		truncated
	};
}
