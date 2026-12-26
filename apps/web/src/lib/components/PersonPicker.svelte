<script lang="ts">
	import type { PublicPerson } from '@found/core/schema';
	import Icon from './Icon.svelte';
	import ConfidenceMeter from './ConfidenceMeter.svelte';
	import TierMark from './TierMark.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { genLabel, lifespan, personDisplayName } from '$lib/ui/format';
	import { confFor, tierFor } from '$lib/ui/research';

	interface Props {
		onpick: (personId: string) => void;
		placeholder?: string;
		/** Shown before the reader types anything. */
		suggestions?: PublicPerson[];
		suggestionsLabel?: string;
		excludeId?: string | null;
		autofocus?: boolean;
		limit?: number;
	}

	let {
		onpick,
		placeholder = 'Find a person',
		suggestions = [],
		suggestionsLabel = 'Suggested',
		excludeId = null,
		autofocus = false,
		limit = 40
	}: Props = $props();

	let query = $state('');
	let active = $state(0);
	let inputEl: HTMLInputElement | null = $state(null);

	const matches = $derived.by(() => {
		const people = archiveStore.bundle?.people ?? [];
		const q = query.trim().toLowerCase();
		if (!q) return suggestions.filter((p) => p.id !== excludeId).slice(0, limit);
		const hits: Array<{ person: PublicPerson; rank: number }> = [];
		for (const person of people) {
			if (person.id === excludeId) continue;
			const name = person.displayName.toLowerCase();
			const at = name.indexOf(q);
			if (at === -1) continue;
			const tier = tierFor(person.id) ?? 5;
			hits.push({ person, rank: (at === 0 ? 0 : 10) + tier + (person.generation ?? 20) / 100 });
		}
		hits.sort((a, b) => a.rank - b.rank);
		return hits.slice(0, limit).map((h) => h.person);
	});

	$effect(() => {
		void query;
		active = 0;
	});

	$effect(() => {
		if (autofocus) inputEl?.focus({ preventScroll: true });
	});

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			event.preventDefault();
			active = Math.min(matches.length - 1, active + 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			active = Math.max(0, active - 1);
		} else if (event.key === 'Enter') {
			event.preventDefault();
			const person = matches[active];
			if (person) onpick(person.id);
		}
	}
</script>

<div class="picker">
	<div class="picker-field">
		<Icon name="search" size={14} />
		<input
			bind:this={inputEl}
			bind:value={query}
			type="text"
			class="picker-input"
			{placeholder}
			aria-label={placeholder}
			autocomplete="off"
			spellcheck="false"
			onkeydown={onKeydown}
		/>
	</div>
	{#if !query.trim() && matches.length > 0}
		<p class="kicker picker-label">{suggestionsLabel}</p>
	{/if}
	<ul class="picker-list scroll-y" role="listbox">
		{#each matches as person, i (person.id)}
			{const tier = $derived(tierFor(person.id))}
			<li role="option" aria-selected={i === active}>
				<button
					type="button"
					class={['picker-row', i === active && 'active']}
					onmouseenter={() => (active = i)}
					onclick={() => onpick(person.id)}
				>
					<span class="picker-mark">{#if tier}<TierMark {tier} size={10} />{/if}</span>
					<span class="picker-body">
						<span class={['picker-name truncate', (tier === 1 || tier === 2) && 'serif']}>
							{personDisplayName(person)}
						</span>
						<span class="num picker-sub">{genLabel(person.generation)} · {lifespan(person)}</span>
					</span>
					{#if !person.isRedactedPlaceholder}
						<ConfidenceMeter conf={confFor(person)} variant="bars" size="sm" />
					{/if}
				</button>
			</li>
		{:else}
			<li class="picker-empty">
				{query.trim() ? `No one in the archive matches “${query.trim()}”.` : 'Type a name to search the archive.'}
			</li>
		{/each}
	</ul>
</div>

<style>
	.picker {
		display: flex;
		flex-direction: column;
		min-height: 0;
		min-width: 0;
	}
	.picker-field {
		display: flex;
		align-items: center;
		gap: 8px;
		height: 38px;
		padding: 0 10px;
		border-bottom: 1px solid var(--line);
		color: var(--ink-3);
		flex: none;
	}
	.picker-input {
		flex: 1;
		min-width: 0;
		height: 100%;
		border: 0;
		padding: 0;
		background: transparent;
		font-size: 13.5px;
		outline: none;
	}
	.picker-input::placeholder {
		color: var(--ink-3);
	}
	.picker-label {
		padding: 10px 10px 4px;
	}
	.picker-list {
		min-height: 0;
		max-height: 300px;
		padding: 4px;
	}
	.picker-row {
		display: grid;
		grid-template-columns: 14px minmax(0, 1fr) auto;
		align-items: center;
		gap: 8px;
		width: 100%;
		min-height: 42px;
		padding: 5px 8px;
		border-radius: var(--r-sm);
		text-align: left;
	}
	.picker-row.active {
		background: var(--hover);
	}
	.picker-mark {
		display: grid;
		place-items: center;
	}
	.picker-body {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.picker-name {
		font-size: 13.5px;
		font-weight: 500;
		line-height: 1.25;
	}
	.picker-name.serif {
		font-size: 15.5px;
		font-weight: 450;
	}
	.picker-sub {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.picker-empty {
		padding: 16px 10px;
		font-size: 13px;
		color: var(--ink-3);
	}
	@media (max-width: 899px), (pointer: coarse) {
		.picker-field {
			height: 46px;
		}
		.picker-input {
			font-size: 16px;
		}
	}
</style>
