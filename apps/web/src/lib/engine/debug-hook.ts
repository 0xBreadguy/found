import type { BundleStats, EpistemicGrade } from '@found/core/schema';
import type { AtlasMapDebugState, AtlasMapHandle } from './map-engine';
import type { TreePerspective } from './tree-layout';

export interface AtlasDebugSnapshot {
	view: string;
	sourceKind: string;
	sourceLabel: string;
	activeOverlayLocale: string | null;
	archiveId: string | null;
	archiveTitle: string | null;
	schemaVersion: number | null;
	bundleStats: BundleStats | null;
	visibleNodeCount: number;
	repeatOccurrenceCount: number;
	perspectiveRootId: string | null;
	treeMode: TreePerspective;
	selectedPersonId: string | null;
	selectedPlaceId: string | null;
	selectedMysteryId: string | null;
	activeFilters: {
		searchQuery: string;
		yearRange: [number, number] | null;
		branchFilter: string | null;
		epistemicFilter: EpistemicGrade | null;
	};
	map: AtlasMapDebugState | null;
}

export interface AtlasDebugApi {
	getSnapshot(): AtlasDebugSnapshot;
	readonly view: string;
	readonly sourceKind: string;
	readonly bundleStats: BundleStats | null;
	readonly visibleNodeCount: number;
	readonly activeFilters: AtlasDebugSnapshot['activeFilters'];
	readonly mapState: AtlasMapDebugState | null;
}

type SnapshotProvider = () => Omit<AtlasDebugSnapshot, 'map'>;

let snapshotProvider: SnapshotProvider | null = null;
let activeMapHandle: AtlasMapHandle | null = null;

export function registerDebugMapHandle(handle: AtlasMapHandle | null): void {
	activeMapHandle = handle;
}

export function registerAtlasDebugHook(provider: SnapshotProvider): void {
	snapshotProvider = provider;

	if (typeof window === 'undefined') return;

	const getSnapshot = (): AtlasDebugSnapshot => {
		const base = snapshotProvider
			? snapshotProvider()
			: {
					view: 'overview',
					sourceKind: 'demo',
					sourceLabel: '',
					activeOverlayLocale: null,
					archiveId: null,
					archiveTitle: null,
					schemaVersion: null,
					bundleStats: null,
					visibleNodeCount: 0,
					repeatOccurrenceCount: 0,
					perspectiveRootId: null,
					treeMode: 'hourglass' as TreePerspective,
					selectedPersonId: null,
					selectedPlaceId: null,
					selectedMysteryId: null,
					activeFilters: {
						searchQuery: '',
						yearRange: null,
						branchFilter: null,
						epistemicFilter: null
					}
				};

		return {
			...base,
			map: activeMapHandle ? activeMapHandle.getRenderedDebugState() : null
		};
	};

	window.__ATLAS_DEBUG__ = {
		getSnapshot,
		get view() {
			return getSnapshot().view;
		},
		get sourceKind() {
			return getSnapshot().sourceKind;
		},
		get bundleStats() {
			return getSnapshot().bundleStats;
		},
		get visibleNodeCount() {
			return getSnapshot().visibleNodeCount;
		},
		get activeFilters() {
			return getSnapshot().activeFilters;
		},
		get mapState() {
			return getSnapshot().map;
		}
	};
}
