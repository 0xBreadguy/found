import type {
	EpistemicGrade,
	PublishedBundle,
	PublicPerson,
	Relationship,
	RelationshipKind
} from '@found/core/schema';

export type TreePerspective = 'pedigree' | 'descendant' | 'hourglass' | 'fan' | 'path' | 'lines';
export type TreeOrientation = 'horizontal' | 'vertical';
export type SemanticZoomTier = 'detail' | 'compact' | 'galaxy';

export interface FanGeometry {
	innerRadius: number;
	outerRadius: number;
	startAngle: number;
	endAngle: number;
	midAngle: number;
	slotIndex: number;
	slotCount: number;
	/** Number of terminal known lines in this ancestor's subtree (populated on deep proportional fans). */
	knownLines?: number;
	/** True when angular spans are allocated proportionally by known lines (depth > 7). */
	proportional?: boolean;
}

/** Fans of up to 7 generations keep classical equal 2^gen angular slots. */
export const FAN_EQUAL_SLOT_MAX_GEN = 7;

export interface FanLabelInput {
	id: string;
	fan: FanGeometry;
	x: number;
	y: number;
	fullName: string;
	shortName: string;
	dark: boolean;
	isMarquee: boolean;
}

export interface FanLabelPlacement {
	id: string;
	text: string;
	mode: 'curved' | 'tangential' | 'radial';
	arcPath?: string;
	fontSizeWorld?: number;
	transform?: string;
	uprightReversed?: boolean;
	dark: boolean;
	isMarquee: boolean;
}

export interface TreeDisplayNode {
	/** Unique occurrence ID (distinct from canonical personId when pedigree collapse occurs) */
	occurrenceId: string;
	/** Canonical person ID from PublishedBundle */
	personId: string;
	person: PublicPerson;
	/** Signed generation relative to focal root: +1 parents, +2 grandparents, 0 root, -1 children */
	generation: number;
	/** Absolute generation depth from focal root */
	depth: number;
	/** Top-left x coordinate (or Cartesian label anchor x in fan mode) */
	x: number;
	/** Top-left y coordinate (or Cartesian label anchor y in fan mode) */
	y: number;
	width: number;
	height: number;
	/** True when this canonical person already appeared earlier in the same display layout */
	isRepeatOccurrence: boolean;
	/** Points back to the first/primary occurrenceId when isRepeatOccurrence is true */
	primaryOccurrenceId?: string;
	parentOccurrenceIds: string[];
	childOccurrenceIds: string[];
	spouseOccurrenceIds: string[];
	/** Incoming relationship kind from the adjacent traversal node */
	edgeKind?: RelationshipKind;
	side: 'root' | 'ancestor' | 'descendant' | 'spouse' | 'path';
	fan?: FanGeometry;
}

export interface TreeDisplayEdge {
	id: string;
	fromOccurrenceId: string;
	toOccurrenceId: string;
	fromPersonId: string;
	toPersonId: string;
	kind: RelationshipKind;
	epistemic: EpistemicGrade;
	isRepeatLink?: boolean;
}

export interface TreeBounds {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
	width: number;
	height: number;
}

export interface RelationshipPathStep {
	fromPersonId: string;
	toPersonId: string;
	direction: 'parent' | 'child' | 'spouse';
	kind: RelationshipKind;
	epistemic: EpistemicGrade;
}

export interface RelationshipPathResult {
	fromPersonId: string;
	toPersonId: string;
	found: boolean;
	/** Human-readable English kinship label (e.g. "Maternal Great-Grandfather", "3rd Cousin") */
	label: string;
	/** Short lineage qualifier if determinable */
	lineageSide?: 'maternal' | 'paternal';
	/** Number of parent hops to LCA (blood paths) */
	upSteps?: number;
	/** Number of child hops from LCA (blood paths) */
	downSteps?: number;
	/** Lowest common ancestor person ID when connected by blood */
	commonAncestorId?: string;
	personIds: string[];
	steps: RelationshipPathStep[];
}

export interface TreeLayoutOptions {
	perspective: TreePerspective;
	rootPersonId: string;
	/** Target person ID when perspective === 'path' */
	targetPersonId?: string;
	orientation?: TreeOrientation;
	maxGenerationsUp?: number;
	maxGenerationsDown?: number;
	nodeWidth?: number;
	nodeHeight?: number;
	levelGap?: number;
	siblingGap?: number;
	spouseGap?: number;
	/** Fan chart inner radius for focal root disc */
	fanCenterRadius?: number;
	/** Fan chart ring thickness per generation */
	fanRingWidth?: number;
	/** Total angular sweep in radians (default 2 * Math.PI for full circle, or Math.PI for semicircle) */
	fanSweepRadians?: number;
	/** Starting angle in radians (default -Math.PI / 2 so 12 o'clock is top) */
	fanStartAngle?: number;
}

export interface TreeLayoutResult {
	perspective: TreePerspective;
	orientation: TreeOrientation;
	rootPersonId: string;
	nodes: TreeDisplayNode[];
	edges: TreeDisplayEdge[];
	bounds: TreeBounds;
	maxGenerationUp: number;
	maxGenerationDown: number;
	repeatOccurrenceCount: number;
	occurrenceByPersonId: Record<string, string[]>;
	relationshipPath: RelationshipPathResult | null;
}

export interface CanvasTile {
	col: number;
	row: number;
	worldX: number;
	worldY: number;
	worldWidth: number;
	worldHeight: number;
	pixelWidth: number;
	pixelHeight: number;
}

export interface SafeCanvasTiling {
	tiles: CanvasTile[];
	totalWidthPx: number;
	totalHeightPx: number;
	effectiveDpr: number;
	exceedsSingleCanvasLimit: boolean;
}

/** iOS Safari hard limit is 16,777,216 pixels; keep a safe margin below it. */
export const MAX_SAFE_CANVAS_PIXELS = 16_000_000;
export const MAX_SAFE_CANVAS_DIMENSION = 4096;

interface ParentLink {
	parentId: string;
	kind: RelationshipKind;
	epistemic: EpistemicGrade;
}

interface ChildLink {
	childId: string;
	kind: RelationshipKind;
	epistemic: EpistemicGrade;
}

interface SpouseLink {
	spouseId: string;
	kind: RelationshipKind;
	epistemic: EpistemicGrade;
	sortYear: number;
}

interface GraphIndex {
	personMap: Map<string, PublicPerson>;
	parentsByChild: Map<string, ParentLink[]>;
	childrenByParent: Map<string, ChildLink[]>;
	spousesByPerson: Map<string, SpouseLink[]>;
}

const PARENT_KINDS = new Set<RelationshipKind>([
	'biological_parent',
	'adoptive_parent',
	'step_parent'
]);

const SPOUSE_KINDS = new Set<RelationshipKind>(['spouse', 'partner']);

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

