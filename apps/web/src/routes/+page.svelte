<script lang="ts">
	import AppHeader from '$lib/components/AppHeader.svelte';
	import MobileTabbar from '$lib/components/MobileTabbar.svelte';
	import GlobalSearch from '$lib/components/GlobalSearch.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import PersonDossier from '$lib/components/PersonDossier.svelte';
	import Lightbox from '$lib/components/Lightbox.svelte';
	import OverviewView from '$lib/components/views/OverviewView.svelte';
	import TreeView from '$lib/components/views/TreeView.svelte';
	import TimelineView from '$lib/components/views/TimelineView.svelte';
	import StoriesView from '$lib/components/views/StoriesView.svelte';
	import MysteriesView from '$lib/components/views/MysteriesView.svelte';
	import EvidenceView from '$lib/components/views/EvidenceView.svelte';
	import LedgerView from '$lib/components/views/LedgerView.svelte';
	import LocalFileSheet from '$lib/components/modals/LocalFileSheet.svelte';
	import ContributeModal from '$lib/components/modals/ContributeModal.svelte';
	import DisputeModal from '$lib/components/modals/DisputeModal.svelte';
	import SuggestModal from '$lib/components/modals/SuggestModal.svelte';
	import PasscodeModal from '$lib/components/modals/PasscodeModal.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { fadeIn, fadeOut, popIn, popOut, sheetIn, sheetOut } from '$lib/ui/motion';

	const profile = $derived(archiveStore.selectedPersonProfile);

	// The Atlas is the only view that needs maplibre-gl + pmtiles (~1.1 MB), so
	// its chunk is fetched the first time the tab is opened and memoised after.
	// Bumping `atlasAttempt` retries a failed fetch.
	type AtlasModule = typeof import('$lib/components/views/MapView.svelte');
	let atlasAttempt = $state(0);
	let atlasLoaded = -1;
	let atlasModule: Promise<AtlasModule> | undefined;
	function loadAtlas(attempt: number): Promise<AtlasModule> {
		if (atlasLoaded !== attempt || !atlasModule) {
			atlasLoaded = attempt;
			atlasModule = import('$lib/components/views/MapView.svelte');
		}
		return atlasModule;
	}
	let warningsDismissed = $state(false);

	$effect(() => {
		void archiveStore.warnings;
		warningsDismissed = false;
	});

	// Dropping a file anywhere on the page opens the local-tree sheet.
	let dragDepth = 0;
	function onDragEnter(event: DragEvent) {
		if (!event.dataTransfer?.types.includes('Files')) return;
		dragDepth += 1;
		if (archiveStore.modalState === null) archiveStore.openModal('drop-file');
	}
	function onDragLeave() {
		dragDepth = Math.max(0, dragDepth - 1);
	}
	function onDragOver(event: DragEvent) {
		if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
	}
	function onDrop(event: DragEvent) {
		// The sheet's own dropzone handles the file; this only stops the browser
		// from navigating away to it when the drop lands outside the zone.
		if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
		dragDepth = 0;
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented) return;
		if (ui.lightbox || archiveStore.modalState) return;
		const target = event.target as HTMLElement | null;
		if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
		if (ui.searchOpen) ui.searchOpen = false;
		else if (ui.moreOpen) ui.moreOpen = false;
		else if (archiveStore.selectedPersonId) ui.closePerson();
	}
</script>

<svelte:window
	onkeydown={onKeydown}
	ondragenter={onDragEnter}
	ondragleave={onDragLeave}
	ondragover={onDragOver}
	ondrop={onDrop}
/>

