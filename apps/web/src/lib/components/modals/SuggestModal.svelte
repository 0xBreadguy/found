<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '../Icon.svelte';
	import ModalShell from './ModalShell.svelte';
	import IntakeNote from './IntakeNote.svelte';
	import IntakeDone from './IntakeDone.svelte';
	import PersonField from './PersonField.svelte';
	import type { NodeSuggestionPayload } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { contributor, deliver, intakeIsLive, saveLocally, type IntakeOutcome } from '$lib/ui/intake.svelte';
	import { cleanName } from '$lib/ui/format';
	import { personById } from '$lib/ui/research';

	const KINDS = [
		{ id: 'parent', label: 'Parent' },
		{ id: 'spouse', label: 'Spouse' },
		{ id: 'sibling', label: 'Sibling' },
		{ id: 'child', label: 'Child' },
		{ id: 'other', label: 'Other' }
	] as const;
	type Kind = (typeof KINDS)[number]['id'];

	let personIds = $state<string[]>(ui.intake.personId ? [ui.intake.personId] : []);
	let relationKind = $state<Kind>(ui.intake.relationKind ?? 'parent');
	const suggestedRole = ui.intake.suggestedRole;
	let proposedName = $state('');
	let birthDate = $state('');
	let birthPlace = $state('');
	let deathDate = $state('');
	let deathPlace = $state('');
	let notes = $state('');
	let citation = $state('');
	let tried = $state(false);
	let busy = $state(false);
	let outcome = $state<IntakeOutcome | null>(null);
	let formEl: HTMLFormElement | null = $state(null);

	const anchor = $derived(personById(personIds[0]));
	const valid = $derived(
		personIds.length === 1 && proposedName.trim() !== '' && notes.trim() !== '' && contributor.name.trim() !== ''
	);
	const missingLabels = $derived.by(() => {
		const list: string[] = [];
		if (personIds.length === 0) list.push('related person');
		if (!proposedName.trim()) list.push('their name');
		if (!notes.trim()) list.push('how you know them');
		if (!contributor.name.trim()) list.push('your name');
		return list;
	});

	function payload(): NodeSuggestionPayload {
		return {
			submitterName: contributor.name.trim(),
			submitterRelation: contributor.relation.trim() || undefined,
			proposedName: proposedName.trim(),
			relationToPersonId: personIds[0]!,
			relationKind,
			birthDate: birthDate.trim() || undefined,
			birthPlace: birthPlace.trim() || undefined,
			deathDate: deathDate.trim() || undefined,
			deathPlace: deathPlace.trim() || undefined,
			notes: notes.trim(),
			evidenceCitation: citation.trim() || undefined
		};
	}

	async function submit(event?: Event) {
		event?.preventDefault();
		tried = true;
		if (!valid || busy) {
			await tick();
			const bad = formEl?.querySelector<HTMLElement>('[aria-invalid="true"], .invalid, .form-error');
			bad?.scrollIntoView({ behavior: 'smooth', block: 'center' });
			bad?.focus?.({ preventScroll: true });
			return;
		}
		busy = true;
		outcome = await deliver({ kind: 'node_suggestion', payload: payload() });
		busy = false;
	}
</script>

