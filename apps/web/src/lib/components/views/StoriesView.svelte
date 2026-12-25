<script lang="ts">
	import type { FamilyStory } from '@found/core/schema';
	import Icon from '../Icon.svelte';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import TierMark from '../TierMark.svelte';
	import PersonLine from '../PersonLine.svelte';
	import Portrait from '../Portrait.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { TIER_META, cleanName, fmtInt, genLabel, lifespan, shortPlace } from '$lib/ui/format';
	import { personById } from '$lib/ui/research';
	import { getPrimaryPortrait } from '$lib/ui/portraits.svelte';

	const TAG_LABEL: Record<FamilyStory['tag'], string> = {
		'historical-figure': 'Historical figure',
		discovery: 'Discovery',
		migration: 'Migration',
		'myth-busted': 'Myth busted',
		namesake: 'Namesake',
		mystery: 'Mystery'
	};
	const TAG_RANK: Record<FamilyStory['tag'], number> = {
		'historical-figure': 0,
		discovery: 1,
		migration: 2,
		'myth-busted': 3,
		namesake: 4,
		mystery: 5
	};

	const bundle = $derived(archiveStore.bundle!);
	const view = $derived(archiveStore.storiesView!);
	const sig = $derived(archiveStore.significanceHierarchy);

	const stories = $derived(
		[...view.allStories].sort((a, b) => TAG_RANK[a.tag] - TAG_RANK[b.tag] || a.era.localeCompare(b.era))
	);
	// Desktop always has a story open; phones start on the contents list.
	const story = $derived(
		stories.find((s) => s.id === archiveStore.selectedStoryId) ?? (ui.isMobile ? null : (stories[0] ?? null))
	);
	const cast = $derived(story ? story.personIds.map((id) => personById(id)).filter((p) => p !== undefined) : []);
	const storyPlaces = $derived(
		story ? bundle.places.filter((p) => story.placeIds.includes(p.id)) : []
	);

	const tier1 = $derived(sig?.byTier.tier1 ?? []);
	const tier2 = $derived(sig?.byTier.tier2 ?? []);
	let figureLimit = $state(24);

	const figureGroups = $derived([
		{ tier: 1 as const, list: tier1 },
		{ tier: 2 as const, list: tier2.slice(0, figureLimit) }
	]);

	const AUDIT_STATUSES = ['all', 'open', 'resolved', 'refuted'] as const;
	let auditStatus = $state<(typeof AUDIT_STATUSES)[number]>('all');
	const catches = $derived(
		view.contradictions.filter((c) => auditStatus === 'all' || c.record.status === auditStatus)
	);
	const statusCounts = $derived({
		all: view.contradictions.length,
		open: view.contradictions.filter((c) => c.record.status === 'open').length,
		resolved: view.contradictions.filter((c) => c.record.status === 'resolved').length,
		refuted: view.contradictions.filter((c) => c.record.status === 'refuted').length
	});

	const TABS = $derived([
		{ id: 'stories' as const, label: 'Stories', count: stories.length },
		{ id: 'figures' as const, label: 'Notable figures', count: tier1.length + tier2.length },
		{ id: 'audit' as const, label: 'Audit catches', count: view.contradictions.length },
		{ id: 'namesakes' as const, label: 'Namesake chains', count: view.namesakeChains.length }
	]);

	let scroller: HTMLElement | null = $state(null);
	function openStory(id: string) {
		archiveStore.selectStory(id);
		scroller?.scrollTo({ top: 0 });
	}
</script>

