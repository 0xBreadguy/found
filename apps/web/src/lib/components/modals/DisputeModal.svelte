<script lang="ts">
	import { tick } from 'svelte';
	import Icon from '../Icon.svelte';
	import ModalShell from './ModalShell.svelte';
	import IntakeNote from './IntakeNote.svelte';
	import IntakeDone from './IntakeDone.svelte';
	import PersonField from './PersonField.svelte';
	import { getPersonProfile, type DisputeSubmissionPayload } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { contributor, deliver, intakeIsLive, saveLocally, type IntakeOutcome } from '$lib/ui/intake.svelte';
	import { cleanName } from '$lib/ui/format';

	const FIELDS = [
		{ id: 'name', label: 'Name' },
		{ id: 'birth_date', label: 'Birth date' },
		{ id: 'birth_place', label: 'Birthplace' },
		{ id: 'death_date', label: 'Death date' },
		{ id: 'death_place', label: 'Place of death' },
		{ id: 'parents', label: 'Parents' },
		{ id: 'spouse', label: 'Spouse' },
		{ id: 'other', label: 'Something else' }
	] as const;
	type FieldId = (typeof FIELDS)[number]['id'];

	let personIds = $state<string[]>(ui.intake.personId ? [ui.intake.personId] : []);
	let field = $state<FieldId>('birth_date');
	let currentValue = $state('');
	let proposedValue = $state('');
	let reason = $state('');
	let citation = $state('');
	let tried = $state(false);
	let busy = $state(false);
	let outcome = $state<IntakeOutcome | null>(null);
	let formEl: HTMLFormElement | null = $state(null);

	const profile = $derived(
		archiveStore.bundle && personIds[0] ? getPersonProfile(archiveStore.bundle, personIds[0]) : null
	);

	function recorded(id: FieldId): string {
		if (!profile) return '';
		const p = profile.person;
		switch (id) {
			case 'name':
				return cleanName(p.displayName);
			case 'birth_date':
				return p.birth?.raw ?? '';
			case 'birth_place':
				return profile.birthPlace?.canonicalName ?? '';
			case 'death_date':
				return p.isLiving ? '' : (p.death?.raw ?? '');
			case 'death_place':
				return profile.deathPlace?.canonicalName ?? '';
			case 'parents':
				return profile.parents.map((r) => cleanName(r.person.displayName)).join(' & ');
			case 'spouse':
				return profile.spouses.map((r) => cleanName(r.person.displayName)).join(', ');
			default:
				return '';
		}
	}

	// The archive's current value is filled in so the disagreement is explicit.
	$effect(() => {
		currentValue = recorded(field);
	});

	const valid = $derived(personIds.length === 1 && reason.trim() !== '' && contributor.name.trim() !== '');
	const missingLabels = $derived.by(() => {
		const list: string[] = [];
		if (personIds.length === 0) list.push('person');
		if (!reason.trim()) list.push('reason');
		if (!contributor.name.trim()) list.push('your name');
		return list;
	});

	function payload(): DisputeSubmissionPayload {
		return {
			submitterName: contributor.name.trim(),
			submitterRelation: contributor.relation.trim() || undefined,
			targetPersonId: personIds[0]!,
			targetField: field,
			currentValue: currentValue.trim() || undefined,
			proposedValue: proposedValue.trim() || undefined,
			reason: reason.trim(),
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
		outcome = await deliver({ kind: 'dispute', payload: payload() });
		busy = false;
	}
</script>

<ModalShell kicker="Family collaboration" title="Dispute a fact" onclose={() => archiveStore.closeModal()}>
	{#if outcome?.ok}
		<IntakeDone {outcome} noun="correction" />
	{:else}
		<form class="form-stack" id="dispute-form" bind:this={formEl} onsubmit={submit} novalidate>
			<IntakeNote />

			<PersonField
				label="Whose record is wrong?"
				ids={personIds}
				required
				invalid={tried && personIds.length === 0}
				onchange={(ids) => (personIds = ids)}
			/>

			<div class="field">
				<label for="d-field">Which fact?</label>
				<select id="d-field" class="select" bind:value={field}>
					{#each FIELDS as f (f.id)}
						<option value={f.id}>{f.label}</option>
					{/each}
				</select>
			</div>

			<div class="compare">
				<div class="field">
					<label for="d-current">The archive says</label>
					<input id="d-current" class="input was" placeholder="Not recorded" bind:value={currentValue} />
				</div>
				<span class="compare-arrow" aria-hidden="true"><Icon name="arrow-right" size={15} /></span>
				<div class="field">
					<label for="d-proposed">It should say</label>
					<input id="d-proposed" class="input" data-autofocus placeholder="Your correction" bind:value={proposedValue} />
				</div>
			</div>

			<div class="field">
				<label for="d-reason">Why do you believe so?<span class="req" aria-hidden="true"> *</span></label>
				<textarea
					id="d-reason"
					class="textarea"
					placeholder="What you know, and how you know it."
					bind:value={reason}
					aria-invalid={tried && !reason.trim()}
					required
				></textarea>
			</div>

			<div class="field">
				<label for="d-cite">Evidence, if you have it</label>
				<input id="d-cite" class="input" placeholder="A record, a headstone, a letter, a link" bind:value={citation} />
				<span class="hint">A dispute with a source is resolved far faster than one without.</span>
			</div>

			<div class="form-rule"></div>

			<div class="form-row">
				<div class="field">
					<label for="d-name">Your name<span class="req" aria-hidden="true"> *</span></label>
					<input id="d-name" class="input" autocomplete="name" bind:value={contributor.name} aria-invalid={tried && !contributor.name.trim()} required />
				</div>
				<div class="field">
					<label for="d-rel">How are you related?</label>
					<input id="d-rel" class="input" placeholder="e.g. grandson" bind:value={contributor.relation} />
				</div>
			</div>

			{#if tried && !valid}
				<p class="form-error" role="alert">Choose the person, say why the record is wrong, and add your name.</p>
			{/if}
			{#if outcome && !outcome.ok}
				<div class="form-error" role="alert">
					<span>{outcome.error}</span>
					<button type="button" class="link" onclick={() => (outcome = saveLocally({ kind: 'dispute', payload: payload() }))}>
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
				{intakeIsLive() ? 'Send dispute' : 'Save receipt file'}
			</button>
		{/if}
	{/snippet}
</ModalShell>

<style>
	.compare {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: end;
		gap: 10px;
	}
	.compare-arrow {
		display: grid;
		place-items: center;
		height: 38px;
		color: var(--accent);
	}
	.was {
		background: var(--sunken);
		color: var(--ink-2);
		text-decoration: line-through;
		text-decoration-color: var(--ink-3);
	}
	.was:placeholder-shown {
		text-decoration: none;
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
	@media (max-width: 560px) {
		.compare {
			grid-template-columns: minmax(0, 1fr);
		}
		.compare-arrow {
			display: none;
		}
	}
</style>
