<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import type { EpistemicGrade, PublicPerson } from '@found/core/schema';
	import Icon, { type IconName } from '../Icon.svelte';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import TierMark from '../TierMark.svelte';
	import PersonPicker from '../PersonPicker.svelte';
	import StraightLinesPanel from './StraightLinesPanel.svelte';
	import {
		computeFanLabelLayout,
		computeStraightLines,
		computeTreeLayout,
		getSemanticZoomTier,
		type FanLabelInput,
		type NodeConfidenceStrength,
		type StraightLinesDirection,
		type StraightLinesResult,
		type TreeDisplayEdge,
		type TreeDisplayNode,
		type TreeLayoutResult,
		type TreePerspective
	} from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { t, tGrade, tKinship, type MessageKey } from '$lib/i18n/i18n.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import {
		GRADE_LABEL,
		GRADE_NOTE,
		GRADE_ORDER,
		cleanName,
		easeStandard,
		fmtInt,
		genLabel,
		lifespan,
		personDisplayName,
		prefersReducedMotion,
		shortName,
		shortPlace,
		yearOf,
		type Tier
	} from '$lib/ui/format';
	import { confFor, personById, tierFor } from '$lib/ui/research';
	import { getMissingParentSlot, type MissingParentSlot } from '$lib/ui/missing-parents';
	import { fadeIn, fadeOut, popIn, popOut, sheetIn, sheetOut } from '$lib/ui/motion';

	const MODES: Array<{
		id: TreePerspective;
		labelKey: MessageKey;
		shortKey: MessageKey;
		icon: IconName;
	}> = [
		{ id: 'hourglass', labelKey: 'tree.mode.hourglass', shortKey: 'tree.mode.hourglass', icon: 'hourglass' },
		{ id: 'pedigree', labelKey: 'tree.mode.pedigree', shortKey: 'tree.mode.pedigree', icon: 'tree' },
		{ id: 'descendant', labelKey: 'tree.mode.descendant', shortKey: 'tree.mode.descendantShort', icon: 'users' },
		{ id: 'fan', labelKey: 'tree.mode.fan', shortKey: 'tree.mode.fanShort', icon: 'fan' },
		{ id: 'lines', labelKey: 'tree.mode.lines', shortKey: 'tree.mode.linesShort', icon: 'list' },
		{ id: 'path', labelKey: 'tree.mode.path', shortKey: 'tree.mode.pathShort', icon: 'route' }
	];

	type Cam = { x: number; y: number; k: number };
	type Depth = 'auto' | number;

	const bundle = $derived(archiveStore.bundle!);
	const sig = $derived(archiveStore.significanceHierarchy);
	const rootId = $derived(archiveStore.perspectiveRootId || bundle.probandId);
	const rootPerson = $derived(personById(rootId));
	const deepest = $derived(bundle.stats.maxGeneration);

	let depth = $state<Depth>('auto');
	let stageEl: HTMLDivElement | null = $state(null);
	let stageW = $state(0);
	let stageH = $state(0);
	let cam = $state.raw<Cam>({ x: 0, y: 0, k: 1 });
	let dragging = $state(false);
	let notablesOpen = $state(!ui.isMobile);
	let picker = $state<null | 'root' | 'target'>(null);
	let linesDirection = $state<StraightLinesDirection>('ancestors');
	let selectedLineId = $state<string | null>(null);
	let linesLimit = $state(500);

	const STORE_DEPTH = 8;
	const FAN_CORE_DEPTH = 7;
	/** Window chosen for "Auto": the deepest pedigree that still fits legibly. */
	let autoDepth = $state(4);
	let autoResolved = $state(false);

	const rectMode = $derived(
		archiveStore.treeMode !== 'fan' &&
			archiveStore.treeMode !== 'path' &&
			archiveStore.treeMode !== 'lines'
	);
	const effectiveDepth = $derived(
		depth === 'auto'
			? rectMode
				? autoDepth
				: archiveStore.treeMode === 'fan'
					? Math.max(STORE_DEPTH, deepest)
					: STORE_DEPTH
			: depth
	);

	function layoutAt(generations: number): TreeLayoutResult {
		return computeTreeLayout(bundle, {
			perspective: archiveStore.treeMode,
			rootPersonId: rootId,
			targetPersonId:
				archiveStore.pathTargetPersonId ?? archiveStore.selectedPersonId ?? bundle.probandId,
			orientation: archiveStore.treeOrientation,
			maxGenerationsUp: generations,
			maxGenerationsDown: generations
		});
	}

	// At the store's own depth the canvas renders `archiveStore.treeLayout`
	// verbatim; other windows ask the same engine for fewer or more generations.
	const layout = $derived.by<TreeLayoutResult>(() =>
		effectiveDepth === STORE_DEPTH ? archiveStore.treeLayout! : layoutAt(effectiveDepth)
	);

	const mode = $derived(layout.perspective);
	const isFan = $derived(mode === 'fan');
	const isPath = $derived(mode === 'path');
	const isLines = $derived(mode === 'lines');
	const vertical = $derived(layout.orientation === 'vertical' && !isFan);

	const straightLines = $derived.by<StraightLinesResult | null>(() => {
		if (!isLines) return null;
		return computeStraightLines(bundle, {
			rootPersonId: rootId,
			direction: linesDirection,
			maxLines: linesLimit,
			branch: archiveStore.branchFilter,
			side: archiveStore.sideFilter,
			lineageSides: archiveStore.lineageSides,
			yearRange: archiveStore.yearRange,
			epistemic: archiveStore.epistemicFilter
		});
	});

	$effect(() => {
		void rootId;
		void linesDirection;
		void archiveStore.branchFilter;
		void archiveStore.sideFilter;
		void archiveStore.yearRange;
		void archiveStore.epistemicFilter;
		linesLimit = 500;
	});

	const activeStraightLine = $derived.by(() => {
		if (!straightLines || straightLines.lines.length === 0) return null;
		if (selectedLineId) {
			const hit = straightLines.lines.find((l) => l.id === selectedLineId);
			if (hit) return hit;
		}
		return straightLines.lines[0] ?? null;
	});

	const nearestFrontierGen = $derived.by<number | null>(() => {
		if (!straightLines || linesDirection !== 'ancestors') return null;
		const hit = straightLines.lines.find((l) => l.missingParent !== null);
		return hit ? hit.generations : null;
	});
	const zoomTier = $derived(getSemanticZoomTier(cam.k));
	const pathTarget = $derived(
		isPath ? personById(layout.relationshipPath?.toPersonId ?? archiveStore.pathTargetPersonId) : undefined
	);

	const placeNames = $derived(new Map(bundle.places.map((p) => [p.id, p.canonicalName])));

	interface VNode {
		node: TreeDisplayNode;
		id: string;
		name: string;
		sub: string;
		gen: string;
		tier: Tier | null;
		conf: NodeConfidenceStrength;
		step: string;
		/** Path mode: how well the link from the rung above is evidenced. */
		stepGrade: EpistemicGrade | undefined;
		/** Path mode: the link touches a living relative, so it is withheld rather than graded. */
		stepWithheld: boolean;
		/** Ancestors hidden beyond this node (0 when its parents are drawn). */
		beyond: number;
		/** Subtle tappable missing-parent affordance for recent generations. */
		missingParent: MissingParentSlot | null;
	}

	const STEP_WORD = { parent: 'parent', child: 'child', spouse: 'spouse' } as const;

	// How many recorded ancestors sit beyond the edge of the current window.
	const parentsOf = $derived.by(() => {
		const map = new Map<string, string[]>();
		for (const rel of bundle.relationships) {
			if (rel.kind === 'spouse' || rel.kind === 'partner') continue;
			const list = map.get(rel.toId);
			if (list) list.push(rel.fromId);
			else map.set(rel.toId, [rel.fromId]);
		}
		return map;
	});
	const ancestorCounts = new Map<string, number>();
	$effect.pre(() => {
		void parentsOf;
		ancestorCounts.clear();
	});
	function ancestorCount(personId: string): number {
		const cached = ancestorCounts.get(personId);
		if (cached !== undefined) return cached;
		const seen = new Set<string>();
		const stack = [...(parentsOf.get(personId) ?? [])];
		while (stack.length > 0) {
			const id = stack.pop()!;
			if (seen.has(id)) continue;
			seen.add(id);
			for (const parent of parentsOf.get(id) ?? []) stack.push(parent);
		}
		ancestorCounts.set(personId, seen.size);
		return seen.size;
	}

	const peopleById = $derived(new Map(bundle.people.map((p) => [p.id, p])));

	const vnodes = $derived.by<VNode[]>(() => {
		const steps = layout.relationshipPath?.steps ?? [];
		return layout.nodes.map((node, index) => {
			const person = node.person;
			const place = shortPlace(
				placeNames.get(person.birthPlaceId ?? '') ?? placeNames.get(person.deathPlaceId ?? ''),
				2
			);
			const step = isPath && index > 0 ? steps[index - 1] : undefined;
			const above = step ? personById(step.fromPersonId) : undefined;
			const stepWithheld = Boolean(
				step &&
					(person.isLiving || person.isRedactedPlaceholder || above?.isLiving || above?.isRedactedPlaceholder)
			);
			const atEdge =
				!isPath &&
				!isFan &&
				(node.side === 'ancestor' || node.side === 'root') &&
				node.parentOccurrenceIds.length === 0 &&
				!node.isRepeatOccurrence &&
				mode !== 'descendant';
			const beyond = atEdge ? ancestorCount(person.id) : 0;
			const missingParent = getMissingParentSlot({
				mode,
				node,
				beyondCount: beyond,
				knownParentIds: parentsOf.get(person.id) ?? [],
				peopleById
			});
			return {
				node,
				id: node.occurrenceId,
				name: personDisplayName(person),
				sub: person.isRedactedPlaceholder
					? 'Details withheld'
					: place
						? `${lifespan(person)} · ${place}`
						: lifespan(person),
				gen: genLabel(person.generation),
				tier: tierFor(person.id),
				conf: confFor(person),
				step: step ? STEP_WORD[step.direction] : '',
				stepGrade: stepWithheld ? undefined : step?.epistemic,
				stepWithheld,
				beyond,
				missingParent
			};
		});
	});

	const nodeByOcc = $derived(new Map(layout.nodes.map((n) => [n.occurrenceId, n])));
	const inView = $derived.by(() => {
		if (isLines) {
			const ids = new Set<string>();
			for (const line of straightLines?.lines ?? []) {
				for (const pid of line.personIds) ids.add(pid);
			}
			return ids;
		}
		return new Set(layout.nodes.map((n) => n.personId));
	});
	const activeLinePeople = $derived(new Set(activeStraightLine?.personIds ?? []));
	const rootNode = $derived(layout.nodes.find((n) => n.side === 'root') ?? layout.nodes[0]);

	// --- Edges ---

	function elbow(a: TreeDisplayNode, b: TreeDisplayNode, edge: TreeDisplayEdge): string {
		const spouse = edge.kind === 'spouse' || edge.kind === 'partner';
		let alongX = !vertical;
		if (spouse) alongX = Math.abs(a.x - b.x) > Math.abs(a.y - b.y);
		if (alongX) {
			const [l, r] = a.x <= b.x ? [a, b] : [b, a];
			const sx = l.x + l.width;
			const sy = l.y + l.height / 2;
			const ex = r.x;
			const ey = r.y + r.height / 2;
			if (Math.abs(ey - sy) < 0.5) return `M${sx} ${sy}H${ex}`;
			const mx = (sx + ex) / 2;
			const rad = Math.min(10, Math.abs(ey - sy) / 2, Math.abs(mx - sx));
			const dir = ey > sy ? 1 : -1;
			return `M${sx} ${sy}H${mx - rad}Q${mx} ${sy} ${mx} ${sy + dir * rad}V${ey - dir * rad}Q${mx} ${ey} ${mx + rad} ${ey}H${ex}`;
		}
		const [t, bn] = a.y <= b.y ? [a, b] : [b, a];
		const sx = t.x + t.width / 2;
		const sy = t.y + t.height;
		const ex = bn.x + bn.width / 2;
		const ey = bn.y;
		if (Math.abs(ex - sx) < 0.5) return `M${sx} ${sy}V${ey}`;
		const my = (sy + ey) / 2;
		const rad = Math.min(10, Math.abs(ex - sx) / 2, Math.abs(my - sy));
		const dir = ex > sx ? 1 : -1;
		return `M${sx} ${sy}V${my - rad}Q${sx} ${my} ${sx + dir * rad} ${my}H${ex - dir * rad}Q${ex} ${my} ${ex} ${my + rad}V${ey}`;
	}

	const edges = $derived.by(() => {
		if (isFan) return [];
		const out: Array<{ id: string; d: string; epistemic: string; spouse: boolean }> = [];
		for (const edge of layout.edges) {
			const a = nodeByOcc.get(edge.fromOccurrenceId);
			const b = nodeByOcc.get(edge.toOccurrenceId);
			if (!a || !b) continue;
			out.push({
				id: edge.id,
				d: elbow(a, b, edge),
				epistemic: edge.epistemic,
				spouse: edge.kind === 'spouse' || edge.kind === 'partner'
			});
		}
		return out;
	});

	// The thread from the selected person back to the focal root.
	const lineage = $derived.by(() => {
		const nodes = new Set<string>();
		const edgeIds = new Set<string>();
		const selected = archiveStore.selectedPersonId;
		const start = selected ? layout.occurrenceByPersonId[selected]?.[0] : undefined;
		if (!start || !rootNode || isPath) return { nodes, edgeIds };
		const adjacency = new Map<string, Array<{ to: string; edgeId: string }>>();
		const link = (from: string, to: string, edgeId: string) => {
			const list = adjacency.get(from);
			if (list) list.push({ to, edgeId });
			else adjacency.set(from, [{ to, edgeId }]);
		};
		for (const edge of layout.edges) {
			if (edge.kind === 'spouse' || edge.kind === 'partner') continue;
			link(edge.fromOccurrenceId, edge.toOccurrenceId, edge.id);
			link(edge.toOccurrenceId, edge.fromOccurrenceId, edge.id);
		}
		const prev = new Map<string, { from: string; edgeId: string }>();
		const queue = [rootNode.occurrenceId];
		const seen = new Set(queue);
		while (queue.length > 0) {
			const current = queue.shift()!;
			if (current === start) break;
			for (const next of adjacency.get(current) ?? []) {
				if (seen.has(next.to)) continue;
				seen.add(next.to);
				prev.set(next.to, { from: current, edgeId: next.edgeId });
				queue.push(next.to);
			}
		}
		let cursor: string | undefined = start;
		nodes.add(start);
		while (cursor && prev.has(cursor)) {
			const step: { from: string; edgeId: string } = prev.get(cursor)!;
			edgeIds.add(step.edgeId);
			nodes.add(step.from);
			cursor = step.from;
		}
		return { nodes, edgeIds };
	});

	// --- Fan geometry ---

	function slicePath(node: TreeDisplayNode): string {
		const fan = node.fan;
		if (!fan) return '';
		if (fan.innerRadius <= 0) {
			const r = fan.outerRadius;
			return `M0 ${-r}A${r} ${r} 0 1 1 0 ${r}A${r} ${r} 0 1 1 0 ${-r}Z`;
		}
		const ro = fan.outerRadius;
		const ri = fan.innerRadius;
		const large = fan.endAngle - fan.startAngle > Math.PI ? 1 : 0;
		const c0 = Math.cos(fan.startAngle);
		const s0 = Math.sin(fan.startAngle);
		const c1 = Math.cos(fan.endAngle);
		const s1 = Math.sin(fan.endAngle);
		return `M${c0 * ro} ${s0 * ro}A${ro} ${ro} 0 ${large} 1 ${c1 * ro} ${s1 * ro}L${c1 * ri} ${s1 * ri}A${ri} ${ri} 0 ${large} 0 ${c0 * ri} ${s0 * ri}Z`;
	}

	function outerArc(node: TreeDisplayNode): string {
		const fan = node.fan;
		if (!fan || fan.innerRadius <= 0) return '';
		const r = fan.outerRadius - 3;
		const pad = Math.min(0.012, (fan.endAngle - fan.startAngle) / 6);
		const a0 = fan.startAngle + pad;
		const a1 = fan.endAngle - pad;
		const large = a1 - a0 > Math.PI ? 1 : 0;
		return `M${Math.cos(a0) * r} ${Math.sin(a0) * r}A${r} ${r} 0 ${large} 1 ${Math.cos(a1) * r} ${Math.sin(a1) * r}`;
	}

	// Labels are sized in screen pixels, so recompute only on coarse zoom steps.
	const labelK = $derived(Math.max(0.05, Math.round(cam.k * 16) / 16));

	const fanLabels = $derived.by(() => {
		if (!isFan) return [];
		const inputs: FanLabelInput[] = [];
		for (const v of vnodes) {
			if (!v.node.fan || v.node.fan.innerRadius <= 0) continue;
			inputs.push({
				id: v.id,
				fan: v.node.fan,
				x: v.node.x,
				y: v.node.y,
				fullName: v.name,
				shortName: v.node.person.isRedactedPlaceholder
					? t('common.protected')
					: shortName(v.node.person.displayName, 13),
				dark: v.tier === 1 || v.conf.bars >= 4,
				isMarquee: v.tier === 1
			});
		}
		return computeFanLabelLayout(inputs, labelK);
	});

	const fanRings = $derived.by(() => {
		if (!isFan) return [];
		const radii = new Map<number, number>();
		for (const n of layout.nodes) {
			if (n.fan && n.fan.innerRadius > 0) radii.set(n.generation, n.fan.outerRadius);
		}
		const root = layout.nodes[0]?.fan?.outerRadius ?? 0;
		const ringWidth = (radii.get(1) ?? root) - root;
		const max = Math.max(layout.maxGenerationUp, 1);
		return Array.from({ length: max }, (_, i) => ({
			gen: i + 1,
			r: root + (i + 1) * ringWidth,
			label: rootPerson?.generation !== undefined ? `G${rootPerson.generation + i + 1}` : `+${i + 1}`
		}));
	});

	// --- Generation axis (screen-pinned ruler) ---

	// A pedigree has 2ⁿ ancestor slots n generations above the focal person.
	// The ruler reports how many of them the archive can actually name, counted
	// from the whole record rather than the window on screen. An ancestor reached
	// by two lines (pedigree collapse) fills both of the slots they occupy.
	const pedigreeParents = $derived.by(() => {
		const known = new Set(bundle.people.map((p) => p.id));
		const rank = { biological_parent: 0, adoptive_parent: 1, step_parent: 2 } as const;
		const links = new Map<string, Array<{ id: string; rank: number }>>();
		for (const rel of bundle.relationships) {
			if (rel.kind === 'spouse' || rel.kind === 'partner') continue;
			if (!known.has(rel.fromId) || !known.has(rel.toId)) continue;
			const list = links.get(rel.toId) ?? [];
			if (list.some((link) => link.id === rel.fromId)) continue;
			list.push({ id: rel.fromId, rank: rank[rel.kind] ?? 3 });
			links.set(rel.toId, list);
		}
		const map = new Map<string, string[]>();
		for (const [childId, list] of links) {
			map.set(
				childId,
				list
					.sort((a, b) => a.rank - b.rank)
					.slice(0, 2)
					.map((link) => link.id)
			);
		}
		return map;
	});

	const completeness = $derived.by(() => {
		const levels = new Map<number, { filled: number; slots: number }>();
		let level = new Map<string, number>([[rootId, 1]]);
		for (let up = 1; up <= 40; up++) {
			const next = new Map<string, number>();
			let filled = 0;
			for (const [id, lines] of level) {
				for (const parentId of pedigreeParents.get(id) ?? []) {
					next.set(parentId, (next.get(parentId) ?? 0) + lines);
					filled += lines;
				}
			}
			if (filled === 0) break;
			levels.set(up, { filled, slots: 2 ** up });
			level = next;
		}
		return levels;
	});

	const SLOT_COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 0 });
	const fmtSlots = (n: number) => (n >= 10_000 ? SLOT_COMPACT.format(n) : fmtInt(n));

	/** The deepest generation in which every ancestor slot is filled, and the first that is not. */
	const completeTo = $derived.by(() => {
		let full = 0;
		while (completeness.get(full + 1)?.filled === 2 ** (full + 1)) full += 1;
		const gap = completeness.get(full + 1);
		const base = rootPerson?.generation;
		const name = (up: number) => (base !== undefined ? `G${base + up}` : `+${up}`);
		return {
			full,
			label: full > 0 ? `Complete to ${name(full)}` : '',
			title: gap
				? `Every ancestor is named through ${name(full)}; ${name(full + 1)} has ${fmtInt(gap.filled)} of ${fmtInt(gap.slots)}.`
				: `Every ancestor is named through ${name(full)}; nothing is recorded beyond it.`
		};
	});

	const axis = $derived.by(() => {
		if (isFan || isPath) return [];
		const levels = new Map<number, { pos: number; gens: Map<number, number>; years: number[] }>();
		for (const n of layout.nodes) {
			if (n.side === 'spouse') continue;
			let level = levels.get(n.generation);
			if (!level) {
				level = {
					pos: vertical ? n.y + n.height / 2 : n.x + n.width / 2,
					gens: new Map(),
					years: []
				};
				levels.set(n.generation, level);
			}
			const g = n.person.generation;
			if (g !== undefined) level.gens.set(g, (level.gens.get(g) ?? 0) + 1);
			const year = yearOf(n.person.birth);
			if (year !== undefined) level.years.push(year);
		}
		return [...levels.entries()]
			.map(([rel, level]) => {
				const abs = [...level.gens.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
				const years = level.years.sort((a, b) => a - b);
				const median = years.length > 0 ? years[Math.floor(years.length / 2)]! : undefined;
				const slots = rel > 0 && mode !== 'descendant' ? completeness.get(rel) : undefined;
				return {
					rel,
					pos: level.pos,
					label: abs !== undefined ? `G${abs}` : rel === 0 ? 'Focus' : rel > 0 ? `+${rel}` : `${rel}`,
					era: median !== undefined ? `${Math.floor(median / 10) * 10}s` : '',
					frac: slots
						? {
								text: `${fmtInt(slots.filled)}/${fmtSlots(slots.slots)}`,
								share: slots.filled / slots.slots,
								full: slots.filled === slots.slots
							}
						: null
				};
			})
			.sort((a, b) => a.pos - b.pos);
	});
	const axisGap = $derived(
		axis.length > 1 ? Math.abs(axis[1]!.pos - axis[0]!.pos) * cam.k : 999
	);
	const axisHasSlots = $derived(axis.some((tick) => tick.frac));

	// --- Relationship path: a lineage is only as certain as its least certain link ---

	const weakest = $derived.by(() => {
		const path = layout.relationshipPath;
		if (!isPath || !path?.found || path.steps.length === 0) return null;
		interface Link {
			index: number;
			rank: number;
			floor: number;
			grade: EpistemicGrade;
			from: PublicPerson;
			to: PublicPerson;
			direction: 'parent' | 'child' | 'spouse';
		}
		let found: Link | undefined;
		for (const [index, step] of path.steps.entries()) {
			const from = personById(step.fromPersonId);
			const to = personById(step.toPersonId);
			if (!from || !to) continue;
			// Links to living relatives are withheld, not graded.
			if (from.isLiving || to.isLiving || from.isRedactedPlaceholder || to.isRedactedPlaceholder) continue;
			const rank = GRADE_ORDER.indexOf(step.epistemic);
			// Imports often grade every link alike; the thinner-evidenced end breaks the tie.
			const floor = Math.min(confFor(from).score, confFor(to).score);
			if (!found || rank > found.rank || (rank === found.rank && floor < found.floor)) {
				found = { index, rank, floor, grade: step.epistemic, from, to, direction: step.direction };
			}
		}
		if (!found) return null;
		const [elder, younger] =
			found.direction === 'parent' ? [found.to, found.from] : [found.from, found.to];
		const thinner = confFor(found.from).score <= confFor(found.to).score ? found.from : found.to;
		return {
			...found,
			total: path.steps.length,
			elder,
			younger,
			/** The record that would settle a parent link belongs to the child. */
			subject: found.direction === 'spouse' ? thinner : younger,
			sound: found.rank === 0 && found.floor >= 88
		};
	});

	function inspectWeakest() {
		if (!weakest) return;
		ui.openPerson(weakest.subject.id);
		stageEl
			?.querySelector('[data-weakest]')
			?.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
	}

	// --- Camera ---

	const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
	const MIN_K = 0.005;
	const MAX_K = 2.2;
	let animFrame = 0;
	/** False until the reader pans or zooms; then the camera is theirs. */
	let userMoved = false;

	function cancelAnim() {
		if (animFrame) cancelAnimationFrame(animFrame);
		animFrame = 0;
	}
	// A camera move still in flight must not keep writing state after the view is gone.
	onDestroy(cancelAnim);

	function moveTo(target: Cam, animate = true, duration = 450) {
		cancelAnim();
		if (!animate || prefersReducedMotion()) {
			cam = target;
			return;
		}
		const from = cam;
		const startedAt = performance.now();
		// Interpolate zoom geometrically so wide zoom-outs feel linear.
		const logFrom = Math.log(from.k);
		const logTo = Math.log(target.k);
		// Keep the stage centre travelling in world space, not screen space.
		const cx = stageW / 2;
		const cy = stageH / 2;
		const wFrom = { x: (cx - from.x) / from.k, y: (cy - from.y) / from.k };
		const wTo = { x: (cx - target.x) / target.k, y: (cy - target.y) / target.k };
		const tick = (now: number) => {
			const t = Math.min(1, (now - startedAt) / duration);
			const e = easeStandard(t);
			const k = Math.exp(logFrom + (logTo - logFrom) * e);
			const wx = wFrom.x + (wTo.x - wFrom.x) * e;
			const wy = wFrom.y + (wTo.y - wFrom.y) * e;
			cam = { k, x: cx - wx * k, y: cy - wy * k };
			animFrame = t < 1 ? requestAnimationFrame(tick) : 0;
		};
		animFrame = requestAnimationFrame(tick);
	}

	const leftInset = $derived(!ui.isMobile && notablesOpen ? 304 : 20);
	const linesLeftInset = $derived(!ui.isMobile && notablesOpen ? 296 : 0);
	// Room for the "+N ancestors" chips that hang off the outermost column.
	const rightInset = $derived(ui.isMobile ? 20 : 84);
	const PAD_TOP = 52;
	const PAD_BOTTOM = 70;

	function fitCamera(): Cam {
		const b = layout.bounds;
		const availW = Math.max(120, stageW - leftInset - rightInset);
		const availH = Math.max(120, stageH - PAD_TOP - PAD_BOTTOM);
		const padTop = PAD_TOP;
		const k = clamp(Math.min(availW / Math.max(1, b.width), availH / Math.max(1, b.height)), MIN_K, 1.1);
		return {
			k,
			x: leftInset + availW / 2 - ((b.minX + b.maxX) / 2) * k,
			y: padTop + availH / 2 - ((b.minY + b.maxY) / 2) * k
		};
	}

	function fanCoreCamera(): Cam {
		const rootR = layout.nodes[0]?.fan?.outerRadius ?? 68;
		const ring1 = layout.nodes.find((n) => n.generation === 1 && n.fan)?.fan;
		const ringWidth = ring1 ? ring1.outerRadius - ring1.innerRadius : 78;
		const coreGens = Math.min(Math.max(layout.maxGenerationUp, 1), FAN_CORE_DEPTH);
		const coreRadius = rootR + coreGens * ringWidth;
		const availW = Math.max(120, stageW - leftInset - rightInset);
		const availH = Math.max(120, stageH - PAD_TOP - PAD_BOTTOM);
		const diameter = Math.max(1, coreRadius * 2);
		const k = clamp(Math.min(availW / diameter, availH / diameter), MIN_K, 1.1);
		return {
			k,
			x: leftInset + availW / 2,
			y: PAD_TOP + availH / 2
		};
	}

	/**
	 * Opening view, in order of preference:
	 *  1. in Fan auto mode, frame the ~7-generation core so it reads crisply right
	 *     away while outer rings remain on the infinite canvas to zoom out into;
	 *  2. the whole window, when it reads at a legible scale;
	 *  3. for shallow windows, the focal person with their nearest kin;
	 *  4. for deep windows, every generation column at once — a slice through
	 *     the whole tree in galaxy zoom, centred on the focal person's line.
	 */
	function homeCamera(): Cam {
		if (isFan) {
			return depth === 'auto' && layout.maxGenerationUp > FAN_CORE_DEPTH ? fanCoreCamera() : fitCamera();
		}
		const fit = fitCamera();
		const root = rootNode;
		if (!root || isPath || layout.nodes.length <= 3 || fit.k >= 0.45) {
			return { ...fit, k: Math.min(fit.k, 1), ...recentre(fit, Math.min(fit.k, 1)) };
		}
		const b = layout.bounds;
		const availW = Math.max(120, stageW - leftInset - rightInset);
		const availH = Math.max(120, stageH - PAD_TOP - PAD_BOTTOM);
		const cx = root.x + root.width / 2;
		const cy = root.y + root.height / 2;
		const shallow = layout.maxGenerationUp + layout.maxGenerationDown <= 4;

		if (!vertical) {
			if (!shallow) {
				const k = clamp(availW / Math.max(1, b.width), 0.05, 0.8);
				return {
					k,
					x: leftInset + availW / 2 - ((b.minX + b.maxX) / 2) * k,
					y: PAD_TOP + availH / 2 - cy * k
				};
			}
			const k = ui.isMobile ? 0.62 : 0.8;
			const left = b.minX < root.x - 1;
			const right = b.maxX > root.x + root.width + 1;
			const x =
				left && right
					? leftInset + availW * 0.42 - cx * k
					: left
						? leftInset + availW - 12 - (root.x + root.width) * k
						: leftInset + 12 - root.x * k;
			return { k, x, y: PAD_TOP + availH / 2 - cy * k };
		}

		if (!shallow) {
			const k = clamp(availH / Math.max(1, b.height), 0.05, 0.8);
			return {
				k,
				x: leftInset + availW / 2 - cx * k,
				y: PAD_TOP + availH / 2 - ((b.minY + b.maxY) / 2) * k
			};
		}
		const k = ui.isMobile ? 0.62 : 0.8;
		const up = b.minY < root.y - 1;
		const down = b.maxY > root.y + root.height + 1;
		const anchor = up && down ? 0.52 : down ? 0.14 : 0.86;
		return { k, x: leftInset + availW / 2 - cx * k, y: PAD_TOP + availH * anchor - cy * k };
	}

	/** Keeps a fitted layout centred when its scale is capped at 100%. */
	function recentre(fit: Cam, k: number): { x: number; y: number } {
		if (k === fit.k) return { x: fit.x, y: fit.y };
		const b = layout.bounds;
		const availW = Math.max(120, stageW - leftInset - rightInset);
		const availH = Math.max(120, stageH - PAD_TOP - PAD_BOTTOM);
		return {
			x: leftInset + availW / 2 - ((b.minX + b.maxX) / 2) * k,
			y: PAD_TOP + availH / 2 - ((b.minY + b.maxY) / 2) * k
		};
	}

	function pickAutoDepth(): number {
		if (ui.isMobile) return 3;
		const availW = Math.max(120, stageW - leftInset - rightInset);
		const availH = Math.max(120, stageH - PAD_TOP - PAD_BOTTOM);
		for (const generations of [6, 5, 4, 3]) {
			const b = layoutAt(generations).bounds;
			if (Math.min(availW / Math.max(1, b.width), availH / Math.max(1, b.height)) >= 0.72) {
				return generations;
			}
		}
		return 3;
	}

	function zoomAt(px: number, py: number, factor: number, animate = false) {
		const k = clamp(cam.k * factor, MIN_K, MAX_K);
		const ratio = k / cam.k;
		const target = { k, x: px - (px - cam.x) * ratio, y: py - (py - cam.y) * ratio };
		if (animate) moveTo(target, true, 250);
		else {
			cancelAnim();
			cam = target;
		}
	}

	function zoomStep(factor: number) {
		userMoved = true;
		zoomAt(leftInset + (stageW - leftInset) / 2, stageH / 2, factor, true);
	}

	function centreOn(node: TreeDisplayNode, minK: number) {
		userMoved = true;
		const k = isFan ? Math.max(cam.k, 0.55) : clamp(Math.max(cam.k, minK), MIN_K, MAX_K);
		const cx = isFan ? node.x : node.x + node.width / 2;
		const cy = isFan ? node.y : node.y + node.height / 2;
		const availW = stageW - leftInset;
		moveTo({ k, x: leftInset + availW / 2 - cx * k, y: stageH / 2 - cy * k });
	}

	function jumpTo(personId: string, open = true) {
		if (isLines && straightLines) {
			if (!activeLinePeople.has(personId)) {
				const match = straightLines.lines.find((l) => l.personIds.includes(personId));
				if (match) selectedLineId = match.id;
			}
			if (open) ui.openPerson(personId);
			return;
		}
		const occ = layout.occurrenceByPersonId[personId]?.[0];
		const node = occ ? nodeByOcc.get(occ) : undefined;
		if (open) ui.openPerson(personId);
		if (node) centreOn(node, ui.isMobile ? 0.62 : 0.8);
	}

	// "Auto" depth is settled once per question (mode, focal person, axis) so
	// that opening the dossier or resizing never reshuffles the tree.
	const questionKey = $derived(
		`${archiveStore.treeMode}|${rootId}|${archiveStore.treeOrientation}`
	);
	const stageReady = $derived(stageW > 0 && stageH > 0);
	let resolvedFor = '';

	$effect(() => {
		const key = questionKey;
		if (!stageReady) return;
		untrack(() => {
			if (key === resolvedFor) return;
			resolvedFor = key;
			if (rectMode) autoDepth = pickAutoDepth();
			autoResolved = true;
		});
	});

	// Reset the camera whenever the *shape* of the question changes — not on
	// every selection, and not when the stage merely resizes.
	const cameraKey = $derived(
		`${mode}|${layout.rootPersonId}|${layout.orientation}|${depth === 'auto' ? 'auto' : effectiveDepth}|${effectiveDepth}|${isPath ? (layout.relationshipPath?.toPersonId ?? '') : ''}`
	);
	let appliedKey = '';

	$effect(() => {
		const key = cameraKey;
		if (!stageReady || !autoResolved) return;
		untrack(() => {
			if (key === appliedKey) return;
			const first = appliedKey === '';
			appliedKey = key;
			userMoved = false;
			moveTo(homeCamera(), !first);
		});
	});

	// When the stage resizes (dossier docking, window resize): an untouched
	// camera re-frames the tree; a camera the reader has moved only nudges far
	// enough to keep the selected person on screen.
	let lastStage = { w: 0, h: 0 };
	$effect(() => {
		const w = stageW;
		const h = stageH;
		const selected = archiveStore.selectedPersonId;
		if (!stageReady || !autoResolved) return;
		untrack(() => {
			const resized = lastStage.w !== 0 && (Math.abs(lastStage.w - w) > 2 || Math.abs(lastStage.h - h) > 2);
			lastStage = { w, h };
			if (isPath || isLines) return;
			if (resized && !userMoved) {
				moveTo(homeCamera(), true, 350);
				return;
			}
			if (!resized || !selected) return;
			const occ = layout.occurrenceByPersonId[selected]?.[0];
			const node = occ ? nodeByOcc.get(occ) : undefined;
			if (!node) return;
			const left = cam.x + (isFan ? node.x - 40 : node.x) * cam.k;
			const right = cam.x + (isFan ? node.x + 40 : node.x + node.width) * cam.k;
			let dx = 0;
			if (right > w - 16) dx = w - 16 - right;
			if (left + dx < leftInset) dx = leftInset - left;
			if (Math.abs(dx) > 1) moveTo({ ...cam, x: cam.x + dx }, true, 350);
		});
	});

	$effect(() => {
		const request = ui.treeFocus;
		if (!request || !stageReady) return;
		untrack(() => {
			// Let a pending camera reset land first, then travel to the person.
			requestAnimationFrame(() => jumpTo(request.personId, false));
		});
	});

	// A path needs two ends: pick a meaningful default when none was given.
	$effect(() => {
		if (archiveStore.treeMode !== 'path') return;
		untrack(() => {
			const target = archiveStore.pathTargetPersonId ?? archiveStore.selectedPersonId;
			if (target && target !== rootId) {
				if (!archiveStore.pathTargetPersonId) archiveStore.setPathTarget(target);
				return;
			}
			const fallback = defaultPathTarget();
			if (fallback) archiveStore.setPathTarget(fallback);
		});
	});

	function defaultPathTarget(): string | null {
		const marquee = sig?.byTier.tier1.find((n) => n.person.id !== rootId);
		if (marquee) return marquee.person.id;
		const farthest = bundle.people
			.filter((p) => p.id !== rootId && !p.isRedactedPlaceholder)
			.sort((a, b) => (b.generation ?? 0) - (a.generation ?? 0))[0];
		return farthest?.id ?? null;
	}

	function setMode(next: TreePerspective) {
		if (next === 'path') {
			const current = archiveStore.pathTargetPersonId ?? archiveStore.selectedPersonId;
			const target = current && current !== rootId ? current : defaultPathTarget();
			if (target) archiveStore.setPathTarget(target);
			else archiveStore.setTreeMode('path');
		} else {
			archiveStore.setTreeMode(next);
		}
	}

	function viewAs(personId: string) {
		picker = null;
		archiveStore.setPerspectiveRoot(personId);
	}

	function swapPath() {
		const target = layout.relationshipPath?.toPersonId;
		if (!target) return;
		const previousRoot = rootId;
		archiveStore.setPerspectiveRoot(target);
		archiveStore.setPathTarget(previousRoot);
	}

	// --- Pointer & wheel input ---

	const pointers = new Map<number, { x: number; y: number }>();
	let pan: { x: number; y: number; camX: number; camY: number } | null = null;
	let pinch: { dist: number; k: number; wx: number; wy: number } | null = null;
	let moved = false;

	function stagePoint(event: { clientX: number; clientY: number }) {
		const rect = stageEl!.getBoundingClientRect();
		return { x: event.clientX - rect.left, y: event.clientY - rect.top };
	}

	function startPinch() {
		const [a, b] = [...pointers.values()];
		if (!a || !b) return;
		const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
		pinch = {
			dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
			k: cam.k,
			wx: (mid.x - cam.x) / cam.k,
			wy: (mid.y - cam.y) / cam.k
		};
		pan = null;
		moved = true;
		userMoved = true;
		dragging = true;
	}

	function onPointerDown(event: PointerEvent) {
		if (event.pointerType === 'mouse' && event.button !== 0) return;
		if ((event.target as HTMLElement).closest('[data-no-pan]')) return;
		cancelAnim();
		pointers.set(event.pointerId, stagePoint(event));
		if (pointers.size === 1) {
			const p = stagePoint(event);
			pan = { x: p.x, y: p.y, camX: cam.x, camY: cam.y };
			moved = false;
		} else if (pointers.size === 2) {
			stageEl?.setPointerCapture(event.pointerId);
			startPinch();
		}
	}

	function onPointerMove(event: PointerEvent) {
		if (!pointers.has(event.pointerId)) return;
		const p = stagePoint(event);
		pointers.set(event.pointerId, p);
		if (pinch && pointers.size >= 2) {
			const [a, b] = [...pointers.values()];
			if (!a || !b) return;
			const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
			const k = clamp(pinch.k * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist), MIN_K, MAX_K);
			cam = { k, x: mid.x - pinch.wx * k, y: mid.y - pinch.wy * k };
			return;
		}
		if (!pan) return;
		const dx = p.x - pan.x;
		const dy = p.y - pan.y;
		if (!moved && Math.hypot(dx, dy) > 4) {
			moved = true;
			userMoved = true;
			dragging = true;
			stageEl?.setPointerCapture(event.pointerId);
		}
		if (moved) cam = { k: cam.k, x: pan.camX + dx, y: pan.camY + dy };
	}

	function onPointerUp(event: PointerEvent) {
		if (!pointers.delete(event.pointerId)) return;
		if (pointers.size === 1) {
			// One finger lifted from a pinch: carry on panning with the other.
			pinch = null;
			const [rest] = [...pointers.values()];
			if (rest) pan = { x: rest.x, y: rest.y, camX: cam.x, camY: cam.y };
			return;
		}
		pinch = null;
		pan = null;
		dragging = false;
		// The click that follows a drag must not select the node under it.
		setTimeout(() => (moved = false), 0);
	}

	function onWheel(event: WheelEvent) {
		if ((event.target as HTMLElement).closest('[data-no-pan]')) return;
		event.preventDefault();
		userMoved = true;
		const p = stagePoint(event);
		const intensity = event.ctrlKey ? 0.012 : 0.0016;
		zoomAt(p.x, p.y, Math.exp(-event.deltaY * intensity));
	}

	$effect(() => {
		const el = stageEl;
		if (!el) return;
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});

	function onNodeClick(v: VNode) {
		if (moved) return;
		ui.openPerson(v.node.personId);
	}

	function onNodeKey(event: KeyboardEvent, v: VNode) {
		if (event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			ui.openPerson(v.node.personId);
		}
	}

	function onStageKey(event: KeyboardEvent) {
		if (isPath || isLines) return;
		if ((event.target as HTMLElement).closest('input, select, textarea')) return;
		const step = 80;
		if (event.key === '+' || event.key === '=') zoomStep(1.3);
		else if (event.key === '-') zoomStep(1 / 1.3);
		else if (event.key === '0') moveTo(fitCamera());
		else if (event.key === 'ArrowLeft') cam = { ...cam, x: cam.x + step };
		else if (event.key === 'ArrowRight') cam = { ...cam, x: cam.x - step };
		else if (event.key === 'ArrowUp') cam = { ...cam, y: cam.y + step };
		else if (event.key === 'ArrowDown') cam = { ...cam, y: cam.y - step };
		else return;
		if (event.key.startsWith('Arrow')) event.preventDefault();
	}

	// --- Minimap ---

	const mini = $derived.by(() => {
		const b = layout.bounds;
		const pad = 60;
		const w = b.width + pad * 2;
		const h = b.height + pad * 2;
		const s = Math.min(176 / w, 132 / h);
		return { s, w: Math.max(24, w * s), h: Math.max(24, h * s), ox: b.minX - pad, oy: b.minY - pad, vw: w, vh: h };
	});

	// The minimap earns its place only once part of the tree is off-screen.
	const clipped = $derived.by(() => {
		const b = layout.bounds;
		const left = -cam.x / cam.k;
		const top = -cam.y / cam.k;
		return (
			b.minX < left - 2 ||
			b.minY < top - 2 ||
			b.maxX > left + stageW / cam.k + 2 ||
			b.maxY > top + stageH / cam.k + 2
		);
	});

	function onMiniPointer(event: PointerEvent) {
		if (event.type === 'pointerdown') {
			(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
		} else if (!(event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) {
			return;
		}
		const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
		const wx = mini.ox + ((event.clientX - rect.left) / rect.width) * mini.vw;
		const wy = mini.oy + ((event.clientY - rect.top) / rect.height) * mini.vh;
		cancelAnim();
		cam = { k: cam.k, x: leftInset + (stageW - leftInset) / 2 - wx * cam.k, y: stageH / 2 - wy * cam.k };
	}

	// --- Notables rail ---

	const tier1 = $derived(sig?.byTier.tier1 ?? []);
	const tier2 = $derived.by(() => {
		const all = sig?.byTier.tier2 ?? [];
		const here = all.filter((n) => inView.has(n.person.id));
		const away = all.filter((n) => !inView.has(n.person.id));
		return { list: [...here, ...away].slice(0, 12), total: all.length, here: here.length };
	});

	const rootSuggestions = $derived.by<PublicPerson[]>(() => {
		const list: PublicPerson[] = [];
		const add = (p: PublicPerson | undefined) => {
			if (p && !list.some((x) => x.id === p.id)) list.push(p);
		};
		add(personById(bundle.probandId));
		add(personById(archiveStore.selectedPersonId));
		for (const n of tier1) add(n.person);
		for (const n of (sig?.byTier.tier2 ?? []).slice(0, 8)) add(n.person);
		return list;
	});

	const descendantEmpty = $derived(mode === 'descendant' && layout.nodes.length <= 1);
	const pathMissing = $derived(isPath && layout.relationshipPath !== null && !layout.relationshipPath.found);

	const depthOptions = $derived(
		[3, 4, 5, 6, 8, 10, 12, 16, 20, deepest].filter((v, i, arr) => v <= deepest && arr.indexOf(v) === i)
	);
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && (picker = null)} />

<div class="tree-view view-in">
	<!-- Toolbar -->
	<div class="toolbar">
		<div class="seg modes" role="group" aria-label="Tree perspective">
			{#each MODES as m (m.id)}
				<button type="button" aria-pressed={mode === m.id} onclick={() => setMode(m.id)} title={t(m.labelKey)}>
					<Icon name={m.icon} size={14} />
					<span class="mode-full">{t(m.labelKey)}</span>
					<span class="mode-short">{t(m.shortKey)}</span>
				</button>
			{/each}
		</div>

		<div class="perspective">
			<span class="kicker persp-label">View as</span>
			<div class="pop-anchor">
				<button
					type="button"
					class="btn persp-btn"
					aria-haspopup="dialog"
					aria-expanded={picker === 'root'}
					onclick={() => (picker = picker === 'root' ? null : 'root')}
				>
					<Icon name="target" size={14} />
					<span class="truncate">{rootPerson ? personDisplayName(rootPerson) : 'Choose a person'}</span>
					<Icon name="chevron-down" size={13} />
				</button>
				{#if picker === 'root'}
					<div class="pop float" role="dialog" aria-label="View the tree as" in:popIn={{ y: -6 }} out:popOut>
						<PersonPicker
							autofocus
							placeholder="View the tree as…"
							suggestions={rootSuggestions}
							suggestionsLabel="Home, selected & notable"
							excludeId={isPath ? null : rootId}
							onpick={viewAs}
						/>
					</div>
				{/if}
			</div>
			{#if rootId !== bundle.probandId}
				<button type="button" class="icon-btn icon-btn--line" title="Back to the home person" aria-label="Back to the home person" onclick={() => viewAs(bundle.probandId)}>
					<Icon name="home" size={15} />
				</button>
			{/if}
		</div>

		<div class={['tool-group', (isPath || isLines) && 'tool-group--path']}>
			{#if rectMode}
				<button
					type="button"
					class="icon-btn icon-btn--line orient-btn"
					title={vertical ? 'Lay out left to right' : 'Lay out bottom to top'}
					aria-label="Toggle tree orientation"
					onclick={() => archiveStore.setTreeOrientation(vertical ? 'horizontal' : 'vertical')}
				>
					<Icon name="rotate" size={15} />
				</button>
			{/if}
			{#if !isPath && !isLines}
				<label class="depth">
					<span class="sr-only">Generations shown</span>
					<select
						class="select depth-select"
						value={String(depth)}
						onchange={(e) => (depth = e.currentTarget.value === 'auto' ? 'auto' : Number(e.currentTarget.value))}
					>
						<option value="auto">Auto · {effectiveDepth} gen</option>
						{#each depthOptions as option (option)}
							<option value={String(option)}>
								{option === deepest ? `All ${option} gen` : `${option} generations`}
							</option>
						{/each}
					</select>
				</label>
				{#if deepest > 0}
					<button
						type="button"
						class="btn depth-all"
						aria-pressed={depth === deepest}
						title={depth === deepest ? 'Back to automatic depth' : `Show all ${deepest} generations`}
						onclick={() => (depth = depth === deepest ? 'auto' : deepest)}
					>
						All {deepest}
					</button>
				{/if}
			{/if}
			<button
				type="button"
				class="btn notables-toggle"
				aria-pressed={notablesOpen}
				onclick={() => (notablesOpen = !notablesOpen)}
			>
				<TierMark tier={1} size={10} />
				{t('tree.notables')}
			</button>
		</div>

		<div class="stats num" aria-live="polite">
			{#if isLines && straightLines}
				<span>
					{straightLines.lines.length === 1
						? t('tree.lines.countOne')
						: t('tree.lines.count', { count: fmtInt(straightLines.lines.length) })}
				</span>
				{#if nearestFrontierGen !== null}
					<span>{t('tree.lines.nearestGap', { gen: nearestFrontierGen })}</span>
				{/if}
			{:else}
				<span>{fmtInt(layout.nodes.length)} nodes</span>
				{#if !isPath}
					<span>+{layout.maxGenerationUp}{#if layout.maxGenerationDown > 0}/−{layout.maxGenerationDown}{/if} gen</span>
				{/if}
				{#if axisHasSlots && completeTo.full > 0}
					<span title={completeTo.title}>{completeTo.label}</span>
				{/if}
				{#if layout.repeatOccurrenceCount > 0}
					<span title="The same ancestor reached by more than one line (pedigree collapse)">
						{layout.repeatOccurrenceCount} repeat
					</span>
				{/if}
				<span class="tag">{zoomTier}</span>
			{/if}
		</div>
	</div>

	<!-- Stage -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class={['stage', dragging && 'dragging']}
		bind:this={stageEl}
		bind:clientWidth={stageW}
		bind:clientHeight={stageH}
		role="application"
		aria-label="Family tree canvas. Drag to pan, scroll or pinch to zoom."
		tabindex="0"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={onPointerUp}
		onkeydown={onStageKey}
	>
		{#if isPath}
			<div class="ladder scroll-y" data-no-pan style:padding-left="{leftInset}px">
				{#if weakest}
					<section class={['weak', weakest.sound && 'sound']} data-grade={weakest.grade} aria-label="Weakest link in this relationship">
						<p class="kicker weak-kicker">
							{#if weakest.sound}
								Evidence along the path
							{:else}
								Weakest link&ensp;·&ensp;step {weakest.index + 1} of {weakest.total}
							{/if}
						</p>
						{#if weakest.sound}
							<p class="weak-title serif">Every graded link is verified.</p>
							<p class="weak-text">
								All {weakest.total} steps between these two people rest on primary records that were seen
								and matched.
							</p>
						{:else}
							<p class="weak-title serif">
								{#if weakest.direction === 'spouse'}
									{cleanName(weakest.from.displayName)} <span class="weak-rel">married</span>
									{cleanName(weakest.to.displayName)}
								{:else}
									{cleanName(weakest.elder.displayName)} <span class="weak-rel">as parent of</span>
									{cleanName(weakest.younger.displayName)}
								{/if}
							</p>
							<p class="weak-text">
								Graded <strong>{GRADE_LABEL[weakest.grade]}</strong> — {GRADE_NOTE[weakest.grade].toLowerCase()}.
								The whole relationship is only as certain as this one step.
							</p>
							<div class="weak-foot">
								<span class="weak-meter">
									<span class="weak-who truncate">{cleanName(weakest.subject.displayName)}</span>
									<ConfidenceMeter conf={confFor(weakest.subject)} variant="score" size="sm" />
								</span>
								<span class="weak-actions">
									<button type="button" class="btn btn--sm" onclick={inspectWeakest}>
										<Icon name="target" size={13} />
										Inspect link
									</button>
									<button
										type="button"
										class="btn btn--sm btn--primary"
										onclick={() => ui.openIntake('submit-document', { personId: weakest.subject.id })}
									>
										<Icon name="upload" size={13} />
										Contribute evidence
									</button>
								</span>
							</div>
						{/if}
					</section>
				{/if}
				<ol class="rungs">
					{#each vnodes as v, i (v.id)}
						{const weak = $derived(i > 0 && weakest !== null && !weakest.sound && weakest.index === i - 1)}
						<li class="rung">
							{#if i > 0}
								<div
									class={['rung-step', weak && 'weakest']}
									data-grade={v.stepGrade}
									data-weakest={weak ? '' : undefined}
								>
									<Icon name={v.step === 'child' ? 'arrow-down' : v.step === 'spouse' ? 'swap' : 'arrow-up'} size={12} />
									<span class="kicker">{v.step === 'spouse' ? 'married' : `${v.step} of the above`}</span>
									{#if v.stepGrade}
										<span class="step-grade">{GRADE_LABEL[v.stepGrade]}</span>
									{:else if v.stepWithheld}
										<span class="step-grade">Withheld, not graded</span>
									{/if}
									{#if weak}<span class="tag tag--solid">Weakest link</span>{/if}
								</div>
							{/if}
							<div class="rung-row">
								<span class="num rung-gen">{v.gen}</span>
								<button
									type="button"
									class={[
										'rung-card',
										i === 0 && 'root',
										i === vnodes.length - 1 && i > 0 && 'target',
										archiveStore.selectedPersonId === v.node.personId && 'selected'
									]}
									data-tier={v.tier}
									data-bars={v.conf.bars}
									onclick={() => ui.openPerson(v.node.personId)}
								>
									<span class="rung-mark">{#if v.tier}<TierMark tier={v.tier} size={10} />{/if}</span>
									<span class="rung-body">
										<span class={['rung-name truncate', v.tier === 1 && 'serif']}>{v.name}</span>
										<span class="num rung-sub truncate">{v.sub}</span>
									</span>
									{#if !v.node.person.isRedactedPlaceholder}
										<ConfidenceMeter conf={v.conf} variant="label" size="sm" />
									{/if}
								</button>
							</div>
						</li>
					{/each}
				</ol>
			</div>
		{:else if isLines && straightLines}
			<StraightLinesPanel
				result={straightLines}
				direction={linesDirection}
				selectedLine={activeStraightLine}
				{rootPerson}
				leftInset={linesLeftInset}
				onDirectionChange={(nextDir) => {
					linesDirection = nextDir;
					selectedLineId = null;
				}}
				onSelectLine={(id) => (selectedLineId = id)}
				onLoadMore={() => (linesLimit += 500)}
				onViewAs={viewAs}
			/>
		{:else}
		<svg class="links" width={stageW} height={stageH} aria-hidden={!isFan}>
			<g transform="translate({cam.x} {cam.y}) scale({cam.k})">
				{#if isFan}
					<defs>
						{#each fanLabels as label, idx (label.id)}
							{#if label.mode === 'curved' && label.arcPath}
								<path id="fan-arc-{idx}" d={label.arcPath} />
							{/if}
						{/each}
					</defs>
					{#each fanRings as ring (ring.gen)}
						<circle class="fan-ring" r={ring.r} />
					{/each}
					{#each vnodes as v (v.id)}
						<!-- svelte-ignore a11y_click_events_have_key_events -->
						<path
							role="button"
							tabindex="-1"
							aria-label={v.node.person.isRedactedPlaceholder
								? `${v.name}, ${v.gen}, details withheld`
								: `${v.name}, ${v.gen}, ${v.conf.tierLabel}`}
							class={[
								'slice',
								v.node.side === 'root' && 'root',
								archiveStore.selectedPersonId === v.node.personId && 'selected',
								lineage.nodes.has(v.id) && 'lineage',
								v.node.isRepeatOccurrence && 'repeat'
							]}
							data-bars={v.conf.bars}
							data-grade={v.conf.epistemic}
							data-tier={v.tier}
							d={slicePath(v.node)}
							onclick={() => onNodeClick(v)}
						>
							<title>{v.node.person.isRedactedPlaceholder
								? `${v.name} · ${v.gen} · Details withheld`
								: `${v.name} · ${v.gen} · ${lifespan(v.node.person)} · ${v.conf.tierLabel} (${v.conf.score})`}</title>
						</path>
						{#if v.tier === 2 && v.node.side !== 'root'}
							<path class="marquee-arc" d={outerArc(v.node)} />
						{/if}
					{/each}
					{#each vnodes as v (v.id)}
						{#if archiveStore.selectedPersonId === v.node.personId}
							<path class="slice-ring" d={slicePath(v.node)} />
						{/if}
					{/each}
					{#each fanLabels as label, idx (label.id)}
						{#if label.mode === 'curved' && label.arcPath}
							<text
								class={['fan-label', label.dark && 'dark', label.isMarquee && 'marquee']}
								style:font-size="{label.fontSizeWorld}px"
								dominant-baseline="central"
							>
								<textPath href="#fan-arc-{idx}" startOffset="50%" text-anchor="middle">
									{label.text}
								</textPath>
							</text>
						{:else}
							<text
								class={['fan-label', label.dark && 'dark', label.isMarquee && 'marquee']}
								transform={label.transform}
								text-anchor="middle"
								dominant-baseline="central"
							>{label.text}</text>
						{/if}
					{/each}
					{#if rootNode && (rootNode.fan?.outerRadius ?? 0) * 2 * cam.k >= 96}
						<text class="fan-root" transform="scale({1 / Math.max(cam.k, 0.3)})" text-anchor="middle" dominant-baseline="central">
							{shortName(personDisplayName(rootNode.person), 16)}
						</text>
					{/if}
					{#each cam.k >= 0.4 ? fanRings : [] as ring (ring.gen)}
						<g class="fan-gen-chip" transform="translate(0 {-ring.r + 3 / cam.k}) scale({1 / cam.k})">
							<rect x="-15" y="-1" width="30" height="14" rx="3" />
							<text
								class="fan-gen"
								y="6"
								text-anchor="middle"
								dominant-baseline="central"
							>{ring.label}</text>
						</g>
					{/each}
				{:else}
					{#each edges as edge (edge.id)}
						<path
							class={['edge', edge.spouse && 'spouse', (isPath || lineage.edgeIds.has(edge.id)) && 'lineage']}
							data-e={edge.epistemic}
							d={edge.d}
						/>
					{/each}
				{/if}
			</g>
		</svg>

		{#if !isFan}
			<div
				class="world"
				data-zoom={zoomTier}
				data-vertical={vertical ? '' : undefined}
				style:transform="translate({cam.x}px, {cam.y}px) scale({cam.k})"
				style:--k={cam.k}
			>
				{#each vnodes as v (v.id)}
					<div
						class={[
							'node',
							v.node.side === 'root' && 'root',
							archiveStore.selectedPersonId === v.node.personId && 'selected',
							lineage.nodes.has(v.id) && 'lineage',
							v.node.isRepeatOccurrence && 'repeat',
							v.node.person.isRedactedPlaceholder && 'protected'
						]}
						data-bars={v.conf.bars}
						data-grade={v.conf.epistemic}
						data-tier={v.tier}
						style:left="{v.node.x}px"
						style:top="{v.node.y}px"
						style:width="{v.node.width}px"
						style:height="{v.node.height}px"
						role="button"
						tabindex="0"
						aria-label={v.node.person.isRedactedPlaceholder
							? `${v.name}, ${v.gen}, details withheld.`
							: `${v.name}, ${v.gen}, ${v.sub}. ${v.conf.tierLabel}, strength ${v.conf.bars} of 5.`}
						aria-pressed={archiveStore.selectedPersonId === v.node.personId}
						onclick={() => onNodeClick(v)}
						onkeydown={(e) => onNodeKey(e, v)}
						ondblclick={() => viewAs(v.node.personId)}
					>
						{#if v.step}<span class="n-step kicker">{v.step}</span>{/if}
						<span class="n-top">
							{#if v.tier}<span class="n-mark"><TierMark tier={v.tier} size={10} /></span>{/if}
							<span class="n-name">{v.name}</span>
							<span class="n-gen num">{v.gen}</span>
						</span>
						<span class="n-sub num">{v.sub}</span>
						<span class="n-foot">
							{#if v.node.person.isRedactedPlaceholder}
								<span class="n-grade">Protected</span>
								{#if v.node.isRepeatOccurrence}
									<span class="n-repeat" title="Appears earlier in this view (pedigree collapse)">
										<Icon name="repeat" size={11} /> repeat
									</span>
								{/if}
							{:else}
								<span class="n-bars" aria-hidden="true">
									{#each [1, 2, 3, 4, 5] as n (n)}<i class={[n <= v.conf.bars && 'on']}></i>{/each}
								</span>
								<span class="n-grade">{tGrade(v.conf.epistemic)}</span>
								{#if v.node.isRepeatOccurrence}
									<span class="n-repeat" title="Appears earlier in this view (pedigree collapse)">
										<Icon name="repeat" size={11} /> repeat
									</span>
								{:else}
									<span class="n-src num">{v.conf.sourceCount} src</span>
								{/if}
							{/if}
						</span>
						{#if v.tier === 1 || v.node.side === 'root'}
							<span class="n-landmark">{v.node.side === 'root' ? shortName(v.name, 22) : v.name}</span>
						{/if}
						{#if v.beyond > 0}
							<button
								type="button"
								class="n-beyond num"
								data-no-pan
								title="{v.beyond} more ancestors recorded — view the tree as {v.name}"
								onclick={(e) => {
									e.stopPropagation();
									viewAs(v.node.personId);
								}}
							>
								+{v.beyond}<Icon name={vertical ? 'chevron-up' : 'chevron-right'} size={11} />
							</button>
						{:else if v.missingParent}
							<button
								type="button"
								class={['n-missing', v.missingParent.hasOneParent && 'n-missing--single']}
								data-no-pan
								title="Know {v.name}’s {v.missingParent.roleLabel}? Suggest a relative"
								aria-label="Suggest {v.missingParent.roleLabel} for {v.name}"
								onclick={(e) => {
									e.stopPropagation();
									ui.openIntake('suggest-node', {
										personId: v.node.personId,
										relationKind: 'parent',
										suggestedRole: v.missingParent!.role
									});
								}}
							>
								<Icon name="plus" size={10} /><span>{v.missingParent.chipLabel}</span>
							</button>
						{/if}
						{#if v.node.side !== 'root'}
							<button
								type="button"
								class="n-reroot"
								data-no-pan
								title="View the tree as {v.name}"
								aria-label="View the tree as {v.name}"
								onclick={(e) => {
									e.stopPropagation();
									viewAs(v.node.personId);
								}}
							>
								<Icon name="target" size={13} />
							</button>
						{/if}
					</div>
				{/each}
			</div>
		{/if}

		{/if}

		<!-- Generation ruler -->
		{#if axis.length > 0}
			<div class={['axis', vertical ? 'axis--y' : 'axis--x', axisHasSlots && 'axis--slots']} aria-hidden="true">
				{#each axis as tick, i (tick.rel)}
					{#if axisGap >= 34 || i % Math.ceil(34 / Math.max(axisGap, 4)) === 0}
						{const showFrac = $derived(tick.frac !== null && (vertical ? axisGap >= 30 : axisGap >= 72))}
						<span
							class={['tick num', tick.rel === 0 && 'focus', showFrac && 'has-frac']}
							style:translate={vertical
								? `0 ${cam.y + tick.pos * cam.k}px`
								: `${cam.x + tick.pos * cam.k}px 0`}
						>
							<b>{tick.label}</b>{#if showFrac && tick.frac}<span class={['frac', tick.frac.full && 'full']}><span class="frac-dot">·</span>{tick.frac.text}</span>{/if}{#if tick.era && axisGap >= (showFrac ? 168 : 96) && !vertical}<i>{tick.era}</i>{/if}
							{#if showFrac && tick.frac && !vertical}
								<span class="frac-meter"><span style:width="{tick.frac.share * 100}%"></span></span>
							{/if}
						</span>
					{/if}
				{/each}
			</div>
		{/if}

		<!-- Relationship path banner -->
		{#if isPath && layout.relationshipPath}
			<div class="path-banner float" data-no-pan>
				<span class="kicker">{t('tree.relationship')}</span>
				{#if layout.relationshipPath.found}
					<span class="path-label serif">{tKinship(layout.relationshipPath.label)}</span>
					<span class="num path-steps">{t('tree.steps', { count: layout.relationshipPath.steps.length })}</span>
				{:else}
					<span class="path-label serif">{t('tree.noConnection')}</span>
				{/if}
				<span class="path-ends">
					<span class="truncate">{rootPerson ? personDisplayName(rootPerson) : ''}</span>
					<button type="button" class="icon-btn" title="Swap direction" aria-label="Swap the two people" onclick={swapPath}>
						<Icon name="swap" size={14} />
					</button>
					<span class="pop-anchor">
						<button type="button" class="btn btn--sm" aria-expanded={picker === 'target'} onclick={() => (picker = picker === 'target' ? null : 'target')}>
							<span class="truncate">{pathTarget ? personDisplayName(pathTarget) : 'Choose a person'}</span>
							<Icon name="chevron-down" size={12} />
						</button>
						{#if picker === 'target'}
							<div class="pop pop--right float" role="dialog" aria-label="Find the path to" in:popIn={{ y: -6, origin: 'top right' }} out:popOut={{ origin: 'top right' }}>
								<PersonPicker
									autofocus
									placeholder="Find the path to…"
									suggestions={rootSuggestions}
									suggestionsLabel="Notable"
									excludeId={rootId}
									onpick={(id) => {
										picker = null;
										archiveStore.setPathTarget(id);
									}}
								/>
							</div>
						{/if}
					</span>
				</span>
			</div>
		{/if}

		{#if descendantEmpty || pathMissing}
			<div class="empty-card float" data-no-pan>
				<p class="kicker">{descendantEmpty ? 'No descendants on record' : 'No connection found'}</p>
				<p class="empty-text serif">
					{#if descendantEmpty}
						{rootPerson ? personDisplayName(rootPerson) : 'This person'} has no recorded descendants in this
						archive. View the tree as an early ancestor to see everyone who descends from them.
					{:else}
						These two people are not linked by any recorded parent, child or spouse relationship.
					{/if}
				</p>
				{#if descendantEmpty}
					<div class="empty-actions">
						{#each tier1.slice(0, 3) as n (n.person.id)}
							<button type="button" class="btn btn--sm" onclick={() => viewAs(n.person.id)}>
								<TierMark tier={1} size={9} />
								{shortName(n.person.displayName, 22)}
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		<!-- Notables rail: the significance hierarchy as a jump list -->
		{#if notablesOpen && !ui.isMobile}
			<aside
				class={['notables float scroll-y', isLines && 'notables--lines']}
				data-no-pan
				aria-label="Notable people"
				in:fadeIn={{ duration: 200 }}
				out:fadeOut
			>
				{@render notablesBody()}
			</aside>
		{/if}

		<!-- Camera controls & minimap -->
		{#if !isPath && !isLines}
		<div class="controls" data-no-pan>
			<div class="zoom float">
				<button type="button" class="icon-btn" aria-label="Zoom in" onclick={() => zoomStep(1.4)}><Icon name="plus" size={15} /></button>
				<span class="num zoom-pct" aria-live="off">{Math.round(cam.k * 100)}%</span>
				<button type="button" class="icon-btn" aria-label="Zoom out" onclick={() => zoomStep(1 / 1.4)}><Icon name="minus" size={15} /></button>
				<span class="zoom-sep"></span>
				<button type="button" class="icon-btn" title="Fit everything" aria-label="Fit the whole tree" onclick={() => { userMoved = true; moveTo(fitCamera()); }}><Icon name="fit" size={15} /></button>
				<button type="button" class="icon-btn" title="Back to the focal person" aria-label="Recentre on the focal person" onclick={() => { userMoved = false; moveTo(homeCamera()); }}><Icon name="target" size={15} /></button>
			</div>
			{#if layout.nodes.length > 3 && clipped}
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class="minimap float"
					style:width="{mini.w + 12}px"
					style:height="{mini.h + 12}px"
					onpointerdown={onMiniPointer}
					onpointermove={onMiniPointer}
					in:fadeIn={{ duration: 200 }}
					out:fadeOut
				>
					<svg width={mini.w} height={mini.h} viewBox="{mini.ox} {mini.oy} {mini.vw} {mini.vh}" preserveAspectRatio="none" aria-hidden="true">
						{#each vnodes as v (v.id)}
							{#if isFan}
								<circle class="mini-node" data-tier={v.tier} cx={v.node.x} cy={v.node.y} r={Math.max(1.4 / mini.s, 14)} />
							{:else}
								<rect
									class="mini-node"
									data-tier={v.tier}
									x={v.node.x}
									y={v.node.y}
									width={Math.max(v.node.width, 2 / mini.s)}
									height={Math.max(v.node.height, 1.6 / mini.s)}
								/>
							{/if}
						{/each}
						<rect
							class="mini-view"
							x={-cam.x / cam.k}
							y={-cam.y / cam.k}
							width={stageW / cam.k}
							height={stageH / cam.k}
							vector-effect="non-scaling-stroke"
						/>
					</svg>
				</div>
			{/if}
		</div>

		{/if}

		<!-- Legend -->
		{#if !isLines}
		<div class="legend float" data-no-pan>
			<span class="legend-group">
				<span class="kicker">Ink · confidence</span>
				<span class="legend-ramp" aria-hidden="true">
					{#each [1, 2, 3, 4, 5] as n (n)}<i data-bars={n}></i>{/each}
				</span>
				<span class="legend-note">weak → verified</span>
			</span>
			<span class="legend-group">
				<span class="kicker">Blue · significance</span>
				<span class="legend-tiers">
					<TierMark tier={1} size={10} label="numeral" />
					<TierMark tier={2} size={10} label="numeral" />
					<TierMark tier={3} size={10} label="numeral" />
					<TierMark tier={4} size={10} label="numeral" />
				</span>
			</span>
		</div>
		{/if}
	</div>
</div>

{#snippet notablesBody()}
	<div class="rail-head">
		<p class="kicker">Notable people</p>
		<p class="rail-sub">Jump to anyone in view, or re-root on them.</p>
	</div>
	{#if tier1.length > 0}
		<p class="kicker rail-tier accent"><TierMark tier={1} size={10} /> Tier I · Marquee <span class="num">{tier1.length}</span></p>
		<ul>
			{#each tier1 as n (n.person.id)}
				{@render notableRow(n.person, 1, n.confidence)}
			{/each}
		</ul>
	{/if}
	{#if tier2.list.length > 0}
		<p class="kicker rail-tier">
			<TierMark tier={2} size={10} /> Tier II · Turning points
			<span class="num">{tier2.here}/{tier2.total}</span>
		</p>
		<ul>
			{#each tier2.list as n (n.person.id)}
				{@render notableRow(n.person, 2, n.confidence)}
			{/each}
		</ul>
	{/if}
	{#if tier1.length === 0 && tier2.list.length === 0}
		<p class="rail-sub rail-empty">No tier I or II figures in this archive yet.</p>
	{/if}
{/snippet}

{#snippet notableRow(person: PublicPerson, tier: Tier, conf: NodeConfidenceStrength)}
	<li class={['rail-row', inView.has(person.id) && 'here', archiveStore.selectedPersonId === person.id && 'active']}>
		<button
			type="button"
			class="rail-main"
			title={inView.has(person.id) ? 'Jump to this person' : 'Outside this window — open dossier'}
			onclick={() => {
				if (ui.isMobile) notablesOpen = false;
				jumpTo(person.id);
			}}
		>
			<span class={['rail-name truncate', tier === 1 && 'serif']}>{cleanName(person.displayName)}</span>
			<span class="rail-meta">
				<span class="num">{genLabel(person.generation)} · {lifespan(person)}</span>
				<ConfidenceMeter {conf} variant="bars" size="sm" />
			</span>
		</button>
		{#if isLines && activeLinePeople.has(person.id)}
			<span class="rail-here num" title={t('tree.lines.onLine')}>{t('tree.lines.onLine')}</span>
		{:else if inView.has(person.id)}
			<span class="rail-here num" title="In the current view">in view</span>
		{:else if person.id !== rootId}
			<button
				type="button"
				class="icon-btn rail-act"
				title="Trace the path from {rootPerson ? personDisplayName(rootPerson) : 'the focal person'}"
				aria-label="Trace the relationship path to {cleanName(person.displayName)}"
				onclick={() => {
					if (ui.isMobile) notablesOpen = false;
					archiveStore.setPathTarget(person.id);
				}}
			>
				<Icon name="route" size={14} />
			</button>
		{/if}
		<button
			type="button"
			class="icon-btn rail-act"
			title="View the tree as {cleanName(person.displayName)}"
			aria-label="View the tree as {cleanName(person.displayName)}"
			onclick={() => {
				if (ui.isMobile) notablesOpen = false;
				viewAs(person.id);
			}}
		>
			<Icon name="target" size={14} />
		</button>
	</li>
{/snippet}

{#if notablesOpen && ui.isMobile}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="sheet-scrim" onclick={() => (notablesOpen = false)} in:fadeIn out:fadeOut></div>
	<div class="notables-sheet scroll-y" role="dialog" aria-label="Notable people" in:sheetIn out:sheetOut>
		<div class="sheet-grabber" aria-hidden="true"></div>
		{@render notablesBody()}
	</div>
{/if}

<style>
	.tree-view {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
		/* The toolbar adapts to its own width, so it still fits when the
		   dossier docks beside the canvas. */
		container-type: inline-size;
	}

	/* --- Toolbar --- */
	.toolbar {
		position: relative;
		z-index: 12;
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 48px;
		padding: 7px 16px;
		border-bottom: 1px solid var(--line);
		background: var(--paper);
		flex: none;
	}
	.mode-short {
		display: none;
	}
	.modes {
		flex: none;
	}
	.perspective,
	.tool-group {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.tool-group {
		flex: none;
	}
	.perspective {
		padding-left: 12px;
		border-left: 1px solid var(--line);
	}
	.persp-label {
		margin-right: 2px;
		white-space: nowrap;
	}
	.persp-btn {
		max-width: 250px;
		min-width: 120px;
		font-weight: 500;
	}
	.persp-btn :global(svg:first-child) {
		color: var(--accent);
	}
	.pop-anchor {
		position: relative;
		min-width: 0;
		display: inline-flex;
	}
	.pop {
		position: absolute;
		top: calc(100% + 8px);
		left: 0;
		z-index: 30;
		width: 340px;
		max-width: calc(100vw - 24px);
		overflow: hidden;
	}
	.pop--right {
		left: auto;
		right: 0;
	}
	.depth-select {
		height: 32px;
		width: auto;
		font-size: 13px;
		background-color: transparent;
	}
	.depth-all[aria-pressed='true'] {
		background: var(--ink);
		border-color: var(--ink);
		color: var(--paper);
	}
	.notables-toggle[aria-pressed='true'] {
		background: var(--hover);
		border-color: var(--ink-3);
	}
	.stats {
		display: flex;
		align-items: center;
		gap: 12px;
		margin-left: auto;
		font-size: 11px;
		color: var(--ink-3);
		white-space: nowrap;
	}

	/* --- Stage --- */
	.stage {
		position: relative;
		flex: 1;
		min-height: 0;
		overflow: hidden;
		background: var(--paper);
		cursor: grab;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}
	.stage:focus-visible {
		outline-offset: -2px;
	}
	.stage.dragging {
		cursor: grabbing;
	}
	.links {
		position: absolute;
		inset: 0;
		display: block;
		overflow: visible;
		pointer-events: none;
	}
	.world {
		position: absolute;
		left: 0;
		top: 0;
		width: 0;
		height: 0;
		transform-origin: 0 0;
	}

	/* Edges: line style is the certainty of the link itself. */
	.edge {
		fill: none;
		stroke: var(--line-strong);
		stroke-width: 1;
		vector-effect: non-scaling-stroke;
	}
	.edge[data-e='verified'],
	.edge[data-e='documented'] {
		stroke: color-mix(in oklch, var(--ink) 42%, transparent);
	}
	.edge[data-e='likely'] {
		stroke-dasharray: 5 3;
	}
	.edge[data-e='candidate'] {
		stroke-dasharray: 1.5 3;
	}
	.edge[data-e='disputed'] {
		stroke: var(--accent);
		stroke-dasharray: 1.5 3;
	}
	.edge.spouse {
		stroke-dasharray: 3 3;
	}
	.edge.lineage {
		stroke: var(--accent);
		stroke-width: 1.5;
	}

	/* --- Node cards --- */
	.node {
		position: absolute;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: 9px 11px 9px 12px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--surface);
		color: var(--ink);
		text-align: left;
		cursor: pointer;
		transition:
			background-color 120ms ease-out,
			border-color 120ms ease-out;
	}
	/* Confidence → the weight and continuity of the card's own outline. */
	.node[data-bars='5'] {
		border-color: var(--ink);
	}
	.node[data-bars='4'] {
		border-color: color-mix(in oklch, var(--ink) 52%, transparent);
	}
	.node[data-bars='2'],
	.node[data-grade='likely'] {
		border-style: dashed;
	}
	.node[data-bars='1'],
	.node[data-grade='candidate'] {
		border-style: dotted;
		border-color: var(--ink-3);
		background: var(--paper);
	}
	.node[data-grade='disputed'] {
		border-style: dashed;
		background-image: repeating-linear-gradient(
			-45deg,
			var(--hover) 0 1px,
			transparent 1px 6px
		);
	}
	.node.protected {
		border-style: dotted;
		background: var(--sunken);
		color: var(--ink-3);
	}
	/* Significance → the blue. */
	.node[data-tier='1'] {
		box-shadow: inset 3px 0 0 var(--accent);
	}
	.node[data-tier='2'] {
		box-shadow: inset 1.5px 0 0 var(--accent-quiet);
	}
	.node.root {
		background: var(--ink);
		border-color: var(--ink);
		border-style: solid;
		color: var(--paper);
	}
	.node.lineage:not(.root) {
		border-color: var(--accent-line);
	}
	.node.selected {
		outline: calc(2px / var(--k)) solid var(--accent);
		outline-offset: calc(2px / var(--k));
		border-color: var(--accent);
		border-style: solid;
		z-index: 2;
	}
	.node:focus-visible {
		outline: calc(2px / var(--k)) solid var(--accent);
		outline-offset: calc(2px / var(--k));
		z-index: 3;
	}

	.n-top {
		display: flex;
		align-items: baseline;
		gap: 6px;
		min-width: 0;
	}
	.n-mark {
		align-self: center;
		display: inline-flex;
	}
	.n-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 13.5px;
		font-weight: 550;
		letter-spacing: -0.008em;
		line-height: 1.25;
	}
	.node[data-tier='1'] .n-name {
		font-family: var(--font-serif);
		font-size: 16px;
		font-weight: 500;
		letter-spacing: -0.012em;
	}
	.n-gen {
		flex: none;
		font-size: 10px;
		color: var(--ink-3);
	}
	.n-sub {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 10.5px;
		color: var(--ink-3);
		line-height: 1.3;
	}
	.n-foot {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
		font-size: 10.5px;
		line-height: 1;
	}
	.n-bars {
		display: inline-flex;
		gap: 2px;
		flex: none;
	}
	.n-bars i {
		width: 3px;
		height: 10px;
		background: var(--line-strong);
		border-radius: 0.5px;
	}
	.n-bars i.on {
		background: currentColor;
	}
	.node[data-grade='candidate'] .n-bars i.on {
		background: transparent;
		box-shadow: inset 0 0 0 1px currentColor;
	}
	.n-grade {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--ink-2);
	}
	.n-src,
	.n-repeat {
		flex: none;
		font-size: 10px;
		color: var(--ink-3);
	}
	.n-repeat {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		color: var(--accent);
	}
	.node.root .n-gen,
	.node.root .n-sub,
	.node.root .n-grade,
	.node.root .n-src {
		color: color-mix(in oklch, var(--paper) 68%, var(--ink));
	}
	.node.root .n-bars i {
		background: color-mix(in oklch, var(--paper) 26%, var(--ink));
	}
	.node.root .n-bars i.on {
		background: var(--paper);
	}
	.node.repeat {
		border-style: double;
		border-width: 3px;
		padding: 7px 9px 7px 10px;
	}

	.n-step {
		position: absolute;
		left: 2px;
		bottom: calc(100% + 5px);
		color: var(--accent);
	}
	.n-landmark {
		display: none;
	}
	.n-beyond {
		position: absolute;
		left: calc(100% + 8px);
		top: 50%;
		display: inline-flex;
		align-items: center;
		gap: 1px;
		height: 22px;
		padding: 0 4px 0 7px;
		border: 1px dashed var(--line-strong);
		border-radius: 11px;
		background: var(--paper);
		font-size: 10px;
		color: var(--ink-2);
		white-space: nowrap;
		translate: 0 -50%;
		transition:
			scale 150ms ease-out,
			border-color 150ms ease-out,
			color 150ms ease-out;
	}
	.n-beyond:not(:disabled):active {
		scale: 0.96;
	}
	.world[data-vertical] .n-beyond {
		left: 50%;
		top: auto;
		bottom: calc(100% + 8px);
		translate: -50% 0;
	}
	.world[data-zoom='galaxy'] .n-beyond {
		display: none;
	}
	.world[data-zoom='compact'] .n-beyond {
		scale: calc(1 / var(--k));
		transform-origin: left center;
	}
	.n-missing {
		position: absolute;
		left: calc(100% + 8px);
		top: 50%;
		display: inline-flex;
		align-items: center;
		gap: 3px;
		height: 22px;
		padding: 0 7px 0 5px;
		border: 1px dashed var(--line-strong);
		border-radius: 11px;
		background: color-mix(in oklch, var(--paper) 88%, transparent);
		font-size: 10px;
		font-weight: 500;
		color: var(--ink-3);
		white-space: nowrap;
		opacity: 0.78;
		translate: 0 -50%;
		transition:
			opacity 150ms ease-out,
			scale 150ms ease-out,
			border-color 150ms ease-out,
			color 150ms ease-out;
	}
	.n-missing--single {
		top: auto;
		bottom: 6px;
		translate: 0 0;
	}
	.n-missing:not(:disabled):active {
		scale: 0.96;
	}
	.world[data-vertical] .n-missing {
		left: 50%;
		top: auto;
		bottom: calc(100% + 8px);
		translate: -50% 0;
	}
	.world[data-vertical] .n-missing--single {
		left: auto;
		right: 6px;
		translate: 0 0;
	}
	.world[data-zoom='galaxy'] .n-missing {
		display: none;
	}
	.world[data-zoom='compact'] .n-missing {
		scale: calc(1 / var(--k));
		transform-origin: left center;
	}
	.n-reroot {
		position: absolute;
		top: -1px;
		right: -1px;
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		border: 1px solid var(--ink);
		border-radius: 0 5px 0 5px;
		background: var(--ink);
		color: var(--paper);
		opacity: 0;
		pointer-events: none;
		transition:
			opacity 120ms ease-out,
			scale 150ms ease-out;
	}
	.n-reroot:not(:disabled):active {
		scale: 0.96;
	}
	.node.selected .n-reroot,
	.n-reroot:focus-visible {
		opacity: 1;
		pointer-events: auto;
	}
	.node.selected .n-reroot {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--on-accent);
	}

	/* Semantic zoom · compact: one line of name, screen-constant type. */
	.world[data-zoom='compact'] .node {
		justify-content: center;
		padding: 0 calc(8px / var(--k));
		border-width: calc(1px / var(--k));
		border-radius: calc(3px / var(--k));
	}
	.world[data-zoom='compact'] .n-sub,
	.world[data-zoom='compact'] .n-gen,
	.world[data-zoom='compact'] .n-grade,
	.world[data-zoom='compact'] .n-src,
	.world[data-zoom='compact'] .n-repeat,
	.world[data-zoom='compact'] .n-reroot {
		display: none;
	}
	.world[data-zoom='compact'] .n-name,
	.world[data-zoom='compact'] .node[data-tier='1'] .n-name {
		font-size: calc(11.5px / var(--k));
	}
	.world[data-zoom='compact'] .n-top {
		gap: calc(5px / var(--k));
		align-items: center;
	}
	.world[data-zoom='compact'] .n-mark {
		scale: calc(1 / var(--k));
		transform-origin: left center;
		margin-right: calc(5px / var(--k) - 5px);
	}
	.world[data-zoom='compact'] .n-foot {
		margin-top: calc(5px / var(--k));
	}
	.world[data-zoom='compact'] .n-bars {
		gap: calc(2px / var(--k));
	}
	.world[data-zoom='compact'] .n-bars i {
		width: calc(3px / var(--k));
		height: calc(7px / var(--k));
	}
	.world[data-zoom='compact'] .node[data-tier='1'] {
		box-shadow: inset calc(3px / var(--k)) 0 0 var(--accent);
	}
	.world[data-zoom='compact'] .node[data-tier='2'] {
		box-shadow: inset calc(1.5px / var(--k)) 0 0 var(--accent-quiet);
	}

	/* Semantic zoom · galaxy: every person is a block of ink; only the
	   marquee tier and the focal person keep their names. */
	.world[data-zoom='galaxy'] .node {
		padding: 0;
		border: 0;
		border-radius: calc(1.5px / var(--k));
		background: var(--conf-3);
		background-image: none;
	}
	.world[data-zoom='galaxy'] .node > :not(.n-landmark) {
		display: none;
	}
	.world[data-zoom='galaxy'] .node[data-bars='5'] {
		background: var(--conf-5);
	}
	.world[data-zoom='galaxy'] .node[data-bars='4'] {
		background: var(--conf-4);
	}
	.world[data-zoom='galaxy'] .node[data-bars='3'] {
		background: var(--conf-3);
	}
	.world[data-zoom='galaxy'] .node[data-bars='2'] {
		background: var(--conf-2);
	}
	.world[data-zoom='galaxy'] .node[data-bars='1'] {
		background: var(--conf-1);
		box-shadow: inset 0 0 0 calc(1px / var(--k)) var(--line-strong);
	}
	.world[data-zoom='galaxy'] .node[data-tier='2'] {
		box-shadow: inset 0 0 0 calc(1.5px / var(--k)) var(--accent);
	}
	.world[data-zoom='galaxy'] .node[data-tier='1'] {
		background: var(--accent);
		box-shadow: 0 0 0 calc(2px / var(--k)) var(--accent-soft);
	}
	.world[data-zoom='galaxy'] .node.root {
		background: var(--ink);
		box-shadow: 0 0 0 calc(2.5px / var(--k)) var(--paper), 0 0 0 calc(3.5px / var(--k)) var(--ink);
	}
	.world[data-zoom='galaxy'] .n-landmark {
		display: block;
		position: absolute;
		left: 0;
		bottom: calc(100% + 4px / var(--k));
		transform: scale(calc(1 / var(--k)));
		transform-origin: left bottom;
		padding: 1px 0;
		font-family: var(--font-serif);
		font-size: 13px;
		font-weight: 500;
		line-height: 1.1;
		white-space: nowrap;
		color: var(--accent);
		pointer-events: none;
		text-shadow:
			0 0 3px var(--paper),
			0 0 3px var(--paper),
			0 0 6px var(--paper);
	}
	.world[data-zoom='galaxy'] .node.root .n-landmark {
		font-family: var(--font-sans);
		font-size: 11px;
		font-weight: 600;
		color: var(--ink);
	}

	/* --- Fan chart --- */
	.fan-ring {
		fill: none;
		stroke: var(--line);
		stroke-width: 1;
		stroke-dasharray: 2 4;
		vector-effect: non-scaling-stroke;
	}
	.slice {
		fill: var(--conf-3);
		stroke: var(--paper);
		stroke-width: 1;
		vector-effect: non-scaling-stroke;
		pointer-events: auto;
		cursor: pointer;
		outline: none;
		transition: fill 120ms ease-out;
	}
	.slice[data-bars='5'] {
		fill: var(--conf-5);
	}
	.slice[data-bars='4'] {
		fill: var(--conf-4);
	}
	.slice[data-bars='2'] {
		fill: var(--conf-2);
	}
	.slice[data-bars='1'] {
		fill: var(--conf-1);
	}
	.slice[data-tier='1'] {
		fill: var(--accent);
	}
	.slice.root {
		fill: var(--surface);
		stroke: var(--ink);
		stroke-width: 1.5;
	}
	.slice.repeat {
		stroke-dasharray: 3 2;
		stroke: var(--ink-3);
	}
	.marquee-arc {
		fill: none;
		stroke: var(--accent);
		stroke-width: 2.5;
		vector-effect: non-scaling-stroke;
		pointer-events: none;
	}
	.slice-ring {
		fill: none;
		stroke: var(--accent);
		stroke-width: 2.5;
		vector-effect: non-scaling-stroke;
		pointer-events: none;
	}
	.slice.lineage:not(.selected):not(.root) {
		stroke: var(--accent);
		stroke-width: 1.5;
	}
	.fan-label {
		font-family: var(--font-sans);
		font-size: 10.5px;
		font-weight: 500;
		fill: var(--ink);
		pointer-events: none;
	}
	.fan-label.dark {
		fill: var(--paper);
	}
	.fan-label.marquee {
		font-family: var(--font-serif);
		font-size: 12.5px;
		fill: var(--on-accent);
	}
	.fan-root {
		font-family: var(--font-serif);
		font-size: 14px;
		font-weight: 500;
		fill: var(--ink);
		pointer-events: none;
	}
	.fan-gen-chip {
		pointer-events: none;
	}
	.fan-gen-chip rect {
		fill: color-mix(in oklch, var(--paper) 92%, transparent);
		stroke: var(--line);
		stroke-width: 0.8;
	}
	.fan-gen {
		font-family: var(--font-mono);
		font-size: 9px;
		font-weight: 500;
		letter-spacing: 0.05em;
		fill: var(--ink-2);
		pointer-events: none;
	}

	/* --- Generation ruler --- */
	.axis {
		position: absolute;
		z-index: 4;
		pointer-events: none;
		background: color-mix(in oklch, var(--paper) 88%, transparent);
	}
	.axis--x {
		left: 0;
		right: 0;
		top: 0;
		height: 26px;
		border-bottom: 1px solid var(--line);
	}
	.axis--y {
		top: 0;
		bottom: 0;
		right: 0;
		width: 40px;
		border-left: 1px solid var(--line);
	}
	.tick {
		position: absolute;
		display: flex;
		align-items: baseline;
		gap: 7px;
		font-size: 10px;
		letter-spacing: 0.06em;
		color: var(--ink-3);
		white-space: nowrap;
	}
	.axis--x .tick {
		left: 0;
		top: 7px;
		margin-left: -110px;
		width: 220px;
		justify-content: center;
	}
	.axis--y .tick {
		top: -6px;
		left: 0;
		width: 40px;
		justify-content: center;
	}
	.tick b {
		font-weight: 500;
		color: var(--ink-2);
	}
	.tick i {
		font-style: normal;
	}
	.tick.focus b {
		color: var(--accent);
	}
	/* Documented ancestors against the 2ⁿ a full pedigree would hold. */
	.frac {
		letter-spacing: 0.02em;
		color: var(--ink-3);
	}
	.frac.full {
		color: var(--ink);
	}
	.frac-dot {
		margin: 0 6px 0 -1px;
		color: var(--ink-3);
	}
	.frac-meter {
		position: absolute;
		left: 50%;
		top: 17px;
		width: 56px;
		height: 2px;
		translate: -50% 0;
		background: var(--line-strong);
	}
	.frac-meter span {
		display: block;
		height: 100%;
		background: var(--ink);
	}
	.axis--y.axis--slots {
		width: 62px;
	}
	.axis--y.axis--slots .tick {
		width: 62px;
	}
	.axis--y .tick.has-frac {
		top: -12px;
		flex-direction: column;
		align-items: center;
		gap: 1px;
		line-height: 1.2;
	}
	.axis--y .frac {
		font-size: 9px;
	}
	.axis--y .frac-dot {
		display: none;
	}

	/* --- Floating chrome --- */
	.path-banner {
		position: absolute;
		top: 14px;
		left: 50%;
		z-index: 8;
		display: flex;
		align-items: center;
		gap: 14px;
		max-width: calc(100% - 28px);
		padding: 9px 12px 9px 16px;
		translate: -50% 0;
		cursor: default;
	}
	.path-label {
		font-size: 21px;
		line-height: 1.1;
		letter-spacing: -0.012em;
		white-space: nowrap;
	}
	.path-steps {
		font-size: 11px;
		color: var(--ink-3);
		white-space: nowrap;
	}
	.path-ends {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		padding-left: 14px;
		border-left: 1px solid var(--line);
		font-size: 13px;
		font-weight: 500;
	}
	.path-ends > .truncate {
		max-width: 170px;
	}
	.path-ends .btn {
		max-width: 190px;
	}

	/* Relationship path: a ladder you read, not a canvas you hunt across. */
	.ladder {
		position: absolute;
		inset: 0;
		padding: 92px 20px 80px;
		cursor: default;
		user-select: text;
		-webkit-user-select: text;
	}
	.rungs {
		width: min(560px, 100%);
		margin: 0 auto;
		/* Resolved here so the focal card can invert without a circular var(). */
		--root-ink: var(--ink);
		--root-paper: var(--paper);
	}
	.rung-step {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 26px;
		margin-left: 44px;
		padding-left: 21px;
		border-left: 1.5px solid var(--accent);
		color: var(--accent);
	}
	.rung-step .kicker {
		color: var(--ink-3);
	}
	/* The thread itself carries the grade: solid, dashed, dotted. */
	.rung-step[data-grade='likely'] {
		border-left-style: dashed;
	}
	.rung-step[data-grade='candidate'],
	.rung-step[data-grade='disputed'] {
		border-left-style: dotted;
		border-left-width: 2px;
	}
	.step-grade {
		font-size: 11px;
		color: var(--ink-3);
	}
	.step-grade::before {
		content: '·';
		margin-right: 8px;
	}
	.rung-step.weakest {
		height: 34px;
	}
	.rung-step.weakest .step-grade {
		font-weight: 500;
		color: var(--ink);
	}
	.rung-step .tag {
		margin-left: auto;
	}

	.weak {
		width: min(560px, 100%);
		margin: 0 auto 22px;
		padding: 14px 16px 14px 18px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--surface);
	}
	.weak[data-grade='likely'],
	.weak[data-grade='candidate'],
	.weak[data-grade='disputed'] {
		border-style: dashed;
		border-color: var(--ink-3);
	}
	.weak.sound {
		border-style: solid;
		border-color: var(--line-strong);
	}
	.weak-title {
		margin-top: 7px;
		font-size: 20px;
		line-height: 1.2;
		letter-spacing: -0.012em;
		text-wrap: balance;
	}
	.weak-rel {
		font-family: var(--font-sans);
		font-size: 12.5px;
		letter-spacing: 0;
		color: var(--ink-3);
	}
	.weak-text {
		margin-top: 6px;
		font-size: 13px;
		line-height: 1.5;
		color: var(--ink-2);
		text-wrap: pretty;
	}
	.weak-text strong {
		font-weight: 600;
		color: var(--ink);
	}
	.weak-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 10px 16px;
		margin-top: 12px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
	}
	.weak-meter {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}
	.weak-who {
		max-width: 180px;
		font-size: 12.5px;
		font-weight: 500;
	}
	.weak-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.rung-row {
		display: grid;
		grid-template-columns: 32px minmax(0, 1fr);
		align-items: center;
		gap: 12px;
	}
	.rung-gen {
		font-size: 10.5px;
		color: var(--ink-3);
		text-align: right;
	}
	.rung-card {
		display: grid;
		grid-template-columns: 14px minmax(0, 1fr) auto;
		align-items: center;
		gap: 9px;
		min-height: 48px;
		padding: 6px 12px 6px 11px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--surface);
		text-align: left;
		transition:
			background-color 120ms ease-out,
			border-color 120ms ease-out;
	}
	.rung-card[data-bars='5'] {
		border-color: var(--ink);
	}
	.rung-card[data-bars='2'],
	.rung-card[data-bars='1'] {
		border-style: dashed;
	}
	.rung-card[data-tier='1'] {
		box-shadow: inset 3px 0 0 var(--accent);
	}
	.rung-card[data-tier='2'] {
		box-shadow: inset 1.5px 0 0 var(--accent-quiet);
	}
	.rung-card.root {
		background: var(--root-ink);
		border-color: var(--root-ink);
		border-style: solid;
		color: var(--root-paper);
		--line-strong: color-mix(in oklch, var(--root-paper) 30%, var(--root-ink));
		--ink: var(--root-paper);
		--ink-2: color-mix(in oklch, var(--root-paper) 80%, transparent);
		--ink-3: color-mix(in oklch, var(--root-paper) 62%, transparent);
	}
	.rung-card.target {
		border-color: var(--accent);
		border-style: solid;
	}
	.rung-card.selected {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.rung-mark {
		display: grid;
		place-items: center;
	}
	.rung-body {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.rung-name {
		font-size: 13.5px;
		font-weight: 550;
		line-height: 1.25;
	}
	.rung-name.serif {
		font-size: 17px;
		font-weight: 500;
		letter-spacing: -0.012em;
	}
	.rung-sub {
		font-size: 10.5px;
		color: var(--ink-3);
	}

	.empty-card {
		position: absolute;
		left: 50%;
		top: 50%;
		z-index: 8;
		width: min(440px, calc(100% - 32px));
		padding: 20px 22px;
		translate: -50% 30px;
		cursor: default;
	}
	.empty-text {
		margin-top: 8px;
		font-size: 17px;
		line-height: 1.4;
		text-wrap: pretty;
	}
	.empty-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 14px;
	}

	.notables {
		position: absolute;
		top: 40px;
		left: 14px;
		bottom: 64px;
		z-index: 9;
		width: 268px;
		max-height: calc(100% - 104px);
		height: fit-content;
		padding: 14px 8px 8px 14px;
		cursor: default;
	}
	.notables--lines {
		top: 12px;
		bottom: 12px;
		max-height: calc(100% - 24px);
	}
	.rail-head {
		padding-right: 6px;
	}
	.rail-sub {
		margin-top: 4px;
		font-size: 12px;
		line-height: 1.4;
		color: var(--ink-3);
	}
	.rail-tier {
		display: flex;
		align-items: center;
		gap: 7px;
		margin-top: 14px;
		padding: 0 6px 6px 0;
		border-bottom: 1px solid var(--accent-line);
	}
	.rail-tier .num {
		margin-left: auto;
		color: var(--ink-3);
	}
	.rail-row {
		display: flex;
		align-items: center;
		border-bottom: 1px solid var(--line);
	}
	.rail-row:last-child {
		border-bottom: 0;
	}
	.rail-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 3px;
		padding: 8px 4px 8px 0;
		text-align: left;
	}
	.rail-name {
		font-size: 13px;
		font-weight: 500;
		line-height: 1.2;
	}
	.rail-name.serif {
		font-size: 16.5px;
		font-weight: 450;
		letter-spacing: -0.01em;
	}
	.rail-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.rail-row.active .rail-name {
		color: var(--accent);
	}
	.rail-act {
		width: 28px;
		color: var(--ink-3);
	}
	.rail-here {
		flex: none;
		padding: 0 4px;
		font-size: 9px;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--accent);
	}
	.rail-empty {
		padding: 10px 0;
	}

	.controls {
		position: absolute;
		right: 14px;
		bottom: 14px;
		z-index: 8;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 8px;
		cursor: default;
	}
	.axis--y ~ .controls {
		right: 54px;
	}
	.axis--y.axis--slots ~ .controls {
		right: 76px;
	}
	.zoom {
		display: flex;
		align-items: center;
		padding: 3px;
		border-radius: var(--r-md);
	}
	.zoom .icon-btn {
		width: 30px;
		height: 30px;
		border-radius: 3px;
	}
	.zoom-pct {
		width: 42px;
		text-align: center;
		font-size: 11px;
		color: var(--ink-2);
	}
	.zoom-sep {
		width: 1px;
		height: 16px;
		margin: 0 3px;
		background: var(--line-strong);
	}
	.minimap {
		display: grid;
		place-items: center;
		border-radius: var(--r-md);
		cursor: crosshair;
		touch-action: none;
		overflow: hidden;
	}
	.minimap svg {
		overflow: hidden;
	}
	.mini-node {
		fill: var(--conf-3);
	}
	.mini-node[data-tier='1'],
	.mini-node[data-tier='2'] {
		fill: var(--accent);
	}
	.mini-view {
		fill: var(--accent-soft);
		stroke: var(--accent);
		stroke-width: 1;
	}

	.legend {
		position: absolute;
		left: 14px;
		bottom: 14px;
		z-index: 7;
		display: flex;
		align-items: center;
		gap: 18px;
		padding: 8px 12px;
		border-radius: var(--r-md);
		cursor: default;
	}
	.legend-group {
		display: flex;
		align-items: center;
		gap: 9px;
	}
	.legend-ramp {
		display: inline-flex;
		gap: 2px;
	}
	.legend-ramp i {
		width: 14px;
		height: 9px;
		background: var(--conf-3);
	}
	.legend-ramp i[data-bars='1'] {
		background: var(--conf-1);
		box-shadow: inset 0 0 0 1px var(--line-strong);
	}
	.legend-ramp i[data-bars='2'] {
		background: var(--conf-2);
	}
	.legend-ramp i[data-bars='4'] {
		background: var(--conf-4);
	}
	.legend-ramp i[data-bars='5'] {
		background: var(--conf-5);
	}
	.legend-note {
		font-size: 11px;
		color: var(--ink-3);
	}
	.legend-tiers {
		display: inline-flex;
		gap: 10px;
	}

	.sheet-scrim {
		position: fixed;
		inset: 0;
		z-index: 50;
		background: var(--scrim);
	}
	.notables-sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 51;
		max-height: 72dvh;
		padding: 8px 12px calc(20px + env(safe-area-inset-bottom, 0px)) 18px;
		border-radius: 14px 14px 0 0;
		background: var(--surface);
		box-shadow: var(--shadow-modal);
	}
	.sheet-grabber {
		width: 36px;
		height: 4px;
		margin: 0 auto 12px;
		border-radius: 2px;
		background: var(--line-strong);
	}

	@media (hover: hover) and (pointer: fine) {
		.node:hover {
			background: color-mix(in oklch, var(--surface) 92%, var(--ink));
		}
		.node.root:hover {
			background: color-mix(in oklch, var(--ink) 90%, var(--paper));
		}
		.node:hover .n-reroot {
			opacity: 1;
			pointer-events: auto;
		}
		.n-beyond:hover,
		.n-missing:hover {
			opacity: 1;
			border-color: var(--accent);
			color: var(--accent);
		}
		.slice:hover {
			fill: color-mix(in oklch, var(--accent) 34%, var(--conf-3));
		}
		.slice[data-tier='1']:hover {
			fill: color-mix(in oklch, var(--accent) 84%, var(--ink));
		}
		.rung-card:hover {
			background: color-mix(in oklch, var(--surface) 92%, var(--ink));
		}
		.rail-main:hover .rail-name {
			text-decoration: underline;
			text-decoration-color: var(--line-strong);
			text-underline-offset: 3px;
		}
	}

	@container (max-width: 1540px) {
		.mode-full {
			display: none;
		}
		.mode-short {
			display: inline;
		}
		.persp-label {
			display: none;
		}
	}
	@container (max-width: 1340px) {
		.stats span:not(.tag):not(:first-child) {
			display: none;
		}
		.persp-btn {
			max-width: 190px;
		}
	}
	@container (max-width: 1180px) {
		.stats {
			display: none;
		}
		.modes :global(svg) {
			display: none;
		}
		.depth-select {
			max-width: 176px;
		}
	}

	@media (max-width: 899px) {
		.toolbar {
			flex-wrap: wrap;
			gap: 6px;
			padding: 8px 12px;
		}
		.modes {
			width: 100%;
			overflow-x: auto;
			scrollbar-width: none;
		}
		.modes > button {
			flex: 1;
			height: 34px;
			padding: 0 6px;
			font-size: 12px;
		}
		.modes :global(svg) {
			display: none;
		}
		.perspective {
			flex: 1 1 auto;
			padding-left: 0;
			border-left: 0;
		}
		.pop-anchor {
			flex: 1;
		}
		.persp-btn {
			width: 100%;
			max-width: none;
			min-height: 40px;
			height: 40px;
			justify-content: flex-start;
		}
		.persp-btn :global(svg:last-child) {
			margin-left: auto;
		}
		.tool-group {
			width: 100%;
			gap: 6px;
		}
		.tool-group--path {
			width: auto;
		}
		.tool-group .btn,
		.tool-group .icon-btn {
			min-height: 40px;
			height: 40px;
		}
		.tool-group .icon-btn {
			width: 40px;
		}
		.depth {
			display: flex;
			flex: 1;
			min-width: 0;
		}
		.depth-select {
			width: 100%;
			max-width: none;
			height: 44px;
			font-size: 16px;
		}
		.depth-all {
			flex: none;
			padding: 0 10px;
		}
		.stats {
			display: none;
		}
		.notables-toggle {
			flex: none;
			padding: 0 10px;
		}
		.pop {
			position: fixed;
			top: calc(var(--header-h) + 136px);
			left: 12px;
			right: 12px;
			width: auto;
		}
		.legend {
			display: none;
		}
		.controls {
			right: 10px;
			bottom: 10px;
		}
		.zoom {
			flex-direction: column;
		}
		.zoom .icon-btn {
			width: 40px;
			height: 40px;
		}
		.zoom-pct,
		.zoom-sep {
			display: none;
		}
		.minimap {
			display: none;
		}
		.path-banner {
			top: 36px;
			flex-wrap: wrap;
			gap: 4px 10px;
			width: calc(100% - 20px);
			padding: 10px 12px;
		}
		.path-ends {
			width: 100%;
			padding: 6px 0 0;
			border-left: 0;
			border-top: 1px solid var(--line);
		}
		.path-ends > .truncate {
			flex: 1;
			max-width: none;
		}
		.ladder {
			padding: 184px 12px 40px;
		}
		.path-ends .pop-anchor {
			flex: 1;
			min-width: 0;
		}
		.path-ends .btn {
			width: 100%;
			max-width: none;
			justify-content: space-between;
		}
		.path-label {
			font-size: 19px;
		}
		.rung-row {
			grid-template-columns: 26px minmax(0, 1fr);
			gap: 8px;
		}
		.rung-step {
			margin-left: 34px;
			padding-left: 14px;
		}
		.weak {
			padding: 12px 14px;
		}
		.weak-title {
			font-size: 18px;
		}
		.weak-actions {
			width: 100%;
		}
		.weak-actions .btn {
			flex: 1;
		}
		.rung-card :global(.grade) {
			display: none;
		}
	}
</style>
