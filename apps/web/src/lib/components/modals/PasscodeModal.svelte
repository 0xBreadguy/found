<script lang="ts">
	import Icon from '../Icon.svelte';
	import ModalShell from './ModalShell.svelte';
	import { unlockFamilyAccess } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';

	let passcode = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function unlock(event: Event) {
		event.preventDefault();
		if (!passcode.trim() || busy) return;
		busy = true;
		error = null;
		const result = await unlockFamilyAccess(passcode);
		busy = false;
		if (!result.ok) {
			error = result.error ?? 'That passcode was not accepted.';
			return;
		}
		await archiveStore.refreshIntakeStatus();
		const next = ui.pendingModal;
		ui.pendingModal = null;
		if (next) archiveStore.openModal(next);
		else archiveStore.closeModal();
	}
</script>

<ModalShell kicker="Family access" title="Enter the family passcode" onclose={() => archiveStore.closeModal()}>
	<form class="form-stack" id="passcode-form" onsubmit={unlock}>
		<p class="lede">
			Contributions to this archive are limited to family. The passcode is the one shared by the
			archive keeper.
		</p>
		<div class="field">
			<label for="p-code">Passcode</label>
			<input
				id="p-code"
				class="input"
				type="password"
				data-autofocus
				autocomplete="current-password"
				bind:value={passcode}
				aria-invalid={error !== null}
			/>
		</div>
		{#if error}
			<p class="form-error" role="alert"><Icon name="info" size={14} /> {error}</p>
		{/if}
	</form>
	{#snippet footer()}
		<button type="button" class="btn btn--ghost" onclick={() => archiveStore.closeModal()}>Cancel</button>
		<button type="submit" form="passcode-form" class="btn btn--primary" disabled={busy || !passcode.trim()}>
			{#if busy}<Icon name="spinner" size={14} spin />{:else}<Icon name="lock" size={14} />{/if}
			Unlock
		</button>
	{/snippet}
</ModalShell>

<style>
	.lede {
		font-size: 14px;
		line-height: 1.55;
		color: var(--ink-2);
		text-wrap: pretty;
	}
</style>
