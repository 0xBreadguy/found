<script lang="ts" module>
	/** The opening sweep is a first-sight flourish: once per session, not per tab visit. */
	let swept = false;
</script>

<script lang="ts">
	import { onMount } from 'svelte';
	import type { PublicPerson } from '@found/core/schema';
	import type { NodeConfidenceStrength } from '$lib/engine';
	import ConfidenceMeter from './ConfidenceMeter.svelte';
	import Icon from './Icon.svelte';
	import TierMark from './TierMark.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { cleanName, fmtInt, genLabel, lifespan, yearOf, type Tier } from '$lib/ui/format';
	import { confFor, sigFor } from '$lib/ui/research';

	/**
	 * Every dated life in the archive as one hairline on a shared time axis,
	 * the earliest ancestor at the foot. The two channels of the design system
	 * are the whole encoding: ink weight is confidence, rubric is significance.
	 */
	interface Life {
		person: PublicPerson;
		name: string;
		/** Drawn extent in years. A life with one known date is a short dashed stub. */
		from: number;
		to: number;
		known: 'both' | 'birth' | 'death';
		order: number;
		tier: Tier | null;
		score: number;
		conf: NodeConfidenceStrength;
	}

	const THIS_YEAR = new Date().getFullYear();
	const plausible = (year: number | undefined) =>
		year !== undefined && Number.isFinite(year) && year > 0 && year <= THIS_YEAR + 1 ? year : undefined;

	const lives = $derived.by<Life[]>(() => {
		const out: Life[] = [];
		for (const person of archiveStore.bundle?.people ?? []) {
			if (person.isLiving || person.isRedactedPlaceholder) continue;
			const born = plausible(yearOf(person.birth));
			const died = plausible(yearOf(person.death));
			if (born === undefined && died === undefined) continue;
			let from = born ?? died!;
			let to = died ?? born!;
			if (to < from) [from, to] = [to, from];
			const sig = sigFor(person.id);
			out.push({
				person,
				name: cleanName(person.displayName),
				from,
				to,
				known: born !== undefined && died !== undefined ? 'both' : born !== undefined ? 'birth' : 'death',
				// A death-only record still belongs among its own generation.
				order: born ?? died! - 60,
				tier: sig?.tier ?? null,
				score: sig?.score ?? 0,
				conf: confFor(person)
			});
		}
		return out.sort((a, b) => b.order - a.order || b.to - a.to);
	});
	const count = $derived(lives.length);
	const hasNotable = $derived(lives.some((life) => life.tier === 1 || life.tier === 2));
	const span = $derived.by<[number, number]>(() => {
		let lo = Infinity;
		let hi = -Infinity;
		for (const life of lives) {
			if (life.from < lo) lo = life.from;
			if (life.to > hi) hi = life.to;
		}
		return [lo, hi];
	});

	// --- Geometry ---

	const PAD_TOP = 8;
	const PAD_BOTTOM = 24;
	/** Small trees keep hairline spacing instead of stretching five lives over the plate. */
	const MAX_PITCH = 12;
	const STUB = 9;

	let w = $state(0);
	let h = $state(0);
	const narrow = $derived(w < 640);
	const wantHeight = $derived(Math.max(148, count * MAX_PITCH + PAD_TOP + PAD_BOTTOM));
	const pitch = $derived(count ? Math.min(MAX_PITCH, (h - PAD_TOP - PAD_BOTTOM) / count) : 1);
	const top0 = $derived(h - PAD_BOTTOM - count * pitch);
	const weight = $derived(pitch >= 10 ? 2 : pitch >= 4.5 ? 1.5 : 1);

	const domain = $derived.by<[number, number]>(() => {
		const [lo, hi] = span;
		const pad = Math.max(2, (hi - lo) * 0.012);
		return [lo - pad, hi + pad];
	});
	const x = (year: number) => 1 + ((year - domain[0]) / (domain[1] - domain[0])) * (w - 2);
	const y = (i: number) => Math.round((top0 + (i + 0.5) * pitch) * 2) / 2;
	const x1 = (life: Life) => (life.known === 'death' ? x(life.to) - STUB : x(life.from));
	const x2 = (life: Life) =>
		life.known === 'birth' ? x(life.from) + STUB : Math.max(x(life.to), x(life.from) + 2);

	const ticks = $derived.by(() => {
		const years = domain[1] - domain[0];
		const minGap = narrow ? 58 : 84;
		const step = [10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => (s / years) * w >= minGap) ?? 1000;
		const out: Array<{ year: number; x: number; anchor: 'start' | 'middle' | 'end' }> = [];
		for (let year = Math.ceil(domain[0] / step) * step; year <= domain[1]; year += step) {
			const px = x(year);
			out.push({ year, x: px, anchor: px < 18 ? 'start' : px > w - 18 ? 'end' : 'middle' });
		}
		return out;
	});

	// --- Marquee callouts ---
	// Names sit in the empty field beside the sweep of lines — below-right of it
	// for early ancestors, above-left for recent ones — spread so none collide,
	// and never past the plate's edge.

	interface Callout {
		life: Life;
		side: 'right' | 'left';
		x0: number;
		y0: number;
		lx: number;
		ly: number;
		max: number;
		/** No tier I or II exists: the earliest life is named in plain ink instead. */
		plain: boolean;
	}

	const callouts = $derived.by<Callout[]>(() => {
		if (w <= 0 || h <= 0 || count === 0) return [];
		const gap = narrow ? 22 : 26;
		const cap = Math.min(narrow ? 3 : 6, Math.max(1, Math.floor((h - PAD_BOTTOM - 6) / gap)));
		const indexed = lives.map((life, i) => ({ life, i }));
		const byScore = (a: { life: Life }, b: { life: Life }) => b.life.score - a.life.score;

		let picks = indexed.filter((e) => e.life.tier === 1).sort(byScore).slice(0, cap);
		// A thin marquee is topped up with the strongest turning points.
		const floorCount = Math.min(cap, narrow ? 2 : 3);
		if (picks.length < floorCount) {
			picks = picks.concat(
				indexed.filter((e) => e.life.tier === 2).sort(byScore).slice(0, floorCount - picks.length)
			);
		}
		const plain = picks.length === 0;
		if (plain) picks = [indexed[count - 1]!];

		const rowsNear = (py: number): [number, number] => [
			Math.max(0, Math.floor((py - 12 - top0) / pitch)),
			Math.min(count - 1, Math.ceil((py + 12 - top0) / pitch))
		];
		const offset = narrow ? 14 : 26;
		const out: Callout[] = [];
		let floorRight = h - PAD_BOTTOM - 9;
		let floorLeft = h - PAD_BOTTOM - 9;

		for (const { life, i } of picks.sort((a, b) => b.i - a.i)) {
			const y0 = y(i);
			const width = life.name.length * (life.tier === 1 ? 8.4 : 7.2) + 18 + (narrow ? 0 : 92);
			const need = Math.min(width, 132);

			const ry = Math.min(floorRight, y0);
			let edge = x2(life);
			const [ra, rb] = rowsNear(ry);
			for (let k = ra; k <= rb; k++) edge = Math.max(edge, x2(lives[k]!));
			const rx = edge + offset;
			const roomRight = w - rx - 2;

			const ly = Math.min(floorLeft, y0);
			let lead = x1(life);
			const [la, lb] = rowsNear(ly);
			for (let k = la; k <= lb; k++) lead = Math.min(lead, x1(lives[k]!));
			const lx = lead - offset;
			const roomLeft = lx - 2;

			if (ry >= 11 && (roomRight >= need || roomRight >= roomLeft) && roomRight >= 72) {
				out.push({ life, side: 'right', x0: x2(life), y0, lx: rx, ly: ry, max: roomRight, plain });
				floorRight = ry - gap;
			} else if (ly >= 11 && roomLeft >= 72) {
				out.push({ life, side: 'left', x0: x1(life), y0, lx, ly, max: roomLeft, plain });
				floorLeft = ly - gap;
			}
		}
		return out;
	});

	// --- Pointer ---

	let hover = $state<number | null>(null);
	/** Touch has no hover: a tap pins the nearest life, a second tap opens it. */
	let pinned = $state<number | null>(null);
	let pointerX = $state(0);
	let lastPointer = 'mouse';
	let plateEl: HTMLDivElement | null = $state(null);

	const active = $derived(pinned ?? hover);
	const activeLife = $derived(active === null ? null : (lives[active] ?? null));

	// A new archive (or a re-sort) invalidates any index held from the old one.
	$effect(() => {
		void lives;
		hover = null;
		pinned = null;
	});

	function locate(event: PointerEvent | MouseEvent): number | null {
		const box = (event.currentTarget as SVGElement).getBoundingClientRect();
		const px = event.clientX - box.left;
		const row = Math.round((event.clientY - box.top - top0) / pitch - 0.5);
		pointerX = px;
		const coarse = lastPointer !== 'mouse';
		const reach = Math.ceil((coarse ? 22 : 10) / pitch);
		let best: number | null = null;
		let bestDistance = coarse ? 26 : 14;
		for (let i = Math.max(0, row - reach); i <= Math.min(count - 1, row + reach); i++) {
			const life = lives[i]!;
			const dx = Math.max(0, x1(life) - px, px - x2(life));
			const distance = Math.abs(i - row) * pitch + dx;
			if (distance < bestDistance) {
				bestDistance = distance;
				best = i;
			}
		}
		return best;
	}

	function onClick(event: MouseEvent) {
		const i = locate(event);
		if (lastPointer === 'mouse') {
			if (i !== null) ui.openPerson(lives[i]!.person.id, { expand: true });
			return;
		}
		pinned = i;
	}

	function onWindowPointerDown(event: PointerEvent) {
		if (pinned !== null && plateEl && !plateEl.contains(event.target as Node)) pinned = null;
	}

	const tipBelow = $derived(active !== null && y(active) < (pinned !== null ? 150 : 104));
	const tipX = $derived(Math.max(8, Math.min(w - 8, pointerX)));
	const tipFlip = $derived(tipX > w - 250);

	// --- First-sight sweep ---

	const sweep = !swept;
	onMount(() => {
		swept = true;
	});

	const OPACITY = [0, 0.2, 0.32, 0.5, 0.72, 0.95];
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