function buildGraphIndex(bundle: PublishedBundle): GraphIndex {
	const personMap = new Map<string, PublicPerson>();
	for (const p of bundle.people) {
		personMap.set(p.id, p);
	}

	const parentsByChild = new Map<string, ParentLink[]>();
	const childrenByParent = new Map<string, ChildLink[]>();
	const spousesByPerson = new Map<string, SpouseLink[]>();

	for (const rel of bundle.relationships) {
		if (!personMap.has(rel.fromId) || !personMap.has(rel.toId)) continue;

		if (PARENT_KINDS.has(rel.kind)) {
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
		} else if (SPOUSE_KINDS.has(rel.kind)) {
			const sortYear = rel.startDate?.sortYear ?? rel.startDate?.earliestYear ?? Number.MAX_SAFE_INTEGER;
			const addSpouse = (a: string, b: string) => {
				const list = spousesByPerson.get(a) ?? [];
				if (!list.some((x) => x.spouseId === b)) {
					list.push({ spouseId: b, kind: rel.kind, epistemic: rel.epistemic, sortYear });
					spousesByPerson.set(a, list);
				}
			};
			addSpouse(rel.fromId, rel.toId);
			addSpouse(rel.toId, rel.fromId);
		}
	}

	// Deterministic sorting so layouts never jitter across reloads
	for (const [, list] of parentsByChild) {
		list.sort((a, b) => {
			const kr = parentKindRank(a.kind) - parentKindRank(b.kind);
			if (kr !== 0) return kr;
			const pa = personMap.get(a.parentId);
			const pb = personMap.get(b.parentId);
			const sr = sexRank(pa?.sex) - sexRank(pb?.sex);
			if (sr !== 0) return sr;
			return a.parentId.localeCompare(b.parentId);
		});
	}

	for (const [, list] of childrenByParent) {
		list.sort((a, b) => {
			const ca = personMap.get(a.childId);
			const cb = personMap.get(b.childId);
			const ya = ca?.birth?.sortYear ?? ca?.birth?.earliestYear ?? Number.MAX_SAFE_INTEGER;
			const yb = cb?.birth?.sortYear ?? cb?.birth?.earliestYear ?? Number.MAX_SAFE_INTEGER;
			if (ya !== yb) return ya - yb;
			const na = ca?.displayName ?? '';
			const nb = cb?.displayName ?? '';
			const nc = na.localeCompare(nb);
			if (nc !== 0) return nc;
			return a.childId.localeCompare(b.childId);
		});
	}

	for (const [, list] of spousesByPerson) {
		list.sort((a, b) => {
			if (a.sortYear !== b.sortYear) return a.sortYear - b.sortYear;
			return a.spouseId.localeCompare(b.spouseId);
		});
	}

	return { personMap, parentsByChild, childrenByParent, spousesByPerson };
}

/**
 * Builds an SVG circular arc path along a fan slice's mid-radius for `<textPath>`,
 * reversing sweep direction in the bottom semicircle so curved names always read
 * upright left-to-right.
 */
export function buildFanArcTextPath(
	fan: FanGeometry,
	padAngle = 0
): { d: string; reversed: boolean } | null {
	const span = fan.endAngle - fan.startAngle;
	const safePad = Math.max(0, Math.min(padAngle, span * 0.4));
	const a0 = fan.startAngle + safePad;
	const a1 = fan.endAngle - safePad;
	if (a1 - a0 <= 1e-4) return null;

	const midR = (fan.innerRadius + fan.outerRadius) / 2;
	if (midR <= 0) return null;

	const reversed = Math.sin(fan.midAngle) > 1e-6;
	const large = a1 - a0 > Math.PI ? 1 : 0;
	const startA = reversed ? a1 : a0;
	const endA = reversed ? a0 : a1;
	const sweepFlag = reversed ? 0 : 1;

	const x0 = Math.cos(startA) * midR;
	const y0 = Math.sin(startA) * midR;
	const x1 = Math.cos(endA) * midR;
	const y1 = Math.sin(endA) * midR;
	return {
		d: `M${x0.toFixed(3)} ${y0.toFixed(3)}A${midR.toFixed(3)} ${midR.toFixed(3)} 0 ${large} ${sweepFlag} ${x1.toFixed(3)} ${y1.toFixed(3)}`,
		reversed
	};
}

/**
 * Chooses curved ring text, flat tangential text, or radial text for each fan slice
 * at zoom `scale`, guaranteeing text fits cleanly inside its slice with margin.
 */
export function computeFanLabelLayout(
	items: readonly FanLabelInput[],
	scale: number
): FanLabelPlacement[] {
	const k = Math.max(0.05, scale);
	const out: FanLabelPlacement[] = [];

	for (const item of items) {
		const { fan } = item;
		if (fan.innerRadius <= 0) continue;

		const span = fan.endAngle - fan.startAngle;
		const midR = (fan.innerRadius + fan.outerRadius) / 2;
		const arcPx = span * midR * k;
		const ringPx = (fan.outerRadius - fan.innerRadius) * k;

		const padAngle = Math.min(span * 0.08, 4 / Math.max(1, midR * k));
		const usableArcPx = Math.max(0, (span - 2 * padAngle) * midR * k);
		const charW = item.isMarquee ? 7.0 : 6.1;
		const widthOf = (s: string) => s.length * charW + 6;

		let text = '';
		let tangential = false;
		if (ringPx >= 16 && usableArcPx >= widthOf(item.fullName)) {
			text = item.fullName;
			tangential = true;
		} else if (ringPx >= 16 && usableArcPx >= widthOf(item.shortName)) {
			text = item.shortName;
			tangential = true;
		} else if (arcPx >= 12 && ringPx >= widthOf(item.shortName)) {
			text = item.shortName;
		} else {
			continue;
		}

		// Use curved `<textPath>` along the ring whenever the slice has visible curvature (~5.2°+).
		if (tangential && span >= 0.09) {
			const arc = buildFanArcTextPath(fan, padAngle);
			if (arc) {
				const basePx = item.isMarquee ? 12.5 : 10.5;
				out.push({
					id: item.id,
					text,
					mode: 'curved',
					arcPath: arc.d,
					fontSizeWorld: Number((basePx / k).toFixed(3)),
					uprightReversed: arc.reversed,
					dark: item.dark,
					isMarquee: item.isMarquee
				});
				continue;
			}
		}

		let deg = (fan.midAngle * 180) / Math.PI;
		if (tangential) {
			deg += 90;
		}
		const norm = ((deg % 360) + 360) % 360;
		if (norm > 90 && norm < 270) deg += 180;

		out.push({
			id: item.id,
			text,
			mode: tangential ? 'tangential' : 'radial',
			transform: `translate(${item.x} ${item.y}) rotate(${deg}) scale(${1 / k})`,
			dark: item.dark,
			isMarquee: item.isMarquee
		});
	}

	return out;
}

export function getSemanticZoomTier(scale: number): SemanticZoomTier {
	if (scale >= 0.72) return 'detail';
	if (scale >= 0.34) return 'compact';
	return 'galaxy';
}

export function computeSafeCanvasTiling(
	bounds: TreeBounds,
	scale: number,
	devicePixelRatio = 1,
	tileSizePx = 1024
): SafeCanvasTiling {
	const safeScale = Math.max(0.05, scale);
	const rawDpr = Math.max(1, Math.min(devicePixelRatio, 3));
	const worldW = Math.max(1, bounds.width);
	const worldH = Math.max(1, bounds.height);

	let totalWidthPx = Math.ceil(worldW * safeScale * rawDpr);
	let totalHeightPx = Math.ceil(worldH * safeScale * rawDpr);

	const exceedsSingleCanvasLimit =
		totalWidthPx * totalHeightPx > MAX_SAFE_CANVAS_PIXELS ||
		totalWidthPx > MAX_SAFE_CANVAS_DIMENSION ||
		totalHeightPx > MAX_SAFE_CANVAS_DIMENSION;

	let effectiveDpr = rawDpr;
	if (exceedsSingleCanvasLimit && rawDpr > 1) {
		// Keep crisp tiles while bounding total pixel budget sensibly
		const ratio = Math.sqrt(MAX_SAFE_CANVAS_PIXELS / Math.max(1, totalWidthPx * totalHeightPx));
		effectiveDpr = Math.max(1, Math.min(rawDpr, Number((rawDpr * Math.max(ratio, 0.5)).toFixed(2))));
		totalWidthPx = Math.ceil(worldW * safeScale * effectiveDpr);
		totalHeightPx = Math.ceil(worldH * safeScale * effectiveDpr);
	}

	const safeTilePx = Math.max(256, Math.min(tileSizePx, MAX_SAFE_CANVAS_DIMENSION));
	const worldTileSpan = safeTilePx / (safeScale * effectiveDpr);
	const cols = Math.max(1, Math.ceil(worldW / worldTileSpan));
	const rows = Math.max(1, Math.ceil(worldH / worldTileSpan));
	const tiles: CanvasTile[] = [];

	for (let row = 0; row < rows; row++) {
		for (let col = 0; col < cols; col++) {
			const worldX = bounds.minX + col * worldTileSpan;
			const worldY = bounds.minY + row * worldTileSpan;
			const worldWidth = Math.min(worldTileSpan, bounds.maxX - worldX);
			const worldHeight = Math.min(worldTileSpan, bounds.maxY - worldY);
			tiles.push({
				col,
				row,
				worldX,
				worldY,
				worldWidth: Math.max(1, worldWidth),
				worldHeight: Math.max(1, worldHeight),
				pixelWidth: Math.max(1, Math.ceil(worldWidth * safeScale * effectiveDpr)),
				pixelHeight: Math.max(1, Math.ceil(worldHeight * safeScale * effectiveDpr))
			});
		}
	}

	return {
		tiles,
		totalWidthPx,
		totalHeightPx,
		effectiveDpr,
		exceedsSingleCanvasLimit
	};
}

