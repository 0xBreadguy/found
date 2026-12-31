<script lang="ts">
	import { untrack } from 'svelte';
	import type { EpistemicGrade, PublicPerson } from '@found/core/schema';
	import type {
		StraightLine,
		StraightLineMissingParent,
		StraightLinesDirection,
		StraightLinesResult
	} from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { t, tGrade, type MessageKey } from '$lib/i18n/i18n.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import {
		GRADE_ORDER,
		fmtInt,
		genLabel,
		lifespan,
		personDisplayName,
		shortName,
		shortPlace
	} from '$lib/ui/format';
	import { confFor, tierFor } from '$lib/ui/research';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import Icon from '../Icon.svelte';
	import LineageSelect from '../LineageSelect.svelte';
	import TierMark from '../TierMark.svelte';
	import StraightLineMap from './StraightLineMap.svelte';

	interface Props {
		result: StraightLinesResult;
		direction: StraightLinesDirection;
		selectedLine: StraightLine | null;
		rootPerson: PublicPerson | undefined;
		leftInset: number;
		onDirectionChange: (dir: StraightLinesDirection) => void;
		onSelectLine: (lineId: string) => void;
		onLoadMore: () => void;
		onViewAs: (personId: string) => void;
	}

	let {
		result,
		direction,
		selectedLine,
		rootPerson,
		leftInset,
		onDirectionChange,
		onSelectLine,
		onLoadMore,
		onViewAs
	}: Props = $props();

	let listEl: HTMLOListElement | null = $state(null);
	let detailEl: HTMLElement | null = $state(null);

	const bundle = $derived(archiveStore.bundle!);
	const sig = $derived(archiveStore.significanceHierarchy);
	const tier1 = $derived(sig?.byTier.tier1 ?? []);
	const placeNames = $derived(new Map(bundle.places.map((p) => [p.id, p.canonicalName])));

	const hasActiveFilters = $derived(
		Boolean(
			(direction === 'ancestors' && archiveStore.sideFilter) ||
				archiveStore.branchFilter ||
				archiveStore.epistemicFilter ||
				archiveStore.yearRange
		)
	);

	// Keep the inspector and list in lockstep (Interface Lineage: Inspector Panel).
	// Selecting a new line resets the detail scroll to top and ensures its list row is visible.
	let prevLineId = '';
	$effect(() => {
		const id = selectedLine?.id ?? '';
		untrack(() => {
			if (!id || id === prevLineId) return;
			prevLineId = id;
			if (detailEl) detailEl.scrollTop = 0;
			const activeBtn = listEl?.querySelector<HTMLElement>('[aria-current="true"]');
			activeBtn?.scrollIntoView({ block: 'nearest' });
		});
	});

	function formatLineCount(count: number): string {
		return count === 1 ? t('tree.lines.countOne') : t('tree.lines.count', { count: fmtInt(count) });
	}

	function formatPlacesCount(count: number): string {
		return count === 1 ? t('tree.lines.placesCountOne') : t('tree.lines.placesCount', { count });
	}

	function missingBadgeKey(missing: StraightLineMissingParent): MessageKey {
		if (missing.knownParentCount === 0) return 'tree.lines.missingParents';
		if (missing.role === 'father') return 'tree.lines.missingFather';
		if (missing.role === 'mother') return 'tree.lines.missingMother';
		return 'tree.lines.missingParent';
	}

	function suggestLabelKey(missing: StraightLineMissingParent): MessageKey {
		if (missing.knownParentCount === 0) return 'tree.lines.suggestParents';
		if (missing.role === 'father') return 'tree.lines.suggestFather';
		if (missing.role === 'mother') return 'tree.lines.suggestMother';
		return 'tree.lines.suggestParent';
	}

	function rolePhrase(missing: StraightLineMissingParent): string {
		if (missing.knownParentCount === 0) return t('tree.lines.roleParents');
		if (missing.role === 'father') return t('tree.lines.roleFather');
		if (missing.role === 'mother') return t('tree.lines.roleMother');
		return t('tree.lines.roleOtherParent');
	}

	function personPlaceSummary(person: PublicPerson): string {
		if (person.isRedactedPlaceholder) return '';
		const birth = shortPlace(placeNames.get(person.birthPlaceId ?? ''), 2);
		const death = shortPlace(
			placeNames.get(person.deathPlaceId ?? '') ?? placeNames.get(person.burialPlaceId ?? ''),
			2
		);
		if (birth && death && birth !== death) return `${birth} → ${death}`;
		return birth || death;
	}

	function suggestMissing(line: StraightLine) {
		if (!line.missingParent || line.terminalPerson.isRedactedPlaceholder) return;
		ui.openIntake('suggest-node', {
			personId: line.terminalPerson.id,
			relationKind: 'parent',
			suggestedRole: line.missingParent.role
		});
	}

	function onGradeChange(value: string) {
		archiveStore.setEpistemicFilter(value ? (value as EpistemicGrade) : null);
	}
