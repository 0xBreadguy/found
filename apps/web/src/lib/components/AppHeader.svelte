<script lang="ts" module>
	import type { ActiveView } from '$lib/stores/archive.svelte';
	import type { MessageKey } from '$lib/i18n/i18n.svelte';
	import type { IconName } from './Icon.svelte';

	export const VIEWS: Array<{ id: ActiveView; labelKey: MessageKey; label: string; icon: IconName }> = [
		{ id: 'overview', labelKey: 'nav.overview', label: 'Index', icon: 'index' },
		{ id: 'tree', labelKey: 'nav.tree', label: 'Tree', icon: 'tree' },
		{ id: 'map', labelKey: 'nav.map', label: 'Atlas', icon: 'globe' },
		{ id: 'timeline', labelKey: 'nav.timeline', label: 'Timeline', icon: 'clock' },
		{ id: 'stories', labelKey: 'nav.stories', label: 'Stories', icon: 'book' },
		{ id: 'mysteries', labelKey: 'nav.mysteries', label: 'Mysteries', icon: 'help' },
		{ id: 'evidence', labelKey: 'nav.evidence', label: 'Evidence', icon: 'image' },
		{ id: 'ledger', labelKey: 'nav.ledger', label: 'Ledger', icon: 'table' }
	];
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import Icon from './Icon.svelte';
	import GlobalSearch from './GlobalSearch.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { i18n, SUPPORTED_LOCALES, t, type LocaleCode } from '$lib/i18n/i18n.svelte';
	import { ui } from '$lib/ui/ui.svelte';

	let navEl: HTMLElement | null = $state(null);
	let indicator = $state({ x: 0, w: 0 });
	let indicatorReady = $state(false);

	function measure() {
		const active = navEl?.querySelector<HTMLElement>('[aria-current="page"]');
		if (!active) return;
		const x = active.offsetLeft;
		const w = active.offsetWidth;
		untrack(() => {
			if (x !== indicator.x || w !== indicator.w) indicator = { x, w };
			// First paint lands without a slide; later moves travel between tabs.
			if (!indicatorReady && w > 0) requestAnimationFrame(() => (indicatorReady = true));
		});
	}

	$effect(() => {
		void archiveStore.activeView;
		void i18n.locale;
		measure();
	});

	onMount(() => {
		const observer = new ResizeObserver(measure);
		if (navEl) observer.observe(navEl);
		void document.fonts?.ready.then(measure);
		return () => observer.disconnect();
	});
</script>