{#if count >= 3}
	<section class="lifelines" aria-label="Lifespans across the archive">
		<header class="head">
			<p class="kicker">
				Lifelines&ensp;·&ensp;{fmtInt(count)} dated lives&ensp;·&ensp;<span class="num">{span[0]}–{span[1]}</span>
			</p>
			<p class="key" aria-hidden="true">
				<span><i class="k k--strong"></i>Verified</span>
				<span><i class="k k--weak"></i>Thin evidence</span>
				<span><i class="k k--open"></i>One date known</span>
				{#if hasNotable}<span><i class="k k--rubric"></i>Tier I · II</span>{/if}
			</p>
		</header>

		<div
			class={['plate', sweep && 'sweep']}
			style:--want="{wantHeight}px"
			bind:this={plateEl}
			bind:clientWidth={w}
			bind:clientHeight={h}
		>
			{#if w > 0 && h > 0}
				<!-- Every life drawn here is also a row in the ledger and, for the notable, a button below. -->
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
				<svg
					class={[activeLife && 'hot']}
					width={w}
					height={h}
					role="img"
					aria-label="{count} dated lives from {span[0]} to {span[1]}, drawn as lines on a time axis with the earliest ancestor at the foot. Darker lines rest on stronger evidence; vermilion lines are tier I and II figures."
					onpointerdown={(e) => (lastPointer = e.pointerType)}
					onpointermove={(e) => {
						if (e.pointerType === 'mouse') {
							lastPointer = 'mouse';
							hover = locate(e);
						}
					}}
					onpointerleave={() => (hover = null)}
					onclick={onClick}
				>
					<g class="axis">
						{#each ticks as tick (tick.year)}
							<line x1={tick.x} x2={tick.x} y1={0} y2={h - PAD_BOTTOM + 5} />
							<text x={tick.x} y={h - 6} text-anchor={tick.anchor}>{tick.year}</text>
						{/each}
						<line class="base" x1={0} x2={w} y1={h - PAD_BOTTOM + 0.5} y2={h - PAD_BOTTOM + 0.5} />
					</g>
					<g class="lives" style:--weight="{weight}px">
						{#each lives as life, i (life.person.id)}
							<line
								class={[life.tier === 1 && 't1', life.tier === 2 && 't2', i === active && 'on']}
								x1={x1(life)}
								x2={x2(life)}
								y1={y(i)}
								y2={y(i)}
								stroke-dasharray={life.known === 'both' ? undefined : '2 2'}
								style:--o={OPACITY[life.conf.bars]}
							/>
						{/each}
					</g>
					<g class={['leaders', callouts[0]?.plain && 'plain']}>
						{#each callouts as c (c.life.person.id)}
							<path
								d={c.side === 'right'
									? `M${c.x0 + 3} ${c.y0}L${c.lx - 6} ${c.ly}`
									: `M${c.x0 - 3} ${c.y0}L${c.lx + 6} ${c.ly}`}
							/>
						{/each}
					</g>
				</svg>

				{#each callouts as c (c.life.person.id)}
					<button
						type="button"
						class={['callout', `callout--${c.side}`, c.life.tier === 1 && 'marquee', c.plain && 'plain']}
						style:left={c.side === 'right' ? `${c.lx}px` : undefined}
						style:right={c.side === 'left' ? `${w - c.lx}px` : undefined}
						style:top="{c.ly}px"
						style:max-width="{c.max}px"
						onclick={() => ui.openPerson(c.life.person.id, { expand: true })}
					>
						{#if c.life.tier === 1 || c.life.tier === 2}
							<TierMark tier={c.life.tier} size={9} />
						{/if}
						<span class="who truncate">{c.life.name}</span>
						{#if !narrow}<span class="when num">{c.plain ? 'earliest · ' : ''}{lifespan(c.life.person)}</span>{/if}
					</button>
				{/each}

				{#if activeLife && active !== null}
					{#snippet tipBody()}
						<span class="tip-name">
							{#if activeLife.tier === 1 || activeLife.tier === 2}<TierMark tier={activeLife.tier} size={9} />{/if}
							<strong>{activeLife.name}</strong>
						</span>
						<span class="tip-meta num">{genLabel(activeLife.person.generation)} · {lifespan(activeLife.person)}</span>
						<ConfidenceMeter conf={activeLife.conf} variant="full" size="sm" />
					{/snippet}
					{#if pinned !== null}
						<button
							type="button"
							class={['tip tip--pinned', tipFlip && 'flip', tipBelow && 'below']}
							style:left="{tipX}px"
							style:top="{y(active)}px"
							onclick={() => ui.openPerson(activeLife.person.id, { expand: true })}
						>
							{@render tipBody()}
							<span class="tip-open">Open dossier <Icon name="arrow-right" size={12} /></span>
						</button>
					{:else}
						<div
							class={['tip', tipFlip && 'flip', tipBelow && 'below']}
							style:left="{tipX}px"
							style:top="{y(active)}px"
							role="tooltip"
						>
							{@render tipBody()}
						</div>
					{/if}
				{/if}
			{/if}
		</div>
	</section>
{/if}

<style>
	.lifelines {
		padding-bottom: 6px;
	}
	.head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 6px 24px;
		padding-bottom: 10px;
	}
	.key {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 16px;
		font-size: 11.5px;
		color: var(--ink-3);
	}
	.key span {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		white-space: nowrap;
	}
	.k {
		display: block;
		width: 18px;
		height: 0;
		border-top: 1.5px solid var(--ink);
	}
	.k--weak {
		opacity: 0.26;
	}
	.k--open {
		width: 16px;
		border-top-style: dashed;
		opacity: 0.6;
	}
	.k--rubric {
		border-top: 2.5px solid var(--accent);
	}

	.plate {
		position: relative;
		width: 100%;
		height: min(var(--want), clamp(240px, 40dvh, 400px));
		/* Callouts are clamped in script; this is the belt to those braces. Only the
		   inline axis is clipped, so a tooltip may still rise above a shallow plate. */
		overflow-x: clip;
	}
	svg {
		display: block;
		max-width: none;
		cursor: default;
		touch-action: pan-y;
		-webkit-tap-highlight-color: transparent;
	}
	.hot {
		cursor: pointer;
	}
	.axis line {
		stroke: var(--line);
	}
	.axis .base {
		stroke: var(--ink);
	}
	.axis text {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-variant-numeric: tabular-nums;
		letter-spacing: 0.04em;
		fill: var(--ink-3);
	}

	.lives line {
		stroke: var(--ink);
		stroke-width: var(--weight);
		opacity: var(--o);
	}
	.lives .t2 {
		stroke: var(--accent);
		opacity: 0.62;
	}
	.lives .t1 {
		stroke: var(--accent);
		stroke-width: calc(var(--weight) + 1.6px);
		opacity: 1;
	}
	.lives .on {
		stroke-width: calc(var(--weight) + 2px);
		opacity: 1;
	}
	.leaders path {
		fill: none;
		stroke: var(--accent-line);
	}
	.leaders.plain path {
		stroke: var(--line-strong);
	}

	/* One sweep through time on first sight; never on a routine return to the tab. */
	.sweep .lives,
	.sweep .leaders {
		animation: sweep 900ms var(--ease) 250ms both;
	}
	.sweep .callout {
		animation: appear 300ms ease-out 950ms both;
	}
	@keyframes sweep {
		from {
			clip-path: inset(0 100% 0 0);
		}
		to {
			clip-path: inset(0 0 0 0);
		}
	}
	@keyframes appear {
		from {
			opacity: 0;
		}
	}

	.callout {
		position: absolute;
		display: inline-flex;
		align-items: baseline;
		gap: 7px;
		min-width: 0;
		padding: 3px 0;
		translate: 0 -50%;
		white-space: nowrap;
		text-align: left;
	}
	.callout :global(.tier) {
		align-self: center;
	}
	/* The name is small; the hit area is not. */
	.callout::after {
		content: '';
		position: absolute;
		inset: -5px -8px;
	}
	.who {
		font-size: 12.5px;
		font-weight: 500;
		line-height: 1.2;
		color: var(--ink);
		text-decoration: underline;
		text-decoration-color: transparent;
		text-decoration-thickness: 1px;
		text-underline-offset: 3px;
		transition: text-decoration-color 150ms ease-out;
	}
	.marquee .who {
		font-family: var(--font-serif);
		font-optical-sizing: auto;
		font-size: 17px;
		line-height: 1.1;
		letter-spacing: -0.012em;
		color: var(--accent);
	}
	.when {
		flex: none;
		font-size: 10.5px;
		color: var(--ink-3);
	}

	.tip {
		position: absolute;
		z-index: 3;
		display: grid;
		gap: 4px;
		min-width: 0;
		max-width: min(280px, calc(100% - 16px));
		padding: 9px 12px 10px;
		border: 1px solid transparent;
		border-radius: var(--r-md);
		background: var(--surface);
		box-shadow: var(--shadow-float);
		translate: 14px calc(-100% - 10px);
		pointer-events: none;
		text-align: left;
		white-space: nowrap;
	}
	.tip.flip {
		translate: calc(-100% - 14px) calc(-100% - 10px);
	}
	.tip.below {
		translate: 14px 12px;
	}
	.tip.below.flip {
		translate: calc(-100% - 14px) 12px;
	}
	.tip--pinned {
		pointer-events: auto;
	}
	.tip-name {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
	}
	.tip strong {
		overflow: hidden;
		text-overflow: ellipsis;
		font-family: var(--font-serif);
		font-optical-sizing: auto;
		font-size: 16.5px;
		font-weight: 500;
		line-height: 1.2;
		letter-spacing: -0.01em;
	}
	.tip-meta {
		font-size: 11px;
		color: var(--ink-3);
	}
	.tip-open {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		margin-top: 4px;
		padding-top: 7px;
		border-top: 1px solid var(--line);
		font-size: 12px;
		font-weight: 500;
	}

	@media (hover: hover) and (pointer: fine) {
		.callout:hover .who {
			text-decoration-color: currentColor;
		}
	}

	@media (max-width: 899px) {
		.plate {
			height: min(var(--want), clamp(220px, 34dvh, 300px));
		}
		.marquee .who {
			font-size: 15px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.sweep .lives,
		.sweep .leaders {
			animation: appear 150ms ease-out both;
		}
		.sweep .callout {
			animation: appear 150ms ease-out both;
		}
	}
</style>