</script>

<div class="lines-shell" data-no-pan style:padding-left="{leftInset}px">
	<div class="lines-grid-wrap">
		<div class={['lines-grid', result.lines.length === 0 && 'lines-grid--empty']}>
			<!-- Left column: shortest-first list of direct lines -->
			<section class="lines-list-col" aria-label={t('tree.mode.lines')}>
				<div class="lines-controls">
					<div class="seg dir-seg" role="group" aria-label={t('tree.lines.directionLabel')}>
						<button
							type="button"
							aria-pressed={direction === 'ancestors'}
							onclick={() => onDirectionChange('ancestors')}
						>
							<Icon name="arrow-up" size={13} />
							{t('tree.lines.ancestors')}
						</button>
						<button
							type="button"
							aria-pressed={direction === 'descendants'}
							onclick={() => onDirectionChange('descendants')}
						>
							<Icon name="arrow-down" size={13} />
							{t('tree.lines.descendants')}
						</button>
					</div>

					<div class="lines-filters">
						<LineageSelect class="filter-select" hideSides={direction === 'descendants'} />
						<select
							class="select filter-select"
							aria-label={t('overview.evidence')}
							value={archiveStore.epistemicFilter ?? ''}
							onchange={(e) => onGradeChange(e.currentTarget.value)}
						>
							<option value="">{t('tree.lines.allGrades')}</option>
							{#each GRADE_ORDER as grade (grade)}
								<option value={grade}>{tGrade(grade)}</option>
							{/each}
						</select>
						{#if archiveStore.yearRange}
							<span class="tag year-pill num">
								{archiveStore.yearRange[0]}–{archiveStore.yearRange[1]}
							</span>
						{/if}
						{#if hasActiveFilters}
							<button
								type="button"
								class="btn btn--sm"
								onclick={() => archiveStore.clearFilters()}
							>
								{t('common.clear')}
							</button>
						{/if}
					</div>

					<div class="lines-caption">
						<span class="truncate">
							{direction === 'ancestors'
								? t('tree.lines.shortestFirst')
								: t('tree.lines.shortestDescendants')}
						</span>
						<span class="num lines-caption-count">
							{#if hasActiveFilters && !result.truncated && result.lines.length !== result.totalUnfiltered}
								{t('tree.lines.filteredCount', {
									shown: fmtInt(result.lines.length),
									total: fmtInt(result.totalUnfiltered)
								})}
							{:else}
								{formatLineCount(result.lines.length)}
							{/if}
						</span>
					</div>
				</div>

				{#if result.lines.length === 0}
					<div class="lines-empty scroll-y">
						{#if result.truncated}
							<p class="empty-copy serif">{t('tree.lines.truncatedEmpty')}</p>
							<button type="button" class="btn btn--sm" onclick={onLoadMore}>
								{t('tree.lines.showMore')}
							</button>
						{:else if hasActiveFilters}
							<p class="empty-copy serif">{t('tree.lines.emptyFiltered')}</p>
							<button type="button" class="btn btn--sm" onclick={() => archiveStore.clearFilters()}>
								{t('common.clearFilters')}
							</button>
						{:else if direction === 'ancestors'}
							<p class="empty-copy serif">
								{t('tree.lines.emptyAncestors', {
									name: rootPerson ? personDisplayName(rootPerson) : ''
								})}
							</p>
						{:else}
							<p class="empty-copy serif">
								{t('tree.lines.emptyDescendants', {
									name: rootPerson ? personDisplayName(rootPerson) : ''
								})}
							</p>
							{#if tier1.length > 0}
								<div class="empty-jumps">
									{#each tier1.slice(0, 3) as n (n.person.id)}
										<button type="button" class="btn btn--sm" onclick={() => onViewAs(n.person.id)}>
											<TierMark tier={1} size={9} />
											{shortName(n.person.displayName, 22)}
										</button>
									{/each}
								</div>
							{/if}
						{/if}
					</div>
				{:else}
					<ol class="line-items scroll-y" bind:this={listEl}>
						{#each result.lines as line (line.id)}
							{const active = $derived(selectedLine?.id === line.id)}
							{const termTier = $derived(tierFor(line.terminalPerson.id))}
							<li class={['line-item', active && 'active']}>
								<button
									type="button"
									class={['line-row', active && 'active']}
									aria-current={active ? 'true' : undefined}
									onclick={() => onSelectLine(line.id)}
								>
									<span class="row-depth num">
										{direction === 'ancestors' ? `+${line.generations}` : `−${line.generations}`}
									</span>
									<span class="row-main">
										<span class="row-top">
											{#if termTier}<TierMark tier={termTier} size={9} />{/if}
											<span class={['row-name truncate', termTier === 1 && 'serif']}>
												{personDisplayName(line.terminalPerson)}
											</span>
										</span>
										<span class="row-meta num truncate">
											<span>{lifespan(line.terminalPerson)}</span>{#if line.lineageSide}<span class="meta-sep">·</span><span>{t(line.lineageSide === 'paternal' ? 'tree.lines.paternal' : 'tree.lines.maternal')}</span>{/if}{#if line.places.length > 0}<span class="meta-sep">·</span><span>{formatPlacesCount(line.places.length)}</span>{/if}
										</span>
									</span>
									<span class="row-badges">
										{#if line.missingParent}
											<span class={['frontier-tag', line.isPartialFrontier && 'partial']}>
												{t(missingBadgeKey(line.missingParent))}
											</span>
										{:else if line.terminalPerson.isRedactedPlaceholder}
											<span class="frontier-tag muted">{t('common.protected')}</span>
										{/if}
									</span>
								</button>
							</li>
						{/each}
					</ol>
					{#if result.truncated}
						<div class="lines-foot">
							<span class="num">{t('tree.lines.truncatedNote', { count: fmtInt(result.lines.length) })}</span>
							<button type="button" class="link lines-more-btn" onclick={onLoadMore}>
								{t('tree.lines.showMore')}
							</button>
						</div>
					{/if}
				{/if}
			</section>

			<!-- Right column: selected line detail (map + people ladder) -->
			{#if selectedLine}
				<section class="line-detail-col scroll-y" bind:this={detailEl} aria-label={t('tree.lines.peopleHeading')}>
					<header class="detail-head">
						<div class="detail-titles">
							<p class="kicker">
								{t('tree.lines.genCount', { count: selectedLine.generations })}
								· {t('tree.lines.peopleCount', { count: selectedLine.people.length })}
								{#if selectedLine.earliestYear !== undefined}
									· <span class="num">
										{selectedLine.earliestYear}{#if selectedLine.latestYear !== undefined && selectedLine.latestYear !== selectedLine.earliestYear}–{selectedLine.latestYear}{/if}
									</span>
								{/if}
								{#if selectedLine.lineageSide}
									· {t(selectedLine.lineageSide === 'paternal' ? 'tree.lines.paternal' : 'tree.lines.maternal')}
								{/if}
							</p>
							<h2 class="detail-title serif">
								{personDisplayName(selectedLine.people[0]!)}
								{#if selectedLine.people.length > 1}
									<span class="detail-arrow" aria-hidden="true">→</span>
									{personDisplayName(selectedLine.terminalPerson)}
								{/if}
							</h2>
						</div>
						{#if selectedLine.missingParent}
							<button
								type="button"
								class="btn btn--sm btn--primary"
								onclick={() => suggestMissing(selectedLine)}
							>
								<Icon name="user-plus" size={13} />
								{t(suggestLabelKey(selectedLine.missingParent))}
							</button>
						{/if}
					</header>

					<StraightLineMap
						places={selectedLine.places}
						onSelectPlace={(placeId) => ui.showPlace(placeId)}
					/>

					<div class="detail-people">
						<p class="kicker people-kicker">{t('tree.lines.peopleHeading')}</p>
						<ol class="line-rungs">
							{#each selectedLine.people as person, idx (person.id + ':' + idx)}
								{const tier = $derived(tierFor(person.id))}
								{const conf = $derived(confFor(person))}
								{const placeStr = $derived(personPlaceSummary(person))}
								{const step = $derived(idx > 0 ? selectedLine.steps[idx - 1] : undefined)}
								{const prevPerson = $derived(idx > 0 ? selectedLine.people[idx - 1] : undefined)}
								{const stepWithheld = $derived(
									Boolean(
										step &&
											(person.isLiving ||
												person.isRedactedPlaceholder ||
												prevPerson?.isLiving ||
												prevPerson?.isRedactedPlaceholder)
									)
								)}
								<li class="line-rung">
									{#if idx > 0}
										<div class="line-connector" data-grade={stepWithheld ? undefined : step?.epistemic}>
											<Icon name={direction === 'ancestors' ? 'arrow-up' : 'arrow-down'} size={11} />
										</div>
									{/if}
									<div class="line-rung-row">
										<span class="num line-gen">
											{idx === 0
												? genLabel(person.generation)
												: direction === 'ancestors'
													? `+${idx}`
													: `−${idx}`}
										</span>
										<div
											class={[
												'person-card',
												idx === 0 && 'root',
												idx === selectedLine.people.length - 1 && idx > 0 && 'terminal',
												archiveStore.selectedPersonId === person.id && 'selected',
												person.isRedactedPlaceholder && 'protected'
											]}
											data-tier={tier}
											data-bars={conf.bars}
										>
											<button
												type="button"
												class="person-card-main"
												onclick={() => ui.openPerson(person.id)}
											>
												<span class="person-card-top">
													{#if tier}<TierMark {tier} size={10} />{/if}
													<span class={['person-card-name truncate', tier === 1 && 'serif']}>
														{personDisplayName(person)}
													</span>
												</span>
												<span class="person-card-sub num">
													<span class="person-card-span">{lifespan(person)}</span>
													{#if placeStr}
														<span class="truncate">· {placeStr}</span>
													{/if}
												</span>
											</button>
											<div class="person-card-right">
												{#if !person.isRedactedPlaceholder}
													<ConfidenceMeter {conf} variant="bars" size="sm" />
												{:else}
													<span class="tag">{t('common.protected')}</span>
												{/if}
												{#if idx > 0}
													<button
														type="button"
														class="icon-btn"
														title={t('tree.lines.viewAs', { name: personDisplayName(person) })}
														aria-label={t('tree.lines.viewAs', { name: personDisplayName(person) })}
														onclick={() => onViewAs(person.id)}
													>
														<Icon name="target" size={13} />
													</button>
												{/if}
											</div>
										</div>
									</div>
								</li>
							{/each}

							{#if selectedLine.missingParent}
								<li class="line-rung">
									<div class="line-connector frontier-connector">
										<Icon name="plus" size={11} />
									</div>
									<div class="line-rung-row">
										<span class="num line-gen">+{selectedLine.generations + 1}</span>
										<button
											type="button"
											class="frontier-card"
											onclick={() => suggestMissing(selectedLine)}
										>
											<Icon name="user-plus" size={14} />
											<span class="frontier-copy">
												<span class="frontier-title">{t(suggestLabelKey(selectedLine.missingParent))}</span>
												<span class="frontier-sub">
													{t('tree.lines.frontierPrompt', {
														name: personDisplayName(selectedLine.terminalPerson),
														role: rolePhrase(selectedLine.missingParent)
													})}
												</span>
											</span>
											<Icon name="chevron-right" size={14} />
										</button>
									</div>
								</li>
							{/if}
						</ol>
					</div>
				</section>
			{/if}
		</div>
	</div>
</div>

<style>
	.lines-shell {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		min-height: 0;
		background: var(--paper);
		cursor: default;
		user-select: text;
		-webkit-user-select: text;
	}
	/* Measure usable width AFTER the Notables left inset so docking the dossier
	   triggers the stacked layout before the detail column can be squeezed. */
	.lines-grid-wrap {
		flex: 1;
		min-height: 0;
		min-width: 0;
		display: flex;
		flex-direction: column;
		container-type: inline-size;
	}
	.lines-grid {
		flex: 1;
		min-height: 0;
		display: grid;
		grid-template-columns: minmax(300px, 392px) minmax(0, 1fr);
	}
	.lines-grid--empty {
		grid-template-columns: minmax(0, 1fr);
	}
	.lines-list-col {
		display: flex;
		flex-direction: column;
		min-height: 0;
		border-right: 1px solid var(--line);
		background: var(--paper);
	}
	.lines-grid--empty .lines-list-col {
		border-right: 0;
	}
	.lines-controls {
		display: flex;
		flex-direction: column;
		gap: 8px;
		padding: 12px 14px 10px;
		border-bottom: 1px solid var(--line);
		background: var(--surface);
		flex: none;
	}
	.dir-seg {
		width: 100%;
	}
	.dir-seg button {
		flex: 1;
		justify-content: center;
	}
	.lines-filters {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}
	.lines-filters :global(.filter-select) {
		flex: 1 1 120px;
		height: 30px;
		font-size: 12.5px;
		min-width: 0;
	}
	@media (max-width: 899px), (pointer: coarse) {
		.lines-filters :global(.filter-select) {
			height: 44px;
			min-height: 44px;
			font-size: 16px;
		}
	}
	.year-pill {
		flex: none;
	}
	.lines-caption {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		font-size: 11px;
		color: var(--ink-3);
	}
	.lines-caption-count {
		flex: none;
		white-space: nowrap;
	}

	.line-items {
		flex: 1;
		min-height: 0;
		padding: 4px 8px 24px;
	}
	.line-item {
		border-bottom: 1px solid var(--line);
	}
	.line-item:last-child,
	.line-item.active {
		border-bottom-color: transparent;
	}
	.line-row {
		width: 100%;
		display: grid;
		grid-template-columns: 24px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		padding: 9px 9px;
		margin: 2px 0;
		border: 1px solid transparent;
		border-radius: var(--r-sm);
		background: transparent;
		text-align: left;
		transition-property: scale, background-color, border-color;
		transition-duration: 150ms;
		transition-timing-function: ease-out;
	}
	.line-row:not(:disabled):active {
		scale: 0.985;
	}
	@media (hover: hover) and (pointer: fine) {
		.line-row:hover {
			background: var(--hover);
		}
	}
	.line-row.active {
		background: var(--surface);
		border-color: var(--accent);
		box-shadow: inset 2.5px 0 0 var(--accent);
	}
	.row-depth {
		font-size: 11px;
		font-weight: 600;
		color: var(--ink-3);
		text-align: right;
	}
	.line-row.active .row-depth {
		color: var(--accent);
	}
	.row-main {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.row-top {
		display: flex;
		align-items: center;
		gap: 5px;
		min-width: 0;
	}
	.row-name {
		font-size: 13px;
		font-weight: 550;
		color: var(--ink);
		line-height: 1.25;
	}
	.row-name.serif {
		font-size: 15.5px;
		font-weight: 500;
	}
	.row-meta {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.meta-sep {
		margin: 0 4px;
	}
	.row-badges {
		display: flex;
		align-items: center;
		flex: none;
	}
	/* Two-channel discipline: neutral archival ink at rest; cyanotype blue only on the active line. */
	.frontier-tag {
		padding: 2px 7px;
		border: 1px dashed var(--line-strong);
		border-radius: 10px;
		font-size: 10px;
		font-weight: 500;
		color: var(--ink-3);
		white-space: nowrap;
		transition-property: border-color, color;
		transition-duration: 150ms;
		transition-timing-function: ease-out;
	}
	.line-row.active .frontier-tag:not(.muted) {
		border-color: var(--accent-line);
		color: var(--accent);
	}
	.frontier-tag.partial {
		color: var(--ink-2);
	}
	.frontier-tag.muted {
		border-color: var(--line);
		color: var(--ink-3);
	}
	.lines-foot {
		flex: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 14px;
		border-top: 1px solid var(--line);
		font-size: 11px;
		color: var(--ink-3);
		background: var(--surface);
	}
	.lines-more-btn {
		font-size: 11.5px;
		white-space: nowrap;
	}
	.lines-empty {
		flex: 1;
		min-height: 0;
		padding: 28px 20px;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 12px;
		color: var(--ink-2);
	}
	.empty-copy {
		font-size: 17px;
		line-height: 1.4;
		text-wrap: pretty;
	}
	.empty-jumps {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	/* --- Right column: detail --- */
	.line-detail-col {
		min-height: 0;
		padding: 18px 24px 64px;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}
	.detail-head {
		flex: none;
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 12px;
	}
	.detail-titles {
		min-width: 0;
	}
	.detail-title {
		margin-top: 4px;
		font-size: 24px;
		font-weight: 400;
		line-height: 1.18;
		letter-spacing: -0.015em;
	}
	.detail-arrow {
		margin: 0 6px;
		color: var(--ink-3);
		font-family: var(--font-sans);
		font-size: 16px;
	}

	.detail-people {
		flex: none;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}
	.people-kicker {
		margin-bottom: 2px;
	}
	.line-rungs {
		--root-ink: var(--ink);
		--root-paper: var(--paper);
	}
	/* Connectors encode epistemic confidence strictly via archival ink weight and stroke pattern. */
	.line-connector {
		display: flex;
		align-items: center;
		height: 20px;
		margin-left: 44px;
		padding-left: 14px;
		border-left: 1.5px solid var(--line-strong);
		color: var(--ink-3);
	}
	.line-connector[data-grade='verified'],
	.line-connector[data-grade='documented'] {
		border-left-color: var(--ink-2);
		color: var(--ink-2);
	}
	.line-connector[data-grade='likely'] {
		border-left-style: dashed;
	}
	.line-connector[data-grade='candidate'],
	.line-connector[data-grade='disputed'] {
		border-left-style: dotted;
	}
	.frontier-connector {
		border-left-style: dashed;
		border-left-color: var(--accent-line);
		color: var(--accent);
	}
	.line-rung-row {
		display: grid;
		grid-template-columns: 32px minmax(0, 1fr);
		align-items: center;
		gap: 12px;
	}
	.line-gen {
		font-size: 10.5px;
		color: var(--ink-3);
		text-align: right;
	}
	.person-card {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 50px;
		padding: 6px 8px 6px 12px;
		border: 1px solid var(--line-strong);
		border-radius: 5px;
		background: var(--surface);
		transition-property: background-color, border-color;
		transition-duration: 150ms;
		transition-timing-function: ease-out;
	}
	@media (hover: hover) and (pointer: fine) {
		.person-card:not(.root):hover {
			background: color-mix(in oklch, var(--surface) 92%, var(--ink));
		}
	}
	.person-card[data-bars='5'] {
		border-color: var(--ink);
	}
	.person-card[data-bars='2'],
	.person-card[data-bars='1'] {
		border-style: dashed;
	}
	.person-card[data-tier='1'] {
		box-shadow: inset 3px 0 0 var(--accent);
	}
	.person-card[data-tier='2'] {
		box-shadow: inset 1.5px 0 0 var(--accent-quiet);
	}
	.person-card.protected:not(.root) {
		border-style: dotted;
		background: var(--sunken);
	}
	.person-card.root {
		background: var(--root-ink);
		border-color: var(--root-ink);
		border-style: solid;
		color: var(--root-paper);
		--line-strong: color-mix(in oklch, var(--root-paper) 30%, var(--root-ink));
		--ink: var(--root-paper);
		--ink-2: color-mix(in oklch, var(--root-paper) 80%, transparent);
		--ink-3: color-mix(in oklch, var(--root-paper) 62%, transparent);
	}
	.person-card.terminal {
		border-color: var(--accent);
		border-style: solid;
	}
	.person-card.selected {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.person-card-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
		text-align: left;
		transition: scale 150ms ease-out;
	}
	.person-card-main:active {
		scale: 0.99;
	}
	.person-card-top {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}
	.person-card-name {
		font-size: 13.5px;
		font-weight: 550;
		line-height: 1.25;
	}
	.person-card-name.serif {
		font-size: 16.5px;
		font-weight: 500;
	}
	.person-card-sub {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 10.5px;
		color: var(--ink-3);
		min-width: 0;
	}
	.person-card-span {
		flex: none;
		white-space: nowrap;
	}
	.person-card-right {
		display: flex;
		align-items: center;
		gap: 4px;
		flex: none;
	}

	.frontier-card {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		padding: 10px 12px;
		border: 1px dashed var(--accent-line);
		border-radius: 5px;
		background: color-mix(in oklch, var(--accent) 4%, var(--paper));
		color: var(--accent);
		text-align: left;
		transition-property: scale, background-color, border-color;
		transition-duration: 150ms;
		transition-timing-function: ease-out;
	}
	.frontier-card:not(:disabled):active {
		scale: 0.985;
	}
	@media (hover: hover) and (pointer: fine) {
		.frontier-card:hover {
			border-color: var(--accent);
			background: color-mix(in oklch, var(--accent) 8%, var(--paper));
		}
	}
	.frontier-copy {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.frontier-title {
		font-size: 13px;
		font-weight: 550;
	}
	.frontier-sub {
		font-size: 11.5px;
		color: var(--ink-2);
	}

	/* Stack cleanly whenever usable grid width (after Notables / docked Dossier) is tight. */
	@container (max-width: 760px) {
		.lines-grid-wrap {
			overflow-y: auto;
			overscroll-behavior: contain;
			-webkit-overflow-scrolling: touch;
		}
		.lines-grid {
			flex: none;
			display: flex;
			flex-direction: column;
		}
		.lines-list-col {
			border-right: 0;
			border-bottom: 1px solid var(--line);
		}
		.line-items {
			flex: none;
			max-height: 268px;
			padding-bottom: 8px;
		}
		.line-detail-col {
			overflow: visible;
			padding: 16px 16px 64px;
		}
		.detail-title {
			font-size: 21px;
		}
	}
</style>