<ModalShell kicker="Family collaboration" title="Suggest a relative" onclose={() => archiveStore.closeModal()}>
	{#if outcome?.ok}
		<IntakeDone {outcome} noun="suggestion" />
	{:else}
		<form class="form-stack" id="suggest-form" bind:this={formEl} onsubmit={submit} novalidate>
			<IntakeNote />

			<PersonField
				label="Someone already in the tree"
				ids={personIds}
				required
				invalid={tried && personIds.length === 0}
				onchange={(ids) => (personIds = ids)}
			/>

			<div class="field">
				<span class="label">
					{#if relationKind === 'parent' && suggestedRole === 'mother'}
						The missing mother of {anchor ? cleanName(anchor.displayName) : 'this person'}
					{:else if relationKind === 'parent' && suggestedRole === 'father'}
						The missing father of {anchor ? cleanName(anchor.displayName) : 'this person'}
					{:else}
						The missing person is {anchor ? `${cleanName(anchor.displayName)}’s` : 'their'}…
					{/if}
				</span>
				<div class="seg kinds" role="group" aria-label="Relationship">
					{#each KINDS as k (k.id)}
						<button type="button" aria-pressed={relationKind === k.id} onclick={() => (relationKind = k.id)}>
							{k.label}
						</button>
					{/each}
				</div>
			</div>

			<div class="field">
				<label for="s-name">Their name<span class="req" aria-hidden="true"> *</span></label>
				<input
					id="s-name"
					class="input"
					data-autofocus
					placeholder={relationKind === 'parent' && suggestedRole === 'mother'
						? 'Mother’s full name (including maiden name)'
						: relationKind === 'parent' && suggestedRole === 'father'
							? 'Father’s full name'
							: 'As fully as you know it, with maiden name'}
					bind:value={proposedName}
					aria-invalid={tried && !proposedName.trim()}
					required
				/>
			</div>

			<div class="form-row">
				<div class="field">
					<label for="s-born">Born</label>
					<input id="s-born" class="input" placeholder="e.g. about 1842" bind:value={birthDate} />
				</div>
				<div class="field">
					<label for="s-bornplace">Birthplace</label>
					<input id="s-bornplace" class="input" placeholder="Town, county, country" bind:value={birthPlace} />
				</div>
			</div>
			<div class="form-row">
				<div class="field">
					<label for="s-died">Died</label>
					<input id="s-died" class="input" placeholder="Leave empty if living" bind:value={deathDate} />
				</div>
				<div class="field">
					<label for="s-diedplace">Place of death</label>
					<input id="s-diedplace" class="input" bind:value={deathPlace} />
				</div>
			</div>

			<div class="field">
				<label for="s-notes">How do you know them?<span class="req" aria-hidden="true"> *</span></label>
				<textarea
					id="s-notes"
					class="textarea"
					placeholder="Where the connection comes from: a family story, a record, a photograph."
					bind:value={notes}
					aria-invalid={tried && !notes.trim()}
					required
				></textarea>
				<span class="hint">Living people are never published. They stay in the private archive.</span>
			</div>

			<div class="field">
				<label for="s-cite">Evidence, if you have it</label>
				<input id="s-cite" class="input" placeholder="A record, a headstone, a letter, a link" bind:value={citation} />
			</div>

			<div class="form-rule"></div>

			<div class="form-row">
				<div class="field">
					<label for="s-you">Your name<span class="req" aria-hidden="true"> *</span></label>
					<input id="s-you" class="input" autocomplete="name" bind:value={contributor.name} aria-invalid={tried && !contributor.name.trim()} required />
				</div>
				<div class="field">
					<label for="s-rel">How are you related?</label>
					<input id="s-rel" class="input" placeholder="e.g. niece" bind:value={contributor.relation} />
				</div>
			</div>

			{#if tried && !valid}
				<p class="form-error" role="alert">Choose who they are related to, then add their name, how you know, and your name.</p>
			{/if}
			{#if outcome && !outcome.ok}
				<div class="form-error" role="alert">
					<span>{outcome.error}</span>
					<button type="button" class="link" onclick={() => (outcome = saveLocally({ kind: 'node_suggestion', payload: payload() }))}>
						Save a receipt file instead
					</button>
				</div>
			{/if}
		</form>
	{/if}

	{#snippet footer()}
		{#if outcome?.ok}
			<button type="button" class="btn btn--primary" onclick={() => archiveStore.closeModal()}>Done</button>
		{:else}
			{#if tried && !valid}
				<p class="foot-hint" role="alert">Missing: {missingLabels.join(', ')}</p>
			{/if}
			<button type="button" class="btn btn--ghost" onclick={() => archiveStore.closeModal()}>Cancel</button>
			<button type="button" class="btn btn--primary" disabled={busy} onclick={submit}>
				{#if busy}<Icon name="spinner" size={14} spin />{/if}
				{intakeIsLive() ? 'Send suggestion' : 'Save receipt file'}
			</button>
		{/if}
	{/snippet}
</ModalShell>

<style>
	.kinds {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
	}
	.kinds > button {
		height: 32px;
		padding: 0 4px;
	}
	.form-error {
		justify-content: space-between;
		flex-wrap: wrap;
	}
	.foot-hint {
		flex-basis: 100%;
		font-size: 12px;
		color: var(--danger);
	}
	@media (pointer: coarse) {
		.kinds > button {
			height: 42px;
		}
	}
</style>