<header class="header">
	<button type="button" class="brand" onclick={() => ui.go('overview')} aria-label="Found — research index">
		<svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
			<path d="M6 0.6 11.4 6 6 11.4 0.6 6Z" fill="currentColor" />
		</svg>
		<span class="wordmark serif">Found</span>
	</button>
	{#if archiveStore.sourceKind === 'local-file'}
		<!-- The one state worth a mark: this tree is the reader's own file, not the family's. -->
		<span class="local" title="{archiveStore.sourceLabel}. Open on this device only; nothing is uploaded.">
			<Icon name="lock" size={12} />
			<span class="sr-only">Local file, open on this device only</span>
		</span>
	{/if}

	<nav class="nav" aria-label="Archive views" bind:this={navEl}>
		{#each VIEWS as view (view.id)}
			<button
				type="button"
				class="nav-item"
				aria-current={archiveStore.activeView === view.id ? 'page' : undefined}
				onclick={() => ui.go(view.id)}
			>
				{t(view.labelKey)}
			</button>
		{/each}
		<span
			class={['nav-indicator', indicatorReady && 'ready']}
			style:translate="{indicator.x}px 0"
			style:width="{indicator.w}px"
			aria-hidden="true"
		></span>
	</nav>

	<div class="tools">
		{#if archiveStore.intakeStatus.links}
			<!-- Pages the host's own sign-in gates, e.g. a reader's submissions or a review queue. -->
			<nav class="host-links" aria-label={t('nav.account')}>
				{#each archiveStore.intakeStatus.links as link (link.href)}
					<a
						class="host-link"
						href={link.href}
						aria-label={link.label}
						title={archiveStore.intakeStatus.signedInAs
							? `${link.label} — ${archiveStore.intakeStatus.signedInAs}`
							: link.label}
					>
						<Icon name={link.kind === 'review' ? 'shield' : link.kind === 'submissions' ? 'list' : 'arrow-up-right'} size={15} />
						<span class="host-link-label">{link.label}</span>
					</a>
				{/each}
			</nav>
		{/if}
		<div class="desktop-only">
			<GlobalSearch mode="inline" />
		</div>
		<button
			type="button"
			class="icon-btn mobile-only"
			aria-label={t('nav.searchArchive')}
			onclick={() => (ui.searchOpen = true)}
		>
			<Icon name="search" size={18} />
		</button>
		<button
			type="button"
			class="btn desktop-only-flex"
			onclick={() => archiveStore.openModal('drop-file')}
		>
			<Icon name="folder" size={15} />
			{t('nav.openLocalTree')}
		</button>
		<select
			class="select lang-select desktop-only-flex"
			aria-label={t('nav.language')}
			value={i18n.locale}
			onchange={(e) => i18n.setLocale(e.currentTarget.value as LocaleCode)}
		>
			{#each SUPPORTED_LOCALES as loc (loc.code)}
				<option value={loc.code}>{loc.code.toUpperCase()}</option>
			{/each}
		</select>
		<button
			type="button"
			class="icon-btn theme-toggle"
			aria-label={archiveStore.theme === 'light' ? t('nav.switchToDark') : t('nav.switchToLight')}
			aria-pressed={archiveStore.theme === 'dark'}
			onclick={() => archiveStore.toggleTheme()}
		>
			<span class={['swap', archiveStore.theme === 'light' && 'show']}><Icon name="moon" size={17} /></span>
			<span class={['swap', archiveStore.theme === 'dark' && 'show']}><Icon name="sun" size={17} /></span>
		</button>
	</div>
</header>

<style>
	.header {
		position: relative;
		z-index: 40;
		display: flex;
		align-items: center;
		gap: 14px;
		height: var(--header-h);
		padding: 0 20px;
		border-bottom: 1px solid var(--line);
		background: var(--paper);
	}

	.brand {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		height: 44px;
		color: var(--accent);
		flex: none;
	}
	.wordmark {
		font-size: 22px;
		font-weight: 500;
		letter-spacing: -0.02em;
		line-height: 1;
		color: var(--ink);
		padding-top: 2px;
	}
	.local {
		display: inline-grid;
		place-items: center;
		width: 20px;
		height: 20px;
		margin-left: -6px;
		color: var(--ink-3);
		flex: none;
	}

	.nav {
		position: relative;
		display: flex;
		align-items: stretch;
		align-self: stretch;
		gap: 2px;
		margin-left: 18px;
		min-width: 0;
	}
	.nav-item {
		position: relative;
		padding: 0 11px;
		font-size: 13.5px;
		font-weight: 450;
		color: var(--ink-3);
		white-space: nowrap;
		transition: color 150ms ease-out;
	}
	.nav-item[aria-current='page'] {
		color: var(--ink);
		font-weight: 500;
	}
	.nav-indicator {
		position: absolute;
		left: 0;
		bottom: -1px;
		height: 2px;
		background: var(--ink);
		pointer-events: none;
	}
	.nav-indicator.ready {
		transition:
			translate 400ms var(--ease),
			width 400ms var(--ease);
	}

	.tools {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-left: auto;
		flex: none;
	}
	.lang-select {
		width: auto;
		min-width: 58px;
		height: 32px;
		padding: 0 24px 0 8px;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 500;
	}

	.host-links {
		display: flex;
		align-items: center;
		gap: 2px;
		margin-right: 2px;
	}
	.host-link {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 32px;
		padding: 0 8px;
		border-radius: var(--r-sm);
		font-size: 12.5px;
		font-weight: 450;
		line-height: 1;
		color: var(--ink-3);
		white-space: nowrap;
		text-decoration: none;
		transition:
			color 150ms ease-out,
			background-color 150ms ease-out;
	}
	/* Icons alone below ~1360px, where the tabs plus search already claim the row. */
	.host-link-label {
		display: none;
	}
	@media (min-width: 1360px) {
		.host-link-label {
			display: inline;
		}
	}

	.theme-toggle {
		position: relative;
	}
	/* Both glyphs stay mounted and cross-fade: scale 0.25→1, blur 4px→0. */
	.swap {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		opacity: 0;
		scale: 0.25;
		filter: blur(4px);
		transition:
			opacity 300ms var(--ease),
			scale 300ms var(--ease),
			filter 300ms var(--ease);
	}
	.swap.show {
		opacity: 1;
		scale: 1;
		filter: blur(0);
	}

	.mobile-only {
		display: none;
	}
	.desktop-only-flex {
		display: inline-flex;
	}

	@media (hover: hover) and (pointer: fine) {
		.nav-item:hover {
			color: var(--ink);
		}
		.host-link:hover {
			color: var(--ink);
			background: var(--sunken);
		}
	}

	@media (max-width: 1180px) {
		.nav {
			margin-left: 8px;
		}
	}

	@media (max-width: 899px) {
		.header {
			padding: 0 6px 0 16px;
			gap: 4px;
		}
		.nav,
		.desktop-only,
		.desktop-only-flex {
			display: none;
		}
		.mobile-only {
			display: inline-grid;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.swap {
			scale: 1;
			filter: none;
		}
	}
</style>
