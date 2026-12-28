<script lang="ts">
	import Icon from '../Icon.svelte';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import Lifelines from '../Lifelines.svelte';
	import Portrait from '../Portrait.svelte';
	import TierMark from '../TierMark.svelte';
	import { archiveStore, type ActiveView } from '$lib/stores/archive.svelte';
	import { t, tGrade, tGradeNote, tTier } from '$lib/i18n/i18n.svelte';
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
	import { getPrimaryPortrait } from '$lib/ui/portraits.svelte';
	import type { EpistemicGrade } from '@found/core/schema';

	const bundle = $derived(archiveStore.bundle!);
	const ov = $derived(archiveStore.overview!);
	const sig = $derived(archiveStore.significanceHierarchy);

	// --- Masthead ---

	const lede = $derived.by(() => {
		const people = `${fmtInt(ov.totalPeople)} ${ov.totalPeople === 1 ? 'person' : 'people'}`;
		const depth = ov.maxGeneration > 1 ? ` across ${ov.maxGeneration} generations` : '';
		const proven = ov.verifiedOrDocumentedCount;
		const urgent = ov.highPriorityMysteryCount;
		const second =
			proven > 0 && urgent > 0
				? `${fmtInt(proven)} rest on named records; ${fmtInt(urgent)} urgent ${urgent === 1 ? 'question remains' : 'questions remain'} open.`
				: proven > 0
					? `${fmtInt(proven)} rest on named records.`
					: urgent > 0
						? `${fmtInt(urgent)} urgent ${urgent === 1 ? 'question remains' : 'questions remain'} open.`
						: '';
		return [`${people}${depth}.`, second];
	});

	/** The masthead's footprint over the plate, so no lifeline label runs under it. */
	const PLATE_TOP = 28;
	let lifelineRows = $state(0);
	const lifelinesDrawn = $derived(lifelineRows > 0);
	let introW = $state(0);
	let introH = $state(0);
	const reserve = $derived(
		ui.isMobile || introW === 0 ? null : { w: introW + 28, h: Math.max(0, introH - PLATE_TOP) + 14 }
	);
	const hasNotable = $derived((sig?.byTier.tier1.length ?? 0) > 0);

	// --- Band 1: evidence & significance ---

	const gradeTotal = $derived(Math.max(1, ov.byEpistemic.reduce((sum, g) => sum + g.count, 0)));
	const countries = $derived(
		ov.topCountries.filter((c) => c.country.toLowerCase() !== 'unknown').length
	);

	const figures = $derived<Array<{ value: string; label: string; view?: ActiveView }>>(
		[
			{ value: fmtInt(ov.totalPeople), label: t('overview.people'), view: 'ledger' as const },
			{ value: String(ov.maxGeneration), label: t('overview.generations'), view: 'tree' as const },
			{ value: String(countries), label: t('overview.countries'), view: 'map' as const },
			{ value: fmtInt(ov.sourceCount), label: t('overview.sources') },
			{ value: fmtInt(ov.mediaCount), label: t('overview.records'), view: 'evidence' as const },
			{ value: fmtInt(ov.mysteryCount), label: t('overview.mysteries'), view: 'mysteries' as const }
		].filter((figure) => figure.value !== '0')
	);

	const TIERS: Tier[] = [1, 2, 3, 4];
	const TIER_TAB: Record<Tier, string> = { 1: 'Marquee', 2: 'Turning points', 3: 'Anchors', 4: 'Frontiers' };
	const tierNodes = $derived<Record<Tier, NonNullable<typeof sig>['byTier']['tier1']>>({
		1: sig?.byTier.tier1 ?? [],
		2: sig?.byTier.tier2 ?? [],
		3: sig?.byTier.tier3 ?? [],
		4: sig?.byTier.tier4 ?? []
	});
	let pickedTier = $state<Tier | null>(null);
	/** Opens on the marquee; an archive without one opens on its first tier that has people. */
	const tier = $derived<Tier>(
		pickedTier !== null && tierNodes[pickedTier].length > 0
			? pickedTier
			: (TIERS.find((t) => tierNodes[t].length > 0) ?? 1)
	);
	const shown = $derived(tierNodes[tier].slice(0, ui.isMobile ? 4 : tier === 1 ? 5 : 6));
	const hasSignificance = $derived(TIERS.some((t) => tierNodes[t].length > 0));

	function onTierKey(event: KeyboardEvent) {
		const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
		if (!step) return;
		const live = TIERS.filter((t) => tierNodes[t].length > 0);
		const next = live[(live.indexOf(tier) + step + live.length) % live.length];
		if (next === undefined) return;
		event.preventDefault();
		pickedTier = next;
		(event.currentTarget as HTMLElement).querySelector<HTMLElement>(`[data-tier="${next}"]`)?.focus();
	}

	function filterByGrade(grade: EpistemicGrade) {
		archiveStore.clearFilters();
		ui.ledgerTier = null;
		archiveStore.setEpistemicFilter(grade);
		ui.go('ledger');
	}

	function ledgerForTier(which: Tier) {
		archiveStore.clearFilters();
		ui.ledgerTier = which;
		ui.go('ledger');
	}

	// --- Band 2: corridors & mysteries ---

	const journeys = $derived(rankJourneys(archiveStore.corridors).slice(0, ui.isMobile ? 4 : 5));
	const maxKm = $derived(Math.max(1, ...journeys.map((c) => c.distanceKm)));
	const mysteries = $derived(
		archiveStore.mysteriesView?.highPriority.slice(0, ui.isMobile ? 3 : 4) ?? []
	);
