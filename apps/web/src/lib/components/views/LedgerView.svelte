<script lang="ts">
	import type { EpistemicGrade, ResearchStatus } from '@found/core/schema';
	import Icon from '../Icon.svelte';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import TierMark from '../TierMark.svelte';
	import type { LedgerSortField } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { t, tGrade, tStatus } from '$lib/i18n/i18n.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import {
		GRADE_LABEL,
		GRADE_ORDER,
		STATUS_LABEL,
		STATUS_ORDER,
		TIER_META,
		fmtInt,
		personDisplayName,
		shortPlace,
		type Tier
	} from '$lib/ui/format';
	import { confFor, personById, tierFor } from '$lib/ui/research';

	const TIERS: Tier[] = [1, 2, 3, 4];

	const COLUMNS: Array<{ field: LedgerSortField; label: string; class: string; numeric?: boolean }> = [
		{ field: 'displayName', label: 'Person', class: 'c-name' },
		{ field: 'generation', label: 'Gen', class: 'c-gen', numeric: true },
		{ field: 'birthYear', label: 'Born', class: 'c-born' },
		{ field: 'deathYear', label: 'Died', class: 'c-died' },
		{ field: 'epistemic', label: 'Confidence', class: 'c-conf' },
		{ field: 'sourceCount', label: 'Src', class: 'c-src', numeric: true },
		{ field: 'researchStatus', label: 'Status', class: 'c-status' }
	];

	const sig = $derived(archiveStore.significanceHierarchy);
	const rows = $derived(
		ui.ledgerTier
			? archiveStore.ledgerRows.filter((row) => tierFor(row.id) === ui.ledgerTier)
			: archiveStore.ledgerRows
	);
	const tierCounts = $derived<Record<Tier, number>>({
		1: sig?.byTier.tier1.length ?? 0,
		2: sig?.byTier.tier2.length ?? 0,
		3: sig?.byTier.tier3.length ?? 0,
		4: sig?.byTier.tier4.length ?? 0
	});

	const filtered = $derived(
		Boolean(
			archiveStore.searchQuery.trim() ||
				archiveStore.epistemicFilter ||
				archiveStore.statusFilter ||
				archiveStore.yearRange ||
				archiveStore.branchFilter ||
				ui.ledgerTier
		)
	);

	function clearAll() {
		archiveStore.clearFilters();
		ui.ledgerTier = null;
	}

	/** The engine fills unknown places with a dash; the ledger leaves them blank. */
	const placeText = (name: string) => (/^(—|-|unknown)?$/i.test(name.trim()) ? '' : shortPlace(name, 2));

	function ariaSort(field: LedgerSortField): 'ascending' | 'descending' | 'none' {
		if (archiveStore.ledgerSortBy !== field) return 'none';
		return archiveStore.ledgerSortDir === 'asc' ? 'ascending' : 'descending';
	}
</script>

