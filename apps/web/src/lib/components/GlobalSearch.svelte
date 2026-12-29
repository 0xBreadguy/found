<script lang="ts">
	import Icon from './Icon.svelte';
	import ConfidenceMeter from './ConfidenceMeter.svelte';
	import TierMark from './TierMark.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { t } from '$lib/i18n/i18n.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { cleanName, fmtInt, genLabel, lifespan, personDisplayName, shortPlace } from '$lib/ui/format';
	import { confFor, tierFor } from '$lib/ui/research';
	import { popIn, popOut } from '$lib/ui/motion';

	interface Props {
		/** inline: header field with a popover · sheet: full-height mobile search */
		mode?: 'inline' | 'sheet';
	}

	let { mode = 'inline' }: Props = $props();

	let inputEl: HTMLInputElement | null = $state(null);
	let focused = $state(false);
	let activeIndex = $state(0);

	type Hit =
		| { kind: 'person'; id: string }
		| { kind: 'place'; id: string }
		| { kind: 'story'; id: string }
		| { kind: 'mystery'; id: string };

	const results = $derived(archiveStore.searchResults);
	const people = $derived(results.people.slice(0, mode === 'sheet' ? 12 : 6));
	const places = $derived(results.places.slice(0, 4));
	const stories = $derived(results.stories.slice(0, 3));
	const mysteries = $derived(results.mysteries.slice(0, 3));

	const hits = $derived<Hit[]>([
		...people.map((p) => ({ kind: 'person' as const, id: p.id })),
		...places.map((p) => ({ kind: 'place' as const, id: p.id })),
		...stories.map((s) => ({ kind: 'story' as const, id: s.id })),
		...mysteries.map((m) => ({ kind: 'mystery' as const, id: m.id }))
	]);

	const query = $derived(archiveStore.searchQuery.trim());
	const open = $derived(mode === 'sheet' ? true : focused && query.length > 0);
	const total = $derived(
		results.people.length +
			results.places.length +
			results.stories.length +
			results.mysteries.length +
			results.sources.length
	);

	$effect(() => {
		void query;
		activeIndex = 0;
	});

	$effect(() => {
		if (mode === 'sheet') inputEl?.focus();
	});

	function finish() {
		archiveStore.setSearchQuery('');
		ui.searchOpen = false;
		inputEl?.blur();
		focused = false;
	}

	function pick(hit: Hit) {
		if (hit.kind === 'person') {
			ui.openPerson(hit.id, { expand: true });
		} else if (hit.kind === 'place') {
			ui.showPlace(hit.id);
		} else if (hit.kind === 'story') {
			ui.storiesTab = 'stories';
			archiveStore.selectStory(hit.id);
			archiveStore.setView('stories');
		} else {
			archiveStore.setView('mysteries');
			archiveStore.selectMystery(hit.id);
			ui.dossierExpanded = false;
		}
		finish();
	}

	function seeAllInLedger() {
		archiveStore.setView('ledger');
		ui.searchOpen = false;
		inputEl?.blur();
		focused = false;
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			activeIndex = Math.min(hits.length - 1, activeIndex + 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			activeIndex = Math.max(0, activeIndex - 1);
		} else if (event.key === 'Enter') {
			event.preventDefault();
			const hit = hits[activeIndex];
			if (hit) pick(hit);
			else if (query) seeAllInLedger();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			if (mode === 'sheet') {
				ui.searchOpen = false;
			} else {
				inputEl?.blur();
			}
		}
	}

	function onWindowKeydown(event: KeyboardEvent) {
		if (mode !== 'inline' || event.key !== '/' || event.metaKey || event.ctrlKey) return;
		const target = event.target as HTMLElement | null;
		if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
		if (archiveStore.modalState || ui.lightbox) return;
		event.preventDefault();
		inputEl?.focus();
	}

	const indexOf = (kind: Hit['kind'], id: string) =>
		hits.findIndex((h) => h.kind === kind && h.id === id);
</script>

<svelte:window onkeydown={onWindowKeydown} />

