<script lang="ts">
	import Icon from './Icon.svelte';
	import { VIEWS } from './AppHeader.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { fadeIn, fadeOut, sheetIn, sheetOut } from '$lib/ui/motion';

	const PRIMARY = VIEWS.filter((v) => ['overview', 'tree', 'map', 'stories'].includes(v.id));
	const SECONDARY = VIEWS.filter((v) => !PRIMARY.includes(v));

	const moreActive = $derived(SECONDARY.some((v) => v.id === archiveStore.activeView));
</script>

<nav class="tabbar" aria-label="Archive views">
	{#each PRIMARY as view (view.id)}
		<button
			type="button"
			class="tab"
			aria-current={archiveStore.activeView === view.id ? 'page' : undefined}
			onclick={() => ui.go(view.id)}
		>
			<Icon name={view.icon} size={20} />
			<span>{view.label}</span>
		</button>
	{/each}
	<button
		type="button"
		class="tab"
		aria-current={moreActive ? 'page' : undefined}
		aria-expanded={ui.moreOpen}
		onclick={() => (ui.moreOpen = !ui.moreOpen)}
	>
		<Icon name="more" size={20} />
		<span>More</span>
	</button>
</nav>

{#if ui.moreOpen}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="scrim" onclick={() => (ui.moreOpen = false)} in:fadeIn out:fadeOut></div>
	<div class="more-sheet" role="dialog" aria-label="More views" in:sheetIn out:sheetOut>
		<div class="grabber" aria-hidden="true"></div>
		<p class="kicker head">Research lenses</p>
		<ul>
			{#each SECONDARY as view (view.id)}
				<li>
					<button
						type="button"
						class="row"
						aria-current={archiveStore.activeView === view.id ? 'page' : undefined}
						onclick={() => ui.go(view.id)}
					>
						<Icon name={view.icon} size={18} />
						<span>{view.label}</span>
						<Icon name="chevron-right" size={14} class="chev" />
					</button>
				</li>
			{/each}
		</ul>
		<p class="kicker head">Your own data</p>
		<button
			type="button"
			class="row"
			onclick={() => {
				ui.moreOpen = false;
				archiveStore.openModal('drop-file');
			}}
		>
			<Icon name="folder" size={18} />
			<span>Open local tree</span>
			<span class="row-note">.json · .ged · .gdz</span>
		</button>
	</div>
{/if}

<style>
	.tabbar {
		position: relative;
		z-index: 45;
		display: none;
		grid-template-columns: repeat(5, 1fr);
		height: var(--tabbar-h);
		padding-bottom: env(safe-area-inset-bottom, 0px);
		border-top: 1px solid var(--line);
		background: var(--paper);
	}
	.tab {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		min-height: 44px;
		font-size: 10.5px;
		font-weight: 500;
		letter-spacing: 0.01em;
		color: var(--ink-3);
		transition:
			color 150ms ease-out,
			scale 150ms ease-out;
	}
	.tab:not(:disabled):active {
		scale: 0.96;
	}
	.tab[aria-current='page'] {
		color: var(--ink);
	}
	.tab[aria-current='page']::before {
		content: '';
		position: absolute;
		top: -1px;
		width: 28px;
		height: 2px;
		background: var(--ink);
	}

	.scrim {
		position: fixed;
		inset: 0;
		z-index: 43;
		background: var(--scrim);
	}
	.more-sheet {
		position: fixed;
		left: 0;
		right: 0;
		bottom: var(--tabbar-h);
		z-index: 44;
		padding: 8px 18px 14px;
		border-top: 1px solid var(--line);
		border-radius: 14px 14px 0 0;
		background: var(--paper);
		box-shadow: var(--shadow-modal);
		overscroll-behavior: contain;
	}
	.grabber {
		width: 36px;
		height: 4px;
		margin: 0 auto 6px;
		border-radius: 2px;
		background: var(--line-strong);
	}
	.head {
		padding: 14px 0 6px;
	}
	.row {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: 48px;
		border-top: 1px solid var(--line);
		font-size: 15px;
		font-weight: 500;
		text-align: left;
	}
	.row[aria-current='page'] {
		color: var(--accent);
	}
	.row :global(.chev) {
		margin-left: auto;
		color: var(--ink-3);
	}
	.row-note {
		margin-left: auto;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 400;
		color: var(--ink-3);
	}

	@media (max-width: 899px) {
		.tabbar {
			display: grid;
		}
	}
</style>
