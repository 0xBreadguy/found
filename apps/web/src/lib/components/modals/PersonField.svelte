<script lang="ts">
	import Icon from '../Icon.svelte';
	import ConfidenceMeter from '../ConfidenceMeter.svelte';
	import TierMark from '../TierMark.svelte';
	import PersonPicker from '../PersonPicker.svelte';
	import { genLabel, lifespan, personDisplayName } from '$lib/ui/format';
	import { confFor, personById, tierFor } from '$lib/ui/research';

	interface Props {
		label: string;
		ids: string[];
		multiple?: boolean;
		required?: boolean;
		invalid?: boolean;
		onchange: (ids: string[]) => void;
	}

	let { label, ids, multiple = false, required = false, invalid = false, onchange }: Props = $props();

	let picking = $state(false);
	const people = $derived(ids.map((id) => personById(id)).filter((p) => p !== undefined));
	const showPicker = $derived(picking || people.length === 0);

	function add(personId: string) {
		onchange(multiple ? [...ids.filter((id) => id !== personId), personId] : [personId]);
		picking = false;
	}
</script>

<div class="field">
	<span class="label">{label}{#if required}<span class="req" aria-hidden="true"> *</span>{/if}</span>
	{#if people.length > 0}
		<ul class="chosen">
			{#each people as person (person.id)}
				{const tier = $derived(tierFor(person.id))}
				<li>
					<span class="mark">{#if tier}<TierMark {tier} size={10} />{/if}</span>
					<span class="who">
						<span class={['name truncate', (tier === 1 || tier === 2) && 'serif']}>{personDisplayName(person)}</span>
						<span class="num sub">{genLabel(person.generation)} · {lifespan(person)}</span>
					</span>
					{#if !person.isRedactedPlaceholder}
						<ConfidenceMeter conf={confFor(person)} variant="bars" size="sm" />
					{/if}
					<button
						type="button"
						class="icon-btn"
						aria-label={multiple ? `Remove ${personDisplayName(person)}` : 'Choose a different person'}
						onclick={() => (multiple ? onchange(ids.filter((id) => id !== person.id)) : (picking = true))}
					>
						<Icon name={multiple ? 'close' : 'swap'} size={14} />
					</button>
				</li>
			{/each}
		</ul>
	{/if}
	{#if showPicker}
		<div class={['picker-box', invalid && 'invalid']}>
			<PersonPicker placeholder="Search by name" limit={8} onpick={add} />
		</div>
	{:else if multiple}
		<button type="button" class="btn btn--sm btn--ghost add" onclick={() => (picking = true)}>
			<Icon name="plus" size={13} /> Add another person
		</button>
	{/if}
</div>

<style>
	.req {
		color: var(--danger);
	}
	.chosen {
		border: 1px solid var(--line-strong);
		border-radius: var(--r-sm);
	}
	.chosen li {
		display: grid;
		grid-template-columns: 14px minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 9px;
		min-height: 48px;
		padding: 4px 4px 4px 11px;
	}
	.chosen li + li {
		border-top: 1px solid var(--line);
	}
	.mark {
		display: grid;
		place-items: center;
	}
	.who {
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
		font-size: 16px;
		font-weight: 450;
	}
	.sub {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.picker-box {
		border: 1px solid var(--line-strong);
		border-radius: var(--r-sm);
		background: var(--surface);
		overflow: hidden;
	}
	.picker-box.invalid {
		border-color: var(--danger);
	}
	.picker-box :global(.picker-list) {
		max-height: 190px;
	}
	.add {
		align-self: flex-start;
		margin-left: -9px;
	}
</style>