<div class="ledger view-in">
	<div class="top">
		<header class="head">
			<div>
				<p class="kicker">Every person, one line each</p>
				<h1 class="display">Research ledger</h1>
			</div>
			<p class="count num">
				<span class="count-n">{fmtInt(rows.length)}</span>
				of {fmtInt(archiveStore.bundle?.people.length ?? 0)} people
			</p>
		</header>

		<div class="toolbar">
			<label class="search">
				<Icon name="search" size={14} />
				<input
					type="search"
					class="search-input"
					placeholder="Filter by name, place, occupation"
					aria-label="Filter the ledger"
					value={archiveStore.searchQuery}
					oninput={(e) => archiveStore.setSearchQuery(e.currentTarget.value)}
				/>
			</label>
			<select
				class="select"
				aria-label="Epistemic grade"
				value={archiveStore.epistemicFilter ?? ''}
				onchange={(e) => archiveStore.setEpistemicFilter((e.currentTarget.value || null) as EpistemicGrade | null)}
			>
				<option value="">Any grade</option>
				{#each GRADE_ORDER as grade (grade)}
					<option value={grade}>{tGrade(grade)}</option>
				{/each}
			</select>
			<select
				class="select"
				aria-label="Research status"
				value={archiveStore.statusFilter ?? ''}
				onchange={(e) => archiveStore.setStatusFilter((e.currentTarget.value || null) as ResearchStatus | null)}
			>
				<option value="">Any status</option>
				{#each STATUS_ORDER as status (status)}
					<option value={status}>{tStatus(status)}</option>
				{/each}
			</select>
			{#if archiveStore.availableBranches.length > 0}
				<select
					class="select"
					aria-label="Branch"
					value={archiveStore.branchFilter ?? ''}
					onchange={(e) => archiveStore.setBranchFilter(e.currentTarget.value || null)}
				>
					<option value="">Any branch</option>
					{#each archiveStore.availableBranches as branch (branch)}
						<option value={branch}>{branch}</option>
					{/each}
				</select>
			{/if}
			<div class="tiers" role="group" aria-label="Significance tier">
				{#each TIERS as tier (tier)}
					<button
						type="button"
						class="chip"
						aria-pressed={ui.ledgerTier === tier}
						title={TIER_META[tier].plural}
						onclick={() => (ui.ledgerTier = ui.ledgerTier === tier ? null : tier)}
					>
						<TierMark {tier} size={10} />
						{TIER_META[tier].numeral}
						<span class="num">{fmtInt(tierCounts[tier])}</span>
					</button>
				{/each}
			</div>
			{#if filtered}
				<button type="button" class="btn btn--sm btn--ghost clear" onclick={clearAll}>
					<Icon name="close" size={12} /> {t('common.clear')}
				</button>
			{/if}
		</div>
	</div>

	<div class="table-wrap scroll-y">
		<table>
			<thead>
				<tr>
					{#each COLUMNS as col (col.field)}
						<th class={col.class} aria-sort={ariaSort(col.field)}>
							<button type="button" class={['th-btn', col.numeric && 'numeric']} onclick={() => archiveStore.setLedgerSort(col.field)}>
								{col.label}
								<span class={['sort', archiveStore.ledgerSortBy === col.field && 'on']}>
									<Icon name={archiveStore.ledgerSortBy === col.field && archiveStore.ledgerSortDir === 'desc' ? 'arrow-down' : 'arrow-up'} size={11} />
								</span>
							</button>
						</th>
					{/each}
				</tr>
			</thead>
			<tbody>
				{#each rows as row (row.id)}
					{const person = $derived(personById(row.id))}
					{const tier = $derived(tierFor(row.id))}
					<tr
						class={[archiveStore.selectedPersonId === row.id && 'selected', (tier === 1 || tier === 2) && 'notable']}
						onclick={() => ui.openPerson(row.id, { expand: true })}
					>
						<td class="c-name">
							<button type="button" class="name-btn" onclick={(e) => { e.stopPropagation(); ui.openPerson(row.id, { expand: true }); }}>
								<span class="mark">{#if tier}<TierMark {tier} size={10} />{/if}</span>
								<span class="name-body">
									<span class={['name truncate', tier === 1 && 'serif']} title={personDisplayName(row)}>{personDisplayName(row)}</span>
									<span class="sub truncate">
										<span class="num sub-mobile">G{row.generation ?? '–'} · {row.isRedactedPlaceholder ? 'Protected' : row.isLiving ? 'Living' : `${row.birthYear ?? '?'}–${row.deathYear ?? '?'}`}</span>
										<span class="sub-desktop">{row.occupation ?? ''}</span>
									</span>
								</span>
							</button>
						</td>
						<td class="c-gen num">{row.generation ?? '—'}</td>
						<td class="c-born">
							<span class="num">{row.birthYear ?? '—'}</span>
							<span class="place truncate">{placeText(row.birthPlaceName)}</span>
						</td>
						<td class="c-died">
							{#if row.isRedactedPlaceholder}
								<span class="living">Protected</span>
							{:else if row.isLiving}
								<span class="living">Living</span>
							{:else}
								<span class="num">{row.deathYear ?? '—'}</span>
								<span class="place truncate">{placeText(row.deathPlaceName)}</span>
							{/if}
						</td>
						<td class="c-conf">
							{#if row.isRedactedPlaceholder}
								<span class="num">—</span>
							{:else if person}
								<ConfidenceMeter conf={confFor(person)} variant="score" size="sm" />
							{/if}
						</td>
						<td class="c-src num">{row.isRedactedPlaceholder ? '—' : row.sourceCount}</td>
						<td class="c-status"><span class="status" data-status={row.researchStatus}>{row.isRedactedPlaceholder ? t('common.protected') : tStatus(row.researchStatus)}</span></td>
					</tr>
				{:else}
					<tr><td colspan="7" class="empty serif">No one matches these filters.</td></tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.ledger {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 0;
	}
	.top {
		flex: none;
		padding: 0 32px;
	}
	.head {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 24px;
		padding: 30px 0 16px;
	}
	.head h1 {
		margin-top: 8px;
		font-size: 40px;
	}
	.count {
		font-size: 12px;
		color: var(--ink-3);
		white-space: nowrap;
	}
	.count-n {
		font-size: 22px;
		letter-spacing: -0.03em;
		color: var(--ink);
		margin-right: 4px;
	}

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		padding: 10px 0;
		border-top: 1px solid var(--ink);
	}
	.search {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 280px;
		height: 32px;
		padding: 0 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-sm);
		background: var(--surface);
		color: var(--ink-3);
	}
	.search:focus-within {
		border-color: var(--ink);
		box-shadow: 0 0 0 3px var(--hover);
	}
	.search-input {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: 0;
		padding: 0;
		background: transparent;
		font-size: 13px;
		outline: none;
		appearance: none;
	}
	.search-input::-webkit-search-cancel-button {
		display: none;
	}
	.toolbar .select {
		width: auto;
		height: 32px;
		font-size: 13px;
		background-color: transparent;
	}
	.tiers {
		display: flex;
		gap: 5px;
		margin-left: 6px;
		padding-left: 12px;
		border-left: 1px solid var(--line);
	}
	.clear {
		margin-left: auto;
	}

	.table-wrap {
		flex: 1;
		min-height: 0;
		overflow-x: auto;
		padding: 0 32px 40px;
		border-top: 1px solid var(--line);
	}
	table {
		width: 100%;
		border-collapse: collapse;
		table-layout: fixed;
	}
	thead th {
		position: sticky;
		top: 0;
		z-index: 2;
		padding: 0;
		background: var(--paper);
		box-shadow: inset 0 -1px 0 var(--ink);
		text-align: left;
		font-weight: 400;
	}
	.th-btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		width: 100%;
		height: 36px;
		padding: 0 10px 0 0;
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 500;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--ink-3);
		white-space: nowrap;
	}
	.th-btn.numeric {
		flex-direction: row-reverse;
		justify-content: flex-start;
	}
	th[aria-sort='ascending'] .th-btn,
	th[aria-sort='descending'] .th-btn {
		color: var(--ink);
	}
	.sort {
		opacity: 0;
		transition: opacity 120ms ease-out;
	}
	.sort.on {
		opacity: 1;
		color: var(--accent);
	}

	tbody tr {
		cursor: pointer;
		transition: background-color 100ms ease-out;
	}
	tbody tr.selected {
		background: var(--accent-soft);
	}
	td {
		height: 46px;
		padding: 5px 10px 5px 0;
		border-bottom: 1px solid var(--line);
		font-size: 13px;
		vertical-align: middle;
		overflow: hidden;
	}
	.c-name {
		width: 31%;
	}
	.c-gen {
		width: 56px;
		text-align: right;
	}
	.c-born,
	.c-died {
		width: 17%;
	}
	.c-conf {
		width: 216px;
	}
	.c-src {
		width: 56px;
		text-align: right;
	}
	.c-status {
		width: 124px;
		padding-left: 14px;
	}
	th.c-status .th-btn {
		padding-left: 14px;
	}
	td.num {
		font-size: 12px;
	}
	.name-btn {
		display: grid;
		grid-template-columns: 14px minmax(0, 1fr);
		align-items: center;
		gap: 9px;
		width: 100%;
		text-align: left;
	}
	.mark {
		display: grid;
		place-items: center;
	}
	.name-body {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.name {
		font-size: 13.5px;
		font-weight: 500;
		line-height: 1.25;
	}
	.name.serif {
		font-size: 16.5px;
		font-weight: 450;
		letter-spacing: -0.01em;
	}
	.sub {
		font-size: 11.5px;
		color: var(--ink-3);
		line-height: 1.3;
	}
	.sub-mobile {
		display: none;
	}
	.c-born,
	.c-died {
		white-space: nowrap;
	}
	.c-born .num,
	.c-died .num {
		display: inline-block;
		width: 40px;
		font-size: 12px;
	}
	.place {
		display: inline-block;
		max-width: calc(100% - 48px);
		font-size: 12px;
		color: var(--ink-3);
		vertical-align: bottom;
	}
	.living {
		font-size: 12px;
		color: var(--ink-3);
	}
	.name-body:has(.sub-desktop:empty) .sub {
		display: none;
	}
	.status {
		font-size: 12px;
		color: var(--ink-2);
	}
	.status[data-status='cold'],
	.status[data-status='low_confidence'] {
		color: var(--ink-3);
	}
	.status[data-status='open'] {
		color: var(--accent);
	}
	.empty {
		padding: 48px 0;
		font-size: 20px;
		color: var(--ink-3);
		cursor: default;
	}

	@media (hover: hover) and (pointer: fine) {
		tbody tr:hover {
			background: var(--hover);
		}
		tbody tr.selected:hover {
			background: var(--accent-soft);
		}
		th:hover .sort {
			opacity: 0.6;
		}
		th:hover .sort.on {
			opacity: 1;
		}
		.th-btn:hover {
			color: var(--ink);
		}
	}

	@media (max-width: 1280px) {
		.c-status,
		th.c-status {
			display: none;
		}
		.c-conf {
			width: 230px;
		}
	}
	@media (max-width: 1080px) {
		.place {
			display: none;
		}
		.c-born,
		.c-died {
			width: 70px;
		}
	}

	@media (max-width: 899px) {
		.top {
			padding: 0 16px;
		}
		.head {
			padding: 22px 0 12px;
		}
		.head h1 {
			font-size: 32px;
		}
		.count-n {
			font-size: 18px;
		}
		.search {
			width: 100%;
			height: 44px;
		}
		.search-input {
			font-size: 16px;
		}
		.toolbar .select {
			flex: 1;
			min-width: 0;
			height: 44px;
			font-size: 16px;
		}
		.tiers {
			width: 100%;
			margin-left: 0;
			padding-left: 0;
			border-left: 0;
		}
		.tiers .chip {
			flex: 1;
			justify-content: center;
		}
		.table-wrap {
			padding: 0 16px 24px;
		}
		.c-gen,
		.c-born,
		.c-died,
		.c-src,
		.c-status {
			display: none;
		}
		.c-name {
			width: auto;
		}
		.c-conf {
			width: 96px;
			padding-right: 0;
		}
		.c-conf :global(.grade),
		.c-conf :global(.counts),
		.c-conf :global(.flag) {
			display: none;
		}
		th.c-conf .th-btn {
			justify-content: flex-end;
			padding-right: 0;
		}
		td.c-conf {
			text-align: right;
		}
		td {
			height: 52px;
		}
		.sub-mobile {
			display: inline;
		}
		.name-body:has(.sub-desktop:empty) .sub {
			display: block;
		}
		.sub-desktop {
			display: none;
		}
	}
</style>