<div class="search search--{mode}" role="search">
	<div class="field-wrap">
		<Icon name="search" size={15} />
		<input
			bind:this={inputEl}
			type="search"
			class="search-input"
			placeholder={t('search.placeholder')}
			aria-label={t('nav.searchArchive')}
			autocomplete="off"
			spellcheck="false"
			value={archiveStore.searchQuery}
			oninput={(e) => archiveStore.setSearchQuery(e.currentTarget.value)}
			onfocus={() => (focused = true)}
			onblur={() => (focused = false)}
			onkeydown={onKeydown}
		/>
		{#if mode === 'inline'}
			{#if query}
				<button
					type="button"
					class="clear"
					aria-label={t('search.clear')}
					onmousedown={(e) => e.preventDefault()}
					onclick={() => archiveStore.setSearchQuery('')}
				>
					<Icon name="close" size={13} />
				</button>
			{:else}
				<kbd class="num">/</kbd>
			{/if}
		{:else}
			<button type="button" class="btn btn--ghost btn--sm cancel" onclick={finish}>{t('search.cancel')}</button>
		{/if}
	</div>

	{#if open}
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class={['results scroll-y', mode === 'inline' && 'float']}
			onmousedown={(e) => e.preventDefault()}
			in:popIn={{ y: -6, origin: 'top right' }}
			out:popOut={{ origin: 'top right' }}
		>
			{#if !query}
				<p class="empty">
					Search {fmtInt(archiveStore.bundle?.people.length ?? 0)} people, {fmtInt(
						archiveStore.bundle?.places.length ?? 0
					)} places and every story, mystery and source.
				</p>
			{:else if total === 0}
				<p class="empty">
					{t('search.noResults', { query })}{#if (archiveStore.bundle?.stats.livingRedactedCount ?? 0) > 0} {t('search.protectedNote')}{/if}
				</p>
			{:else}
				{#if people.length > 0}
					<div class="group">
						<div class="kicker group-head">
							<span>{t('search.people')}</span><span>{fmtInt(results.people.length)}</span>
						</div>
						{#each people as person (person.id)}
							{const tier = $derived(tierFor(person.id))}
							{const i = $derived(indexOf('person', person.id))}
							<button
								type="button"
								class={['hit', i === activeIndex && 'active']}
								onmouseenter={() => (activeIndex = i)}
								onclick={() => pick({ kind: 'person', id: person.id })}
							>
								<span class="hit-mark">{#if tier}<TierMark {tier} size={10} />{/if}</span>
								<span class="hit-body">
									<span class={['hit-title truncate', (tier === 1 || tier === 2) && 'serif']}>
										{personDisplayName(person)}
									</span>
									<span class="hit-sub num truncate">
										{genLabel(person.generation)} · {lifespan(person)}
									</span>
								</span>
								{#if !person.isRedactedPlaceholder}
									<ConfidenceMeter conf={confFor(person)} variant="bars" size="sm" />
								{/if}
							</button>
						{/each}
					</div>
				{/if}
				{#if places.length > 0}
					<div class="group">
						<div class="kicker group-head">
							<span>{t('search.places')}</span><span>{fmtInt(results.places.length)}</span>
						</div>
						{#each places as place (place.id)}
							{const i = $derived(indexOf('place', place.id))}
							<button
								type="button"
								class={['hit', i === activeIndex && 'active']}
								onmouseenter={() => (activeIndex = i)}
								onclick={() => pick({ kind: 'place', id: place.id })}
							>
								<span class="hit-mark muted"><Icon name="pin" size={13} /></span>
								<span class="hit-body">
									<span class="hit-title truncate">{shortPlace(place.canonicalName, 3)}</span>
									<span class="hit-sub num truncate">{place.country} · {place.precision}</span>
								</span>
							</button>
						{/each}
					</div>
				{/if}
				{#if stories.length > 0}
					<div class="group">
						<div class="kicker group-head">
							<span>{t('search.stories')}</span><span>{fmtInt(results.stories.length)}</span>
						</div>
						{#each stories as story (story.id)}
							{const i = $derived(indexOf('story', story.id))}
							<button
								type="button"
								class={['hit', i === activeIndex && 'active']}
								onmouseenter={() => (activeIndex = i)}
								onclick={() => pick({ kind: 'story', id: story.id })}
							>
								<span class="hit-mark muted"><Icon name="book" size={13} /></span>
								<span class="hit-body">
									<span class="hit-title serif truncate">{story.title}</span>
									<span class="hit-sub num truncate">{story.era}</span>
								</span>
							</button>
						{/each}
					</div>
				{/if}
				{#if mysteries.length > 0}
					<div class="group">
						<div class="kicker group-head">
							<span>{t('search.mysteries')}</span><span>{fmtInt(results.mysteries.length)}</span>
						</div>
						{#each mysteries as mystery (mystery.id)}
							{const i = $derived(indexOf('mystery', mystery.id))}
							<button
								type="button"
								class={['hit', i === activeIndex && 'active']}
								onmouseenter={() => (activeIndex = i)}
								onclick={() => pick({ kind: 'mystery', id: mystery.id })}
							>
								<span class="hit-mark muted"><Icon name="help" size={13} /></span>
								<span class="hit-body">
									<span class="hit-title truncate">{cleanName(mystery.personName)}</span>
									<span class="hit-sub truncate">{mystery.prompt}</span>
								</span>
							</button>
						{/each}
					</div>
				{/if}
				<button type="button" class="see-all" onclick={seeAllInLedger}>
					<span>
						{t('search.filterLedger', { query })}
						{#if results.sources.length > 0}
							<span class="muted">· {t('search.matchingSources', { count: fmtInt(results.sources.length) })}</span>
						{/if}
					</span>
					<Icon name="arrow-right" size={14} />
				</button>
			{/if}
		</div>
	{/if}
</div>

<style>
	.search {
		position: relative;
		min-width: 0;
	}
	.search--inline {
		width: 264px;
	}
	.search--sheet {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}

	.field-wrap {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 32px;
		padding: 0 8px 0 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-sm);
		background: var(--surface);
		color: var(--ink-3);
		transition:
			border-color 150ms ease-out,
			box-shadow 150ms ease-out;
	}
	.field-wrap:focus-within {
		border-color: var(--ink);
		box-shadow: 0 0 0 3px var(--hover);
		color: var(--ink);
	}
	.search--sheet .field-wrap {
		height: 48px;
		margin: 10px 12px;
		flex: none;
	}

	.search-input {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: 0;
		padding: 0;
		background: transparent;
		color: var(--ink);
		font-size: 13px;
		outline: none;
		appearance: none;
	}
	.search-input::-webkit-search-cancel-button {
		display: none;
	}
	.search-input::placeholder {
		color: var(--ink-3);
	}
	@media (max-width: 899px), (pointer: coarse) {
		.search-input {
			font-size: 16px;
		}
	}

	kbd {
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border: 1px solid var(--line-strong);
		border-radius: 3px;
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.clear {
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		border-radius: 3px;
		color: var(--ink-3);
	}
	.cancel {
		margin-right: -4px;
	}

	.results {
		z-index: 60;
	}
	.search--inline .results {
		position: absolute;
		top: calc(100% + 8px);
		right: 0;
		width: 400px;
		max-height: min(70dvh, 620px);
		padding: 6px;
	}
	.search--sheet .results {
		flex: 1;
		min-height: 0;
		padding: 0 12px 24px;
	}

	.group + .group {
		margin-top: 4px;
		padding-top: 4px;
		border-top: 1px solid var(--line);
	}
	.group-head {
		display: flex;
		justify-content: space-between;
		padding: 9px 8px 5px;
	}
	.hit {
		display: grid;
		grid-template-columns: 16px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 44px;
		padding: 6px 8px;
		border-radius: var(--r-sm);
		text-align: left;
	}
	.hit.active {
		background: var(--hover);
	}
	.hit-mark {
		display: grid;
		place-items: center;
	}
	.hit-body {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.hit-title {
		font-size: 13.5px;
		font-weight: 500;
		line-height: 1.25;
	}
	.hit-title.serif {
		font-size: 15.5px;
		font-weight: 450;
	}
	.hit-sub {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.empty {
		padding: 18px 10px;
		font-size: 13px;
		color: var(--ink-3);
		text-wrap: pretty;
	}
	.see-all {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		width: 100%;
		min-height: 44px;
		margin-top: 4px;
		padding: 8px;
		border-top: 1px solid var(--line);
		font-size: 12.5px;
		text-align: left;
		color: var(--ink-2);
	}
	@media (hover: hover) and (pointer: fine) {
		.see-all:hover {
			color: var(--ink);
		}
		.clear:hover {
			background: var(--hover);
			color: var(--ink);
		}
	}
</style>