<div class={['app', profile && 'has-dossier']} data-view={archiveStore.activeView}>
	<AppHeader />

	{#if archiveStore.error && archiveStore.modalState !== 'drop-file'}
		<div class="notice notice--error" role="alert">
			<Icon name="info" size={14} />
			<span>{archiveStore.error}</span>
		</div>
	{/if}
	{#if archiveStore.warnings.length > 0 && !warningsDismissed}
		<div class="notice" role="status">
			<Icon name="info" size={14} />
			<span class="notice-text">{archiveStore.warnings.join(' · ')}</span>
			{#if archiveStore.sourceKind === 'local-file'}
				<button type="button" class="link notice-action" onclick={() => archiveStore.openModal('drop-file')}>
					Open updated file
				</button>
			{/if}
			<button type="button" class="icon-btn" aria-label="Dismiss notice" onclick={() => (warningsDismissed = true)}>
				<Icon name="close" size={14} />
			</button>
		</div>
	{/if}

	<div class="workspace">
		<main class="stage">
			{#if !archiveStore.bundle}
				<div class="boot">
					<Icon name="spinner" size={18} spin />
					<p class="kicker">{archiveStore.loading ? 'Reading archive' : 'No archive loaded'}</p>
				</div>
			{:else}
				{#key archiveStore.bundle.archiveId + archiveStore.bundle.generatedAt}
					{#if archiveStore.activeView === 'overview'}
						<OverviewView />
					{:else if archiveStore.activeView === 'tree'}
						<TreeView />
					{:else if archiveStore.activeView === 'map'}
						{#await loadAtlas(atlasAttempt)}
							<div class="boot boot--late">
								<Icon name="spinner" size={18} spin />
								<p class="kicker">Opening the atlas</p>
							</div>
						{:then { default: MapView }}
							<MapView />
						{:catch}
							<div class="boot" role="alert">
								<p class="kicker">The atlas could not be loaded</p>
								<button type="button" class="btn" onclick={() => (atlasAttempt += 1)}>Try again</button>
							</div>
						{/await}
					{:else if archiveStore.activeView === 'timeline'}
						<TimelineView />
					{:else if archiveStore.activeView === 'stories'}
						<StoriesView />
					{:else if archiveStore.activeView === 'mysteries'}
						<MysteriesView />
					{:else if archiveStore.activeView === 'evidence'}
						<EvidenceView />
					{:else}
						<LedgerView />
					{/if}
				{/key}
			{/if}
		</main>

		{#if profile}
			<PersonDossier {profile} />
		{/if}
	</div>

	<MobileTabbar />
</div>

{#if ui.searchOpen}
	<div class="search-sheet" role="dialog" aria-label="Search the archive" in:sheetIn out:sheetOut>
		<GlobalSearch mode="sheet" />
	</div>
{/if}

{#if archiveStore.modalState === 'drop-file'}
	<LocalFileSheet />
{:else if archiveStore.modalState === 'submit-document'}
	<ContributeModal />
{:else if archiveStore.modalState === 'dispute'}
	<DisputeModal />
{:else if archiveStore.modalState === 'suggest-node'}
	<SuggestModal />
{:else if archiveStore.modalState === 'passcode'}
	<PasscodeModal />
{/if}

{#if ui.lightbox}
	<Lightbox />
{/if}

{#if ui.toasts.length > 0}
	<div class="toasts" role="status" aria-live="polite">
		{#each ui.toasts as toast (toast.id)}
			<div class="toast float" in:popIn={{ y: 8, origin: 'bottom center' }} out:popOut>
				<Icon name="check" size={14} />
				{toast.text}
			</div>
		{/each}
	</div>
{/if}

{#if archiveStore.loading && archiveStore.bundle}
	<div class="loading-bar" in:fadeIn out:fadeOut aria-hidden="true"></div>
{/if}

<style>
	.app {
		display: grid;
		/* minmax(0, …): a long one-line notice must truncate, not widen the whole app. */
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: auto auto auto minmax(0, 1fr) auto;
		grid-template-areas: 'header' 'error' 'notice' 'workspace' 'tabbar';
		height: 100dvh;
		width: 100%;
		overflow: hidden;
		background: var(--paper);
	}
	.app > :global(.header) {
		grid-area: header;
	}
	.workspace {
		grid-area: workspace;
		display: flex;
		min-height: 0;
		min-width: 0;
	}
	.app > :global(.tabbar) {
		grid-area: tabbar;
	}
	.stage {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
	}

	.notice {
		grid-area: notice;
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 36px;
		padding: 6px 20px;
		border-bottom: 1px solid var(--line);
		background: var(--sunken);
		font-size: 12.5px;
		line-height: 1.4;
		color: var(--ink-2);
	}
	.notice-text {
		flex: 1;
		min-width: 0;
	}
	.notice-action {
		flex: none;
		white-space: nowrap;
		font-size: 12.5px;
	}
	.notice .icon-btn {
		flex: none;
		width: 28px;
		height: 28px;
	}
	.notice--error {
		grid-area: error;
		background: var(--danger-soft);
		color: var(--danger);
		padding-top: 8px;
		padding-bottom: 8px;
	}

	.boot {
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 14px;
		height: 100%;
		color: var(--ink-3);
	}
	/* A warm cache resolves in a frame or two: only a slow fetch shows the spinner. */
	.boot--late {
		animation: view-in 150ms ease-out 250ms both;
	}

	.search-sheet {
		position: fixed;
		inset: 0;
		z-index: 70;
		background: var(--paper);
		padding-top: env(safe-area-inset-top, 0px);
	}

	.toasts {
		position: fixed;
		left: 50%;
		bottom: calc(var(--tabbar-h) + 20px);
		z-index: 120;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		translate: -50% 0;
		pointer-events: none;
	}
	.toast {
		display: flex;
		align-items: center;
		gap: 8px;
		max-width: min(92vw, 520px);
		padding: 10px 14px;
		border-radius: var(--r-md);
		font-size: 13px;
		font-weight: 500;
	}

	.loading-bar {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		z-index: 200;
		height: 2px;
		background: linear-gradient(90deg, transparent, var(--accent), transparent);
		background-size: 40% 100%;
		background-repeat: no-repeat;
		animation: loading-slide 1.1s linear infinite;
	}
	@keyframes loading-slide {
		from {
			background-position: -40% 0;
		}
		to {
			background-position: 140% 0;
		}
	}
</style>