<div class="stories scroll-y view-in" bind:this={scroller}>
	<div class="page">
		<header class="head">
			<div>
				<p class="kicker">Narrative record</p>
				<h1 class="display">Stories &amp; audit catches</h1>
			</div>
			<div class="seg tabs" role="tablist" aria-label="Story sections">
				{#each TABS as tab (tab.id)}
					<button type="button" role="tab" aria-selected={ui.storiesTab === tab.id} onclick={() => (ui.storiesTab = tab.id)}>
						{tab.label} <span class="num">{tab.count}</span>
					</button>
				{/each}
			</div>
		</header>

		{#if ui.storiesTab === 'stories'}
			<div class={['reading', story && 'has-story']}>
				<nav class="contents" aria-label="Stories">
					<p class="kicker contents-title">Contents</p>
					{#each stories as item, i (item.id)}
						<button
							type="button"
							class={['toc', story?.id === item.id && 'on']}
							aria-current={story?.id === item.id ? 'true' : undefined}
							onclick={() => openStory(item.id)}
						>
							<span class="num toc-n">{String(i + 1).padStart(2, '0')}</span>
							<span class="toc-body">
								<span class={['kicker', item.tag === 'historical-figure' && 'accent']}>
									{TAG_LABEL[item.tag]} · {item.era}
								</span>
								<span class="toc-title serif">{item.title}</span>
								<span class="toc-sub">{item.subtitle}</span>
							</span>
						</button>
					{:else}
						<p class="empty">No stories have been written for this archive yet.</p>
					{/each}
				</nav>

				{#if story}
					<article class="story">
						<button type="button" class="btn btn--sm btn--ghost back" onclick={() => archiveStore.selectStory(null)}>
							<Icon name="chevron-left" size={13} /> All stories
						</button>
						<p class={['kicker', story.tag === 'historical-figure' && 'accent']}>
							{#if story.tag === 'historical-figure'}<TierMark tier={1} size={9} />&ensp;{/if}{TAG_LABEL[story.tag]}&ensp;·&ensp;{story.era}
						</p>
						<h2 class="display story-title">{story.title}</h2>
						<p class="story-sub serif">{story.subtitle}</p>
						<p class="story-region num"><Icon name="pin" size={12} /> {story.region}</p>

						<p class="prose lead">{story.summary}</p>
						<div class="prose body">
							{#each story.body.split(/\n{2,}/) as paragraph, i (i)}
								<p>{paragraph}</p>
							{/each}
						</div>

						{#if cast.length > 0}
							<section class="aside">
								<h3 class="kicker aside-title">People in this story <span class="num">{cast.length}</span></h3>
								<div class="cast">
									{#each cast as person (person.id)}
										<PersonLine {person} showGrade active={archiveStore.selectedPersonId === person.id} />
									{/each}
								</div>
							</section>
						{/if}

						{#if storyPlaces.length > 0}
							<section class="aside">
								<h3 class="kicker aside-title">Places</h3>
								<div class="place-chips">
									{#each storyPlaces as p (p.id)}
										<button type="button" class="chip" onclick={() => ui.showPlace(p.id)}>
											<Icon name="pin" size={12} />
											{shortPlace(p.canonicalName, 2)}
										</button>
									{/each}
								</div>
							</section>
						{/if}

						{#if story.citations && story.citations.length > 0}
							<section class="aside">
								<h3 class="kicker aside-title">Citations</h3>
								<ol class="citations">
									{#each story.citations as citation, i (i)}
										<li><span class="num">{i + 1}</span>{citation}</li>
									{/each}
								</ol>
							</section>
						{/if}
					</article>
				{/if}
			</div>
		{:else if ui.storiesTab === 'figures'}
			<section class="figures">
				{#each figureGroups as group (group.tier)}
					{#if group.list.length > 0}
						<div class="fig-head">
							<TierMark tier={group.tier} size={11} label />
							<span class="fig-note">{TIER_META[group.tier].note}</span>
							<span class="num fig-count">{group.tier === 1 ? tier1.length : tier2.length}</span>
						</div>
						<ul class={['fig-list', `fig-list--${group.tier}`]}>
							{#each group.list as node (node.person.id)}
								{const portrait = $derived(getPrimaryPortrait(node.person.id, bundle))}
								<li>
									<button
										type="button"
										class={['fig', portrait && 'has-portrait']}
										onclick={() => ui.openPerson(node.person.id, { expand: true })}
									>
										<span class="fig-name serif">
											{#if portrait}<Portrait item={portrait} size={group.tier === 1 ? 56 : 40} />{/if}
											<span>{cleanName(node.person.displayName)}</span>
										</span>
										<span class="fig-reason">{node.reason}</span>
										<span class="num fig-meta">{genLabel(node.person.generation)} · {lifespan(node.person)}</span>
										<ConfidenceMeter conf={node.confidence} variant="label" size="sm" />
									</button>
								</li>
							{/each}
						</ul>
					{/if}
				{/each}
				{#if tier2.length > figureLimit}
					<button type="button" class="btn more" onclick={() => (figureLimit += 36)}>
						Show more · {fmtInt(tier2.length - figureLimit)} remaining
					</button>
				{/if}
				{#if tier1.length + tier2.length === 0}
					<p class="empty">No tier I or II figures have been identified yet.</p>
				{/if}
			</section>
		{:else if ui.storiesTab === 'audit'}
			<section class="audit">
				<p class="section-lede serif">
					Every claim the audit caught: where records disagreed, what was checked, and how it was settled.
				</p>
				<div class="facets">
					{#each AUDIT_STATUSES as status (status)}
						{#if status === 'all' || statusCounts[status] > 0}
							<button type="button" class="chip" aria-pressed={auditStatus === status} onclick={() => (auditStatus = status)}>
								{status === 'all' ? 'All' : status[0]!.toUpperCase() + status.slice(1)}
								<span class="num">{statusCounts[status]}</span>
							</button>
						{/if}
					{/each}
				</div>
				<ul class="catches">
					{#each catches as item (item.record.id)}
						<li class="catch">
							<div class="catch-side">
								<span class={['tag', item.record.status === 'open' && 'tag--accent', item.record.status === 'refuted' && 'tag--solid']}>
									{item.record.status}
								</span>
								<button type="button" class="catch-person" onclick={() => ui.openPerson(item.personId, { expand: true })}>
									{cleanName(item.personName)}
								</button>
							</div>
							<div class="catch-main">
								<h3 class="catch-title serif">{item.record.title}</h3>
								<p class="catch-claim"><span class="kicker">Claim</span>{item.record.claim}</p>
								<p class="catch-res"><span class="kicker">Finding</span>{item.record.resolution}</p>
								{#if item.record.sourceIds && item.record.sourceIds.length > 0}
									<p class="num catch-src">{item.record.sourceIds.length} sources compared</p>
								{/if}
							</div>
						</li>
					{:else}
						<li class="empty">No audit catches with this status.</li>
					{/each}
				</ul>
			</section>
		{:else}
			<section class="namesakes">
				<p class="section-lede serif">
					Names handed down the line. Each chain runs from the earliest bearer to the most recent.
				</p>
				<ul class="chains">
					{#each view.namesakeChains as chain (chain.name)}
						<li class="chain">
							<h3 class="chain-name serif">{chain.name}</h3>
							<span class="num chain-count">× {chain.people.length}</span>
							<ol class="chain-links">
								{#each [...chain.people].sort((a, b) => (b.generation ?? 0) - (a.generation ?? 0)) as link (link.id)}
									<li>
										<button type="button" class="chain-link" onclick={() => ui.openPerson(link.id, { expand: true })}>
											<span class="num">{genLabel(link.generation)}</span>
											<span class="num">{link.birthYear ?? '—'}</span>
										</button>
									</li>
								{/each}
							</ol>
						</li>
					{:else}
						<li class="empty">No repeated names have been detected.</li>
					{/each}
				</ul>
			</section>
		{/if}
	</div>
</div>

<style>
	.stories {
		height: 100%;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 28px;
		padding: 44px 0 20px;
		border-bottom: 1px solid var(--ink);
	}
	.head h1 {
		margin-top: 10px;
		font-size: 52px;
	}
	.tabs .num {
		font-size: 10.5px;
		opacity: 0.65;
	}

	/* --- Reading layout --- */
	.reading {
		display: grid;
		grid-template-columns: 340px minmax(0, 1fr);
		gap: 72px;
		padding: 28px 0 80px;
	}
	.contents {
		position: sticky;
		top: 20px;
		align-self: start;
	}
	.contents-title {
		padding-bottom: 8px;
	}
	.toc {
		display: grid;
		grid-template-columns: 24px minmax(0, 1fr);
		gap: 10px;
		width: 100%;
		padding: 16px 0;
		border-top: 1px solid var(--line);
		text-align: left;
	}
	.toc-n {
		font-size: 11px;
		color: var(--ink-3);
		padding-top: 1px;
	}
	.toc.on .toc-n {
		color: var(--accent);
	}
	.toc-body {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}
	.toc-title {
		font-size: 21px;
		line-height: 1.14;
		letter-spacing: -0.014em;
		text-wrap: balance;
		color: var(--ink-2);
		transition: color 150ms ease-out;
	}
	.toc.on .toc-title {
		color: var(--ink);
	}
	.toc-sub {
		font-size: 12.5px;
		line-height: 1.4;
		color: var(--ink-3);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.story {
		max-width: 680px;
		min-width: 0;
	}
	.back {
		display: none;
		margin: 0 0 14px -9px;
	}
	.story .kicker {
		display: flex;
		align-items: center;
	}
	.story-title {
		margin-top: 14px;
		font-size: 50px;
	}
	.story-sub {
		margin-top: 14px;
		font-size: 22px;
		font-style: italic;
		line-height: 1.32;
		color: var(--ink-2);
		text-wrap: pretty;
	}
	.story-region {
		display: flex;
		align-items: center;
		gap: 7px;
		margin-top: 18px;
		padding-bottom: 22px;
		border-bottom: 1px solid var(--line);
		font-size: 11.5px;
		color: var(--ink-3);
	}
	.lead {
		margin-top: 26px;
		font-size: 20px;
		line-height: 1.5;
	}
	.lead::first-letter {
		float: left;
		margin: 6px 10px 0 0;
		font-size: 66px;
		line-height: 0.78;
		font-weight: 400;
		color: var(--accent);
	}
	.body {
		margin-top: 20px;
		color: var(--ink-2);
	}
	.body p + p {
		margin-top: 1em;
	}
	.aside {
		margin-top: 40px;
	}
	.aside-title {
		display: flex;
		gap: 8px;
		padding-bottom: 8px;
		border-bottom: 1px solid var(--ink);
	}
	.cast {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0 32px;
		padding-top: 4px;
	}
	.place-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding-top: 12px;
	}
	.citations li {
		display: grid;
		grid-template-columns: 22px minmax(0, 1fr);
		padding: 8px 0;
		border-bottom: 1px solid var(--line);
		font-size: 13px;
		line-height: 1.5;
		color: var(--ink-2);
	}
	.citations .num {
		font-size: 10.5px;
		color: var(--ink-3);
		padding-top: 2px;
	}

	/* --- Figures --- */
	.figures,
	.audit,
	.namesakes {
		padding: 28px 0 80px;
	}
	.fig-head {
		display: flex;
		align-items: baseline;
		gap: 16px;
		padding-bottom: 9px;
		border-bottom: 1px solid var(--accent-line);
	}
	.fig-list + .fig-head {
		margin-top: 52px;
	}
	.fig-note {
		font-size: 12.5px;
		color: var(--ink-3);
	}
	.fig-count {
		margin-left: auto;
		font-size: 12px;
		color: var(--ink-2);
	}
	.fig {
		display: grid;
		grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.3fr) 150px 190px;
		align-items: baseline;
		gap: 24px;
		width: 100%;
		padding: 14px 0;
		border-bottom: 1px solid var(--line);
		text-align: left;
		transition: background-color 120ms ease-out;
	}
	.fig-name {
		font-size: 19px;
		line-height: 1.15;
		letter-spacing: -0.012em;
	}
	/* A portrait makes the row taller than its text: centre on it, not the baseline. */
	.fig.has-portrait {
		align-items: center;
	}
	.has-portrait .fig-name {
		display: flex;
		align-items: center;
		gap: 16px;
		min-width: 0;
	}
	.fig-list--1 .fig-name {
		font-size: 28px;
		letter-spacing: -0.018em;
	}
	.fig-list--1 .fig {
		padding: 18px 0;
	}
	.fig-reason {
		font-size: 13px;
		line-height: 1.45;
		color: var(--ink-3);
	}
	.fig-meta {
		font-size: 11.5px;
		color: var(--ink-2);
	}

	/* --- Audit --- */
	.section-lede {
		max-width: 34em;
		font-size: 21px;
		line-height: 1.4;
		color: var(--ink-2);
		text-wrap: pretty;
	}
	.facets {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding: 20px 0 8px;
	}
	.catch {
		display: grid;
		grid-template-columns: 250px minmax(0, 1fr);
		gap: 40px;
		padding: 22px 0;
		border-bottom: 1px solid var(--line);
	}
	.catch-side {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
		min-width: 0;
	}
	.catch-person {
		font-size: 14px;
		font-weight: 500;
		text-align: left;
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 3px;
	}
	.catch-title {
		font-size: 21px;
		line-height: 1.2;
		letter-spacing: -0.012em;
	}
	.catch-claim,
	.catch-res {
		display: grid;
		grid-template-columns: 64px minmax(0, 1fr);
		gap: 12px;
		margin-top: 10px;
		max-width: 62em;
		font-size: 14px;
		line-height: 1.55;
		text-wrap: pretty;
	}
	.catch-claim .kicker,
	.catch-res .kicker {
		padding-top: 4px;
	}
	.catch-res {
		color: var(--ink-2);
	}
	.catch-src {
		margin: 10px 0 0 76px;
		font-size: 10.5px;
		color: var(--ink-3);
	}

	/* --- Namesakes --- */
	.chains {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		margin-top: 24px;
		border-top: 1px solid var(--ink);
	}
	.chain {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 8px 12px;
		padding: 18px 20px 18px 0;
		border-bottom: 1px solid var(--line);
	}
	.chain:not(:nth-child(3n + 1)) {
		padding-left: 20px;
		border-left: 1px solid var(--line);
	}
	.chain-name {
		font-size: 20px;
		line-height: 1.15;
		letter-spacing: -0.012em;
	}
	.chain-count {
		font-size: 11px;
		color: var(--ink-3);
	}
	.chain-links {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.chain-link {
		display: inline-flex;
		gap: 8px;
		min-height: 28px;
		align-items: center;
		padding: 0 8px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-xs);
		font-size: 10.5px;
		transition:
			background-color 120ms ease-out,
			scale 150ms ease-out;
	}
	.chain-link:not(:disabled):active {
		scale: 0.96;
	}
	.chain-link .num:last-child {
		color: var(--ink-3);
	}

	.empty {
		padding: 28px 0;
		color: var(--ink-3);
	}
	.more {
		margin-top: 22px;
	}

	@media (hover: hover) and (pointer: fine) {
		.toc:hover .toc-title {
			color: var(--ink);
		}
		.fig:hover,
		.chain-link:hover {
			background: var(--hover);
		}
		.catch-person:hover {
			text-decoration-color: var(--ink);
		}
	}
	@media (pointer: coarse) {
		.chain-link {
			min-height: 40px;
			padding: 0 12px;
		}
	}

	@media (max-width: 1180px) {
		.head {
			flex-direction: column;
			align-items: flex-start;
		}
		.reading {
			grid-template-columns: 280px minmax(0, 1fr);
			gap: 44px;
		}
		.fig {
			grid-template-columns: minmax(0, 1fr) 140px 170px;
		}
		.fig-reason {
			grid-column: 1 / -1;
			grid-row: 2;
			margin-top: -18px;
		}
		.chains {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.chain:not(:nth-child(3n + 1)) {
			padding-left: 0;
			border-left: 0;
		}
		.chain:nth-child(even) {
			padding-left: 20px;
			border-left: 1px solid var(--line);
		}
	}

	@media (max-width: 899px) {
		.head {
			gap: 16px;
			padding: 26px 0 14px;
		}
		.head h1 {
			font-size: 36px;
		}
		.tabs {
			max-width: 100%;
			overflow-x: auto;
			scrollbar-width: none;
		}
		.reading {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
			padding: 18px 0 48px;
		}
		.contents {
			position: static;
		}
		.reading.has-story .contents {
			display: none;
		}
		.back {
			display: inline-flex;
		}
		.story-title {
			font-size: 36px;
		}
		.story-sub {
			font-size: 19px;
		}
		.lead {
			font-size: 18.5px;
		}
		.cast {
			grid-template-columns: minmax(0, 1fr);
		}
		.fig,
		.fig-list--1 .fig {
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 5px 12px;
			padding: 14px 0;
		}
		.fig-name,
		.fig-reason {
			grid-column: 1 / -1;
			grid-row: auto;
			margin-top: 0;
		}
		.fig-list--1 .fig-name {
			font-size: 24px;
		}
		.fig-head {
			flex-wrap: wrap;
			gap: 4px 12px;
		}
		.fig-note {
			order: 3;
			width: 100%;
		}
		.section-lede {
			font-size: 18.5px;
		}
		.catch {
			grid-template-columns: minmax(0, 1fr);
			gap: 12px;
		}
		.catch-side {
			flex-direction: row;
			align-items: center;
		}
		.catch-claim,
		.catch-res {
			grid-template-columns: minmax(0, 1fr);
			gap: 2px;
		}
		.catch-src {
			margin-left: 0;
		}
		.chains {
			grid-template-columns: minmax(0, 1fr);
		}
		.chain:nth-child(even) {
			padding-left: 0;
			border-left: 0;
		}
	}
</style>