function ordinal(n: number): string {
	const mod100 = n % 100;
	if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
	const mod10 = n % 10;
	if (mod10 === 1) return `${n}st`;
	if (mod10 === 2) return `${n}nd`;
	if (mod10 === 3) return `${n}rd`;
	return `${n}th`;
}

function removedPhrase(removed: number): string {
	if (removed <= 0) return '';
	if (removed === 1) return ' once removed';
	if (removed === 2) return ' twice removed';
	return ` ${removed} times removed`;
}

function gendered(sex: 'M' | 'F' | 'U' | undefined, female: string, male: string, neutral: string): string {
	if (sex === 'F') return female;
	if (sex === 'M') return male;
	return neutral;
}

function describeBloodKinship(
	up: number,
	down: number,
	targetPerson: PublicPerson | undefined,
	firstStepKind: RelationshipKind | undefined,
	lineageSide: 'maternal' | 'paternal' | undefined
): string {
	const sex = targetPerson?.sex;
	const sidePrefix = lineageSide ? `${lineageSide === 'maternal' ? 'Maternal' : 'Paternal'} ` : '';

	if (up === 0 && down === 0) return 'Self';

	if (up === 1 && down === 0) {
		const base = gendered(sex, 'Mother', 'Father', 'Parent');
		if (firstStepKind === 'adoptive_parent') return `Adoptive ${base}`;
		if (firstStepKind === 'step_parent') return `Step-${base}`;
		return base;
	}

	if (up === 0 && down === 1) {
		return gendered(sex, 'Daughter', 'Son', 'Child');
	}

	if (up >= 2 && down === 0) {
		const base = gendered(sex, 'Grandmother', 'Grandfather', 'Grandparent');
		if (up === 2) return `${sidePrefix}${base}`;
		if (up === 3) return `${sidePrefix}Great-${base}`;
		return `${sidePrefix}${ordinal(up - 2)} Great-${base}`;
	}

	if (up === 0 && down >= 2) {
		const base = gendered(sex, 'Granddaughter', 'Grandson', 'Grandchild');
		if (down === 2) return base;
		if (down === 3) return `Great-${base}`;
		return `${ordinal(down - 2)} Great-${base}`;
	}

	if (up === 1 && down === 1) {
		return gendered(sex, 'Sister', 'Brother', 'Sibling');
	}

	if (up >= 2 && down === 1) {
		const base = gendered(sex, 'Aunt', 'Uncle', "Parent's Sibling");
		if (up === 2) return `${sidePrefix}${base}`;
		if (up === 3) return `${sidePrefix}Great-${base}`;
		return `${sidePrefix}${ordinal(up - 2)} Great-${base}`;
	}

	if (up === 1 && down >= 2) {
		const base = gendered(sex, 'Niece', 'Nephew', 'Nibling');
		if (down === 2) return base;
		if (down === 3) return `Great-${base}`;
		return `${ordinal(down - 2)} Great-${base}`;
	}

	const degree = Math.min(up, down) - 1;
	const removed = Math.abs(up - down);
	return `${ordinal(degree)} Cousin${removedPhrase(removed)}`;
}

function inferLineageSide(
	firstParent: PublicPerson | undefined
): 'maternal' | 'paternal' | undefined {
	if (!firstParent) return undefined;
	if (firstParent.sex === 'F') return 'maternal';
	if (firstParent.sex === 'M') return 'paternal';
	const branch = firstParent.branch?.toLowerCase() ?? '';
	if (branch.includes('maternal')) return 'maternal';
	if (branch.includes('paternal')) return 'paternal';
	return undefined;
}

