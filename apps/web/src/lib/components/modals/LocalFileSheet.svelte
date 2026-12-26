<script lang="ts">
	import Icon from '../Icon.svelte';
	import ModalShell from './ModalShell.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { fmtBytes } from '$lib/ui/format';

	const FORMATS = [
		{ ext: '.json', note: 'Found bundle or private archive' },
		{ ext: '.ged', note: 'GEDCOM 5.5 / 7 from any genealogy app' },
		{ ext: '.gdz', note: 'GEDZIP with photographs inside' }
	];

	let dragOver = $state(false);
	let keep = $state(false);
	let picked = $state<{ name: string; size: number } | null>(null);
	let fileInput: HTMLInputElement | null = $state(null);

	async function open(file: File | undefined | null) {
		if (!file || archiveStore.loading) return;
		picked = { name: file.name, size: file.size };
		const ok = await archiveStore.loadLocalFile(file, { persistToOpfs: keep });
		if (ok) {
			freshArchive();
			const photos = archiveStore.bundle?.media.length ?? 0;
			ui.toast(
				keep && archiveStore.lastOpfsSaveSucceeded && photos > 0
					? `Opened ${file.name}. The tree is saved in this browser; its ${photos === 1 ? 'photograph stays' : `${photos} photographs stay`} with this tab only`
					: keep && archiveStore.lastOpfsSaveSucceeded
						? `Opened ${file.name} and saved a copy in this browser`
						: `Opened ${file.name} on this device`
			);
		}
	}

	/** Selections and view filters that pointed into the previous archive. */
	function freshArchive() {
		ui.closePerson();
		ui.ledgerTier = null;
		ui.evidencePersonId = null;
	}

	function onDrop(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		dragOver = false;
		void open(event.dataTransfer?.files?.[0]);
	}

	async function restore() {
		const ok = await archiveStore.restoreFromOpfs();
		if (ok) {
			archiveStore.closeModal();
			freshArchive();
			ui.toast('Restored the archive saved in this browser');
		}
	}

	async function backToBundled() {
		await archiveStore.loadDefaultBundle();
		archiveStore.closeModal();
		freshArchive();
	}
</script>

<ModalShell
	kicker="Zero-upload local mode"
	title="Open a local tree"
	size="lg"
	onclose={() => archiveStore.closeModal()}
