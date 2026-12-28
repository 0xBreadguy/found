<script lang="ts">
	import type { Tier } from '$lib/ui/format';
	import { tTier } from '$lib/i18n/i18n.svelte';

	interface Props {
		tier: Tier;
		size?: number;
		/** Renders "I · Marquee Historical Figure" beside the glyph. */
		label?: boolean | 'numeral';
		class?: string;
	}

	let { tier, size = 11, label = false, class: className = '' }: Props = $props();
	const meta = $derived(tTier(tier));
</script>

<span class="tier tier--{tier} {className}" title="Tier {meta.numeral} · {meta.label}">
	<svg width={size} height={size} viewBox="0 0 12 12" aria-hidden="true" focusable="false">
		{#if tier === 1}
			<path d="M6 0.6 11.4 6 6 11.4 0.6 6Z" fill="currentColor" />
		{:else if tier === 2}
			<path
				d="M6 1.4 10.6 6 6 10.6 1.4 6Z"
				fill="none"
				stroke="currentColor"
				stroke-width="1.5"
				vector-effect="non-scaling-stroke"
			/>
		{:else if tier === 3}
			<circle cx="6" cy="6" r="2.6" fill="currentColor" />
		{:else}
			<circle
				cx="6"
				cy="6"
				r="3.6"
				fill="none"
				stroke="currentColor"
				stroke-width="1.25"
				stroke-dasharray="1.6 1.6"
				vector-effect="non-scaling-stroke"
			/>
		{/if}
	</svg>
	{#if label}
		<span class="tier-label">
			<span class="num">{meta.numeral}</span>{#if label === true}<span class="sep">·</span>{meta.label}{/if}
		</span>
	{:else}
		<span class="sr-only">Tier {meta.numeral}, {meta.label}</span>
	{/if}
</span>

<style>
	.tier {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: none;
		vertical-align: middle;
		white-space: nowrap;
	}
	/* Tier I owns the blue. Tier II is the same hue, hollow and quiet. */
	.tier--1 {
		color: var(--accent);
	}
	.tier--2 {
		color: var(--accent-quiet);
	}
	.tier--3 {
		color: var(--ink-2);
	}
	.tier--4 {
		color: var(--ink-3);
	}
	.tier-label {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 500;
		letter-spacing: 0.07em;
		text-transform: uppercase;
	}
	.sep {
		margin: 0 5px;
		opacity: 0.55;
	}
</style>
