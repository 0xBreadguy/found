<script lang="ts">
	import Icon from '../Icon.svelte';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import Lifelines from '../Lifelines.svelte';
	import Portrait from '../Portrait.svelte';
	import TierMark from '../TierMark.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import {
		GRADE_LABEL,
		GRADE_NOTE,
		TIER_META,
		cleanName,
		fmtInt,
		genLabel,
		lifespan,
		rankJourneys,
		shortPlace,
		type Tier
	} from '$lib/ui/format';
	import { confFor } from '$lib/ui/research';
	import { getPrimaryPortrait } from '$lib/ui/portraits.svelte';
	import type { EpistemicGrade } from '@found/core/schema';

	const TIERS: Tier[] = [1, 2, 3, 4];

	const bundle = $derived(archiveStore.bundle!);
	const ov = $derived(archiveStore.overview!);
	const sig = $derived(archiveStore.significanceHierarchy);

	const countries = $derived(ov.topCountries.filter((c) => c.country.toLowerCase() !== 'unknown'));
	const tier1 = $derived(sig?.byTier.tier1 ?? []);
	const tier2 = $derived(sig?.byTier.tier2 ?? []);
	const tierCounts = $derived<Record<Tier, number>>({
		1: sig?.byTier.tier1.length ?? 0,
		2: sig?.byTier.tier2.length ?? 0,
		3: sig?.byTier.tier3.length ?? 0,
		4: sig?.byTier.tier4.length ?? 0
	});

	const journeys = $derived(rankJourneys(archiveStore.corridors).slice(0, 6));
	const maxKm = $derived(Math.max(1, ...journeys.map((c) => c.distanceKm)));
	const mysteries = $derived(archiveStore.mysteriesView?.highPriority.slice(0, 4) ?? []);

	const gradeTotal = $derived(Math.max(1, ov.byEpistemic.reduce((sum, g) => sum + g.count, 0)));

	/** Per generation: how many people stand on strong evidence (4–5 bars). */
	const generations = $derived.by(() => {
		const rows = new Map<number, { generation: number; total: number; strong: number; marquee: number }>();
		for (const person of bundle.people) {
			if (person.generation === undefined) continue;
			let row = rows.get(person.generation);
			if (!row) {
				row = { generation: person.generation, total: 0, strong: 0, marquee: 0 };
				rows.set(person.generation, row);
			}
			row.total += 1;
			if (!person.isRedactedPlaceholder && confFor(person).bars >= 4) row.strong += 1;
			if (sig?.byPersonId.get(person.id)?.tier === 1) row.marquee += 1;
		}
		return [...rows.values()].sort((a, b) => a.generation - b.generation);
	});
	const genMax = $derived(Math.max(1, ...generations.map((g) => g.total)));

	const generatedLabel = $derived.by(() => {
		const date = new Date(bundle.generatedAt);
		if (Number.isNaN(date.getTime())) return '';
		return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
	});

	const telemetry = $derived([
		{ label: 'People', value: fmtInt(ov.totalPeople), note: `${fmtInt(ov.livingRedactedCount)} living, protected` },
		{ label: 'Generations', value: String(ov.maxGeneration), note: 'deepest line' },
		{
			label: 'Span',
			value: ov.earliestYear !== undefined ? `${ov.earliestYear}–${ov.latestYear}` : '—',
			note:
				ov.earliestYear !== undefined && ov.latestYear !== undefined
					? `${fmtInt(ov.latestYear - ov.earliestYear)} years`
					: 'undated'
		},
		{ label: 'Countries', value: String(countries.length), note: countries.slice(0, 3).map((c) => c.country).join(' · ') },
		{ label: 'Sources', value: fmtInt(ov.sourceCount), note: `${fmtInt(ov.eventCount)} dated events` },
		{ label: 'Evidence', value: fmtInt(ov.mediaCount), note: 'scans & photographs' },
		{ label: 'Open mysteries', value: fmtInt(ov.mysteryCount), note: `${fmtInt(ov.highPriorityMysteryCount)} high priority` }
	]);

	function filterByGrade(grade: EpistemicGrade) {
		archiveStore.clearFilters();
		ui.ledgerTier = null;
		archiveStore.setEpistemicFilter(grade);
		ui.go('ledger');
	}

	function ledgerForTier(tier: Tier) {
		archiveStore.clearFilters();
		ui.ledgerTier = tier;
		ui.go('ledger');
	}

	function helpSolve(personId: string, mysteryId: string) {
		ui.openIntake('submit-document', { personId, mysteryId });
	}
