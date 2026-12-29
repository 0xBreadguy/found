<script lang="ts">
	import Icon from './Icon.svelte';
	import ConfidenceMeter from './ConfidenceMeter.svelte';
	import TierMark from './TierMark.svelte';
	import PersonLine from './PersonLine.svelte';
	import Portrait from './Portrait.svelte';
	import type { PersonProfile } from '$lib/engine';
	import type { Place } from '@found/core/schema';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { t, tKinship } from '$lib/i18n/i18n.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import {
		EVENT_LABEL,
		GRADE_LABEL,
		SOURCE_TIER_LABEL,
		STATUS_LABEL,
		cleanName,
		genLabel,
		hostOf,
		isPdf,
		lifespan,
		pathOf,
		personDisplayName,
		prettyCaption,
		shortPlace,
		sourceHeading
	} from '$lib/ui/format';
	import { confFor, sigFor } from '$lib/ui/research';
	import { getPrimaryPortrait } from '$lib/ui/portraits.svelte';
	import { fadeIn, fadeOut, panelIn, panelOut } from '$lib/ui/motion';
	import { easeStandard, prefersReducedMotion } from '$lib/ui/format';
	import type { TransitionConfig } from 'svelte/transition';

	interface Props {
		profile: PersonProfile;
	}

	let { profile }: Props = $props();

	const person = $derived(profile.person);
	const conf = $derived(confFor(person));
	const sig = $derived(sigFor(person.id));
	const isRoot = $derived(archiveStore.perspectiveRootId === person.id);
	const isProband = $derived(archiveStore.bundle?.probandId === person.id);
	const rootPerson = $derived(
		archiveStore.bundle?.people.find((p) => p.id === archiveStore.perspectiveRootId)
	);
	const kinship = $derived(archiveStore.relationshipPath);
	const portrait = $derived(getPrimaryPortrait(person.id, archiveStore.bundle));

	/** Opens the portrait among this person's other evidence, so the lightbox can page on. */
	function openPortrait() {
		if (!portrait) return;
		const index = profile.media.findIndex((item) => item.id === portrait.id);
		if (index >= 0) ui.openLightbox(profile.media, index);
		else ui.openLightbox([portrait], 0);
	}

	let bodyEl: HTMLElement | null = $state(null);
	let peekHeight = $state(170);
	let showAllEvents = $state(false);
	let showAllSources = $state(false);

	// A new person starts at the top with the long lists folded again.
	$effect(() => {
		void person.id;
		showAllEvents = false;
		showAllSources = false;
		if (bodyEl) bodyEl.scrollTop = 0;
	});

	const events = $derived(showAllEvents ? profile.events : profile.events.slice(0, 7));
	const sources = $derived(showAllSources ? profile.sources : profile.sources.slice(0, 5));

	const CONFIDENCE_WORD: Record<string, string> = {
		high: 'High',
		medium: 'Medium',
		low: 'Low',
		unverified: 'Unverified'
	};

	function pickRelative(personId: string) {
		archiveStore.selectPerson(personId);
		if (archiveStore.activeView === 'tree') ui.focusTreeOn(personId);
	}

	function showPlace(place: Place | undefined) {
		if (place && typeof place.lat === 'number') ui.showPlace(place.id);
	}

	// Desktop docks to the right edge and enters from it. On phones the sheet's
	// resting position is owned by CSS `translate` (peek vs. full), so the
	// entrance animates `transform` instead and the two compose.
	function enter(node: Element): TransitionConfig {
		if (!ui.isMobile) return panelIn(node);
		if (prefersReducedMotion()) return fadeIn(node, { duration: 150 });
		return {
			duration: 450,
			easing: easeStandard,
			css: (t) => `transform:translateY(${(1 - t) * 180}px);opacity:${Math.min(1, t * 2.5)}`
		};
	}
	function exit(node: Element): TransitionConfig {
		if (!ui.isMobile) return panelOut(node);
		if (prefersReducedMotion()) return fadeOut(node, { duration: 120 });
		return {
			duration: 200,
			easing: (t) => 1 - Math.pow(1 - t, 3),
			css: (t) => `transform:translateY(${(1 - t) * 120}px);opacity:${t}`
		};
	}

	// --- Mobile sheet drag: follows the finger, settles on peek or full. ---
	let dragY = $state<number | null>(null);
	let dragStart = 0;
	let dragMoved = false;

	function onGrabDown(event: PointerEvent) {
		if (!ui.isMobile) return;
		dragStart = event.clientY;
		dragMoved = false;
		dragY = 0;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}
	function onGrabMove(event: PointerEvent) {
		if (dragY === null) return;
		const dy = event.clientY - dragStart;
		if (Math.abs(dy) > 4) dragMoved = true;
		dragY = ui.dossierExpanded ? Math.max(0, dy) : Math.min(0, dy);
	}
	function onGrabUp() {
		if (dragY === null) return;
		const travelled = dragY;
		dragY = null;
		if (!dragMoved) {
			ui.dossierExpanded = !ui.dossierExpanded;
		} else if (ui.dossierExpanded && travelled > 90) {
			ui.dossierExpanded = false;
		} else if (!ui.dossierExpanded && travelled < -60) {
			ui.dossierExpanded = true;
		}
	}
