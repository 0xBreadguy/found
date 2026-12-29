<script lang="ts">
	import type { EventKind } from '@found/core/schema';
	import Icon from '../Icon.svelte';
	import LineageSelect from '../LineageSelect.svelte';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import TierMark from '../TierMark.svelte';
	import { computeTimelineBuckets, type TimelineItem } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { t, tEvent, tGradeShort } from '$lib/i18n/i18n.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import {
		EVENT_KINDS,
		EVENT_LABEL,
		GRADE_SHORT,
		cleanName,
		fmtInt,
		shortPlace
	} from '$lib/ui/format';
	import { confFor, personById, tierFor } from '$lib/ui/research';

	const PAGE = 140;

	const bundle = $derived(archiveStore.bundle!);
	let kinds = $state<EventKind[]>([]);
	let picked = $state<number | 'undated' | null>(null);
	let limit = $state(PAGE);
	let scroller: HTMLElement | null = $state(null);

	const filter = $derived({
		yearRange: archiveStore.yearRange,
		branch: archiveStore.branchFilter,
		side: archiveStore.sideFilter,
		lineageSides: archiveStore.lineageSides,
		epistemic: archiveStore.epistemicFilter,
		search: archiveStore.searchQuery
	});

	// Same selector the store uses, plus the local event-kind facet.
	const all = $derived(computeTimelineBuckets(bundle, filter));
	const data = $derived(kinds.length > 0 ? computeTimelineBuckets(bundle, { ...filter, kinds }) : all);

	const kindCounts = $derived.by(() => {
		const counts = new Map<EventKind, number>();
		const bump = (item: TimelineItem) => counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
		for (const century of all.centuries) for (const decade of century.decades) decade.items.forEach(bump);
		all.undated.forEach(bump);
		return EVENT_KINDS.map((kind) => ({ kind, count: counts.get(kind) ?? 0 })).filter((k) => k.count > 0);
	});

	// Open on the busiest century: it is where the archive has most to say.
	const active = $derived.by<number | 'undated'>(() => {
		if (picked === 'undated' && data.undated.length > 0) return 'undated';
		if (typeof picked === 'number' && data.centuries.some((c) => c.century === picked)) return picked;
		const busiest = [...data.centuries].sort((a, b) => b.count - a.count)[0];
		return busiest ? busiest.century : 'undated';
	});
	const century = $derived(
		active === 'undated' ? null : (data.centuries.find((c) => c.century === active) ?? null)
	);

	const decadeGroups = $derived.by(() => {
		if (active === 'undated') {
			return [{ label: 'No reliable date', items: data.undated.slice(0, limit), total: data.undated.length }];
		}
		const groups: Array<{ label: string; items: TimelineItem[]; total: number }> = [];
		let budget = limit;
		for (const decade of century?.decades ?? []) {
			if (budget <= 0) break;
			groups.push({ label: decade.label, items: decade.items.slice(0, budget), total: decade.items.length });
			budget -= decade.items.length;
		}
		return groups;
	});
	const activeTotal = $derived(active === 'undated' ? data.undated.length : (century?.count ?? 0));

	// Whole-span density strip, one bar per decade.
	const strip = $derived.by(() => {
		const bars: Array<{ decade: number; count: number; century: number }> = [];
		for (const c of data.centuries) {
			for (const d of c.decades) bars.push({ decade: d.decade, count: d.items.length, century: c.century });
		}
		const max = Math.max(1, ...bars.map((b) => b.count));
		return { bars, max };
	});

	function choose(next: number | 'undated') {
		picked = next;
		limit = PAGE;
		scroller?.scrollTo({ top: 0 });
	}

	function toggleKind(kind: EventKind) {
		kinds = kinds.includes(kind) ? kinds.filter((k) => k !== kind) : [...kinds, kind];
		limit = PAGE;
	}

	function describe(item: TimelineItem): string {
		const names = item.people.map((p) => cleanName(p.displayName));
		if (names.length === 0) return item.description ?? EVENT_LABEL[item.kind];
		if (names.length <= 2) return names.join(' & ');
		return `${names[0]} & ${names.length - 1} others`;
	}

	const hasFilters = $derived(
		Boolean(
			archiveStore.yearRange ||
				archiveStore.branchFilter ||
				archiveStore.sideFilter ||
				archiveStore.epistemicFilter ||
				archiveStore.searchQuery.trim() ||
				kinds.length
		)
	);