>
	<div class="form-stack">
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class={['drop', dragOver && 'over', archiveStore.loading && 'busy']}
			ondragover={(e) => {
				e.preventDefault();
				dragOver = true;
			}}
			ondragleave={() => (dragOver = false)}
			ondrop={onDrop}
		>
			{#if archiveStore.loading}
				<Icon name="spinner" size={22} spin />
				<p class="drop-title serif">Reading {picked?.name ?? 'your file'}…</p>
				<p class="drop-sub">Parsing in a Web Worker. This tab stays responsive, and offline.</p>
			{:else}
				<Icon name="folder" size={24} />
				<p class="drop-title serif">Drop your family file here</p>
				<p class="drop-sub">or</p>
				<button type="button" class="btn btn--primary btn--lg" data-autofocus onclick={() => fileInput?.click()}>
					Choose a file
				</button>
			{/if}
			<input
				bind:this={fileInput}
				type="file"
				class="sr-only"
				accept=".json,.ged,.gdz,.zip,application/json"
				tabindex="-1"
				onchange={(e) => {
					void open(e.currentTarget.files?.[0]);
					e.currentTarget.value = '';
				}}
			/>
		</div>

		{#if archiveStore.error}
			<p class="form-error" role="alert">
				<Icon name="info" size={14} />
				<span>
					{#if picked}<strong>{picked.name}</strong> ({fmtBytes(picked.size)}) could not be opened. {/if}{archiveStore.error}
				</span>
			</p>
		{/if}

		<ul class="formats">
			{#each FORMATS as format (format.ext)}
				<li>
					<span class="num ext">{format.ext}</span>
					<span class="fmt-note">{format.note}</span>
				</li>
			{/each}
		</ul>

		<!-- OPFS -->
		<div class="opfs">
			<label class={['keep', !archiveStore.opfsAvailable && 'off']}>
				<input type="checkbox" bind:checked={keep} disabled={!archiveStore.opfsAvailable} />
				<span class="box" aria-hidden="true"><Icon name="check" size={12} /></span>
				<span class="keep-text">
					<span class="keep-title">Keep a protected copy in this browser</span>
					<span class="keep-sub">
						Stored in the Origin Private File System: readable only by this site, on this device.
						To reflect edits from your genealogy app later, reopen the updated file.
						Photographs inside a <span class="num">.gdz</span> stay with this tab only.
					</span>
				</span>
				<span class={['tag opfs-tag', archiveStore.opfsAvailable && 'tag--solid']}>
					OPFS {archiveStore.opfsAvailable ? 'available' : 'unavailable'}
				</span>
			</label>
			{#if archiveStore.hasOpfsSaved}
				<div class="saved">
					<Icon name="file" size={15} />
					<span class="saved-text">An archive is already saved in this browser.</span>
					<button type="button" class="btn btn--sm" onclick={restore}>Restore it</button>
					<button type="button" class="btn btn--sm btn--ghost" onclick={() => archiveStore.clearSavedOpfs()}>Delete</button>
				</div>
			{/if}
		</div>

		<!-- Privacy guarantee -->
		<section class="guarantee" aria-labelledby="guarantee-title">
			<h3 id="guarantee-title" class="kicker"><Icon name="shield" size={12} /> Privacy guarantee</h3>
			<ul>
				<li>
					<strong>Nothing is uploaded.</strong> The file is read and parsed inside a Web Worker in this
					tab. There is no server step.
				</li>
				<li>
					<strong>The browser enforces it.</strong> This page ships a Content-Security-Policy of
					<span class="num">connect-src 'self'</span>, so it cannot send your data to another origin
					even by mistake.
				</li>
				<li>
					<strong>Anyone who may be living is redacted first.</strong> People marked living, marked
					private, or without a death record who could still be 110 or younger are shown as
					“Protected relative” before anything is drawn on screen.
				</li>
			</ul>
		</section>

		{#if archiveStore.sourceKind === 'local-file'}
			<button type="button" class="btn back" onclick={backToBundled}>
				<Icon name="rotate" size={14} />
				Close my file and return to the bundled archive
			</button>
		{/if}

		<p class="playbook-note">
			Researching a tree from archival records? Read the
			<a
				class="link"
				href="https://github.com/0xBreadguy/found/blob/master/docs/research-playbook.md"
				target="_blank"
				rel="noopener noreferrer"
			>genealogy research playbook</a>.
		</p>
	</div>
</ModalShell>

<style>
	.drop {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 34px 20px 30px;
		border: 1px dashed var(--line-strong);
		border-radius: var(--r-lg);
		background: var(--sunken);
		color: var(--ink-3);
		text-align: center;
		transition:
			border-color 150ms ease-out,
			background-color 150ms ease-out,
			color 150ms ease-out;
	}
	.drop.over {
		border-color: var(--accent);
		border-style: solid;
		background: var(--accent-soft);
		color: var(--accent);
	}
	.drop-title {
		margin-top: 6px;
		font-size: 24px;
		line-height: 1.15;
		letter-spacing: -0.014em;
		color: var(--ink);
	}
	.drop-sub {
		font-size: 12.5px;
	}
	.drop .btn {
		margin-top: 2px;
	}
	.form-error strong {
		font-weight: 600;
	}

	.formats {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		border: 1px solid var(--line);
		border-radius: var(--r-md);
	}
	.formats li {
		display: flex;
		flex-direction: column;
		gap: 3px;
		padding: 11px 13px;
	}
	.formats li + li {
		border-left: 1px solid var(--line);
	}
	.ext {
		font-size: 13px;
		font-weight: 500;
	}
	.fmt-note {
		font-size: 12px;
		line-height: 1.35;
		color: var(--ink-3);
	}

	.opfs {
		border: 1px solid var(--line);
		border-radius: var(--r-md);
	}
	.keep {
		display: grid;
		grid-template-columns: 18px minmax(0, 1fr) auto;
		align-items: start;
		gap: 11px;
		min-height: 44px;
		padding: 12px 13px;
		cursor: pointer;
	}
	.keep.off {
		cursor: not-allowed;
		opacity: 0.6;
	}
	.keep input {
		position: absolute;
		opacity: 0;
		pointer-events: none;
	}
	.box {
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		margin-top: 1px;
		border: 1px solid var(--ink-3);
		border-radius: 3px;
		color: transparent;
		transition:
			background-color 150ms ease-out,
			border-color 150ms ease-out,
			color 150ms ease-out;
	}
	.keep input:checked + .box {
		background: var(--ink);
		border-color: var(--ink);
		color: var(--paper);
	}
	.keep input:focus-visible + .box {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.keep-text {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}
	.keep-title {
		font-size: 13.5px;
		font-weight: 500;
	}
	.keep-sub {
		font-size: 12px;
		line-height: 1.4;
		color: var(--ink-3);
	}
	.saved {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 13px;
		border-top: 1px solid var(--line);
		font-size: 12.5px;
	}
	.saved-text {
		flex: 1;
		min-width: 0;
		color: var(--ink-2);
	}

	.guarantee {
		padding-top: 4px;
	}
	.guarantee h3 {
		display: flex;
		align-items: center;
		gap: 6px;
		padding-bottom: 8px;
		border-bottom: 1px solid var(--ink);
		color: var(--ink);
	}
	.guarantee li {
		padding: 10px 0;
		border-bottom: 1px solid var(--line);
		font-size: 13px;
		line-height: 1.5;
		color: var(--ink-2);
		text-wrap: pretty;
	}
	.guarantee li:last-child {
		border-bottom: 0;
		padding-bottom: 0;
	}
	.guarantee strong {
		font-weight: 600;
		color: var(--ink);
	}
	.guarantee .num {
		font-size: 11.5px;
		padding: 1px 5px;
		border-radius: 3px;
		background: var(--sunken);
		color: var(--ink);
		white-space: nowrap;
	}
	.back {
		align-self: flex-start;
	}
	.playbook-note {
		font-size: 12px;
		color: var(--ink-3);
	}

	@media (max-width: 560px) {
		.formats {
			grid-template-columns: minmax(0, 1fr);
		}
		.formats li {
			flex-direction: row;
			align-items: baseline;
			gap: 12px;
		}
		.formats li + li {
			border-left: 0;
			border-top: 1px solid var(--line);
		}
		.keep {
			grid-template-columns: 18px minmax(0, 1fr);
		}
		.opfs-tag {
			grid-column: 2;
			justify-self: start;
		}
		.saved {
			flex-wrap: wrap;
		}
		.saved-text {
			flex-basis: calc(100% - 30px);
		}
		.back {
			align-self: stretch;
			white-space: normal;
			height: auto;
			padding: 10px 12px;
		}
	}
</style>