</script>

<aside
	class={['dossier', ui.dossierExpanded && 'expanded', dragY !== null && 'dragging']}
	style:--peek="{peekHeight}px"
	style:--drag="{dragY ?? 0}px"
	aria-label="Person dossier: {personDisplayName(person)}"
	in:enter
	out:exit
>
	<div class="peek" bind:clientHeight={peekHeight}>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="grab"
			onpointerdown={onGrabDown}
			onpointermove={onGrabMove}
			onpointerup={onGrabUp}
			onpointercancel={onGrabUp}
		>
			<span class="grabber"></span>
		</div>

		<header class="head">
			<div class="head-top">
				{#if sig}
					<TierMark tier={sig.tier} size={11} label />
				{:else}
					<span class="kicker"><Icon name="lock" size={11} /> {t('common.protectedRecord')}</span>
				{/if}
				<div class="head-tools">
					<button
						type="button"
						class="icon-btn expand-btn"
						aria-label={ui.dossierExpanded ? 'Collapse dossier' : 'Expand dossier'}
						onclick={() => (ui.dossierExpanded = !ui.dossierExpanded)}
					>
						<Icon name={ui.dossierExpanded ? 'chevron-down' : 'chevron-up'} size={18} />
					</button>
					<button type="button" class="icon-btn" aria-label="Close dossier" onclick={() => ui.closePerson()}>
						<Icon name="close" size={17} />
					</button>
				</div>
			</div>
			<div class={['ident', portrait && 'has-portrait']}>
				{#if portrait}
					<Portrait
						item={portrait}
						size={68}
						onopen={openPortrait}
						openLabel="Open portrait of {cleanName(person.displayName)}"
					/>
				{/if}
				<div class="ident-text">
					<h2 class="name display" title={personDisplayName(person)}>{personDisplayName(person)}</h2>
					<p class="vitals num">
						<span>{lifespan(person)}</span>
						<span class="dot">·</span>
						<span>{genLabel(person.generation)}</span>
						{#if person.ahnentafel}
							<span class="dot">·</span>
							<span title="Ahnentafel number">№ {person.ahnentafel}</span>
						{/if}
					</p>
				</div>
			</div>
			<p class="kin">
				{#if isRoot}
					<Icon name="target" size={13} /> {t('dossier.viewedFrom')}
				{:else if kinship?.found && rootPerson}
					<Icon name="route" size={13} />
					<span><strong>{tKinship(kinship.label)}</strong> · {personDisplayName(rootPerson)}</span>
				{:else if isProband}
					<Icon name="home" size={13} /> {t('dossier.homePerson')}
				{/if}
			</p>
			{#if !person.isRedactedPlaceholder}
				<div class="head-meter">
					<ConfidenceMeter {conf} variant="full" />
				</div>
			{/if}
		</header>

		<div class="actions">
			<button type="button" class="btn btn--primary" disabled={isRoot && archiveStore.activeView === 'tree' && archiveStore.treeMode !== 'path'} onclick={() => ui.viewAs(person.id)}>
				<Icon name="target" size={15} />
				{t('dossier.rerootHere')}
			</button>
			<button type="button" class="btn" disabled={isProband} onclick={() => ui.pathToProband(person.id)}>
				<Icon name="route" size={15} />
				{t('dossier.findPathToMe')}
			</button>
		</div>
	</div>

	<div class="body scroll-y" bind:this={bodyEl}>
		{#if person.isRedactedPlaceholder}
			<section class="sec">
				<div class="protected">
					<Icon name="shield" size={16} />
					<div class="protected-body">
						<p>
							Details are withheld for people who are living, marked private, or have no death
							record and could still be 110 or younger. This label does not confirm whether someone
							is alive.
						</p>
						{#if archiveStore.sourceKind === 'local-file'}
							<p class="protected-hint">
								Has this person passed away? Mark them deceased in your genealogy app (an exact date
								isn’t required — <span class="num">1 DEAT Y</span> is enough), export again, and
								reopen the file.
							</p>
							<button
								type="button"
								class="btn btn--sm protected-btn"
								onclick={() => archiveStore.openModal('drop-file')}
							>
								<Icon name="folder" size={14} />
								Open updated file
							</button>
						{/if}
					</div>
				</div>
			</section>
		{:else}
			<!-- Confidence breakdown -->
			<section class="sec">
				<h3 class="kicker sec-title">Confidence breakdown</h3>
				<div class="conf-card">
					<div class="conf-top">
						<ConfidenceMeter {conf} variant="bars" size="lg" />
						<div class="conf-grade">
							<span class="conf-label">{conf.tierLabel}</span>
							<span class="conf-sub">Strength {conf.bars} of 5</span>
						</div>
						<div class="conf-score">
							<span class="num score-n">{conf.score}</span>
							<span class="num score-d">/100</span>
						</div>
					</div>
					<div class="score-track" aria-hidden="true"><span style:width="{conf.score}%"></span></div>
					<dl class="conf-rows">
						<div><dt>Epistemic grade</dt><dd>{GRADE_LABEL[conf.epistemic]}</dd></div>
						<div><dt>Research status</dt><dd>{STATUS_LABEL[conf.researchStatus]}</dd></div>
						<div><dt>Researcher confidence</dt><dd>{CONFIDENCE_WORD[conf.confidence] ?? conf.confidence}</dd></div>
						<div><dt>Sources cited</dt><dd class="num">{conf.sourceCount}</dd></div>
						<div><dt>Evidence on file</dt><dd class="num">{conf.mediaCount}</dd></div>
						<div>
							<dt>Contradictions</dt>
							<dd class={[conf.hasContradictions && 'accent']}>
								{conf.hasContradictions ? `${profile.contradictions.length} on record` : 'None on record'}
							</dd>
						</div>
					</dl>
				</div>
			</section>
		{/if}

		{#if sig}
			<section class="sec">
				<h3 class="kicker sec-title">Historical significance</h3>
				<div class="sig-card sig-card--{sig.tier}">
					<p class="sig-reason serif">{sig.reason}</p>
					<p class="num sig-score">Significance {sig.score}/100{#if sig.storyCount > 0}&ensp;·&ensp;{sig.storyCount} {sig.storyCount === 1 ? 'story' : 'stories'}{/if}</p>
				</div>
			</section>
		{/if}

		{#if person.summary}
			<section class="sec">
				<h3 class="kicker sec-title">Biography</h3>
				<p class="prose bio">{person.summary}</p>
			</section>
		{/if}

		{#if !person.isRedactedPlaceholder}
			<section class="sec">
				<h3 class="kicker sec-title">Vital record</h3>
				<dl class="facts">
					<div>
						<dt>Born</dt>
						<dd>
							<span class="num">{person.birth?.raw ?? '—'}</span>
							{#if profile.birthPlace}
								<button type="button" class="place-link" onclick={() => showPlace(profile.birthPlace)}>
									{shortPlace(profile.birthPlace.canonicalName, 3)}
								</button>
							{/if}
						</dd>
					</div>
					<div>
						<dt>Died</dt>
						<dd>
							<span class="num">{person.isLiving ? 'Living' : (person.death?.raw ?? '—')}</span>
							{#if profile.deathPlace}
								<button type="button" class="place-link" onclick={() => showPlace(profile.deathPlace)}>
									{shortPlace(profile.deathPlace.canonicalName, 3)}
								</button>
							{/if}
						</dd>
					</div>
					{#if profile.burialPlace}
						<div>
							<dt>Buried</dt>
							<dd>
								<button type="button" class="place-link" onclick={() => showPlace(profile.burialPlace)}>
									{shortPlace(profile.burialPlace.canonicalName, 3)}
								</button>
							</dd>
						</div>
					{/if}
					{#if person.occupation}
						<div><dt>Occupation</dt><dd>{person.occupation}</dd></div>
					{/if}
					{#if person.nameVariants && person.nameVariants.length > 0}
						<div><dt>Also recorded as</dt><dd>{person.nameVariants.join(' · ')}</dd></div>
					{/if}
				</dl>
			</section>
		{/if}

		{#if person.warmWith}
			<section class="sec">
				<h3 class="kicker sec-title">Research lead</h3>
				<p class="lead-text">{person.warmWith}</p>
			</section>
		{/if}

		{#if profile.parents.length + profile.spouses.length + profile.children.length + profile.siblings.length > 0}
			<section class="sec">
				<h3 class="kicker sec-title">Family</h3>
				{#each [{ label: 'Parents', list: profile.parents }, { label: 'Spouses', list: profile.spouses }, { label: 'Children', list: profile.children }] as group (group.label)}
					{#if group.list.length > 0}
						<div class="family-group">
							<p class="family-label">{group.label} <span class="num">{group.list.length}</span></p>
							{#each group.list as rel (rel.person.id)}
								<PersonLine
									person={rel.person}
									note={rel.kind === 'biological_parent' || rel.kind === 'spouse'
										? undefined
										: rel.kind.replace('_', ' ')}
									onpick={pickRelative}
								/>
							{/each}
						</div>
					{/if}
				{/each}
				{#if profile.siblings.length > 0}
					<div class="family-group">
						<p class="family-label">Siblings <span class="num">{profile.siblings.length}</span></p>
						{#each profile.siblings as sibling (sibling.id)}
							<PersonLine person={sibling} onpick={pickRelative} />
						{/each}
					</div>
				{/if}
			</section>
		{/if}

		{#if profile.events.length > 0}
			<section class="sec">
				<h3 class="kicker sec-title">Life events <span class="num">{profile.events.length}</span></h3>
				<ol class="events">
					{#each events as event (event.id)}
						<li>
							<span class="num ev-year">{event.year ?? '—'}</span>
							<span class="ev-body">
								<span class="ev-kind">{EVENT_LABEL[event.kind]}</span>
								<span class="ev-text">
									{event.placeLabel ?? shortPlace(event.place?.canonicalName, 3) ?? event.description ?? ''}
								</span>
								<span class="num ev-raw">{event.dateRaw}</span>
							</span>
						</li>
					{/each}
				</ol>
				{#if profile.events.length > 7}
					<button type="button" class="btn btn--sm btn--ghost fold" onclick={() => (showAllEvents = !showAllEvents)}>
						{showAllEvents ? 'Show fewer' : `Show all ${profile.events.length} events`}
					</button>
				{/if}
			</section>
		{/if}

		{#if profile.media.length > 0}
			<section class="sec">
				<h3 class="kicker sec-title">Evidence <span class="num">{profile.media.length}</span></h3>
				<div class="thumbs">
					{#each profile.media.slice(0, 8) as item, i (item.id)}
						<button
							type="button"
							class="thumb"
							aria-label="Open {prettyCaption(item.caption)}"
							onclick={() => ui.openLightbox(profile.media, i)}
						>
							{#if isPdf(item)}
								<span class="thumb-pdf"><Icon name="file" size={20} /><span class="num">PDF</span></span>
							{:else}
								<img class="media-outline" src={item.src} alt="" loading="lazy" decoding="async" />
							{/if}
						</button>
					{/each}
				</div>
				{#if profile.media.length > 8}
					<button
						type="button"
						class="btn btn--sm btn--ghost fold"
						onclick={() => {
							ui.evidencePersonId = person.id;
							ui.go('evidence');
						}}
					>
						All {profile.media.length} items in the evidence gallery
					</button>
				{/if}
			</section>
		{/if}

		{#if profile.mysteries.length > 0}
			<section class="sec">
				<h3 class="kicker sec-title">Open mysteries <span class="num">{profile.mysteries.length}</span></h3>
				{#each profile.mysteries as mystery (mystery.id)}
					<div class="mystery">
						<p class="mystery-prompt serif">{mystery.prompt}</p>
						<p class="mystery-unlock"><em>What would unlock it —</em> {mystery.whatWouldUnlock}</p>
						<button
							type="button"
							class="btn btn--sm"
							onclick={() => ui.openIntake('submit-document', { personId: person.id, mysteryId: mystery.id })}
						>
							<Icon name="upload" size={13} />
							Help us solve this
						</button>
					</div>
				{/each}
			</section>
		{/if}

		{#if profile.contradictions.length > 0}
			<section class="sec">
				<h3 class="kicker sec-title">Audit catches <span class="num">{profile.contradictions.length}</span></h3>
				{#each profile.contradictions as record (record.id)}
					<div class="catch">
						<div class="catch-head">
							<span class="catch-title">{record.title}</span>
							<span class={['tag', record.status === 'open' && 'tag--accent']}>{record.status}</span>
						</div>
						<p class="catch-claim">{record.claim}</p>
						<p class="catch-res"><Icon name="arrow-right" size={12} /> {record.resolution}</p>
					</div>
				{/each}
			</section>
		{/if}

		{#if profile.stories.length > 0}
			<section class="sec">
				<h3 class="kicker sec-title">Appears in</h3>
				{#each profile.stories as story (story.id)}
					<button
						type="button"
						class="story-link"
						onclick={() => {
							ui.storiesTab = 'stories';
							archiveStore.selectStory(story.id);
							ui.go('stories');
							ui.dossierExpanded = false;
						}}
					>
						<span class="serif story-title">{story.title}</span>
						<span class="num story-era">{story.era}</span>
						<Icon name="arrow-up-right" size={14} />
					</button>
				{/each}
			</section>
		{/if}

		{#if profile.sources.length > 0}
			<section class="sec">
				<h3 class="kicker sec-title">Sources <span class="num">{profile.sources.length}</span></h3>
				<ol class="sources">
					{#each sources as source, i (source.id)}
						<li>
							<span class="num src-n">{String(i + 1).padStart(2, '0')}</span>
							<span class="src-body">
								<span class="src-title">{sourceHeading(source.title, source.citation, source.url)}</span>
								{#if source.url}
									<a class="src-cite link num" href={source.url} target="_blank" rel="noopener noreferrer">
										{hostOf(source.url)}{pathOf(source.url)}
									</a>
								{:else if source.citation !== source.title}
									<span class="src-cite">{source.citation}</span>
								{/if}
							</span>
							<span class="tag">{SOURCE_TIER_LABEL[source.tier]}</span>
						</li>
					{/each}
				</ol>
				{#if profile.sources.length > 5}
					<button type="button" class="btn btn--sm btn--ghost fold" onclick={() => (showAllSources = !showAllSources)}>
						{showAllSources ? 'Show fewer' : `Show all ${profile.sources.length} sources`}
					</button>
				{/if}
			</section>
		{/if}
	</div>

	{#if !person.isRedactedPlaceholder && archiveStore.sourceKind !== 'local-file'}
		<footer class="collab">
			<p class="kicker collab-title">Know something we don't?</p>
			<div class="collab-row">
				<button type="button" class="btn btn--sm" onclick={() => ui.openIntake('submit-document', { personId: person.id })}>
					<Icon name="upload" size={14} />
					Contribute document
				</button>
				<button type="button" class="btn btn--sm" onclick={() => ui.openIntake('dispute', { personId: person.id })}>
					<Icon name="flag" size={14} />
					Dispute a fact
				</button>
				<button type="button" class="btn btn--sm" onclick={() => ui.openIntake('suggest-node', { personId: person.id })}>
					<Icon name="user-plus" size={14} />
					Suggest relative
				</button>
			</div>
		</footer>
	{/if}
</aside>

<style>
	.dossier {
		position: relative;
		z-index: 20;
		display: flex;
		flex-direction: column;
		flex: none;
		width: var(--dossier-w);
		min-height: 0;
		border-left: 1px solid var(--line);
		background: var(--surface);
	}
	.peek {
		flex: none;
	}
	.grab {
		display: none;
	}
	.head {
		padding: 16px 22px 14px;
	}
	.head-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		min-height: 32px;
	}
	.head-top .kicker {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.head-tools {
		display: flex;
		gap: 2px;
		margin-right: -8px;
	}
	.expand-btn {
		display: none;
	}
	.ident {
		margin-top: 8px;
	}
	.ident.has-portrait {
		display: flex;
		align-items: center;
		gap: 16px;
	}
	.ident-text {
		min-width: 0;
	}
	.name {
		font-size: 31px;
		line-height: 1.06;
	}
	.has-portrait .name {
		font-size: 27px;
	}
	.vitals {
		display: flex;
		flex-wrap: wrap;
		gap: 0 7px;
		margin-top: 9px;
		font-size: 12.5px;
		color: var(--ink-2);
	}
	.dot {
		color: var(--ink-3);
	}
	.kin {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		margin-top: 9px;
		font-size: 13px;
		line-height: 1.35;
		color: var(--ink-2);
	}
	.kin:empty {
		display: none;
	}
	.kin :global(svg) {
		margin-top: 2px;
		color: var(--accent);
	}
	.kin strong {
		font-weight: 600;
		color: var(--ink);
	}
	.head-meter {
		display: none;
	}

	.actions {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
		padding: 0 22px 16px;
		border-bottom: 1px solid var(--line);
	}

	.body {
		flex: 1;
		min-height: 0;
		padding: 0 22px 8px;
	}
	.sec {
		padding: 20px 0;
		border-bottom: 1px solid var(--line);
	}
	.sec:last-child {
		border-bottom: 0;
	}
	.sec-title {
		display: flex;
		align-items: baseline;
		gap: 8px;
		margin-bottom: 12px;
	}
	.sec-title .num {
		color: var(--ink-3);
		opacity: 0.8;
	}

	/* Confidence */
	.conf-card {
		border: 1px solid var(--line-strong);
		border-radius: var(--r-md);
		padding: 14px 14px 6px;
	}
	.conf-top {
		display: flex;
		align-items: center;
		gap: 14px;
	}
	.conf-grade {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}
	.conf-label {
		font-size: 16px;
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	.conf-sub {
		font-size: 12px;
		color: var(--ink-3);
	}
	.conf-score {
		margin-left: auto;
		display: flex;
		align-items: baseline;
		gap: 2px;
	}
	.score-n {
		font-size: 30px;
		letter-spacing: -0.04em;
		line-height: 1;
	}
	.score-d {
		font-size: 11px;
		color: var(--ink-3);
	}
	.score-track {
		height: 2px;
		margin: 14px 0 4px;
		background: var(--line);
	}
	.score-track span {
		display: block;
		height: 2px;
		background: var(--ink);
	}
	.conf-rows > div {
		display: flex;
		justify-content: space-between;
		gap: 16px;
		padding: 7px 0;
		border-top: 1px solid var(--line);
		font-size: 12.5px;
	}
	.conf-rows > div:first-child {
		border-top: 0;
	}
	.conf-rows dt {
		color: var(--ink-3);
	}
	.conf-rows dd {
		font-weight: 500;
		text-align: right;
	}

	/* Significance */
	.sig-card {
		padding-left: 14px;
		border-left: 1px solid var(--line-strong);
	}
	.sig-card--1 {
		border-left: 3px solid var(--accent);
	}
	.sig-card--2 {
		border-left: 2px solid var(--accent-quiet);
	}
	.sig-reason {
		font-size: 17px;
		font-style: italic;
		line-height: 1.38;
		text-wrap: pretty;
	}
	.sig-score {
		margin-top: 6px;
		font-size: 10.5px;
		color: var(--ink-3);
	}

	.protected {
		display: flex;
		align-items: flex-start;
		gap: 10px;
		font-size: 13px;
		line-height: 1.5;
		color: var(--ink-2);
	}
	.protected :global(svg) {
		flex: none;
		margin-top: 2px;
	}
	.protected-body {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
		min-width: 0;
		text-wrap: pretty;
	}
	.protected-hint {
		color: var(--ink-3);
	}
	.protected-hint .num {
		font-size: 11.5px;
		padding: 1px 4px;
		border-radius: 3px;
		background: var(--sunken);
		color: var(--ink);
		white-space: nowrap;
	}
	.protected-btn {
		margin-top: 2px;
	}

	.bio {
		font-size: 16.5px;
	}
	.lead-text {
		font-size: 13.5px;
		line-height: 1.55;
		color: var(--ink-2);
		text-wrap: pretty;
	}

	.facts > div {
		display: grid;
		grid-template-columns: 108px minmax(0, 1fr);
		gap: 12px;
		padding: 7px 0;
		border-top: 1px solid var(--line);
		font-size: 13px;
	}
	.facts > div:first-child {
		border-top: 0;
		padding-top: 0;
	}
	.facts dt {
		color: var(--ink-3);
	}
	.facts dd {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 2px;
		min-width: 0;
	}
	.facts .num {
		font-size: 12.5px;
	}
	.place-link {
		font-size: 13px;
		text-align: left;
		color: var(--ink-2);
		text-decoration: underline;
		text-decoration-color: var(--line-strong);
		text-underline-offset: 3px;
		transition: color 150ms ease-out;
	}

	.family-group + .family-group {
		margin-top: 12px;
	}
	.family-label {
		font-size: 12px;
		font-weight: 500;
		color: var(--ink-3);
		margin-bottom: 2px;
	}
	.family-label .num {
		font-size: 10.5px;
	}

	.events li {
		display: grid;
		grid-template-columns: 44px minmax(0, 1fr);
		gap: 12px;
		padding: 7px 0;
		border-top: 1px solid var(--line);
	}
	.events li:first-child {
		border-top: 0;
		padding-top: 0;
	}
	.ev-year {
		font-size: 12.5px;
		font-weight: 500;
	}
	.ev-body {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 2px 8px;
		min-width: 0;
		font-size: 13px;
	}
	.ev-kind {
		font-weight: 500;
	}
	.ev-text {
		color: var(--ink-2);
	}
	.ev-raw {
		width: 100%;
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.fold {
		margin: 8px 0 0 -9px;
		color: var(--ink-2);
	}

	.thumbs {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 6px;
	}
	.thumb {
		position: relative;
		aspect-ratio: 1;
		border-radius: var(--r-xs);
		overflow: hidden;
		background: var(--sunken);
		transition: scale 150ms ease-out;
	}
	.thumb:not(:disabled):active {
		scale: 0.96;
	}
	.thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		border-radius: var(--r-xs);
	}
	.thumb-pdf {
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 5px;
		width: 100%;
		height: 100%;
		border: 1px solid var(--line);
		border-radius: var(--r-xs);
		color: var(--ink-3);
		font-size: 9.5px;
		letter-spacing: 0.08em;
	}

	.mystery + .mystery,
	.catch + .catch {
		margin-top: 14px;
		padding-top: 14px;
		border-top: 1px solid var(--line);
	}
	.mystery-prompt {
		font-size: 17px;
		line-height: 1.3;
	}
	.mystery-unlock {
		margin: 6px 0 10px;
		font-size: 13px;
		line-height: 1.5;
		color: var(--ink-2);
	}
	.mystery-unlock em {
		font-family: var(--font-serif);
		font-size: 14px;
		color: var(--ink);
	}
	.catch-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
	}
	.catch-title {
		font-size: 13.5px;
		font-weight: 600;
	}
	.catch-claim {
		margin-top: 5px;
		font-size: 13px;
		line-height: 1.5;
		color: var(--ink-2);
	}
	.catch-res {
		display: flex;
		gap: 6px;
		margin-top: 5px;
		font-size: 12.5px;
		line-height: 1.45;
		color: var(--ink-3);
	}
	.catch-res :global(svg) {
		margin-top: 3px;
	}

	.story-link {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: baseline;
		gap: 10px;
		width: 100%;
		min-height: 44px;
		padding: 8px 0;
		border-top: 1px solid var(--line);
		text-align: left;
	}
	.story-link:first-of-type {
		border-top: 0;
	}
	.story-title {
		font-size: 16.5px;
		line-height: 1.25;
	}
	.story-era {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.story-link :global(svg) {
		align-self: center;
		color: var(--ink-3);
	}

	.sources li {
		display: grid;
		grid-template-columns: 20px minmax(0, 1fr) auto;
		align-items: start;
		gap: 10px;
		padding: 8px 0;
		border-top: 1px solid var(--line);
	}
	.sources li:first-child {
		border-top: 0;
		padding-top: 0;
	}
	.src-n {
		font-size: 10.5px;
		color: var(--ink-3);
		padding-top: 2px;
	}
	.src-body {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.src-title {
		font-size: 13px;
		font-weight: 500;
		overflow-wrap: anywhere;
	}
	.src-cite {
		font-size: 11.5px;
		color: var(--ink-3);
		overflow-wrap: anywhere;
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.collab {
		flex: none;
		padding: 12px 22px 14px;
		border-top: 1px solid var(--line);
		background: var(--surface);
	}
	.collab-title {
		margin-bottom: 9px;
	}
	.collab-row {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 6px;
	}
	.collab-row .btn:first-child {
		grid-column: 1 / -1;
	}

	@media (hover: hover) and (pointer: fine) {
		.place-link:hover {
			color: var(--ink);
		}
		.story-link:hover .story-title {
			text-decoration: underline;
			text-decoration-color: var(--line-strong);
			text-underline-offset: 3px;
		}
	}

	@media (max-width: 1180px) and (min-width: 900px) {
		.dossier {
			--dossier-w: 400px;
		}
	}

	/* --- Phone: a bottom sheet that peeks, then opens to full height. --- */
	@media (max-width: 899px) {
		.dossier {
			position: fixed;
			left: 0;
			right: 0;
			bottom: var(--tabbar-h);
			z-index: 30;
			width: auto;
			height: calc(100dvh - var(--tabbar-h) - var(--header-h) - 10px);
			border-left: 0;
			border-radius: 14px 14px 0 0;
			box-shadow: var(--shadow-modal);
			translate: 0 calc(100% - var(--peek) + var(--drag));
			transition: translate 450ms var(--ease);
		}
		.dossier.expanded {
			translate: 0 var(--drag);
		}
		.dossier.dragging {
			transition: none;
		}
		.grab {
			display: grid;
			place-items: center;
			height: 22px;
			touch-action: none;
			cursor: grab;
		}
		.grabber {
			width: 36px;
			height: 4px;
			border-radius: 2px;
			background: var(--line-strong);
		}
		.head {
			padding: 0 16px 10px;
		}
		.head-top {
			min-height: 36px;
		}
		.head-tools {
			margin-right: -10px;
		}
		.expand-btn {
			display: inline-grid;
		}
		.ident {
			margin-top: 0;
		}
		.ident.has-portrait {
			gap: 12px;
			--portrait-w: 44px;
		}
		.expanded .ident.has-portrait {
			--portrait-w: 60px;
		}
		.name,
		.has-portrait .name {
			font-size: 24px;
			overflow: hidden;
			text-overflow: ellipsis;
			white-space: nowrap;
		}
		.expanded .name {
			white-space: normal;
			font-size: 27px;
		}
		.vitals {
			margin-top: 5px;
		}
		.kin {
			display: none;
		}
		.expanded .kin {
			display: flex;
		}
		.head-meter {
			display: block;
			margin-top: 8px;
		}
		.actions {
			padding: 0 16px 12px;
		}
		.body {
			padding: 0 16px 8px;
		}
		.dossier:not(.expanded) .body,
		.dossier:not(.expanded) .collab {
			visibility: hidden;
		}
		.collab {
			padding: 10px 16px calc(12px + env(safe-area-inset-bottom, 0px));
		}
		.collab-title {
			display: none;
		}
		.collab-row {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
		.collab-row .btn:first-child {
			grid-column: auto;
		}
		.collab-row .btn {
			flex-direction: column;
			height: auto;
			min-height: 52px;
			padding: 7px 4px;
			gap: 4px;
			font-size: 11px;
			white-space: normal;
			line-height: 1.15;
			text-align: center;
		}
	}

	@media (max-width: 899px) and (prefers-reduced-motion: reduce) {
		.dossier {
			transition: none;
		}
	}
</style>
