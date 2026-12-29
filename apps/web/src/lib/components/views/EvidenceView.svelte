<script lang="ts">
	import type { MediaCategory, SourceTier } from '@found/core/schema';
	import Icon from '../Icon.svelte';
	import { computeEvidenceView } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { t, tMedia, tSourceTier } from '$lib/i18n/i18n.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import {
		MEDIA_LABEL,
		MEDIA_ORDER,
		SOURCE_TIER_LABEL,
		cleanName,
		fmtInt,
		hostOf,
		isPdf,
		prettyCaption,
		sourceHeading
	} from '$lib/ui/format';
	import { personById } from '$lib/ui/research';

	const MEDIA_PAGE = 36;
	const SOURCE_PAGE = 60;
	const TIERS: SourceTier[] = ['direct', 'secondary', 'interpretation', 'inference'];

	const bundle = $derived(archiveStore.bundle!);
	// An archive with no scans yet opens on its citations instead of an empty wall.
	let tab = $state<'gallery' | 'sources'>(
		(archiveStore.bundle?.media.length ?? 0) > 0 ? 'gallery' : 'sources'
	);
	let category = $state<MediaCategory | 'all'>('all');
	let sourceTier = $state<SourceTier | 'all'>('all');
	let mediaLimit = $state(MEDIA_PAGE);
	let sourceLimit = $state(SOURCE_PAGE);

	const scopedPerson = $derived(personById(ui.evidencePersonId));

	// Totals for the facet counts ignore the facet itself.
	const totals = $derived(
		computeEvidenceView(bundle, { personId: ui.evidencePersonId, search: archiveStore.searchQuery })
	);
	const view = $derived(
		computeEvidenceView(bundle, {
			category,
			sourceTier,
			personId: ui.evidencePersonId,
			search: archiveStore.searchQuery
		})
	);

	const categories = $derived(
		MEDIA_ORDER.map((id) => ({ id, count: totals.mediaCountsByCategory[id] ?? 0 })).filter((c) => c.count > 0)
	);
	const tiers = $derived(
		TIERS.map((id) => ({ id, count: totals.sourceCountsByTier[id] ?? 0 })).filter((t) => t.count > 0)
	);

	$effect(() => {
		void category;
		void sourceTier;
		void ui.evidencePersonId;
		void archiveStore.searchQuery;
		mediaLimit = MEDIA_PAGE;
		sourceLimit = SOURCE_PAGE;
	});

	function mentionNames(ids: string[]): string {
		const names = ids
			.map((id) => personById(id))
			.filter((p) => p !== undefined)
			.map((p) => cleanName(p.displayName));
		if (names.length === 0) return '';
		return names.length > 2 ? `${names[0]}, ${names[1]} +${names.length - 2}` : names.join(', ');
	}

	function pathOf(url: string): string {
		try {
			const u = new URL(url);
			return u.pathname.length > 1 ? u.pathname : '';
		} catch {
			return '';
		}
	}
</script>