</script>

<div class="overview scroll-y view-in">
	<div class="page">
		<!-- Masthead -->
		<section class="hero">
			<div class="hero-copy">
				<p class="kicker stage-in" style:--stage="0">
					Research index{#if generatedLabel}&ensp;·&ensp;Compiled {generatedLabel}{/if}&ensp;·&ensp;{bundle.projectionMode ===
					'public-strict'
						? 'Public projection'
						: 'Family projection'}
				</p>
				<h1 class="display stage-in" style:--stage="1">{ov.title}</h1>
				<p class="lede serif stage-in" style:--stage="2">
					{fmtInt(ov.totalPeople)} people across {ov.maxGeneration} generations and {countries.length}
					countries{#if ov.earliestYear !== undefined}, traced from {ov.earliestYear} to {ov.latestYear}{/if}.
					<span class="lede-2">
						{Math.round(ov.verifiedRatio * 100)}% of the tree rests on verified or documented records;
						{fmtInt(ov.mysteryCount)} questions remain open.
					</span>
				</p>
				<div class="hero-actions stage-in" style:--stage="3">
					<button type="button" class="btn btn--primary btn--lg" onclick={() => ui.go('tree')}>
						Explore the tree
						<Icon name="arrow-right" size={15} />
					</button>
					<button type="button" class="btn btn--lg" onclick={() => ui.go('map')}>
						<Icon name="globe" size={15} />
						Open the atlas
					</button>
				</div>
			</div>

			<!-- Priority 1: confidence, stated before anything else -->
			<aside class="strength stage-in" style:--stage="2" aria-label="Evidence strength across the archive">
				<div class="strength-head">
					<p class="kicker">Evidence strength</p>
					<p class="kicker">{fmtInt(gradeTotal)} people</p>
				</div>
				<div class="strength-bar" role="img" aria-label="Share of people by epistemic grade">
					{#each ov.byEpistemic as row (row.grade)}
						{#if row.count > 0}
							<span data-grade={row.grade} style:flex-grow={row.count}></span>
						{/if}
					{/each}
				</div>
				<ul class="strength-list">
					{#each ov.byEpistemic as row (row.grade)}
						<li>
							<button type="button" class="strength-row" onclick={() => filterByGrade(row.grade)}>
								<span class="swatch" data-grade={row.grade}></span>
								<span class="strength-name">
									<span class="g-label">{GRADE_LABEL[row.grade]}</span>
									<span class="g-note">{GRADE_NOTE[row.grade]}</span>
								</span>
								<span class="num g-count">{fmtInt(row.count)}</span>
								<span class="num g-pct">{Math.round((row.count / gradeTotal) * 100)}%</span>
							</button>
						</li>
					{/each}
				</ul>
			</aside>
		</section>

		<!-- The archive at a glance: every dated life on one time axis -->
		<Lifelines />

		<!-- Telemetry -->
		<section class="telemetry stage-in" style:--stage="4" aria-label="Archive telemetry">
			{#each telemetry as cell (cell.label)}
				<div class="cell">
					<span class="kicker">{cell.label}</span>
					<span class="num cell-value">{cell.value}</span>
					<span class="cell-note truncate">{cell.note}</span>
				</div>
			{/each}
		</section>

		<!-- Priority 2: hierarchy of significance -->
		<section class="block significance">
			<div class="section-head">
				<h2>Hierarchy of significance</h2>
				<span class="kicker">Four tiers · rubricated in order of note</span>
			</div>

			<div class="sig-grid">
				<ol class="ladder" aria-label="Significance tiers">
					{#each TIERS as tier (tier)}
						<li>
							<button type="button" class="rung rung--{tier}" onclick={() => ledgerForTier(tier)}>
								<span class="rung-top">
									<TierMark {tier} size={12} label="numeral" />
									<span class="num rung-count">{fmtInt(tierCounts[tier])}</span>
								</span>
								<span class="rung-name">{TIER_META[tier].plural}</span>
								<span class="rung-note">{TIER_META[tier].note}</span>
							</button>
						</li>
					{/each}
				</ol>

				<div class="sig-main">
					{#if tier1.length > 0}
						<p class="kicker tier-kicker accent">
							<TierMark tier={1} size={10} /> Tier I · Marquee historical figures
						</p>
						<ol class="marquee">
							{#each tier1 as node, i (node.person.id)}
								{const portrait = $derived(getPrimaryPortrait(node.person.id, bundle))}
								<li>
									<button
										type="button"
										class="marquee-row"
										onclick={() => ui.openPerson(node.person.id, { expand: true })}
									>
										<span class="num marquee-n">{String(i + 1).padStart(2, '0')}</span>
										<span class="marquee-id">
											{#if portrait}<Portrait item={portrait} size={60} />{/if}
											<span class="marquee-body">
												<span class="marquee-name serif">{cleanName(node.person.displayName)}</span>
												<span class="marquee-reason">{node.reason}</span>
											</span>
										</span>
										<span class="marquee-meta">
											<span class="num marquee-life">
												{genLabel(node.person.generation)}&ensp;{lifespan(node.person)}
											</span>
											{#if node.placeLabel}
												<span class="marquee-place truncate">{shortPlace(node.placeLabel, 2)}</span>
											{/if}
										</span>
										<span class="marquee-conf">
											<ConfidenceMeter conf={node.confidence} variant="full" />
										</span>
										<Icon name="arrow-up-right" size={16} class="marquee-arrow" />
									</button>
								</li>
							{/each}
						</ol>
					{/if}

					{#if tier2.length > 0}
						<p class="kicker tier-kicker accent">
							<TierMark tier={2} size={10} /> Tier II · Pivotal turning points
						</p>
						<ul class="pivotal">
							{#each tier2.slice(0, 9) as node (node.person.id)}
								{const portrait = $derived(getPrimaryPortrait(node.person.id, bundle))}
								<li>
									<button
										type="button"
										class="pivotal-cell"
										onclick={() => ui.openPerson(node.person.id, { expand: true })}
									>
										<span class="pivotal-head">
											{#if portrait}<Portrait item={portrait} size={36} />{/if}
											<span class="pivotal-name serif">{cleanName(node.person.displayName)}</span>
										</span>
										<span class="pivotal-reason">{node.reason}</span>
										<span class="pivotal-foot">
											<span class="num">{genLabel(node.person.generation)} · {lifespan(node.person)}</span>
											<ConfidenceMeter conf={node.confidence} variant="bars" size="sm" />
										</span>
									</button>
								</li>
							{/each}
						</ul>
						{#if tier2.length > 9}
							<button type="button" class="btn more-btn" onclick={() => ledgerForTier(2)}>
								All {fmtInt(tier2.length)} turning points in the ledger
								<Icon name="arrow-right" size={14} />
							</button>
						{/if}
					{/if}
				</div>
			</div>
		</section>

		<!-- Depth & journeys -->
		<section class="block split">
			<div class="depth">
				<div class="section-head">
					<h2>Evidence thins with depth</h2>
					<span class="kicker">People per generation</span>
				</div>
				<div class="gen-chart" role="img" aria-label="People per generation, with the share standing on strong evidence">
					{#each generations as g (g.generation)}
						<div class="gen-col" title="G{g.generation}: {g.total} people, {g.strong} on strong evidence">
							<span class="num gen-n">{g.total}</span>
							<span class="gen-bar" style:height="{(g.total / genMax) * 100}%">
								<span class="gen-strong" style:height="{g.total ? (g.strong / g.total) * 100 : 0}%"></span>
							</span>
							<span class="num gen-label">{g.generation}</span>
							<span class="gen-mark">{#if g.marquee > 0}<TierMark tier={1} size={8} />{/if}</span>
						</div>
					{/each}
				</div>
				<p class="chart-key">
					<span><i class="key key--strong"></i> Verified or documented (4–5 bars)</span>
					<span><i class="key key--weak"></i> Supported, likely or candidate</span>
					<span><TierMark tier={1} size={8} /> Marquee figure in generation</span>
				</p>
			</div>

			<div class="journeys">
				<div class="section-head">
					<h2>Migration corridors</h2>
					<button type="button" class="btn btn--sm btn--ghost" onclick={() => ui.go('map')}>
						Atlas <Icon name="arrow-right" size={13} />
					</button>
				</div>
				{#if journeys.length === 0}
					<p class="empty">No long-range migrations are recorded in this archive yet.</p>
				{:else}
					<ol class="corridors">
						{#each journeys as c, i (c.id)}
							<li>
								<button type="button" class="corridor" onclick={() => ui.flyCorridor(c.id)}>
									<span class="num corridor-n">{String(i + 1).padStart(2, '0')}</span>
									<span class="corridor-body">
										<span class="corridor-route">
											<span class="truncate">{shortPlace(c.fromLabel, 2)}</span>
											<Icon name="arrow-right" size={13} />
											<span class="truncate">{shortPlace(c.toLabel, 2)}</span>
										</span>
										<span class="corridor-track" aria-hidden="true">
											<span style:width="{Math.max(4, (c.distanceKm / maxKm) * 100)}%"></span>
										</span>
										<span class="num corridor-meta">
											{c.count} {c.count === 1 ? 'person' : 'people'} · {c.spanLabel} · {fmtInt(c.distanceKm)} km{#if c.isTransatlantic}&ensp;<span class="accent">· Atlantic crossing</span>{/if}
										</span>
									</span>
								</button>
							</li>
						{/each}
					</ol>
				{/if}
			</div>
		</section>

		<!-- Open mysteries -->
		{#if mysteries.length > 0}
			<section class="block">
				<div class="section-head">
					<h2>Help us solve this</h2>
					<button type="button" class="btn btn--sm btn--ghost" onclick={() => ui.go('mysteries')}>
						All {fmtInt(ov.mysteryCount)} open mysteries <Icon name="arrow-right" size={13} />
					</button>
				</div>
				<ul class="mysteries">
					{#each mysteries as m (m.id)}
						<li class="mystery">
							<p class="kicker">
								<span class="accent">High priority</span>&ensp;·&ensp;{genLabel(m.generation)}{#if m.regionHint}&ensp;·&ensp;{shortPlace(m.regionHint, 2)}{/if}
							</p>
							<button
								type="button"
								class="mystery-name serif"
								onclick={() => ui.openPerson(m.personId, { expand: true })}
							>
								{cleanName(m.personName)}
							</button>
							<p class="mystery-unlock">
								<span class="unlock-label">What would unlock it —</span>
								{m.whatWouldUnlock}
							</p>
							<div class="mystery-foot">
								{#if m.person}<ConfidenceMeter conf={confFor(m.person)} variant="label" size="sm" />{/if}
								<button type="button" class="btn btn--sm" onclick={() => helpSolve(m.personId, m.id)}>
									<Icon name="upload" size={13} />
									I have a record
								</button>
							</div>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<!-- Bring your own tree -->
		<section class="block local">
			<div class="local-copy">
				<p class="kicker"><Icon name="lock" size={11} /> Zero-upload local mode</p>
				<h2 class="display">Open your own tree. It never leaves this device.</h2>
				<p class="local-text">
					Drop a <span class="num">.json</span>, <span class="num">.ged</span> or
					<span class="num">.gdz</span> file. It is parsed in a Web Worker in this browser tab, living
					people are redacted before anything renders, and the page's security policy forbids sending
					it anywhere.
				</p>
			</div>
			<button type="button" class="btn btn--lg" onclick={() => archiveStore.openModal('drop-file')}>
				<Icon name="folder" size={15} />
				Open local tree
			</button>
		</section>

		<footer class="colophon">
			<span class="kicker">Found · privacy by construction</span>
			<span class="kicker num">
				Schema v{bundle.schemaVersion} · {archiveStore.sourceKind === 'local-file' ? 'local file' : archiveStore.sourceKind} · intake {archiveStore
					.intakeStatus.intakeEnabled
					? 'live'
					: 'static'}
			</span>
		</footer>
	</div>
</div>

<style>
	.overview {
		height: 100%;
	}

	/* --- Masthead --- */
	.hero {
		display: grid;
		grid-template-columns: minmax(0, 7fr) minmax(0, 4.4fr);
		gap: 72px;
		align-items: end;
		padding: 52px 0 36px;
	}
	.hero h1 {
		margin-top: 18px;
		font-size: clamp(40px, 5.3vw, 76px);
	}
	.lede {
		margin-top: 24px;
		max-width: 34em;
		font-size: 21px;
		line-height: 1.42;
		letter-spacing: -0.005em;
		text-wrap: pretty;
	}
	.lede-2 {
		color: var(--ink-3);
	}
	.hero-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-top: 30px;
	}

	.strength {
		padding-top: 12px;
		border-top: 1px solid var(--ink);
	}
	.strength-head {
		display: flex;
		justify-content: space-between;
		gap: 12px;
	}
	.strength-bar {
		display: flex;
		gap: 2px;
		height: 14px;
		margin: 14px 0 6px;
	}
	.strength-bar span {
		flex-basis: 0;
		min-width: 3px;
	}
	[data-grade='verified'] {
		background: var(--conf-5);
	}
	[data-grade='documented'] {
		background: var(--conf-4);
	}
	[data-grade='strongly_supported'] {
		background: var(--conf-3);
	}
	[data-grade='likely'] {
		background: var(--conf-2);
	}
	[data-grade='candidate'] {
		background: transparent;
		box-shadow: inset 0 0 0 1px var(--ink-3);
	}
	[data-grade='disputed'] {
		background: repeating-linear-gradient(-45deg, var(--ink) 0 1px, transparent 1px 3.5px);
		box-shadow: inset 0 0 0 1px var(--ink-3);
	}
	.strength-row {
		display: grid;
		grid-template-columns: 12px minmax(0, 1fr) auto 36px;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 36px;
		padding: 5px 6px;
		margin: 0 -6px;
		width: calc(100% + 12px);
		border-bottom: 1px solid var(--line);
		text-align: left;
		transition: background-color 120ms ease-out;
	}
	.strength-list li:last-child .strength-row {
		border-bottom: 0;
	}
	.swatch {
		width: 12px;
		height: 12px;
	}
	.strength-name {
		display: flex;
		align-items: baseline;
		gap: 10px;
		min-width: 0;
	}
	.g-label {
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
	}
	.g-note {
		font-size: 12px;
		color: var(--ink-3);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.g-count {
		font-size: 13px;
	}
	.g-pct {
		font-size: 11px;
		color: var(--ink-3);
		text-align: right;
	}

	/* --- Telemetry --- */
	.telemetry {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		border-top: 1px solid var(--ink);
		border-bottom: 1px solid var(--line);
	}
	.cell {
		display: flex;
		flex-direction: column;
		gap: 7px;
		min-width: 0;
		padding: 16px 16px 16px 0;
	}
	.cell + .cell {
		padding-left: 16px;
		border-left: 1px solid var(--line);
	}
	.cell-value {
		font-size: 27px;
		font-weight: 400;
		letter-spacing: -0.03em;
		line-height: 1;
		white-space: nowrap;
	}
	.cell-note {
		font-size: 11.5px;
		color: var(--ink-3);
	}

	/* --- Sections --- */
	.block {
		padding-top: 72px;
	}

	.sig-grid {
		display: grid;
		grid-template-columns: 248px minmax(0, 1fr);
		gap: 56px;
		padding-top: 24px;
	}
	.ladder {
		position: sticky;
		top: 24px;
		align-self: start;
	}
	.rung {
		display: flex;
		flex-direction: column;
		gap: 4px;
		width: 100%;
		padding: 14px 0 14px 14px;
		border-left: 1px solid var(--line-strong);
		text-align: left;
		transition: border-color 150ms ease-out;
	}
	.rung--1 {
		border-left: 3px solid var(--accent);
		padding-left: 12px;
	}
	.rung--2 {
		border-left: 2px solid var(--accent-line);
		padding-left: 13px;
	}
	.rung-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}
	.rung-count {
		font-size: 13px;
		color: var(--ink-2);
	}
	.rung-name {
		font-family: var(--font-serif);
		font-size: 18px;
		line-height: 1.15;
		letter-spacing: -0.01em;
	}
	.rung--3 .rung-name,
	.rung--4 .rung-name {
		font-family: var(--font-sans);
		font-size: 13.5px;
		font-weight: 500;
		letter-spacing: 0;
	}
	.rung--1 .rung-name {
		font-size: 22px;
	}
	.rung-note {
		font-size: 12px;
		line-height: 1.4;
		color: var(--ink-3);
		text-wrap: pretty;
	}

	.tier-kicker {
		display: flex;
		align-items: center;
		gap: 8px;
		padding-bottom: 10px;
	}
	.marquee + .tier-kicker {
		margin-top: 44px;
	}

	.marquee-row {
		display: grid;
		grid-template-columns: 30px minmax(0, 1fr) 170px 250px 18px;
		align-items: center;
		gap: 20px;
		width: 100%;
		padding: 17px 0;
		border-top: 1px solid var(--line);
		text-align: left;
		transition: background-color 120ms ease-out;
	}
	.marquee li:first-child .marquee-row {
		border-top: 1px solid var(--accent-line);
	}
	.marquee-n {
		font-size: 11px;
		color: var(--accent);
		align-self: start;
		padding-top: 11px;
	}
	.marquee-id {
		display: flex;
		align-items: center;
		gap: 18px;
		min-width: 0;
	}
	.marquee-body {
		display: flex;
		flex-direction: column;
		gap: 4px;
		min-width: 0;
	}
	.marquee-name {
		font-size: 30px;
		font-weight: 400;
		line-height: 1.08;
		letter-spacing: -0.018em;
		text-wrap: balance;
	}
	.marquee-reason {
		font-size: 13px;
		color: var(--ink-3);
		line-height: 1.4;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.marquee-meta {
		display: flex;
		flex-direction: column;
		gap: 3px;
		min-width: 0;
	}
	.marquee-life {
		font-size: 12.5px;
	}
	.marquee-place {
		font-size: 12px;
		color: var(--ink-3);
	}
	.marquee-conf {
		min-width: 0;
		overflow: hidden;
	}
	.marquee-row :global(.marquee-arrow) {
		color: var(--ink-3);
		transition:
			color 150ms ease-out,
			translate 150ms ease-out;
	}

	.pivotal {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		border-top: 1px solid var(--accent-line);
	}
	.pivotal li {
		border-bottom: 1px solid var(--line);
	}
	.pivotal li:not(:nth-child(3n + 1)) {
		border-left: 1px solid var(--line);
	}
	.pivotal-cell {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 100%;
		height: 100%;
		min-height: 118px;
		padding: 16px 18px 14px;
		text-align: left;
		transition: background-color 120ms ease-out;
	}
	.pivotal li:nth-child(3n + 1) .pivotal-cell {
		padding-left: 0;
	}
	.pivotal-head {
		display: flex;
		align-items: center;
		gap: 12px;
		min-width: 0;
	}
	.pivotal-name {
		min-width: 0;
		font-size: 19px;
		line-height: 1.15;
		letter-spacing: -0.012em;
		text-wrap: balance;
	}
	.pivotal-reason {
		font-size: 12.5px;
		line-height: 1.4;
		color: var(--ink-3);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.pivotal-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		margin-top: auto;
		padding-top: 6px;
		font-size: 11px;
		color: var(--ink-2);
	}
	.more-btn {
		margin-top: 18px;
	}

	/* --- Depth & journeys --- */
	.split {
		display: grid;
		grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
		gap: 72px;
	}
	.gen-chart {
		display: flex;
		align-items: flex-end;
		gap: 4px;
		height: 236px;
		padding-top: 22px;
	}
	.gen-col {
		position: relative;
		flex: 1;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto 12px;
		justify-items: center;
		align-items: end;
		height: 100%;
		min-width: 0;
		gap: 4px;
	}
	.gen-n {
		font-size: 9.5px;
		color: var(--ink-3);
	}
	.gen-bar {
		position: relative;
		width: 100%;
		min-height: 2px;
		background: var(--conf-2);
		align-self: end;
	}
	.gen-strong {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		background: var(--conf-5);
	}
	.gen-label {
		font-size: 10px;
		color: var(--ink-2);
	}
	.gen-mark {
		display: grid;
		place-items: center;
		height: 12px;
	}
	.chart-key {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 18px;
		margin-top: 12px;
		padding-top: 12px;
		border-top: 1px solid var(--line);
		font-size: 11.5px;
		color: var(--ink-3);
	}
	.chart-key span {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.key {
		width: 10px;
		height: 10px;
	}
	.key--strong {
		background: var(--conf-5);
	}
	.key--weak {
		background: var(--conf-2);
	}

	.corridor {
		display: grid;
		grid-template-columns: 30px minmax(0, 1fr);
		gap: 12px;
		width: 100%;
		padding: 13px 0 12px;
		border-bottom: 1px solid var(--line);
		text-align: left;
		transition: background-color 120ms ease-out;
	}
	.corridor-n {
		font-size: 11px;
		color: var(--ink-3);
		padding-top: 3px;
	}
	.corridor-body {
		display: flex;
		flex-direction: column;
		gap: 7px;
		min-width: 0;
	}
	.corridor-route {
		display: flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
		font-size: 14.5px;
		font-weight: 500;
	}
	.corridor-route :global(svg) {
		color: var(--ink-3);
	}
	.corridor-track {
		display: block;
		height: 1px;
		background: var(--line);
	}
	.corridor-track span {
		display: block;
		height: 1px;
		background: var(--ink);
	}
	.corridor-meta {
		font-size: 11px;
		color: var(--ink-3);
	}
	.empty {
		padding: 24px 0;
		color: var(--ink-3);
	}

	/* --- Mysteries --- */
	.mysteries {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	.mystery {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 22px 28px 20px 0;
		border-bottom: 1px solid var(--line);
		min-width: 0;
	}
	.mystery:nth-child(even) {
		padding: 22px 0 20px 28px;
		border-left: 1px solid var(--line);
	}
	.mystery-name {
		align-self: flex-start;
		font-size: 24px;
		line-height: 1.12;
		letter-spacing: -0.015em;
		text-align: left;
		text-decoration: underline;
		text-decoration-color: transparent;
		text-decoration-thickness: 1px;
		text-underline-offset: 4px;
		transition: text-decoration-color 150ms ease-out;
	}
	.mystery-unlock {
		font-size: 13.5px;
		line-height: 1.5;
		color: var(--ink-2);
		display: -webkit-box;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.unlock-label {
		font-family: var(--font-serif);
		font-style: italic;
		font-size: 14.5px;
		color: var(--ink);
	}
	.mystery-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: auto;
		padding-top: 8px;
	}

	/* --- Local mode --- */
	.local {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 40px;
		margin-top: 72px;
		padding: 36px 0;
		border-top: 1px solid var(--ink);
		border-bottom: 1px solid var(--line);
	}
	.local .kicker {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.local h2 {
		margin-top: 12px;
		font-size: 34px;
		max-width: 20em;
	}
	.local-text {
		margin-top: 12px;
		max-width: 56em;
		font-size: 14px;
		line-height: 1.55;
		color: var(--ink-2);
		text-wrap: pretty;
	}
	.local-text .num {
		font-size: 12.5px;
		color: var(--ink);
	}

	.colophon {
		display: flex;
		justify-content: space-between;
		gap: 16px;
		flex-wrap: wrap;
		padding: 20px 0 48px;
	}

	@media (hover: hover) and (pointer: fine) {
		.strength-row:hover,
		.marquee-row:hover,
		.pivotal-cell:hover,
		.corridor:hover {
			background: var(--hover);
		}
		.marquee-row:hover :global(.marquee-arrow) {
			color: var(--accent);
			translate: 2px -2px;
		}
		.rung:hover {
			border-left-color: var(--ink);
		}
		.rung--1:hover,
		.rung--2:hover {
			border-left-color: var(--accent);
		}
		.mystery-name:hover {
			text-decoration-color: var(--line-strong);
		}
	}

	@media (max-width: 1180px) {
		.hero {
			gap: 40px;
		}
		.marquee-row {
			grid-template-columns: 30px minmax(0, 1fr) 150px 18px;
		}
		.marquee-conf {
			grid-column: 2 / 4;
			grid-row: 2;
		}
		.sig-grid {
			gap: 36px;
			grid-template-columns: 220px minmax(0, 1fr);
		}
		.split {
			gap: 40px;
		}
	}

	@media (max-width: 899px) {
		.hero {
			grid-template-columns: minmax(0, 1fr);
			gap: 32px;
			padding: 32px 0 28px;
		}
		.marquee-id {
			gap: 12px;
			--portrait-w: 48px;
		}
		.hero h1 {
			margin-top: 14px;
			font-size: 40px;
		}
		.lede {
			margin-top: 16px;
			font-size: 18px;
		}
		.hero-actions {
			margin-top: 22px;
		}
		.hero-actions .btn {
			flex: 1;
		}
		.g-note {
			display: none;
		}
		.telemetry {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.cell {
			padding: 14px 12px 14px 0;
			border-bottom: 1px solid var(--line);
		}
		.cell + .cell {
			padding-left: 0;
			border-left: 0;
		}
		.cell:nth-child(even) {
			padding-left: 14px;
			border-left: 1px solid var(--line);
		}
		.cell:last-child {
			grid-column: 1 / -1;
			border-bottom: 0;
		}
		.telemetry {
			border-bottom: 1px solid var(--line);
		}
		.cell-value {
			font-size: 24px;
		}
		.block {
			padding-top: 52px;
		}
		.section-head {
			flex-wrap: wrap;
			gap: 6px 16px;
		}
		.section-head h2 {
			font-size: 24px;
		}
		.sig-grid {
			grid-template-columns: minmax(0, 1fr);
			gap: 28px;
			padding-top: 18px;
		}
		.ladder {
			position: static;
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0 14px;
		}
		.rung-note {
			display: none;
		}
		.rung--1 .rung-name,
		.rung-name {
			font-size: 16px;
		}
		.marquee-row {
			grid-template-columns: 24px minmax(0, 1fr);
			gap: 6px 10px;
			padding: 16px 0;
		}
		.marquee-name {
			font-size: 25px;
		}
		.marquee-meta,
		.marquee-conf {
			grid-column: 2;
			grid-row: auto;
		}
		.marquee-meta {
			flex-direction: row;
			gap: 10px;
			align-items: baseline;
		}
		.marquee-row :global(.marquee-arrow) {
			display: none;
		}
		.pivotal {
			grid-template-columns: minmax(0, 1fr);
		}
		.pivotal li:not(:nth-child(3n + 1)) {
			border-left: 0;
		}
		.pivotal-cell,
		.pivotal li:nth-child(3n + 1) .pivotal-cell {
			min-height: 0;
			padding: 14px 0;
		}
		.more-btn {
			width: 100%;
		}
		.split {
			grid-template-columns: minmax(0, 1fr);
			gap: 52px;
		}
		.gen-chart {
			gap: 2px;
			height: 190px;
		}
		.gen-n {
			font-size: 8.5px;
		}
		.mysteries {
			grid-template-columns: minmax(0, 1fr);
		}
		.mystery,
		.mystery:nth-child(even) {
			padding: 20px 0 18px;
			border-left: 0;
		}
		.local {
			flex-direction: column;
			align-items: stretch;
			gap: 22px;
			margin-top: 52px;
			padding: 28px 0;
		}
		.local h2 {
			font-size: 27px;
		}
	}
</style>
