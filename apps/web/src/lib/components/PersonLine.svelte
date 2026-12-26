<script lang="ts">
	import type { PublicPerson } from '@found/core/schema';
	import ConfidenceMeter from './ConfidenceMeter.svelte';
	import TierMark from './TierMark.svelte';
	import { genLabel, lifespan, personDisplayName } from '$lib/ui/format';
	import { confFor, tierFor } from '$lib/ui/research';
	import { ui } from '$lib/ui/ui.svelte';

	interface Props {
		person: PublicPerson;
		/** Small right-aligned note, e.g. "adoptive" or "born here". */
		note?: string;
		active?: boolean;
		showGrade?: boolean;
		onpick?: (personId: string) => void;
	}

	let { person, note, active = false, showGrade = false, onpick }: Props = $props();

	const tier = $derived(tierFor(person.id));
	const conf = $derived(confFor(person));
</script>

<button
	type="button"
	class={['person-line', active && 'active', (tier === 1 || tier === 2) && 'notable']}
	onclick={() => (onpick ? onpick(person.id) : ui.openPerson(person.id, { expand: true }))}
>
	<span class="mark">
		{#if tier}<TierMark {tier} size={10} />{/if}
	</span>
	<span class="body">
		<span class="name truncate" title={personDisplayName(person)}>{personDisplayName(person)}</span>
		<span class="sub num truncate">
			{genLabel(person.generation)} · {lifespan(person)}{#if note}&nbsp;· {note}{/if}
		</span>
	</span>
	{#if !person.isRedactedPlaceholder}
		<ConfidenceMeter {conf} variant={showGrade ? 'label' : 'bars'} size="sm" />
	{/if}
</button>

<style>
	.person-line {
		display: grid;
		grid-template-columns: 14px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 44px;
		padding: 6px 8px;
		margin: 0 -8px;
		width: calc(100% + 16px);
		border-radius: var(--r-sm);
		text-align: left;
		transition: background-color 120ms ease-out;
	}
	.mark {
		display: grid;
		place-items: center;
	}
	.body {
		display: flex;
		flex-direction: column;
		min-width: 0;
		gap: 1px;
	}
	.name {
		font-size: 13.5px;
		font-weight: 500;
		line-height: 1.25;
	}
	.notable .name {
		font-family: var(--font-serif);
		font-size: 15.5px;
		font-weight: 450;
		letter-spacing: -0.005em;
	}
	.sub {
		font-size: 10.5px;
		color: var(--ink-3);
		line-height: 1.3;
	}
	.active {
		background: var(--accent-soft);
	}
	@media (hover: hover) and (pointer: fine) {
		.person-line:hover {
			background: var(--hover);
		}
		.person-line.active:hover {
			background: var(--accent-soft);
		}
	}
</style>