export function findRelationshipPath(
	bundle: PublishedBundle,
	fromId: string,
	toId: string
): RelationshipPathResult {
	const index = buildGraphIndex(bundle);

	if (!index.personMap.has(fromId) || !index.personMap.has(toId)) {
		return {
			fromPersonId: fromId,
			toPersonId: toId,
			found: false,
			label: 'No path found',
			personIds: [],
			steps: []
		};
	}

	if (fromId === toId) {
		return {
			fromPersonId: fromId,
			toPersonId: toId,
			found: true,
			label: 'Self',
			upSteps: 0,
			downSteps: 0,
			commonAncestorId: fromId,
			personIds: [fromId],
			steps: []
		};
	}

	interface QueueEntry {
		personId: string;
	}

	const visited = new Set<string>([fromId]);
	const prev = new Map<string, RelationshipPathStep>();
	const queue: QueueEntry[] = [{ personId: fromId }];
	let head = 0;

	while (head < queue.length) {
		const current = queue[head++];
		if (!current) break;
		const currId = current.personId;

		const neighbors: RelationshipPathStep[] = [];

		for (const p of index.parentsByChild.get(currId) ?? []) {
			neighbors.push({
				fromPersonId: currId,
				toPersonId: p.parentId,
				direction: 'parent',
				kind: p.kind,
				epistemic: p.epistemic
			});
		}

		for (const c of index.childrenByParent.get(currId) ?? []) {
			neighbors.push({
				fromPersonId: currId,
				toPersonId: c.childId,
				direction: 'child',
				kind: c.kind,
				epistemic: c.epistemic
			});
		}

		for (const s of index.spousesByPerson.get(currId) ?? []) {
			neighbors.push({
				fromPersonId: currId,
				toPersonId: s.spouseId,
				direction: 'spouse',
				kind: s.kind,
				epistemic: s.epistemic
			});
		}

		for (const step of neighbors) {
			if (visited.has(step.toPersonId)) continue;
			visited.add(step.toPersonId);
			prev.set(step.toPersonId, step);
			if (step.toPersonId === toId) {
				head = queue.length;
				break;
			}
			queue.push({ personId: step.toPersonId });
		}
	}

	if (!visited.has(toId)) {
		return {
			fromPersonId: fromId,
			toPersonId: toId,
			found: false,
			label: 'No recorded connection',
			personIds: [],
			steps: []
		};
	}

	const steps: RelationshipPathStep[] = [];
	let cursor = toId;
	while (cursor !== fromId) {
		const step = prev.get(cursor);
		if (!step) break;
		steps.push(step);
		cursor = step.fromPersonId;
	}
	steps.reverse();

	const personIds = [fromId, ...steps.map((s) => s.toPersonId)];
	const targetPerson = index.personMap.get(toId);

	// Classify path
	const spouseIndices: number[] = [];
	for (let i = 0; i < steps.length; i++) {
		if (steps[i]?.direction === 'spouse') spouseIndices.push(i);
	}

	// Case 1: pure bloodline (zero spouse hops, contiguous parent* followed by child*)
	const isPureBlood = (slice: RelationshipPathStep[]): { ok: boolean; up: number; down: number } => {
		let seenChild = false;
		let up = 0;
		let down = 0;
		for (const s of slice) {
			if (s.direction === 'spouse') return { ok: false, up: 0, down: 0 };
			if (s.direction === 'parent') {
				if (seenChild) return { ok: false, up: 0, down: 0 };
				up++;
			} else {
				seenChild = true;
				down++;
			}
		}
		return { ok: true, up, down };
	};

	if (spouseIndices.length === 0) {
		const blood = isPureBlood(steps);
		if (blood.ok) {
			const firstParent = blood.up > 0 ? index.personMap.get(steps[0]!.toPersonId) : undefined;
			const lineageSide = blood.up >= 2 ? inferLineageSide(firstParent) : undefined;
			const lcaId = blood.up === 0 ? fromId : steps[blood.up - 1]!.toPersonId;
			return {
				fromPersonId: fromId,
				toPersonId: toId,
				found: true,
				label: describeBloodKinship(blood.up, blood.down, targetPerson, steps[0]?.kind, lineageSide),
				lineageSide,
				upSteps: blood.up,
				downSteps: blood.down,
				commonAncestorId: lcaId,
				personIds,
				steps
			};
		}
	}

	// Case 2: direct spouse / partner
	if (steps.length === 1 && steps[0]?.direction === 'spouse') {
		return {
			fromPersonId: fromId,
			toPersonId: toId,
			found: true,
			label: steps[0].kind === 'partner' ? 'Partner' : 'Spouse',
			personIds,
			steps
		};
	}

	// Case 3: single marital hop at the end (e.g. Spouse of Aunt, Brother-in-Law, Son-in-Law)
	if (spouseIndices.length === 1 && spouseIndices[0] === steps.length - 1) {
		const prefix = steps.slice(0, -1);
		const blood = isPureBlood(prefix);
		if (blood.ok) {
			const spousePivot = index.personMap.get(prefix[prefix.length - 1]!.toPersonId);
			if (blood.up === 1 && blood.down === 1) {
				return {
					fromPersonId: fromId,
					toPersonId: toId,
					found: true,
					label: gendered(targetPerson?.sex, 'Sister-in-Law', 'Brother-in-Law', 'Sibling-in-Law'),
					personIds,
					steps
				};
			}
			if (blood.up === 0 && blood.down === 1) {
				return {
					fromPersonId: fromId,
					toPersonId: toId,
					found: true,
					label: gendered(targetPerson?.sex, 'Daughter-in-Law', 'Son-in-Law', 'Child-in-Law'),
					personIds,
					steps
				};
			}
			const firstParent = blood.up > 0 ? index.personMap.get(prefix[0]!.toPersonId) : undefined;
			const lineageSide = blood.up >= 2 ? inferLineageSide(firstParent) : undefined;
			const pivotLabel = describeBloodKinship(blood.up, blood.down, spousePivot, prefix[0]?.kind, lineageSide);
			return {
				fromPersonId: fromId,
				toPersonId: toId,
				found: true,
				label: `Spouse of ${pivotLabel}`,
				lineageSide,
				personIds,
				steps
			};
		}
	}

	// Case 4: single marital hop at the start (e.g. Mother-in-Law, Spouse's Grandfather)
	if (spouseIndices.length === 1 && spouseIndices[0] === 0) {
		const suffix = steps.slice(1);
		const blood = isPureBlood(suffix);
		if (blood.ok) {
			if (blood.up === 1 && blood.down === 0) {
				return {
					fromPersonId: fromId,
					toPersonId: toId,
					found: true,
					label: gendered(targetPerson?.sex, 'Mother-in-Law', 'Father-in-Law', 'Parent-in-Law'),
					personIds,
					steps
				};
			}
			if (blood.up === 1 && blood.down === 1) {
				return {
					fromPersonId: fromId,
					toPersonId: toId,
					found: true,
					label: gendered(targetPerson?.sex, 'Sister-in-Law', 'Brother-in-Law', 'Sibling-in-Law'),
					personIds,
					steps
				};
			}
			const firstParent = blood.up > 0 ? index.personMap.get(suffix[0]!.toPersonId) : undefined;
			const lineageSide = blood.up >= 2 ? inferLineageSide(firstParent) : undefined;
			const suffixLabel = describeBloodKinship(blood.up, blood.down, targetPerson, suffix[0]?.kind, lineageSide);
			return {
				fromPersonId: fromId,
				toPersonId: toId,
				found: true,
				label: `Spouse's ${suffixLabel}`,
				lineageSide,
				personIds,
				steps
			};
		}
	}

	const viaMarriage = spouseIndices.length > 0;
	return {
		fromPersonId: fromId,
		toPersonId: toId,
		found: true,
		label: viaMarriage
			? `Connected by marriage (${steps.length} steps)`
			: `Related (${steps.length} steps)`,
		personIds,
		steps
	};
}

// --- Tidy Subtree Layout Builders ---

interface AncestorTreeNode {
	occurrenceId: string;
	personId: string;
	generation: number;
	isRepeatOccurrence: boolean;
	primaryOccurrenceId?: string;
	edgeKind?: RelationshipKind;
	edgeEpistemic?: EpistemicGrade;
	parents: AncestorTreeNode[];
	spanUnits: number;
	centerUnit: number;
}

interface DescendantTreeNode {
	occurrenceId: string;
	personId: string;
	generation: number;
	isRepeatOccurrence: boolean;
	primaryOccurrenceId?: string;
	edgeKind?: RelationshipKind;
	edgeEpistemic?: EpistemicGrade;
	spouses: Array<{
		occurrenceId: string;
		personId: string;
		kind: RelationshipKind;
		epistemic: EpistemicGrade;
		isRepeatOccurrence: boolean;
		primaryOccurrenceId?: string;
	}>;
	children: DescendantTreeNode[];
	spanUnits: number;
	centerUnit: number;
}

function computeBounds(nodes: TreeDisplayNode[]): TreeBounds {
	if (nodes.length === 0) {
		return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 };
	}

	let minX = Number.POSITIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;

	for (const n of nodes) {
		if (n.fan) {
			const r = n.fan.outerRadius;
			minX = Math.min(minX, -r);
			minY = Math.min(minY, -r);
			maxX = Math.max(maxX, r);
			maxY = Math.max(maxY, r);
		} else {
			minX = Math.min(minX, n.x);
			minY = Math.min(minY, n.y);
			maxX = Math.max(maxX, n.x + n.width);
			maxY = Math.max(maxY, n.y + n.height);
		}
	}

	return {
		minX,
		minY,
		maxX,
		maxY,
		width: Math.max(0, maxX - minX),
		height: Math.max(0, maxY - minY)
	};
}

function buildOccurrenceIndex(nodes: TreeDisplayNode[]): Record<string, string[]> {
	const map: Record<string, string[]> = {};
	for (const n of nodes) {
		const list = map[n.personId];
		if (list) {
			list.push(n.occurrenceId);
		} else {
			map[n.personId] = [n.occurrenceId];
		}
	}
	return map;
}

