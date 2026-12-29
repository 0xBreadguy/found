<script lang="ts">
	import Icon from '../Icon.svelte';
	import type { IntakeOutcome } from '$lib/ui/intake.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';

	interface Props {
		outcome: Extract<IntakeOutcome, { ok: true }>;
		/** What was contributed, e.g. "document" or "correction". */
		noun: string;
	}

	let { outcome, noun }: Props = $props();

	/** A host that lists the reader's own submissions gets a "track it" link here. */
	const track = $derived(archiveStore.intakeStatus.links?.find((link) => link.kind === 'submissions'));
</script>

<div class="done" role="status">
	<span class="seal"><Icon name="check" size={22} /></span>
	{#if outcome.mode === 'sent'}
		<h3 class="display">Received. Thank you.</h3>
		<p class="text">
			Your {noun} is in the review queue. It will appear in the archive once it has been checked
			against the existing record.
		</p>
		<p class="ref num">Reference {outcome.reference}</p>
		{#if track}
			<a class="track-link" href={track.href}>
				Track it on <strong>{track.label}</strong>
				<Icon name="arrow-right" size={13} />
			</a>
		{/if}
	{:else}
		<h3 class="display">Receipt saved to this device.</h3>
		<p class="text">
			Send the file below to the archive keeper, along with any original scans or photographs it
			mentions. Nothing was uploaded.
		</p>
		<p class="ref num"><Icon name="download" size={13} /> {outcome.reference}</p>
	{/if}
</div>

<style>
	.done {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 10px;
		padding: 18px 0 6px;
	}
	.seal {
		display: grid;
		place-items: center;
		width: 44px;
		height: 44px;
		border: 1.5px solid var(--accent);
		border-radius: 50%;
		color: var(--accent);
		animation: seal-in 300ms var(--ease) both;
	}
	@keyframes seal-in {
		from {
			opacity: 0;
			scale: 0.25;
			filter: blur(4px);
		}
	}
	h3 {
		margin-top: 6px;
		font-size: 28px;
	}
	.text {
		max-width: 34em;
		font-size: 14px;
		line-height: 1.55;
		color: var(--ink-2);
		text-wrap: pretty;
	}
	.ref {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		margin-top: 4px;
		padding: 7px 10px;
		border: 1px solid var(--line-strong);
		border-radius: var(--r-sm);
		font-size: 11.5px;
		overflow-wrap: anywhere;
	}
	.track-link {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		margin-top: 2px;
		font-size: 13px;
		color: var(--accent);
		text-decoration: underline;
		text-decoration-color: var(--accent-line);
		text-underline-offset: 3px;
		transition: color 150ms ease-out;
	}
	.track-link strong {
		font-weight: 550;
	}
	@media (prefers-reduced-motion: reduce) {
		.seal {
			animation: view-in 150ms ease-out both;
		}
	}
</style>
