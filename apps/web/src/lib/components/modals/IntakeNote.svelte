<script lang="ts">
	import Icon from '../Icon.svelte';
	import { intakeIsLive } from '$lib/ui/intake.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
</script>

<p class="note">
	{#if intakeIsLive()}
		<Icon name="shield" size={15} />
		<span>
			<strong>Family intake is live.</strong> What you send goes to a quarantined review queue. Nothing
			is published until the archive keeper has checked it against the record.
		</span>
	{:else if archiveStore.sourceKind === 'local-file'}
		<Icon name="lock" size={15} />
		<span>
			<strong>This tree is open from your device.</strong> Nothing is uploaded and nothing reaches
			the hosted family archive. Your note is saved as a small receipt file here, for you to keep or
			pass on.
		</span>
	{:else}
		<Icon name="lock" size={15} />
		<span>
			<strong>This is a static archive.</strong> Nothing is uploaded. Your contribution is saved as a
			small receipt file on this device for you to send to the archive keeper.
		</span>
	{/if}
</p>

<style>
	.note {
		display: flex;
		gap: 10px;
		padding: 11px 13px;
		border: 1px solid var(--line);
		border-radius: var(--r-md);
		background: var(--sunken);
		font-size: 12.5px;
		line-height: 1.5;
		color: var(--ink-2);
		text-wrap: pretty;
	}
	.note :global(svg) {
		margin-top: 2px;
		color: var(--ink);
	}
	strong {
		font-weight: 600;
		color: var(--ink);
	}
</style>