export function computeTreeLayout(
	bundle: PublishedBundle,
	options: TreeLayoutOptions
): TreeLayoutResult {
	const index = buildGraphIndex(bundle);
	const orientation: TreeOrientation = options.orientation ?? 'horizontal';
	const nodeWidth = options.nodeWidth ?? 220;
	const nodeHeight = options.nodeHeight ?? 76;
	const levelGap = options.levelGap ?? (orientation === 'horizontal' ? 76 : 64);
	const siblingGap = options.siblingGap ?? 22;
	const spouseGap = options.spouseGap ?? 18;
	const maxGenUp = Math.max(0, options.maxGenerationsUp ?? 8);
	const maxGenDown = Math.max(0, options.maxGenerationsDown ?? 6);

	const fallbackRootId = index.personMap.has(options.rootPersonId)
		? options.rootPersonId
		: index.personMap.has(bundle.probandId)
			? bundle.probandId
			: (bundle.people[0]?.id ?? '');

	if (!fallbackRootId || !index.personMap.has(fallbackRootId) || options.perspective === 'lines') {
		return {
			perspective: options.perspective,
			orientation,
			rootPersonId: fallbackRootId,
			nodes: [],
			edges: [],
			bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0 },
			maxGenerationUp: 0,
			maxGenerationDown: 0,
			repeatOccurrenceCount: 0,
			occurrenceByPersonId: {},
			relationshipPath: null
		};
	}

	// --- 5. Relationship Path Perspective ---
	if (options.perspective === 'path') {
		const targetId =
			options.targetPersonId && index.personMap.has(options.targetPersonId)
				? options.targetPersonId
				: fallbackRootId;
		const pathResult = findRelationshipPath(bundle, fallbackRootId, targetId);
		const nodes: TreeDisplayNode[] = [];
		const edges: TreeDisplayEdge[] = [];

		if (pathResult.found) {
			const strideX = nodeWidth + levelGap;
			const strideY = nodeHeight + levelGap;
			let runningGen = 0;

			pathResult.personIds.forEach((pid, idx) => {
				const person = index.personMap.get(pid);
				if (!person) return;
				const prevStep = idx > 0 ? pathResult.steps[idx - 1] : undefined;
				if (prevStep?.direction === 'parent') runningGen += 1;
				else if (prevStep?.direction === 'child') runningGen -= 1;

				const occId = `path:${idx}:${pid}`;
				const x = orientation === 'horizontal' ? idx * strideX : 0;
				const y = orientation === 'horizontal' ? -runningGen * (nodeHeight + siblingGap) : idx * strideY;

				nodes.push({
					occurrenceId: occId,
					personId: pid,
					person,
					generation: runningGen,
					depth: idx,
					x,
					y,
					width: nodeWidth,
					height: nodeHeight,
					isRepeatOccurrence: false,
					parentOccurrenceIds: [],
					childOccurrenceIds: [],
					spouseOccurrenceIds: [],
					edgeKind: prevStep?.kind,
					side: idx === 0 ? 'root' : 'path'
				});

				if (idx > 0 && prevStep) {
					const prevNode = nodes[idx - 1]!;
					const currNode = nodes[idx]!;
					if (prevStep.direction === 'parent') {
						prevNode.parentOccurrenceIds.push(currNode.occurrenceId);
						currNode.childOccurrenceIds.push(prevNode.occurrenceId);
					} else if (prevStep.direction === 'child') {
						prevNode.childOccurrenceIds.push(currNode.occurrenceId);
						currNode.parentOccurrenceIds.push(prevNode.occurrenceId);
					} else {
						prevNode.spouseOccurrenceIds.push(currNode.occurrenceId);
						currNode.spouseOccurrenceIds.push(prevNode.occurrenceId);
					}

					edges.push({
						id: `edge:${prevNode.occurrenceId}->${currNode.occurrenceId}`,
						fromOccurrenceId: prevNode.occurrenceId,
						toOccurrenceId: currNode.occurrenceId,
						fromPersonId: prevNode.personId,
						toPersonId: currNode.personId,
						kind: prevStep.kind,
						epistemic: prevStep.epistemic
					});
				}
			});
		}

		const maxGenerationUp = nodes.reduce((acc, n) => Math.max(acc, n.generation), 0);
		const maxGenerationDown = nodes.reduce((acc, n) => Math.max(acc, -n.generation), 0);

		return {
			perspective: 'path',
			orientation,
			rootPersonId: fallbackRootId,
			nodes,
			edges,
			bounds: computeBounds(nodes),
			maxGenerationUp,
			maxGenerationDown,
			repeatOccurrenceCount: 0,
			occurrenceByPersonId: buildOccurrenceIndex(nodes),
			relationshipPath: pathResult
		};
	}

	// --- 4. Fan Chart Perspective ---
	if (options.perspective === 'fan') {
		const centerRadius = options.fanCenterRadius ?? 68;
		const ringWidth = options.fanRingWidth ?? 78;
		const sweep = options.fanSweepRadians ?? Math.PI * 2;
		const startOffset = options.fanStartAngle ?? -Math.PI / 2;
		const fullCircle = sweep >= Math.PI * 2 - 1e-6;
		const minArcPx = 20;

		const nodes: TreeDisplayNode[] = [];
		const edges: TreeDisplayEdge[] = [];
		const primaryByPerson = new Map<string, string>();
		let occCounter = 0;
		let repeatCount = 0;
		let maxObservedGen = 0;

		const rootPerson = index.personMap.get(fallbackRootId)!;
		const rootOccId = `fan:0:0:${fallbackRootId}`;
		primaryByPerson.set(fallbackRootId, rootOccId);

		const rootNode: TreeDisplayNode = {
			occurrenceId: rootOccId,
			personId: fallbackRootId,
			person: rootPerson,
			generation: 0,
			depth: 0,
			x: 0,
			y: 0,
			width: centerRadius * 2,
			height: centerRadius * 2,
			isRepeatOccurrence: false,
			parentOccurrenceIds: [],
			childOccurrenceIds: [],
			spouseOccurrenceIds: [],
			side: 'root',
			fan: {
				innerRadius: 0,
				outerRadius: centerRadius,
				startAngle: startOffset,
				endAngle: startOffset + sweep,
				midAngle: startOffset + sweep / 2,
				slotIndex: 0,
				slotCount: 1
			}
		};
		nodes.push(rootNode);

		interface FanRingEntry {
			node: TreeDisplayNode;
			parentSlot: 0 | 1;
			slotIndex: number;
			rawStart: number;
			rawEnd: number;
			lineage: Set<string>;
			expand: boolean;
			parents: FanRingEntry[];
			knownLines: number;
		}

		// Pass 1: Walk generation-by-generation (BFS) to build the exact ancestor
		// topology so depth is uncapped (no 1 << gen overflow) and pedigree-collapse
		// ancestors expand only once at their shallowest generation.
		const rootEntry: FanRingEntry = {
			node: rootNode,
			parentSlot: 0,
			slotIndex: 0,
			rawStart: startOffset,
			rawEnd: startOffset + sweep,
			lineage: new Set([fallbackRootId]),
			expand: true,
			parents: [],
			knownLines: 1
		};
		const rings: FanRingEntry[][] = [];
		let currentRing: FanRingEntry[] = [rootEntry];

		for (let gen = 1; gen <= maxGenUp && currentRing.length > 0; gen++) {
			const innerRadius = centerRadius + (gen - 1) * ringWidth;
			const outerRadius = innerRadius + ringWidth;
			const slotCount = Math.pow(2, gen);
			const nextRing: FanRingEntry[] = [];

			for (const entry of currentRing) {
				if (!entry.expand) continue;
				const parents = (index.parentsByChild.get(entry.node.personId) ?? []).slice(0, 2);

				parents.forEach((pLink, idx) => {
					const person = index.personMap.get(pLink.parentId);
					if (!person) return;

					const pSlot = entry.slotIndex * 2 + idx;
					const existingPrimary = primaryByPerson.get(pLink.parentId);
					const isRepeat = Boolean(existingPrimary);
					const occId = `fan:${gen}:${++occCounter}:${pLink.parentId}`;
					if (!existingPrimary) {
						primaryByPerson.set(pLink.parentId, occId);
					} else {
						repeatCount++;
					}
					maxObservedGen = Math.max(maxObservedGen, gen);

					const pNode: TreeDisplayNode = {
						occurrenceId: occId,
						personId: pLink.parentId,
						person,
						generation: gen,
						depth: gen,
						x: 0,
						y: 0,
						width: ringWidth,
						height: 20,
						isRepeatOccurrence: isRepeat,
						primaryOccurrenceId: existingPrimary,
						parentOccurrenceIds: [],
						childOccurrenceIds: [entry.node.occurrenceId],
						spouseOccurrenceIds: [],
						edgeKind: pLink.kind,
						side: 'ancestor',
						fan: {
							innerRadius,
							outerRadius,
							startAngle: startOffset,
							endAngle: startOffset,
							midAngle: startOffset,
							slotIndex: pSlot,
							slotCount
						}
					};

					entry.node.parentOccurrenceIds.push(occId);
					nodes.push(pNode);
					edges.push({
						id: `edge:${occId}->${entry.node.occurrenceId}`,
						fromOccurrenceId: occId,
						toOccurrenceId: entry.node.occurrenceId,
						fromPersonId: pNode.personId,
						toPersonId: entry.node.personId,
						kind: pLink.kind,
						epistemic: pLink.epistemic,
						isRepeatLink: isRepeat
					});

					const canExpand = !isRepeat && !entry.lineage.has(pLink.parentId);
					const nextLineage = canExpand ? new Set(entry.lineage) : entry.lineage;
					if (canExpand) nextLineage.add(pLink.parentId);

					const childEntry: FanRingEntry = {
						node: pNode,
						parentSlot: idx === 0 ? 0 : 1,
						slotIndex: pSlot,
						rawStart: startOffset,
						rawEnd: startOffset,
						lineage: nextLineage,
						expand: canExpand,
						parents: [],
						knownLines: 1
					};
					entry.parents.push(childEntry);
					nextRing.push(childEntry);
				});
			}

			if (nextRing.length > 0) {
				rings.push(nextRing);
			}
			currentRing = nextRing;
		}

		// Pass 2: Assign angular spans.
		// Fans of up to 7 generations keep classical equal 2^gen slots.
		// Deeper fans (> 7 generations) weight each branch proportionally by its
		// known terminal lines so deep sparse branches stay wide and readable
		// without collapsing into hairline slivers or overlapping neighbors.
		const useProportional = maxObservedGen > FAN_EQUAL_SLOT_MAX_GEN;

		if (useProportional) {
			for (let r = rings.length - 1; r >= 0; r--) {
				for (const item of rings[r]!) {
					item.knownLines =
						item.parents.length === 0
							? 1
							: item.parents.reduce((sum, p) => sum + p.knownLines, 0);
				}
			}
			rootEntry.knownLines =
				rootEntry.parents.length === 0
					? 1
					: rootEntry.parents.reduce((sum, p) => sum + p.knownLines, 0);

			const assignProportional = (entry: FanRingEntry) => {
				const children = entry.parents;
				if (children.length === 0) return;

				const parentSpan = entry.rawEnd - entry.rawStart;
				const nextGen = entry.node.generation + 1;
				const nextMidR = centerRadius + (nextGen - 0.5) * ringWidth;

				if (children.length === 1) {
					const only = children[0]!;
					// Keep a single parent at the root to half the full circle so the
					// missing parent stays visibly open and SVG arcs stay strictly < 2π.
					const span =
						entry.node.generation === 0 && fullCircle ? parentSpan / 2 : parentSpan;
					only.rawStart = entry.rawStart;
					only.rawEnd = entry.rawStart + span;
					assignProportional(only);
					return;
				}

				const p0 = children[0]!;
				const p1 = children[1]!;
				const totalWeight = p0.knownLines + p1.knownLines;
				let span0 = parentSpan * (p0.knownLines / totalWeight);
				let span1 = parentSpan - span0;

				// Protect shallow 1-line branches from being crushed below a legible arc
				// when seated beside a very deep multi-hundred-line branch.
				const legibilityFloor = Math.min(parentSpan * 0.25, minArcPx / Math.max(1, nextMidR));
				if (span0 < legibilityFloor) {
					span0 = legibilityFloor;
					span1 = parentSpan - span0;
				} else if (span1 < legibilityFloor) {
					span1 = legibilityFloor;
					span0 = parentSpan - span1;
				}

				p0.rawStart = entry.rawStart;
				p0.rawEnd = entry.rawStart + span0;
				p1.rawStart = p0.rawEnd;
				p1.rawEnd = entry.rawEnd;
				assignProportional(p0);
				assignProportional(p1);
			};

			assignProportional(rootEntry);
			rootNode.fan!.knownLines = rootEntry.knownLines;
			rootNode.fan!.proportional = true;
		} else {
			const assignEqual = (entry: FanRingEntry) => {
				if (entry.parents.length === 0) return;
				const halfSpan = (entry.rawEnd - entry.rawStart) / 2;
				for (const p of entry.parents) {
					p.rawStart = entry.rawStart + p.parentSlot * halfSpan;
					p.rawEnd = p.rawStart + halfSpan;
					assignEqual(p);
				}
			};
			assignEqual(rootEntry);
			rootNode.fan!.proportional = false;
		}

		// Pass 3: Finalize per-ring fan geometry and widen sparse narrow outer
		// slices into genuinely empty adjacent space without ever overlapping.
		// On proportional fans (> 7 gen), widening is strictly clamped to each
		// node's child angular bounds so radial parent-over-child nesting holds.
		const fanByOcc = new Map<string, FanGeometry>();
		fanByOcc.set(rootNode.occurrenceId, rootNode.fan!);

		for (const ring of rings) {
			ring.sort((a, b) => a.rawStart - b.rawStart);
			const sampleFan = ring[0]!.node.fan!;
			const midR = (sampleFan.innerRadius + sampleFan.outerRadius) / 2;

			for (const item of ring) {
				const fan = item.node.fan!;
				const midAngle = (item.rawStart + item.rawEnd) / 2;
				fan.startAngle = item.rawStart;
				fan.endAngle = item.rawEnd;
				fan.midAngle = midAngle;
				fan.knownLines = item.knownLines;
				fan.proportional = useProportional;
				item.node.x = Math.cos(midAngle) * midR;
				item.node.y = Math.sin(midAngle) * midR;
				item.node.height = Math.max(20, (item.rawEnd - item.rawStart) * midR);
				fanByOcc.set(item.node.occurrenceId, fan);
			}

			const targetMinSpan = Math.min(sweep * 0.45, minArcPx / midR);
			const count = ring.length;
			const wrapGap = fullCircle
				? Math.max(0, ring[0]!.rawStart + sweep - ring[count - 1]!.rawEnd)
				: 0;

			for (let i = 0; i < count; i++) {
				const item = ring[i]!;
				const rawSpan = item.rawEnd - item.rawStart;
				if (rawSpan >= targetMinSpan) continue;

				let limL: number;
				let limR: number;
				if (count === 1) {
					const sideRoom = Math.max(0, (sweep - rawSpan) / 2);
					limL = fullCircle ? item.rawStart - sideRoom : startOffset;
					limR = fullCircle ? item.rawEnd + sideRoom : startOffset + sweep;
				} else {
					limL =
						i === 0
							? fullCircle
								? item.rawStart - wrapGap / 2
								: startOffset
							: (ring[i - 1]!.rawEnd + item.rawStart) / 2;
					limR =
						i === count - 1
							? fullCircle
								? item.rawEnd + wrapGap / 2
								: startOffset + sweep
							: (item.rawEnd + ring[i + 1]!.rawStart) / 2;
				}

				if (useProportional) {
					const childOccId = item.node.childOccurrenceIds[0];
					const childFan = childOccId ? fanByOcc.get(childOccId) : undefined;
					if (childFan) {
						limL = Math.max(limL, childFan.startAngle);
						limR = Math.min(limR, childFan.endAngle);
					}
				}

				const avail = Math.max(rawSpan, limR - limL);
				const desired = Math.min(targetMinSpan, avail);
				if (desired <= rawSpan) continue;

				const rawMid = (item.rawStart + item.rawEnd) / 2;
				let startAngle = rawMid - desired / 2;
				let endAngle = rawMid + desired / 2;
				if (startAngle < limL) {
					startAngle = limL;
					endAngle = Math.min(limR, startAngle + desired);
				} else if (endAngle > limR) {
					endAngle = limR;
					startAngle = Math.max(limL, endAngle - desired);
				}
				startAngle = Math.max(limL, Math.min(startAngle, item.rawStart));
				endAngle = Math.min(limR, Math.max(endAngle, item.rawEnd));

				const midAngle = (startAngle + endAngle) / 2;
				const fan = item.node.fan!;
				fan.startAngle = startAngle;
				fan.endAngle = endAngle;
				fan.midAngle = midAngle;
				item.node.x = Math.cos(midAngle) * midR;
				item.node.y = Math.sin(midAngle) * midR;
				item.node.height = Math.max(20, (endAngle - startAngle) * midR);
			}
		}

		return {
			perspective: 'fan',
			orientation,
			rootPersonId: fallbackRootId,
			nodes,
			edges,
			bounds: computeBounds(nodes),
			maxGenerationUp: maxObservedGen,
			maxGenerationDown: 0,
			repeatOccurrenceCount: repeatCount,
			occurrenceByPersonId: buildOccurrenceIndex(nodes),
			relationshipPath: null
		};
	}

	// --- Shared state for Pedigree, Descendant, and Hourglass ---
	const primaryByPerson = new Map<string, string>();
	let occSeq = 0;
	let repeatCount = 0;
	const nodes: TreeDisplayNode[] = [];
	const edges: TreeDisplayEdge[] = [];
	const nodeByOccId = new Map<string, TreeDisplayNode>();

	const nextOccId = (prefix: string, personId: string) => `${prefix}:${++occSeq}:${personId}`;

	const buildAncestorTree = (
		personId: string,
		gen: number,
		edgeKind: RelationshipKind | undefined,
		edgeEpistemic: EpistemicGrade | undefined,
		stack: Set<string>,
		existingOccId?: string
	): AncestorTreeNode => {
		const existingPrimary = existingOccId ? undefined : primaryByPerson.get(personId);
		const isRepeat = !existingOccId && Boolean(existingPrimary);
		const occurrenceId = existingOccId ?? nextOccId('anc', personId);

		if (!existingOccId) {
			if (!existingPrimary) primaryByPerson.set(personId, occurrenceId);
			else repeatCount++;
		}

		const parents: AncestorTreeNode[] = [];
		if (!isRepeat && gen < maxGenUp) {
			for (const pLink of index.parentsByChild.get(personId) ?? []) {
				if (stack.has(pLink.parentId)) continue;
				const nextStack = new Set(stack);
				nextStack.add(pLink.parentId);
				parents.push(
					buildAncestorTree(pLink.parentId, gen + 1, pLink.kind, pLink.epistemic, nextStack)
				);
			}
		}

		const spanUnits =
			parents.length === 0 ? 1 : parents.reduce((sum, child) => sum + child.spanUnits, 0);

		return {
			occurrenceId,
			personId,
			generation: gen,
			isRepeatOccurrence: isRepeat,
			primaryOccurrenceId: existingPrimary,
			edgeKind,
			edgeEpistemic,
			parents,
			spanUnits,
			centerUnit: 0
		};
	};

	const assignAncestorCenters = (node: AncestorTreeNode, startUnit: number) => {
		if (node.parents.length === 0) {
			node.centerUnit = startUnit + 0.5;
			return;
		}
		let cursor = startUnit;
		for (const p of node.parents) {
			assignAncestorCenters(p, cursor);
			cursor += p.spanUnits;
		}
		const first = node.parents[0]!;
		const last = node.parents[node.parents.length - 1]!;
		node.centerUnit = (first.centerUnit + last.centerUnit) / 2;
	};

	const buildDescendantTree = (
		personId: string,
		gen: number,
		edgeKind: RelationshipKind | undefined,
		edgeEpistemic: EpistemicGrade | undefined,
		stack: Set<string>,
		existingOccId?: string
	): DescendantTreeNode => {
		const existingPrimary = existingOccId ? undefined : primaryByPerson.get(personId);
		const isRepeat = !existingOccId && Boolean(existingPrimary);
		const occurrenceId = existingOccId ?? nextOccId('desc', personId);

		if (!existingOccId) {
			if (!existingPrimary) primaryByPerson.set(personId, occurrenceId);
			else repeatCount++;
		}

		const spouses: DescendantTreeNode['spouses'] = [];
		if (!isRepeat) {
			for (const sLink of index.spousesByPerson.get(personId) ?? []) {
				if (stack.has(sLink.spouseId)) continue;
				const spPrimary = primaryByPerson.get(sLink.spouseId);
				const spRepeat = Boolean(spPrimary);
				const spOccId = nextOccId('sp', sLink.spouseId);
				if (!spPrimary) primaryByPerson.set(sLink.spouseId, spOccId);
				else repeatCount++;
				spouses.push({
					occurrenceId: spOccId,
					personId: sLink.spouseId,
					kind: sLink.kind,
					epistemic: sLink.epistemic,
					isRepeatOccurrence: spRepeat,
					primaryOccurrenceId: spPrimary
				});
			}
		}

		const children: DescendantTreeNode[] = [];
		if (!isRepeat && Math.abs(gen) < maxGenDown) {
			for (const cLink of index.childrenByParent.get(personId) ?? []) {
				if (stack.has(cLink.childId)) continue;
				const nextStack = new Set(stack);
				nextStack.add(cLink.childId);
				children.push(
					buildDescendantTree(cLink.childId, gen - 1, cLink.kind, cLink.epistemic, nextStack)
				);
			}
		}

		// Couple block occupies (1 + spouses.length) slots along the breadth axis in vertical mode,
		// or 1 slot in horizontal mode (where spouses stack cleanly right below/beside the node)
		const selfUnits = 1 + spouses.length;
		const childrenUnits = children.reduce((sum, ch) => sum + ch.spanUnits, 0);
		const spanUnits = Math.max(selfUnits, childrenUnits);

		return {
			occurrenceId,
			personId,
			generation: gen,
			isRepeatOccurrence: isRepeat,
			primaryOccurrenceId: existingPrimary,
			edgeKind,
			edgeEpistemic,
			spouses,
			children,
			spanUnits,
			centerUnit: 0
		};
	};

	const assignDescendantCenters = (node: DescendantTreeNode, startUnit: number) => {
		if (node.children.length === 0) {
			node.centerUnit = startUnit + node.spanUnits / 2;
			return;
		}
		const childrenTotal = node.children.reduce((sum, c) => sum + c.spanUnits, 0);
		let cursor = startUnit + (node.spanUnits - childrenTotal) / 2;
		for (const c of node.children) {
			assignDescendantCenters(c, cursor);
			cursor += c.spanUnits;
		}
		const first = node.children[0]!;
		const last = node.children[node.children.length - 1]!;
		node.centerUnit = (first.centerUnit + last.centerUnit) / 2;
	};

	const depthStride = orientation === 'horizontal' ? nodeWidth + levelGap : nodeHeight + levelGap;
	const breadthStride =
		orientation === 'horizontal' ? nodeHeight + siblingGap : nodeWidth + siblingGap;

	const registerNode = (node: TreeDisplayNode) => {
		nodes.push(node);
		nodeByOccId.set(node.occurrenceId, node);
	};

	const emitAncestors = (
		tree: AncestorTreeNode,
		centerOffsetUnit: number,
		skipRootEmit: boolean
	) => {
		const walk = (n: AncestorTreeNode, childOccId?: string) => {
			const person = index.personMap.get(n.personId);
			if (!person) return;

			const breadthCoord = (n.centerUnit - centerOffsetUnit) * breadthStride;
			const depthCoord = n.generation * depthStride;

			// Horizontal pedigree: focal at x=0, ancestors grow right (+x).
			// Vertical pedigree: focal at y=0, ancestors grow upward (-y).
			const x = orientation === 'horizontal' ? depthCoord : breadthCoord - nodeWidth / 2;
			const y = orientation === 'horizontal' ? breadthCoord - nodeHeight / 2 : -depthCoord;

			let displayNode = nodeByOccId.get(n.occurrenceId);
			if (!displayNode && !(skipRootEmit && n.generation === 0)) {
				displayNode = {
					occurrenceId: n.occurrenceId,
					personId: n.personId,
					person,
					generation: n.generation,
					depth: Math.abs(n.generation),
					x,
					y,
					width: nodeWidth,
					height: nodeHeight,
					isRepeatOccurrence: n.isRepeatOccurrence,
					primaryOccurrenceId: n.primaryOccurrenceId,
					parentOccurrenceIds: [],
					childOccurrenceIds: childOccId ? [childOccId] : [],
					spouseOccurrenceIds: [],
					edgeKind: n.edgeKind,
					side: n.generation === 0 ? 'root' : 'ancestor'
				};
				registerNode(displayNode);
			}

			if (childOccId && displayNode) {
				const childDisplay = nodeByOccId.get(childOccId);
				if (childDisplay) {
					childDisplay.parentOccurrenceIds.push(displayNode.occurrenceId);
					edges.push({
						id: `edge:${displayNode.occurrenceId}->${childDisplay.occurrenceId}`,
						fromOccurrenceId: displayNode.occurrenceId,
						toOccurrenceId: childDisplay.occurrenceId,
						fromPersonId: displayNode.personId,
						toPersonId: childDisplay.personId,
						kind: n.edgeKind ?? 'biological_parent',
						epistemic: n.edgeEpistemic ?? 'documented',
						isRepeatLink: n.isRepeatOccurrence
					});
				}
			}

			for (const p of n.parents) {
				walk(p, n.occurrenceId);
			}
		};

		walk(tree, undefined);
	};

	const emitDescendants = (
		tree: DescendantTreeNode,
		centerOffsetUnit: number,
		skipRootEmit: boolean
	) => {
		const walk = (n: DescendantTreeNode, parentOccId?: string) => {
			const person = index.personMap.get(n.personId);
			if (!person) return;

			const groupWidthUnits = 1 + n.spouses.length;
			const baseUnit = n.centerUnit - (groupWidthUnits - 1) / 2;
			const primaryBreadth = (baseUnit - centerOffsetUnit) * breadthStride;
			const depthCoord = n.generation * depthStride; // negative for descendants

			// Horizontal: descendants grow left (-x) relative to focal root (x=0).
			// Vertical: descendants grow downward (+y, i.e. -depthCoord > 0).
			const x = orientation === 'horizontal' ? depthCoord : primaryBreadth - nodeWidth / 2;
			const y = orientation === 'horizontal' ? primaryBreadth - nodeHeight / 2 : -depthCoord;

			let displayNode = nodeByOccId.get(n.occurrenceId);
			if (!displayNode && !(skipRootEmit && n.generation === 0)) {
				displayNode = {
					occurrenceId: n.occurrenceId,
					personId: n.personId,
					person,
					generation: n.generation,
					depth: Math.abs(n.generation),
					x,
					y,
					width: nodeWidth,
					height: nodeHeight,
					isRepeatOccurrence: n.isRepeatOccurrence,
					primaryOccurrenceId: n.primaryOccurrenceId,
					parentOccurrenceIds: parentOccId ? [parentOccId] : [],
					childOccurrenceIds: [],
					spouseOccurrenceIds: [],
					edgeKind: n.edgeKind,
					side: n.generation === 0 ? 'root' : 'descendant'
				};
				registerNode(displayNode);
			}

			if (parentOccId && displayNode) {
				const parentDisplay = nodeByOccId.get(parentOccId);
				if (parentDisplay) {
					parentDisplay.childOccurrenceIds.push(displayNode.occurrenceId);
					edges.push({
						id: `edge:${parentDisplay.occurrenceId}->${displayNode.occurrenceId}`,
						fromOccurrenceId: parentDisplay.occurrenceId,
						toOccurrenceId: displayNode.occurrenceId,
						fromPersonId: parentDisplay.personId,
						toPersonId: displayNode.personId,
						kind: n.edgeKind ?? 'biological_parent',
						epistemic: n.edgeEpistemic ?? 'documented',
						isRepeatLink: n.isRepeatOccurrence
					});
				}
			}

			// Emit spouses adjacent to this node along the breadth axis without overlapping siblings
			if (displayNode) {
				n.spouses.forEach((sp, spIdx) => {
					const spPerson = index.personMap.get(sp.personId);
					if (!spPerson) return;

					const spX =
						orientation === 'horizontal'
							? displayNode!.x
							: displayNode!.x + (spIdx + 1) * (nodeWidth + spouseGap);
					const spY =
						orientation === 'horizontal'
							? displayNode!.y + (spIdx + 1) * (nodeHeight + spouseGap)
							: displayNode!.y;

					const spNode: TreeDisplayNode = {
						occurrenceId: sp.occurrenceId,
						personId: sp.personId,
						person: spPerson,
						generation: n.generation,
						depth: Math.abs(n.generation),
						x: spX,
						y: spY,
						width: nodeWidth,
						height: nodeHeight,
						isRepeatOccurrence: sp.isRepeatOccurrence,
						primaryOccurrenceId: sp.primaryOccurrenceId,
						parentOccurrenceIds: [],
						childOccurrenceIds: [],
						spouseOccurrenceIds: [displayNode!.occurrenceId],
						edgeKind: sp.kind,
						side: 'spouse'
					};

					displayNode!.spouseOccurrenceIds.push(sp.occurrenceId);
					registerNode(spNode);
					edges.push({
						id: `edge:${displayNode!.occurrenceId}<->${sp.occurrenceId}`,
						fromOccurrenceId: displayNode!.occurrenceId,
						toOccurrenceId: sp.occurrenceId,
						fromPersonId: displayNode!.personId,
						toPersonId: sp.personId,
						kind: sp.kind,
						epistemic: sp.epistemic,
						isRepeatLink: sp.isRepeatOccurrence
					});
				});
			}

			for (const c of n.children) {
				walk(c, n.occurrenceId);
			}
		};

		walk(tree, undefined);
	};

	const rootOccId = nextOccId('root', fallbackRootId);
	primaryByPerson.set(fallbackRootId, rootOccId);

	if (options.perspective === 'pedigree') {
		const ancTree = buildAncestorTree(
			fallbackRootId,
			0,
			undefined,
			undefined,
			new Set([fallbackRootId]),
			rootOccId
		);
		assignAncestorCenters(ancTree, 0);
		emitAncestors(ancTree, ancTree.centerUnit, false);
	} else if (options.perspective === 'descendant') {
		const descTree = buildDescendantTree(
			fallbackRootId,
			0,
			undefined,
			undefined,
			new Set([fallbackRootId]),
			rootOccId
		);
		assignDescendantCenters(descTree, 0);
		emitDescendants(descTree, descTree.centerUnit, false);
	} else if (options.perspective === 'hourglass') {
		const rootPerson = index.personMap.get(fallbackRootId)!;
		const rootNode: TreeDisplayNode = {
			occurrenceId: rootOccId,
			personId: fallbackRootId,
			person: rootPerson,
			generation: 0,
			depth: 0,
			x: orientation === 'horizontal' ? 0 : -nodeWidth / 2,
			y: orientation === 'horizontal' ? -nodeHeight / 2 : 0,
			width: nodeWidth,
			height: nodeHeight,
			isRepeatOccurrence: false,
			parentOccurrenceIds: [],
			childOccurrenceIds: [],
			spouseOccurrenceIds: [],
			side: 'root'
		};
		registerNode(rootNode);

		const ancTree = buildAncestorTree(
			fallbackRootId,
			0,
			undefined,
			undefined,
			new Set([fallbackRootId]),
			rootOccId
		);
		assignAncestorCenters(ancTree, 0);
		emitAncestors(ancTree, ancTree.centerUnit, true);

		const descTree = buildDescendantTree(
			fallbackRootId,
			0,
			undefined,
			undefined,
			new Set([fallbackRootId]),
			rootOccId
		);
		assignDescendantCenters(descTree, 0);
		emitDescendants(descTree, descTree.centerUnit, true);
	}

	const maxGenerationUp = nodes.reduce((acc, n) => Math.max(acc, n.generation), 0);
	const maxGenerationDown = nodes.reduce((acc, n) => Math.max(acc, -n.generation), 0);

	return {
		perspective: options.perspective,
		orientation,
		rootPersonId: fallbackRootId,
		nodes,
		edges,
		bounds: computeBounds(nodes),
		maxGenerationUp,
		maxGenerationDown,
		repeatOccurrenceCount: repeatCount,
		occurrenceByPersonId: buildOccurrenceIndex(nodes),
		relationshipPath: null
	};
}
