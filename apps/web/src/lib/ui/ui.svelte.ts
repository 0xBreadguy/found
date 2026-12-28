import { MediaQuery } from 'svelte/reactivity';
import type { PublicMediaItem } from '@found/core/schema';
import { archiveStore, type ActiveView } from '$lib/stores/archive.svelte';
import type { Tier } from './format';

export interface LightboxState {
	items: PublicMediaItem[];
	index: number;
}

export interface IntakeContext {
	personId?: string;
	mysteryId?: string;
	relationKind?: 'parent' | 'spouse' | 'sibling' | 'child' | 'other';
	suggestedRole?: 'father' | 'mother' | 'parent';
}

export interface Toast {
	id: number;
	text: string;
}

/**
 * Presentation-only state that sits beside the archive store: which overlay is
 * open, what the intake forms were opened about, and cross-view requests
 * ("fly to this corridor", "centre the tree on this person").
 */
class UiState {
	private readonly mobileQuery = new MediaQuery('(max-width: 899px)', false);

	lightbox = $state<LightboxState | null>(null);
	intake = $state<IntakeContext>({});
	/** Mobile dossier sheet: peeking strip vs. full-height reading sheet. */
	dossierExpanded = $state(false);
	moreOpen = $state(false);
	searchOpen = $state(false);

	/** Cross-view camera requests; the nonce makes repeat requests fire again. */
	treeFocus = $state<{ personId: string; nonce: number } | null>(null);
	corridorFocus = $state<{ corridorId: string; nonce: number } | null>(null);

	ledgerTier = $state<Tier | null>(null);
	evidencePersonId = $state<string | null>(null);
	storiesTab = $state<'stories' | 'figures' | 'audit' | 'namesakes'>('stories');

	toasts = $state<Toast[]>([]);
	private toastSeq = 0;
	private nonce = 0;

	get isMobile(): boolean {
		return this.mobileQuery.current;
	}

	go(view: ActiveView): void {
		archiveStore.setView(view);
		this.moreOpen = false;
		this.searchOpen = false;
	}

	/** Opens the dossier; on phones `expand` decides peek vs. full sheet. */
	openPerson(personId: string, options: { expand?: boolean } = {}): void {
		archiveStore.selectPerson(personId);
		this.dossierExpanded = options.expand ?? !this.peekViews.has(archiveStore.activeView);
	}

	private readonly peekViews = new Set<ActiveView>(['tree', 'map']);

	closePerson(): void {
		archiveStore.selectPerson(null);
		this.dossierExpanded = false;
	}

	openLightbox(items: PublicMediaItem[], index: number): void {
		if (items.length === 0) return;
		this.lightbox = { items, index: Math.max(0, Math.min(index, items.length - 1)) };
	}

	closeLightbox(): void {
		this.lightbox = null;
	}

	openIntake(
		modal: 'submit-document' | 'dispute' | 'suggest-node',
		context: IntakeContext = {}
	): void {
		this.intake = context;
		const status = archiveStore.intakeStatus;
		// A local file never reaches the hosted queue, so it needs no family passcode.
		const hosted = status.intakeEnabled && archiveStore.sourceKind !== 'local-file';
		if (hosted && status.authRequired && !status.authenticated) {
			this.pendingModal = modal;
			archiveStore.openModal('passcode');
			return;
		}
		archiveStore.openModal(modal);
	}

	/** Modal to resume once the family passcode has been accepted. */
	pendingModal: 'submit-document' | 'dispute' | 'suggest-node' | null = null;

	focusTreeOn(personId: string): void {
		this.treeFocus = { personId, nonce: ++this.nonce };
	}

	showInTree(personId: string): void {
		archiveStore.setView('tree');
		archiveStore.selectPerson(personId);
		this.dossierExpanded = false;
		this.focusTreeOn(personId);
	}

	viewAs(personId: string): void {
		if (archiveStore.treeMode === 'path') archiveStore.setTreeMode('hourglass');
		archiveStore.setPerspectiveRoot(personId);
		archiveStore.setView('tree');
		this.dossierExpanded = false;
	}

	pathToProband(personId: string): void {
		const bundle = archiveStore.bundle;
		if (!bundle) return;
		archiveStore.setPerspectiveRoot(bundle.probandId);
		archiveStore.setPathTarget(personId);
		this.dossierExpanded = false;
	}

	flyCorridor(corridorId: string): void {
		archiveStore.setView('map');
		this.corridorFocus = { corridorId, nonce: ++this.nonce };
	}

	showPlace(placeId: string): void {
		archiveStore.setView('map');
		archiveStore.selectPlace(placeId);
		this.dossierExpanded = false;
	}

	toast(text: string): void {
		const id = ++this.toastSeq;
		this.toasts = [...this.toasts, { id, text }];
		setTimeout(() => {
			this.toasts = this.toasts.filter((t) => t.id !== id);
		}, 4200);
	}
}

export const ui = new UiState();
