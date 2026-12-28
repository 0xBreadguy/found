<script lang="ts">
	import { tick, untrack } from 'svelte';
	import Icon from '../Icon.svelte';
	import LineageSelect from '../LineageSelect.svelte';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import TierMark from '../TierMark.svelte';
	import type { EnrichedMystery } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { cleanName, fmtInt, genLabel, lifespan, shortPlace } from '$lib/ui/format';
	import { confFor, tierFor } from '$lib/ui/research';

	const PAGE = 24;
	type Priority = 'all' | 'high' | 'medium' | 'low';
	const PRIORITIES: Priority[] = ['all', 'high', 'medium', 'low'];

	const view = $derived(archiveStore.mysteriesView!);
	let priority = $state<Priority>('all');
	let region = $state('');
	let limit = $state(PAGE);
	let expanded = $state<string | null>(null);

	const counts = $derived<Record<Priority, number>>({
		all: view.all.length,
		high: view.all.filter((m) => m.priority === 'high').length,
		medium: view.all.filter((m) => m.priority === 'medium').length,
		low: view.all.filter((m) => m.priority === 'low').length
	});

	const regions = $derived(
		view.byRegion.filter((r) => !/^(unspecified|unknown)/i.test(r.region)).slice(0, 40)
	);

	const query = $derived(archiveStore.searchQuery.trim().toLowerCase());
	const RANK = { high: 0, medium: 1, low: 2 } as const;

	const list = $derived.by(() => {
		let items: EnrichedMystery[] = region
			? (view.byRegion.find((r) => r.region === region)?.items ?? [])
			: view.all;
		if (priority !== 'all') items = items.filter((m) => m.priority === priority);
		if (query) {
			items = items.filter((m) =>
				`${m.personName} ${m.prompt} ${m.whatWouldUnlock} ${m.regionHint ?? ''}`.toLowerCase().includes(query)
			);
		}
		return [...items].sort(
			(a, b) => RANK[a.priority] - RANK[b.priority] || (a.generation ?? 99) - (b.generation ?? 99)
		);
	});

	$effect(() => {
		void priority;
		void region;
		void query;
		limit = PAGE;
	});

	// Arriving from search or the index: bring the chosen mystery into view.
	$effect(() => {
		const id = archiveStore.selectedMysteryId;
		if (!id) return;
		const index = list.findIndex((m) => m.id === id);
		if (index === -1) return;
		untrack(() => {
			if (index >= limit) limit = index + 6;
			expanded = id;
		});
		void tick().then(() =>
			document.getElementById(`mystery-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
		);
	});
</script>

<div class="mysteries scroll-y view-in">
	<div class="page">
		<header class="head">
			<div>
				<p class="kicker">Open questions</p>
				<h1 class="display">Help us solve this</h1>
			</div>
			<p class="head-note serif">
				{#if view.all.length === 0}
					No open questions are recorded for this archive yet. When the paper trail runs out, the
					missing record is named here so the family can look for it.
				{:else}
					{fmtInt(view.all.length)} places where the paper trail runs out. Each names the record
					that would close it — a certificate in a drawer, a line in a family Bible, a photograph
					with writing on the back.
				{/if}
			</p>
		</header>

		<div class="toolbar">
			<div class="seg" role="group" aria-label="Priority">
				{#each PRIORITIES as p (p)}
					{#if p === 'all' || counts[p] > 0}
						<button type="button" aria-pressed={priority === p} onclick={() => (priority = p)}>
							{p === 'all' ? 'All' : p[0]!.toUpperCase() + p.slice(1)}
							<span class="num seg-count">{fmtInt(counts[p])}</span>
						</button>
					{/if}
				{/each}
			</div>
			{#if archiveStore.availableSides.length > 0 || archiveStore.availableBranches.length > 0}
				<div class="lineage">
					<LineageSelect allLabel="Every branch" ariaLabel="Filter mysteries by side or branch" />
				</div>
			{/if}
			{#if regions.length > 0}
				<label class="region">
					<span class="sr-only">Region</span>
					<select class="select" bind:value={region}>
						<option value="">Every region</option>
						{#each regions as r (r.region)}
							<option value={r.region}>{shortPlace(r.region, 3)} · {r.items.length}</option>
						{/each}
					</select>
				</label>
			{/if}
			{#if query}
				<button type="button" class="chip" aria-pressed="true" onclick={() => archiveStore.setSearchQuery('')}>
					“{archiveStore.searchQuery}” <Icon name="close" size={11} />
				</button>
			{/if}
			<span class="num result-count">{fmtInt(list.length)} shown</span>
		</div>

		<ul class="grid">
			{#each list.slice(0, limit) as m (m.id)}
				{const tier = $derived(tierFor(m.personId))}
				<li
					id="mystery-{m.id}"
					class={['card', archiveStore.selectedMysteryId === m.id && 'selected']}
				>
					<p class="kicker card-kicker">
						<span class={[m.priority === 'high' && 'accent']}>{m.priority} priority</span>
						<span>·</span>
						<span>{genLabel(m.generation)}</span>
						{#if m.regionHint}<span>·</span><span class="truncate">{shortPlace(m.regionHint, 2)}</span>{/if}
						{#if m.eraHint}<span>·</span><span class="truncate">{m.eraHint}</span>{/if}
					</p>
					<button type="button" class="card-name serif" onclick={() => ui.openPerson(m.personId, { expand: true })}>
						{#if tier === 1 || tier === 2}<TierMark {tier} size={10} />{/if}
						{cleanName(m.personName)}
					</button>
					<p class="card-prompt">{m.prompt}</p>
					<div class={['unlock', expanded === m.id && 'open']}>
						<p class="unlock-label serif">What would unlock it</p>
						<p class="unlock-text">{m.whatWouldUnlock}</p>
					</div>
					{#if m.whatWouldUnlock.length > 190}
						<button type="button" class="expand" onclick={() => (expanded = expanded === m.id ? null : m.id)}>
							{expanded === m.id ? 'Show less' : 'Read the full lead'}
						</button>
					{/if}
					<div class="card-foot">
						<span class="standing">
							<span class="standing-label">Where it stands</span>
							{#if m.person}
								<ConfidenceMeter conf={confFor(m.person)} variant="full" size="sm" />
							{/if}
						</span>
						<span class="card-actions">
							<button type="button" class="btn btn--sm btn--ghost" onclick={() => ui.showInTree(m.personId)}>
								<Icon name="tree" size={13} /> Tree
							</button>
							<button
								type="button"
								class="btn btn--sm btn--primary"
								onclick={() => ui.openIntake('submit-document', { personId: m.personId, mysteryId: m.id })}
							>
								<Icon name="upload" size={13} /> I have a record
							</button>
						</span>
					</div>
					{#if m.person}
						<p class="num card-life">{lifespan(m.person)}</p>
					{/if}
				</li>
			{:else}
				<li class="empty serif">
					{view.all.length === 0 ? 'Nothing is waiting to be solved.' : 'No open mysteries match these filters.'}
				</li>
			{/each}
		</ul>

		{#if list.length > limit}
			<button type="button" class="btn more" onclick={() => (limit += PAGE)}>
				Show more · {fmtInt(list.length - limit)} remaining
			</button>
		{/if}
	</div>
</div>

<style>
	.mysteries {
		height: 100%;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 48px;
		padding: 44px 0 26px;
	}
	.head h1 {
		margin-top: 10px;
		font-size: 52px;
	}
	.head-note {
		max-width: 28em;
		font-size: 18.5px;
		line-height: 1.42;
		color: var(--ink-2);
		text-wrap: pretty;
	}

	.toolbar {
		position: sticky;
		top: 0;
		z-index: 3;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		padding: 10px 0;
		border-top: 1px solid var(--ink);
		border-bottom: 1px solid var(--line);
		background: var(--paper);
	}
	.seg-count {
		font-size: 10.5px;
		opacity: 0.65;
	}
	.region .select,
	.lineage :global(.select) {
		height: 32px;
		width: 230px;
		font-size: 13px;
		background-color: transparent;
	}
	.result-count {
		margin-left: auto;
		font-size: 11px;
		color: var(--ink-3);
	}

	.grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.card {
		position: relative;
		display: flex;
		flex-direction: column;
		min-width: 0;
		padding: 24px 32px 20px 0;
		border-bottom: 1px solid var(--line);
	}
	.card:nth-child(even) {
		padding: 24px 0 20px 32px;
		border-left: 1px solid var(--line);
	}
	.card.selected::before {
		content: '';
		position: absolute;
		top: 24px;
		bottom: 20px;
		left: -12px;
		width: 2px;
		background: var(--accent);
	}
	.card:nth-child(even).selected::before {
		left: 14px;
	}
	.card-kicker {
		display: flex;
		gap: 7px;
		min-width: 0;
		white-space: nowrap;
	}
	.card-name {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		align-self: flex-start;
		margin-top: 10px;
		font-size: 26px;
		line-height: 1.1;
		letter-spacing: -0.016em;
		text-align: left;
		text-decoration: underline;
		text-decoration-color: transparent;
		text-decoration-thickness: 1px;
		text-underline-offset: 4px;
		transition: text-decoration-color 150ms ease-out;
	}
	.card-prompt {
		margin-top: 6px;
		font-size: 13px;
		color: var(--ink-3);
	}
	.unlock {
		margin-top: 14px;
		padding-left: 14px;
		border-left: 1px solid var(--line-strong);
	}
	.unlock-label {
		font-size: 15px;
		font-style: italic;
	}
	.unlock-text {
		margin-top: 3px;
		font-size: 13.5px;
		line-height: 1.55;
		color: var(--ink-2);
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
		overflow-wrap: anywhere;
	}
	.unlock.open .unlock-text {
		display: block;
	}
	.expand {
		align-self: flex-start;
		min-height: 28px;
		margin: 4px 0 0 15px;
		font-size: 12px;
		font-weight: 500;
		color: var(--ink-2);
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 3px;
	}
	.card-foot {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 12px;
		margin-top: auto;
		padding-top: 18px;
	}
	.standing {
		display: flex;
		flex-direction: column;
		gap: 5px;
		min-width: 0;
	}
	.standing-label {
		font-size: 11px;
		color: var(--ink-3);
	}
	.card-actions {
		display: flex;
		gap: 6px;
		flex: none;
	}
	.card-life {
		position: absolute;
		top: 24px;
		right: 32px;
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.card:nth-child(even) .card-life {
		right: 0;
	}
	.card-kicker {
		padding-right: 110px;
	}
	.empty {
		grid-column: 1 / -1;
		padding: 48px 0;
		font-size: 20px;
		color: var(--ink-3);
	}
	.more {
		margin: 24px 0 72px;
	}
	.grid:last-child {
		margin-bottom: 72px;
	}

	@media (hover: hover) and (pointer: fine) {
		.card-name:hover {
			text-decoration-color: var(--line-strong);
		}
		.expand:hover {
			color: var(--ink);
		}
	}
	@media (pointer: coarse) {
		.expand {
			min-height: 44px;
		}
	}

	@media (max-width: 899px) {
		.head {
			flex-direction: column;
			align-items: flex-start;
			gap: 12px;
			padding: 26px 0 20px;
		}
		.head h1 {
			font-size: 38px;
		}
		.head-note {
			font-size: 17px;
		}
		.toolbar .seg {
			width: 100%;
		}
		.toolbar .seg > button {
			flex: 1;
			padding: 0 6px;
		}
		.region {
			flex: 1;
		}
		.region .select {
			width: 100%;
			height: 44px;
		}
		.grid {
			grid-template-columns: minmax(0, 1fr);
		}
		.card,
		.card:nth-child(even) {
			padding: 22px 0 18px;
			border-left: 0;
		}
		.card.selected::before,
		.card:nth-child(even).selected::before {
			left: -10px;
		}
		.card-name {
			font-size: 23px;
		}
		.card-life {
			display: none;
		}
		.card-kicker {
			padding-right: 0;
			flex-wrap: wrap;
		}
		.card-foot {
			flex-direction: column;
			align-items: stretch;
		}
		.card-actions .btn {
			flex: 1;
		}
	}
</style>