</script>

<div class="overview scroll-y view-in">
	<!-- Above the fold: the whole archive on one time axis, with the masthead in its open corner. -->
	<div class={['fold', !lifelinesDrawn && 'bare']} style:--rows={lifelineRows}>
		<section class="hero">
			<div class="plate"><Lifelines {reserve} bind:rows={lifelineRows} /></div>
			<div class="intro" bind:clientWidth={introW} bind:clientHeight={introH}>
				<h1 class="stage-in" style:--stage="0">{ov.title}</h1>
				<p class="lede serif stage-in" style:--stage="1">
					{lede[0]}{#if lede[1]} <span class="lede-2">{lede[1]}</span>{/if}
				</p>
				<div class="cta stage-in" style:--stage="2">
					<button type="button" class="btn btn--primary btn--lg" onclick={() => ui.go('tree')}>
						{t('overview.exploreTree')}
					</button>
					{#if archiveStore.sourceKind !== 'local-file'}
						<button type="button" class="btn btn--lg" onclick={() => ui.openIntake('submit-document')}>
							{t('overview.contributeDocument')}
						</button>
					{/if}
				</div>
			</div>
		</section>

		{#if lifelinesDrawn}
			<p class="key" aria-hidden="true">
				<span><i class="ln"></i>One life each, birth to death</span>
				<span class="weights"><i></i><i></i><i></i>Darker is better proven</span>
				{#if hasNotable}<span><i class="ln ln--blue"></i>Historically significant</span>{/if}
			</p>
		{/if}
	</div>

	<div class="bands">
		<!-- Band 1: how sure we are, and who matters -->
		<section class="band">
			<div class="col">
				<header class="head">
					<h2>{t('overview.evidence')}</h2>
					<p class="head-note">
						{#if ov.byEpistemic.length === 0 && ov.livingRedactedCount > 0}
							{t('overview.allProtected', { count: fmtInt(ov.livingRedactedCount) })}
						{:else}
							<span class="num">{Math.round(ov.verifiedRatio * 100)}%</span> {t('overview.verifiedOrDocumented')}
						{/if}
					</p>
				</header>

				{#if ov.byEpistemic.length > 0}
					<div class="grade-bar">
						{#each ov.byEpistemic as row (row.grade)}
							<button
								type="button"
								data-grade={row.grade}
								style:flex-grow={row.count}
								title="{tGrade(row.grade)} · {fmtInt(row.count)}"
								aria-label="{tGrade(row.grade)}: {fmtInt(row.count)}"
								onclick={() => filterByGrade(row.grade)}
							></button>
						{/each}
					</div>
					<ul class="grades">
						{#each ov.byEpistemic as row (row.grade)}
							<li>
								<button type="button" class="grade" title={tGradeNote(row.grade)} onclick={() => filterByGrade(row.grade)}>
									<span class="swatch" data-grade={row.grade}></span>
									<span class="grade-name">{tGrade(row.grade)}</span>
									<span class="grade-note truncate">{tGradeNote(row.grade)}</span>
									<span class="num grade-n">{fmtInt(row.count)}</span>
									<span class="num grade-pct">{Math.round((row.count / gradeTotal) * 100)}%</span>
								</button>
							</li>
						{/each}
					</ul>
				{/if}

				<ul class="figures">
					{#each figures as figure (figure.label)}
						<li>
							{#if figure.view}
								<button type="button" class="figure" onclick={() => figure.view && ui.go(figure.view)}>
									<span class="figure-n">{figure.value}</span>
									<span class="figure-l">{figure.label}</span>
								</button>
							{:else}
								<span class="figure">
									<span class="figure-n">{figure.value}</span>
									<span class="figure-l">{figure.label}</span>
								</span>
							{/if}
						</li>
					{/each}
				</ul>
			</div>

			{#if hasSignificance}
				<div class="col">
					<header class="head">
						<h2>{t('overview.significance')}</h2>
						<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
						<div class="tiers" role="tablist" aria-label={t('overview.significance')} tabindex="-1" onkeydown={onTierKey}>
							{#each TIERS as tierIdx (tierIdx)}
								{#if tierNodes[tierIdx].length > 0}
									{const tm = $derived(tTier(tierIdx))}
									<button
										type="button"
										role="tab"
										id="tier-tab-{tierIdx}"
										data-tier={tierIdx}
										aria-selected={tier === tierIdx}
										aria-controls="tier-panel"
										tabindex={tier === tierIdx ? 0 : -1}
										title="{tm.plural}: {tm.note}"
										aria-label="Tier {tm.numeral}, {tm.plural}: {tierNodes[tierIdx].length}"
										onclick={() => (pickedTier = tierIdx)}
									>
										<TierMark tier={tierIdx} size={9} />
										<span class="tier-name">{tm.tab}</span>
										<span class="num">{fmtInt(tierNodes[tierIdx].length)}</span>
									</button>
								{/if}
							{/each}
						</div>
					</header>

					{#key tier}
						<div class="tier-panel view-in" role="tabpanel" id="tier-panel" aria-labelledby="tier-tab-{tier}">
							<ol class={['people', tier === 1 && 'people--marquee']}>
								{#each shown as node (node.person.id)}
									{const portrait = $derived(getPrimaryPortrait(node.person.id, bundle))}
									<li>
										<button type="button" class="person" onclick={() => ui.openPerson(node.person.id, { expand: true })}>
											{#if portrait && tier === 1}<Portrait item={portrait} size={44} />{/if}
											<span class="person-body">
												<span class="person-name serif">{cleanName(node.person.displayName)}</span>
												<span class="person-why">{node.reason}</span>
											</span>
											<span class="person-meta">
												<span class="num">{genLabel(node.person.generation)} · {lifespan(node.person)}</span>
												<ConfidenceMeter conf={node.confidence} variant="label" size="sm" />
											</span>
										</button>
									</li>
								{/each}
							</ol>
							{#if tierNodes[tier].length > shown.length}
								<button type="button" class="more" onclick={() => ledgerForTier(tier)}>
									All {fmtInt(tierNodes[tier].length)} {TIER_META[tier].plural.toLowerCase()}
									<Icon name="arrow-right" size={13} />
								</button>
							{/if}
						</div>
					{/key}
				</div>
			{/if}
		</section>

		<!-- Band 2: how they got here, and what is still missing -->
		{#if journeys.length > 0 || mysteries.length > 0}
			<section class="band">
				{#if journeys.length > 0}
					<div class="col">
						<header class="head">
							<h2>Migration corridors</h2>
							<button type="button" class="more" onclick={() => ui.go('map')}>
								Atlas <Icon name="arrow-right" size={13} />
							</button>
						</header>
						<ol class="rows">
							{#each journeys as c (c.id)}
								<li>
									<button type="button" class="corridor" onclick={() => ui.flyCorridor(c.id)}>
										<span class="route serif">
											<span class="truncate">{shortPlace(c.fromLabel, 2)}</span>
											<Icon name="arrow-right" size={13} />
											<span class="truncate">{shortPlace(c.toLabel, 2)}</span>
										</span>
										<span class="num corridor-meta">
											{c.count} {c.count === 1 ? 'person' : 'people'} · {c.spanLabel}
										</span>
										<span class="span">
											<span class="span-track" aria-hidden="true">
												<i style:width="{Math.max(3, (c.distanceKm / maxKm) * 100)}%"></i>
											</span>
											<span class="num span-km">{fmtInt(c.distanceKm)} km</span>
										</span>
									</button>
								</li>
							{/each}
						</ol>
					</div>
				{/if}

				{#if mysteries.length > 0}
					<div class="col">
						<header class="head">
							<h2>Open mysteries</h2>
							<button type="button" class="more" onclick={() => ui.go('mysteries')}>
								All {fmtInt(ov.mysteryCount)} <Icon name="arrow-right" size={13} />
							</button>
						</header>
						<ul class="rows">
							{#each mysteries as m (m.id)}
								<li class="mystery">
									<button type="button" class="mystery-main" onclick={() => ui.openPerson(m.personId, { expand: true })}>
										<span class="mystery-name serif">{cleanName(m.personName)}</span>
										<span class="num mystery-meta">
											{genLabel(m.generation)}{#if m.regionHint}&ensp;·&ensp;{shortPlace(m.regionHint, 2)}{/if}
										</span>
										<span class="mystery-unlock">{m.whatWouldUnlock}</span>
									</button>
									<button
										type="button"
										class="btn btn--sm clue"
										onclick={() => ui.openIntake('submit-document', { personId: m.personId, mysteryId: m.id })}
									>
										Add a clue
									</button>
								</li>
							{/each}
						</ul>
					</div>
				{/if}
			</section>
		{/if}

		<footer class="foot">
			<p>
				Have your own <span class="num">.ged</span> or <span class="num">tree.json</span>?
				<button type="button" class="link" onclick={() => archiveStore.openModal('drop-file')}>
					Open it locally in this browser.
				</button>
			</p>
			{#if ov.livingRedactedCount > 0}
				<p class="foot-note">
					Details are protected for {fmtInt(ov.livingRedactedCount)} {ov.livingRedactedCount === 1 ? 'relative' : 'relatives'}.
				</p>
			{/if}
		</footer>
	</div>
</div>

<style>
	.overview {
		height: 100%;
		/* The fold is measured against this scroller, so a notice bar above it or
		   the dossier beside it changes the hero and never pushes it off-screen. */
		container-type: size;
		--gutter: clamp(20px, 3.4cqw, 56px);
	}

	/* --- Above the fold --- */
	.fold {
		display: flex;
		flex-direction: column;
		max-width: 1680px;
		margin: 0 auto;
		height: calc(100dvh - var(--header-h) - var(--tabbar-h));
		height: 100cqh;
		min-height: 540px;
		/* A handful of lives does not need a whole screen: the plate stops at an
		   open rhythm (22px a life, beside the masthead) and the page moves up. */
		max-height: clamp(540px, calc(var(--rows) * 22px + 400px), 900px);
		padding: 0 var(--gutter);
	}
	.fold.bare {
		height: auto;
		min-height: 0;
	}
	.hero {
		position: relative;
		flex: 1;
		min-height: 0;
	}
	.plate {
		position: absolute;
		inset: 28px 0 0;
	}
	.bare .plate {
		display: none;
	}
	.intro {
		position: relative;
		width: fit-content;
		max-width: min(600px, 44cqw);
		padding-top: clamp(28px, 7cqh, 72px);
		/* The plate underneath stays hoverable right up to the words. */
		pointer-events: none;
	}
	.intro > * {
		pointer-events: auto;
	}
	.bare .intro {
		max-width: 760px;
		padding-bottom: 48px;
	}
	h1 {
		font-family: var(--font-serif);
		font-optical-sizing: auto;
		font-size: clamp(40px, 5.1cqw, 78px);
		font-weight: 300;
		line-height: 0.98;
		letter-spacing: -0.035em;
		text-wrap: balance;
	}
	.lede {
		margin-top: 22px;
		font-size: clamp(17px, 1.4cqw, 19.5px);
		line-height: 1.46;
		color: var(--ink);
		text-wrap: pretty;
	}
	/* One sentence to a line: what the archive is, then how far it can be trusted. */
	.lede-2 {
		display: block;
		color: var(--ink-3);
	}
	.cta {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		margin-top: 26px;
	}

	.key {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 30px;
		flex: none;
		padding: 14px 0 18px;
		font-size: 12.5px;
		color: var(--ink-3);
	}
	.key span {
		display: inline-flex;
		align-items: center;
		gap: 9px;
		white-space: nowrap;
	}
	.ln {
		width: 24px;
		height: 1px;
		background: var(--ink);
	}
	.ln--blue {
		height: 2.5px;
		background: var(--accent);
	}
	.weights i {
		width: 11px;
		height: 1.5px;
		margin-right: -5px;
		background: var(--ink);
	}
	.weights i:nth-child(1) {
		opacity: 0.2;
	}
	.weights i:nth-child(2) {
		opacity: 0.5;
	}
	.weights i:nth-child(3) {
		margin-right: 0;
		opacity: 0.95;
	}

	/* --- Below the fold: two bands --- */
	.bands {
		max-width: 1680px;
		margin: 0 auto;
		padding: 0 var(--gutter) 40px;
	}
	.band {
		display: grid;
		grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
		gap: 0 clamp(40px, 5.5cqw, 88px);
		padding: 30px 0 44px;
		border-top: 1px solid var(--ink);
	}
	.band + .band {
		grid-template-columns: repeat(2, minmax(0, 1fr));
		border-top-color: var(--line-strong);
	}
	.col {
		min-width: 0;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px 20px;
		min-height: 34px;
		margin-bottom: 16px;
	}
	h2 {
		font-family: var(--font-serif);
		font-optical-sizing: auto;
		font-size: 25px;
		font-weight: 400;
		line-height: 1.1;
		letter-spacing: -0.016em;
		white-space: nowrap;
	}
	.head-note {
		font-size: 12.5px;
		color: var(--ink-3);
		white-space: nowrap;
	}
	.head-note .num {
		font-size: 12px;
		color: var(--ink);
	}
	.more {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		min-height: 28px;
		font-size: 12.5px;
		font-weight: 500;
		color: var(--ink-2);
		white-space: nowrap;
		transition: color 150ms ease-out;
	}
	.more :global(svg) {
		transition: translate 150ms ease-out;
	}

	/* Evidence */
	.grade-bar {
		display: flex;
		gap: 2px;
		height: 16px;
	}
	.grade-bar button {
		position: relative;
		flex-basis: 0;
		min-width: 5px;
		transition:
			background-color 150ms ease-out,
			box-shadow 150ms ease-out;
	}
	/* A 14px bar is a small target; the hit area is taller than the ink. */
	.grade-bar button::after {
		content: '';
		position: absolute;
		inset: -12px 0;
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
	.grades {
		margin-top: 10px;
	}
	.grade {
		display: grid;
		grid-template-columns: 10px auto minmax(0, 1fr) auto 32px;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 33px;
		border-bottom: 1px solid var(--line);
		text-align: left;
		transition: color 150ms ease-out;
	}
	.swatch {
		width: 10px;
		height: 10px;
	}
	.grade-name {
		font-size: 13px;
		font-weight: 500;
		white-space: nowrap;
	}
	.grade-note {
		font-size: 12.5px;
		color: var(--ink-3);
	}
	.grade-n {
		font-size: 12px;
	}
	.grade-pct {
		font-size: 10.5px;
		color: var(--ink-3);
		text-align: right;
	}

	.figures {
		display: flex;
		flex-wrap: wrap;
		gap: 18px 0;
		margin-top: 26px;
	}
	.figures li {
		flex: 1 0 auto;
		min-width: 0;
		padding-right: 18px;
	}
	.figures li + li {
		padding-left: 18px;
		border-left: 1px solid var(--line);
	}
	.figures li:last-child {
		padding-right: 0;
	}
	.figure {
		display: flex;
		flex-direction: column;
		gap: 3px;
		text-align: left;
	}
	.figure-n {
		font-family: var(--font-serif);
		font-optical-sizing: auto;
		font-size: clamp(24px, 2.2cqw, 31px);
		font-weight: 300;
		line-height: 1.05;
		letter-spacing: -0.028em;
		font-variant-numeric: lining-nums tabular-nums;
		transition: color 150ms ease-out;
	}
	.figure-l {
		font-size: 12px;
		color: var(--ink-3);
	}

	/* Significance */
	.tiers {
		display: flex;
		gap: 4px;
		min-width: 0;
	}
	.tiers button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: 30px;
		padding: 0 10px;
		border: 1px solid transparent;
		border-radius: 999px;
		font-size: 12.5px;
		font-weight: 500;
		color: var(--ink-2);
		white-space: nowrap;
		transition:
			background-color 150ms ease-out,
			border-color 150ms ease-out,
			color 150ms ease-out,
			scale 150ms ease-out;
	}
	.tiers button:active {
		scale: 0.96;
	}
	.tiers .num {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.tiers button[aria-selected='true'] {
		border-color: var(--line-strong);
		background: var(--surface);
		color: var(--ink);
	}
	.tiers button[data-tier='1'][aria-selected='true'] {
		border-color: var(--accent-line);
		background: var(--accent-soft);
		color: var(--accent);
	}
	.tiers button[data-tier='1'][aria-selected='true'] .num {
		color: var(--accent);
	}

	.people {
		border-top: 1px solid var(--line);
	}
	.people--marquee {
		border-top-color: var(--accent-line);
	}
	.person {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 4px 24px;
		width: 100%;
		min-height: 56px;
		padding: 9px 0;
		border-bottom: 1px solid var(--line);
		text-align: left;
	}
	.person:has(:global(.portrait)) {
		grid-template-columns: 44px minmax(0, 1fr) auto;
		gap: 4px 16px;
	}
	.person-body {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.person-name {
		font-size: 18px;
		line-height: 1.18;
		letter-spacing: -0.012em;
		text-wrap: balance;
		transition: color 150ms ease-out;
	}
	.people--marquee .person {
		min-height: 68px;
		padding: 12px 0;
	}
	.people--marquee .person-name {
		font-size: 24px;
		letter-spacing: -0.02em;
	}
	.person-why {
		font-size: 12.5px;
		line-height: 1.4;
		color: var(--ink-3);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.person-meta {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 4px;
		font-size: 11px;
		color: var(--ink-2);
		white-space: nowrap;
	}
	.tier-panel .more {
		margin-top: 10px;
	}

	/* Corridors & mysteries */
	.rows {
		border-top: 1px solid var(--line);
	}
	.corridor {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 8px 20px;
		width: 100%;
		padding: 13px 0 14px;
		border-bottom: 1px solid var(--line);
		text-align: left;
	}
	.route {
		display: flex;
		align-items: center;
		gap: 9px;
		min-width: 0;
		font-size: 18px;
		/* Whole-pixel rows keep the hairline calipers below on the pixel grid. */
		line-height: 22px;
		letter-spacing: -0.012em;
		transition: color 150ms ease-out;
	}
	.span {
		grid-column: 1 / -1;
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.span-track {
		flex: 1;
		min-width: 0;
	}
	.span-km {
		flex: none;
		min-width: 62px;
		font-size: 11px;
		line-height: 1;
		color: var(--ink-2);
		text-align: right;
	}
	.route :global(svg) {
		flex: none;
		color: var(--ink-3);
	}
	/* Length is distance: a caliper, capped at each end. */
	.span i {
		display: block;
		height: 7px;
		border: solid var(--accent);
		border-width: 0 1px;
		background: linear-gradient(var(--accent), var(--accent)) center / 100% 1px no-repeat;
		transform-origin: left;
		transition: scale 300ms var(--ease);
	}
	.corridor-meta {
		font-size: 11px;
		line-height: 22px;
		color: var(--ink-3);
		white-space: nowrap;
	}

	.mystery {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		gap: 16px;
		border-bottom: 1px solid var(--line);
	}
	.mystery-main {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 3px 14px;
		min-width: 0;
		padding: 12px 0 11px;
		text-align: left;
	}
	.mystery-name {
		font-size: 18px;
		line-height: 1.2;
		letter-spacing: -0.012em;
		transition: color 150ms ease-out;
	}
	.mystery-meta {
		font-size: 11px;
		color: var(--ink-3);
		white-space: nowrap;
	}
	.mystery-unlock {
		grid-column: 1 / -1;
		font-size: 12.5px;
		line-height: 1.42;
		color: var(--ink-2);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.foot {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 6px 32px;
		padding-top: 18px;
		border-top: 1px solid var(--line-strong);
		font-size: 13px;
		color: var(--ink-2);
	}
	.foot .num {
		font-size: 12px;
		color: var(--ink);
	}
	.foot .link {
		color: var(--ink);
		font-weight: 500;
	}
	.foot-note {
		font-size: 12.5px;
		color: var(--ink-3);
	}

	@media (hover: hover) and (pointer: fine) {
		.grade-bar button:hover {
			background: var(--accent);
			box-shadow: none;
		}
		.grade:hover,
		.more:hover,
		button.figure:hover .figure-n,
		.person:hover .person-name,
		.corridor:hover .route,
		.mystery-main:hover .mystery-name,
		.foot .link:hover {
			color: var(--accent);
		}
		.more:hover :global(svg) {
			translate: 2px 0;
		}
		.tiers button:not([aria-selected='true']):hover {
			background: var(--hover);
			color: var(--ink);
		}
		.corridor:hover .span i {
			scale: 1.02 1;
		}
	}

	@media (max-width: 1100px) {
		.band,
		.band + .band {
			grid-template-columns: minmax(0, 1fr);
			gap: 40px;
		}
		.head {
			flex-wrap: wrap;
		}
	}

	@media (max-width: 899px) {
		.fold {
			min-height: 0;
			max-height: none;
			height: auto;
			min-height: min(100cqh, calc(var(--rows) * 22px + 460px));
			padding: 0;
		}
		.fold.bare {
			min-height: 0;
		}
		.hero {
			display: flex;
			flex-direction: column;
		}
		.intro {
			width: auto;
			max-width: none;
			padding: 28px 18px 0;
		}
		h1 {
			font-size: clamp(38px, 11cqw, 52px);
			line-height: 1;
		}
		.lede {
			margin-top: 14px;
			font-size: 17px;
		}
		.cta {
			margin-top: 20px;
		}
		.cta .btn {
			flex: 1;
			padding: 0 12px;
		}
		.plate {
			position: relative;
			inset: auto;
			flex: 1;
			order: 2;
			min-height: 250px;
			margin-top: 14px;
		}
		.key {
			gap: 6px 18px;
			padding: 12px 18px 16px;
			font-size: 12px;
		}
		.bands {
			padding: 0 18px 32px;
		}
		.band {
			padding: 26px 0 36px;
		}
		h2 {
			font-size: 23px;
		}
		.grades {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 0 22px;
		}
		.grade {
			grid-template-columns: 10px minmax(0, 1fr) auto;
			min-height: 44px;
		}
		.grade-name {
			overflow: hidden;
			text-overflow: ellipsis;
			font-weight: 400;
		}
		.grade-note,
		.grade-pct {
			display: none;
		}
		.figures {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
			gap: 18px 0;
		}
		.figures li,
		.figures li + li {
			padding: 0 12px 0 0;
			border-left: 0;
		}
		.figures li:not(:nth-child(3n + 1)) {
			padding-left: 14px;
			border-left: 1px solid var(--line);
		}
		button.figure {
			width: 100%;
			min-height: 44px;
		}
		.head:has(.tiers) {
			flex-direction: column;
			align-items: stretch;
		}
		.tiers button {
			flex: none;
			justify-content: center;
			height: 44px;
			padding: 0 13px;
		}
		/* Four names do not fit a phone: the open tier is named, the rest are
		   their glyph and count (each still carries its full accessible name). */
		.tiers button[aria-selected='true'] {
			flex: 1;
		}
		.tiers button:not([aria-selected='true']) .tier-name {
			display: none;
		}
		.person,
		.person:has(:global(.portrait)) {
			grid-template-columns: minmax(0, 1fr);
			gap: 6px;
			padding: 12px 0;
		}
		.person:has(:global(.portrait)) {
			grid-template-columns: 44px minmax(0, 1fr);
			gap: 6px 14px;
		}
		.person:has(:global(.portrait)) .person-meta {
			grid-column: 2;
		}
		.people--marquee .person-name {
			font-size: 22px;
		}

		.person-meta {
			flex-direction: row;
			align-items: center;
			gap: 12px;
		}
		.more {
			min-height: 44px;
		}
		.corridor {
			grid-template-columns: minmax(0, 1fr);
			gap: 4px;
		}
		.span {
			order: 3;
			margin-top: 3px;
		}
		.mystery {
			grid-template-columns: minmax(0, 1fr);
			gap: 0;
			padding-bottom: 12px;
		}
		.clue {
			justify-self: start;
		}
		.foot .link {
			display: inline;
			text-align: left;
		}
	}
</style>