</script>

<div class="timeline scroll-y view-in" bind:this={scroller}>
	<div class="page">
		<header class="head">
			<div>
				<p class="kicker">Chronology</p>
				<h1 class="display">Timeline</h1>
			</div>
			<p class="head-note">
				<span class="num">{fmtInt(data.totalCount)}</span> recorded events{#if archiveStore.yearExtent}{' '}between
					<span class="num">{archiveStore.yearExtent[0]}</span> and
					<span class="num">{archiveStore.yearExtent[1]}</span>{/if}. Each row carries the strength of the
				person it concerns.
			</p>
		</header>

		<!-- Density strip -->
		{#if strip.bars.length > 0}
			<div class="strip" role="img" aria-label="Events per decade across the whole archive">
				{#each strip.bars as bar (`${bar.century}:${bar.decade}`)}
					<button
						type="button"
						class={['strip-bar', bar.century === active && 'on']}
						title="{bar.decade}s · {bar.count} events"
						aria-label="{bar.decade}s, {bar.count} events"
						onclick={() => choose(bar.century)}
					>
						<i style:height="{Math.max(3, (bar.count / strip.max) * 100)}%"></i>
					</button>
				{/each}
			</div>
		{/if}

		<div class="facets">
			<LineageSelect class="lineage-select" allLabel="All branches" ariaLabel="Filter timeline by side or branch" />
			{#each kindCounts as k (k.kind)}
				<button type="button" class="chip" aria-pressed={kinds.includes(k.kind)} onclick={() => toggleKind(k.kind)}>
					{tEvent(k.kind)} <span class="num">{fmtInt(k.count)}</span>
				</button>
			{/each}
			{#if hasFilters}
				<button
					type="button"
					class="btn btn--sm btn--ghost"
					onclick={() => {
						kinds = [];
						archiveStore.clearFilters();
					}}
				>
					<Icon name="close" size={12} /> {t('common.clearFilters')}
				</button>
			{/if}
		</div>

		<div class="layout">
			<nav class="rail" aria-label="Centuries">
				{#each data.centuries as c (c.century)}
					<button
						type="button"
						class={['rail-item', active === c.century && 'on']}
						aria-current={active === c.century ? 'true' : undefined}
						onclick={() => choose(c.century)}
					>
						<span class="rail-label serif">{c.label.replace(' Century', '')}</span>
						<span class="num rail-years">{(c.century - 1) * 100}s</span>
						<span class="num rail-count">{fmtInt(c.count)}</span>
					</button>
				{/each}
				{#if data.undated.length > 0}
					<button
						type="button"
						class={['rail-item', active === 'undated' && 'on']}
						aria-current={active === 'undated' ? 'true' : undefined}
						onclick={() => choose('undated')}
					>
						<span class="rail-label serif">Undated</span>
						<span class="num rail-years">no year</span>
						<span class="num rail-count">{fmtInt(data.undated.length)}</span>
					</button>
				{/if}
			</nav>

			<div class="events">
				{#if activeTotal === 0}
					<p class="empty serif">No events match these filters.</p>
				{/if}
				{#each decadeGroups as group (group.label)}
					<section class="decade">
						<h2 class="decade-head">
							<span class="num">{group.label}</span>
							<span class="num decade-count">{group.total}</span>
						</h2>
						<ul>
							{#each group.items as item (item.id)}
								{const lead = $derived(personById(item.people[0]?.id))}
								{const tier = $derived(lead ? tierFor(lead.id) : null)}
								<li>
									<button
										type="button"
										class={['row', archiveStore.selectedPersonId === lead?.id && 'active']}
										disabled={!lead}
										onclick={() => lead && ui.openPerson(lead.id, { expand: true })}
									>
										<span class="num r-year" title={item.dateRaw}>{item.year ?? '—'}</span>
										<span class="r-kind" data-kind={item.kind}>{tEvent(item.kind)}</span>
										<span class="r-who">
											{#if tier}<TierMark {tier} size={9} />{/if}
											<span class={['truncate', tier === 1 && 'serif marquee']}>{describe(item)}</span>
										</span>
										<span class="r-where truncate">
											{item.placeLabel ?? shortPlace(item.place?.canonicalName, 3)}
										</span>
										<span class="r-conf">
											{#if lead}<ConfidenceMeter conf={confFor(lead)} variant="bars" size="sm" />{/if}
											<span class="r-grade">{tGradeShort(item.epistemic)}</span>
										</span>
									</button>
								</li>
							{/each}
						</ul>
					</section>
				{/each}
				{#if activeTotal > limit}
					<button type="button" class="btn more" onclick={() => (limit += PAGE * 2)}>
						Show more · {fmtInt(activeTotal - limit)} remaining
					</button>
				{/if}
			</div>
		</div>
	</div>
</div>

<style>
	.timeline {
		height: 100%;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 40px;
		padding: 44px 0 22px;
	}
	.head h1 {
		margin-top: 10px;
		font-size: 52px;
	}
	.head-note {
		max-width: 30em;
		font-size: 14px;
		line-height: 1.5;
		color: var(--ink-2);
		text-wrap: pretty;
	}
	.head-note .num {
		font-size: 12.5px;
		color: var(--ink);
	}

	.strip {
		display: flex;
		align-items: flex-end;
		gap: 1px;
		height: 64px;
		border-bottom: 1px solid var(--ink);
	}
	.strip-bar {
		flex: 1;
		min-width: 0;
		height: 100%;
		display: flex;
		align-items: flex-end;
	}
	.strip-bar i {
		display: block;
		width: 100%;
		background: var(--conf-2);
		transition: background-color 120ms ease-out;
	}
	.strip-bar.on i {
		background: var(--ink);
	}

	.facets {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		padding: 16px 0 20px;
	}

	.layout {
		display: grid;
		grid-template-columns: 196px minmax(0, 1fr);
		gap: 48px;
		padding-bottom: 72px;
	}
	.rail {
		position: sticky;
		top: 20px;
		align-self: start;
		display: flex;
		flex-direction: column;
	}
	.rail-item {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 0 10px;
		padding: 10px 0 10px 13px;
		border-left: 1px solid var(--line-strong);
		text-align: left;
		color: var(--ink-3);
		transition:
			color 150ms ease-out,
			border-color 150ms ease-out;
	}
	.rail-item.on {
		border-left: 2px solid var(--ink);
		padding-left: 12px;
		color: var(--ink);
	}
	.rail-label {
		font-size: 21px;
		line-height: 1.1;
		letter-spacing: -0.012em;
	}
	.rail-count {
		font-size: 11.5px;
	}
	.rail-years {
		grid-column: 1 / -1;
		grid-row: 2;
		font-size: 10px;
		letter-spacing: 0.04em;
	}

	.decade + .decade {
		margin-top: 26px;
	}
	.decade-head {
		position: sticky;
		top: 0;
		z-index: 2;
		display: flex;
		align-items: baseline;
		gap: 10px;
		padding: 8px 0 7px;
		border-bottom: 1px solid var(--ink);
		background: var(--paper);
		font-size: 13px;
		font-weight: 500;
		letter-spacing: 0.02em;
	}
	.decade-count {
		font-size: 10.5px;
		font-weight: 400;
		color: var(--ink-3);
	}
	.row {
		display: grid;
		grid-template-columns: 46px 82px minmax(0, 1.25fr) minmax(0, 1fr) 132px;
		align-items: center;
		gap: 14px;
		width: 100%;
		min-height: 40px;
		padding: 6px 8px;
		margin: 0 -8px;
		width: calc(100% + 16px);
		border-bottom: 1px solid var(--line);
		text-align: left;
		transition: background-color 120ms ease-out;
	}
	.row.active {
		background: var(--accent-soft);
	}
	.r-year {
		font-size: 12.5px;
		font-weight: 500;
	}
	.r-kind {
		font-family: var(--font-mono);
		font-size: 10px;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--ink-3);
	}
	.r-kind[data-kind='birth'],
	.r-kind[data-kind='death'],
	.r-kind[data-kind='marriage'] {
		color: var(--ink);
	}
	.r-kind[data-kind='migration'] {
		color: var(--accent);
	}
	.r-who {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		font-size: 13.5px;
		font-weight: 500;
	}
	.r-who .marquee {
		font-size: 16px;
		font-weight: 450;
	}
	.r-where {
		font-size: 12.5px;
		color: var(--ink-3);
	}
	.r-conf {
		display: flex;
		align-items: center;
		gap: 8px;
		justify-content: flex-end;
		min-width: 0;
	}
	.r-grade {
		width: 68px;
		font-size: 11px;
		color: var(--ink-3);
	}
	.empty {
		padding: 40px 0;
		font-size: 20px;
		color: var(--ink-3);
	}
	.more {
		margin-top: 22px;
	}

	@media (hover: hover) and (pointer: fine) {
		.row:not(:disabled):hover {
			background: var(--hover);
		}
		.row.active:hover {
			background: var(--accent-soft);
		}
		.rail-item:hover {
			color: var(--ink);
		}
		.strip-bar:hover i {
			background: var(--accent);
		}
	}

	@media (max-width: 1180px) {
		.row {
			grid-template-columns: 46px 76px minmax(0, 1fr) 124px;
		}
		.r-where {
			display: none;
		}
		.layout {
			gap: 32px;
			grid-template-columns: 168px minmax(0, 1fr);
		}
	}

	@media (max-width: 899px) {
		.head {
			flex-direction: column;
			align-items: flex-start;
			gap: 12px;
			padding: 26px 0 18px;
		}
		.head h1 {
			font-size: 38px;
		}
		.strip {
			height: 48px;
		}
		.facets {
			flex-wrap: nowrap;
			overflow-x: auto;
			margin: 0 -18px;
			padding: 14px 18px;
			scrollbar-width: none;
		}
		.layout {
			grid-template-columns: minmax(0, 1fr);
			gap: 16px;
			padding-bottom: 40px;
		}
		.rail {
			position: static;
			flex-direction: row;
			overflow-x: auto;
			margin: 0 -18px;
			padding: 0 18px;
			gap: 6px;
			scrollbar-width: none;
		}
		.rail-item {
			flex: none;
			display: flex;
			align-items: baseline;
			gap: 7px;
			min-height: 44px;
			padding: 8px 12px;
			border: 1px solid var(--line-strong);
			border-radius: var(--r-sm);
		}
		.rail-item.on {
			padding: 8px 12px;
			border: 1px solid var(--ink);
			background: var(--ink);
			color: var(--paper);
		}
		.rail-label {
			font-size: 17px;
		}
		.rail-years {
			display: none;
		}
		.row {
			grid-template-columns: 42px minmax(0, 1fr) auto;
			grid-template-areas: 'year who conf' 'kind where conf';
			gap: 1px 10px;
			padding: 9px 8px;
		}
		.r-year {
			grid-area: year;
		}
		.r-kind {
			grid-area: kind;
			font-size: 8.5px;
		}
		.r-who {
			grid-area: who;
		}
		.r-where {
			display: block;
			grid-area: where;
			font-size: 12px;
		}
		.r-conf {
			grid-area: conf;
		}
		.r-grade {
			display: none;
		}
	}
</style>