<div class="evidence scroll-y view-in">
	<div class="page">
		<header class="head">
			<div>
				<p class="kicker">Primary material</p>
				<h1 class="display">Evidence</h1>
			</div>
			<div class="seg" role="tablist" aria-label="Evidence type">
				<button type="button" role="tab" aria-selected={tab === 'gallery'} onclick={() => (tab = 'gallery')}>
					<Icon name="grid" size={14} /> Gallery <span class="num seg-count">{fmtInt(totals.media.length)}</span>
				</button>
				<button type="button" role="tab" aria-selected={tab === 'sources'} onclick={() => (tab = 'sources')}>
					<Icon name="list" size={14} /> Sources <span class="num seg-count">{fmtInt(totals.sources.length)}</span>
				</button>
			</div>
		</header>

		<div class="toolbar">
			{#if tab === 'gallery'}
				<button type="button" class="chip" aria-pressed={category === 'all'} onclick={() => (category = 'all')}>
					{t('common.all')} <span class="num">{fmtInt(totals.media.length)}</span>
				</button>
				{#each categories as c (c.id)}
					<button type="button" class="chip" aria-pressed={category === c.id} onclick={() => (category = category === c.id ? 'all' : c.id)}>
						{tMedia(c.id)} <span class="num">{fmtInt(c.count)}</span>
					</button>
				{/each}
			{:else}
				<button type="button" class="chip" aria-pressed={sourceTier === 'all'} onclick={() => (sourceTier = 'all')}>
					{t('common.all')} <span class="num">{fmtInt(totals.sources.length)}</span>
				</button>
				{#each tiers as tierItem (tierItem.id)}
					<button type="button" class="chip" aria-pressed={sourceTier === tierItem.id} onclick={() => (sourceTier = sourceTier === tierItem.id ? 'all' : tierItem.id)}>
						{tSourceTier(tierItem.id)} <span class="num">{fmtInt(tierItem.count)}</span>
					</button>
				{/each}
			{/if}
			{#if scopedPerson}
				<button type="button" class="chip scope" aria-pressed="true" onclick={() => (ui.evidencePersonId = null)}>
					Only {cleanName(scopedPerson.displayName)} <Icon name="close" size={11} />
				</button>
			{/if}
			{#if archiveStore.searchQuery.trim()}
				<button type="button" class="chip scope" aria-pressed="true" onclick={() => archiveStore.setSearchQuery('')}>
					“{archiveStore.searchQuery}” <Icon name="close" size={11} />
				</button>
			{/if}
		</div>

		{#if tab === 'gallery'}
			<ul class="gallery">
				{#each view.media.slice(0, mediaLimit) as item, i (item.id)}
					<li>
						<button type="button" class="tile" onclick={() => ui.openLightbox(view.media, i)}>
							<span class="frame">
								{#if isPdf(item)}
									<span class="pdf">
										<Icon name="file" size={26} />
										<span class="num">PDF</span>
									</span>
								{:else}
									<img class="media-outline" src={item.src} alt="" loading="lazy" decoding="async" />
								{/if}
								<span class="zoom-hint" aria-hidden="true"><Icon name="zoom" size={15} /></span>
							</span>
							<span class="kicker tile-cat">{tMedia(item.category)}{#if item.date?.sortYear}&ensp;·&ensp;{item.date.sortYear}{/if}</span>
							<span class="tile-cap">{prettyCaption(item.caption)}</span>
							{#if item.mentions.length > 0}
								<span class="tile-who truncate">{mentionNames(item.mentions)}</span>
							{/if}
						</button>
					</li>
				{:else}
					<li class="empty serif">
						{#if bundle.media.length === 0}
							No scans or photographs are attached to this archive yet.
							<button
								type="button"
								class="btn empty-cta"
								onclick={() => ui.openIntake('submit-document', {})}
							>
								<Icon name="upload" size={14} /> Contribute the first document
							</button>
						{:else}
							No evidence matches these filters.
						{/if}
					</li>
				{/each}
			</ul>
			{#if view.media.length > mediaLimit}
				<button type="button" class="btn more" onclick={() => (mediaLimit += MEDIA_PAGE)}>
					Show more · {fmtInt(view.media.length - mediaLimit)} remaining
				</button>
			{/if}
		{:else}
			<ol class="sources">
				{#each view.sources.slice(0, sourceLimit) as source, i (source.id)}
					<li class="source">
						<span class="num src-n">{String(i + 1).padStart(3, '0')}</span>
						<span class="tag src-tier" data-tier={source.tier}>{tSourceTier(source.tier)}</span>
						<span class="src-main">
							<span class="src-title">{sourceHeading(source.title, source.citation, source.url)}</span>
							{#if source.url}
								<a class="src-cite link num" href={source.url} target="_blank" rel="noopener noreferrer">
									{hostOf(source.url)}{pathOf(source.url)}
									<Icon name="external" size={11} />
								</a>
							{:else if source.citation && source.citation !== source.title}
								<span class="src-cite">{source.citation}</span>
							{/if}
							{#if source.quote}<span class="src-quote serif">“{source.quote}”</span>{/if}
						</span>
						<span class="src-people">
							{#each (source.personIds ?? []).slice(0, 2) as personId (personId)}
								{const person = $derived(personById(personId))}
								{#if person}
									<button type="button" class="src-person truncate" onclick={() => ui.openPerson(person.id, { expand: true })}>
										{cleanName(person.displayName)}
									</button>
								{/if}
							{/each}
							{#if (source.personIds?.length ?? 0) > 2}
								<span class="num src-extra">+{(source.personIds?.length ?? 0) - 2}</span>
							{/if}
						</span>
					</li>
				{:else}
					<li class="empty serif">No sources match these filters.</li>
				{/each}
			</ol>
			{#if view.sources.length > sourceLimit}
				<button type="button" class="btn more" onclick={() => (sourceLimit += SOURCE_PAGE * 2)}>
					Show more · {fmtInt(view.sources.length - sourceLimit)} remaining
				</button>
			{/if}
		{/if}
	</div>
</div>

<style>
	.evidence {
		height: 100%;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 28px;
		padding: 44px 0 20px;
	}
	.head h1 {
		margin-top: 10px;
		font-size: 52px;
	}
	.seg-count {
		font-size: 10.5px;
		opacity: 0.65;
	}
	.toolbar {
		position: sticky;
		top: 0;
		z-index: 3;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		padding: 10px 0;
		border-top: 1px solid var(--ink);
		border-bottom: 1px solid var(--line);
		background: var(--paper);
	}
	.scope {
		margin-left: auto;
	}
	.scope + .scope {
		margin-left: 0;
	}

	.gallery {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(178px, 1fr));
		gap: 28px 20px;
		padding: 24px 0 8px;
	}
	.tile {
		display: flex;
		flex-direction: column;
		gap: 5px;
		width: 100%;
		text-align: left;
	}
	.frame {
		position: relative;
		display: block;
		aspect-ratio: 4 / 5;
		margin-bottom: 4px;
		border-radius: var(--r-xs);
		background: var(--sunken);
		overflow: hidden;
	}
	.frame img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: var(--r-xs);
	}
	.pdf {
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 8px;
		width: 100%;
		height: 100%;
		border: 1px solid var(--line);
		border-radius: var(--r-xs);
		color: var(--ink-3);
		font-size: 10.5px;
		letter-spacing: 0.1em;
	}
	.zoom-hint {
		position: absolute;
		right: 8px;
		bottom: 8px;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		border-radius: var(--r-sm);
		background: var(--surface);
		box-shadow: var(--shadow-float);
		opacity: 0;
		transition: opacity 150ms ease-out;
	}
	.tile-cap {
		font-size: 13px;
		font-weight: 500;
		line-height: 1.35;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.tile-who {
		font-size: 12px;
		color: var(--ink-3);
	}

	.source {
		display: grid;
		grid-template-columns: 34px 104px minmax(0, 1fr) 220px;
		align-items: start;
		gap: 16px;
		padding: 13px 0;
		border-bottom: 1px solid var(--line);
	}
	.src-n {
		font-size: 10.5px;
		color: var(--ink-3);
		padding-top: 3px;
	}
	.src-tier {
		justify-self: start;
	}
	.src-tier[data-tier='direct'] {
		background: var(--ink);
		border-color: var(--ink);
		color: var(--paper);
	}
	.src-main {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}
	.src-title {
		font-size: 14px;
		font-weight: 500;
		overflow-wrap: anywhere;
	}
	.src-cite {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		align-self: flex-start;
		max-width: 100%;
		font-size: 11.5px;
		color: var(--ink-3);
		overflow-wrap: anywhere;
	}
	.src-quote {
		margin-top: 4px;
		font-size: 15.5px;
		font-style: italic;
		line-height: 1.4;
		color: var(--ink-2);
	}
	.src-people {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 2px;
		min-width: 0;
	}
	.src-person {
		max-width: 100%;
		min-height: 22px;
		font-size: 12.5px;
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 3px;
	}
	.src-extra {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.empty {
		grid-column: 1 / -1;
		padding: 48px 0;
		font-size: 20px;
		color: var(--ink-3);
	}
	.empty-cta {
		display: flex;
		margin-top: 18px;
		font-family: var(--font-sans);
	}
	.more {
		margin: 24px 0 72px;
	}
	.gallery:last-child,
	.sources:last-child {
		margin-bottom: 72px;
	}

	@media (hover: hover) and (pointer: fine) {
		.tile:hover .zoom-hint {
			opacity: 1;
		}
		.tile:hover .tile-cap {
			text-decoration: underline;
			text-decoration-color: var(--line-strong);
			text-underline-offset: 3px;
		}
		.src-person:hover {
			text-decoration-color: var(--ink);
		}
	}
	@media (pointer: coarse) {
		.src-person {
			min-height: 36px;
		}
	}

	@media (max-width: 899px) {
		.head {
			flex-direction: column;
			align-items: flex-start;
			gap: 14px;
			padding: 26px 0 16px;
		}
		.head h1 {
			font-size: 38px;
		}
		.head .seg {
			width: 100%;
		}
		.head .seg > button {
			flex: 1;
		}
		.toolbar {
			flex-wrap: nowrap;
			overflow-x: auto;
			margin: 0 -18px;
			padding: 10px 18px;
			scrollbar-width: none;
		}
		.scope {
			margin-left: 0;
		}
		.gallery {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 22px 12px;
			padding-top: 18px;
		}
		.source {
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 8px 12px;
		}
		.src-n {
			display: none;
		}
		.src-tier {
			grid-column: 2;
			grid-row: 1;
		}
		.src-main {
			grid-column: 1;
			grid-row: 1;
		}
		.src-people {
			grid-column: 1 / -1;
			flex-direction: row;
			flex-wrap: wrap;
			align-items: center;
			gap: 4px 12px;
		}
	}
</style>
