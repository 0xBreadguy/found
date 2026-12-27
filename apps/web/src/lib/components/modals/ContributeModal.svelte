<script lang="ts">
	import { tick } from 'svelte';
	import type { EventKind } from '@found/core/schema';
	import Icon from '../Icon.svelte';
	import ModalShell from './ModalShell.svelte';
	import IntakeNote from './IntakeNote.svelte';
	import IntakeDone from './IntakeDone.svelte';
	import PersonField from './PersonField.svelte';
	import type { DocumentSubmissionPayload } from '$lib/engine';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { contributor, deliver, intakeIsLive, saveLocally, type IntakeOutcome } from '$lib/ui/intake.svelte';
	import { EVENT_KINDS, EVENT_LABEL, cleanName, fmtBytes } from '$lib/ui/format';

	const status = $derived(archiveStore.intakeStatus);
	const maxBytes = $derived(status.maxUploadBytes ?? 25 * 1024 * 1024);
	/** One submission travels as a single request; reserve 1 MiB for multipart headers and metadata. */
	const maxTotal = $derived(
		Math.max(1024 * 1024, (status.maxRequestBytes ?? 31 * 1024 * 1024) - 1024 * 1024)
	);
	const maxFiles = $derived(status.maxFiles ?? 8);
	const accept = $derived(status.acceptedTypes?.join(',') ?? 'image/*,application/pdf');

	let files = $state<File[]>([]);
	let personIds = $state<string[]>(ui.intake.personId ? [ui.intake.personId] : []);
	let mysteryId = $state(ui.intake.mysteryId ?? '');
	let title = $state('');
	let eventKind = $state<EventKind | ''>('');
	let approximateDate = $state('');
	let location = $state('');
	let notes = $state('');

	let dragOver = $state(false);
	let fileNote = $state<string | null>(null);
	let tried = $state(false);
	let busy = $state(false);
	let outcome = $state<IntakeOutcome | null>(null);
	let fileInput: HTMLInputElement | null = $state(null);
	let formEl: HTMLFormElement | null = $state(null);

	// Mysteries about the chosen people come first; the rest stay reachable.
	const mysteries = $derived.by(() => {
		const all = archiveStore.bundle?.mysteries ?? [];
		const mine = all.filter((m) => personIds.includes(m.personId));
		const chosen = all.find((m) => m.id === mysteryId);
		const list = mine.length > 0 ? mine : all.slice(0, 60);
		return chosen && !list.includes(chosen) ? [chosen, ...list] : list;
	});

	const totalBytes = $derived(files.reduce((sum, file) => sum + file.size, 0));
	const hasContent = $derived(notes.trim() !== '' || files.length > 0);
	const valid = $derived(hasContent && contributor.name.trim() !== '' && totalBytes <= maxTotal);
	const missingLabels = $derived.by(() => {
		const list: string[] = [];
		if (!hasContent) list.push('a note or file');
		if (!contributor.name.trim()) list.push('your name');
		return list;
	});

	function addFiles(list: FileList | null | undefined) {
		if (!list) return;
		const rejected: string[] = [];
		const next = [...files];
		let total = totalBytes;
		for (const file of list) {
			if (next.some((f) => f.name === file.name && f.size === file.size)) continue;
			if (file.size > maxBytes) {
				rejected.push(`${file.name} is larger than ${fmtBytes(maxBytes)}`);
			} else if (next.length >= maxFiles) {
				rejected.push(`Only ${maxFiles} files per submission`);
				break;
			} else if (total + file.size > maxTotal) {
				rejected.push(
					`${file.name} would take this submission past ${fmtBytes(maxTotal)} in total; send it separately`
				);
			} else {
				next.push(file);
				total += file.size;
			}
		}
		files = next;
		fileNote = rejected.length > 0 ? rejected.join('. ') + '.' : null;
	}

	function onDrop(event: DragEvent) {
		event.preventDefault();
		event.stopPropagation();
		dragOver = false;
		addFiles(event.dataTransfer?.files);
	}

	function payload(): DocumentSubmissionPayload {
		const fallbackTitle =
			files[0]?.name || notes.trim().split('\n')[0]?.slice(0, 80) || 'Family clue';
		return {
			submitterName: contributor.name.trim(),
			submitterRelation: contributor.relation.trim() || undefined,
			title: title.trim() || fallbackTitle,
			notes: notes.trim(),
			associatedPersonIds: personIds,
			associatedMysteryId: mysteryId || undefined,
			eventKind: eventKind || undefined,
			approximateDate: approximateDate.trim() || undefined,
			location: location.trim() || undefined,
			files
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
		outcome = await deliver({ kind: 'document', payload: payload() });
		busy = false;
		if (outcome && !outcome.ok) {
			await tick();
			formEl?.querySelector<HTMLElement>('.form-error')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
		}
	}

	function fallback() {
		outcome = saveLocally({ kind: 'document', payload: payload() });
	}
</script>

<ModalShell
	kicker="Family collaboration"
	title="Contribute a document"
	size="lg"
	onclose={() => archiveStore.closeModal()}
>
	{#if outcome?.ok}
		<IntakeDone {outcome} noun="document" />
	{:else}
		<form class="form-stack" id="contribute-form" bind:this={formEl} onsubmit={submit} novalidate>
			<IntakeNote />

			<div class="field">
				<span class="label">The record itself</span>
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					class={['drop', dragOver && 'over']}
					ondragover={(e) => {
						e.preventDefault();
						dragOver = true;
					}}
					ondragleave={() => (dragOver = false)}
					ondrop={onDrop}
				>
					<Icon name="upload" size={20} />
					<p class="drop-text">
						Drop scans or photographs here, or
						<button type="button" class="drop-pick" onclick={() => fileInput?.click()}>choose files</button>
					</p>
					<p class="drop-hint num">
						Images or PDF · up to {fmtBytes(maxBytes)} each · {maxFiles} files · {fmtBytes(maxTotal)} in total
					</p>
					<input
						bind:this={fileInput}
						type="file"
						class="sr-only"
						multiple
						{accept}
						tabindex="-1"
						onchange={(e) => {
							addFiles(e.currentTarget.files);
							e.currentTarget.value = '';
						}}
					/>
				</div>
				{#if files.length > 0}
					<ul class="files">
						{#each files as file (file.name + file.size)}
							<li>
								<Icon name={file.type === 'application/pdf' ? 'file' : 'image'} size={15} />
								<span class="truncate">{file.name}</span>
								<span class="num">{fmtBytes(file.size)}</span>
								<button type="button" class="icon-btn" aria-label="Remove {file.name}" onclick={() => (files = files.filter((f) => f !== file))}>
									<Icon name="close" size={13} />
								</button>
							</li>
						{/each}
					</ul>
					<p class={['total', totalBytes > maxTotal && 'over']} aria-live="polite">
						<span class="total-track" aria-hidden="true">
							<span style:width="{Math.min(100, (totalBytes / maxTotal) * 100)}%"></span>
						</span>
						<span class="num">{fmtBytes(totalBytes)} of {fmtBytes(maxTotal)}</span>
					</p>
				{/if}
				{#if fileNote}<span class="hint file-note" role="alert">{fileNote}</span>{/if}
				{#if !intakeIsLive() && files.length > 0}
					<span class="hint">The receipt lists these file names; send the originals alongside it.</span>
				{/if}
			</div>

			<div class="field">
				<label for="c-title">What is it?</label>
				<input
					id="c-title"
					class="input"
					data-autofocus
					placeholder="Optional · e.g. 1908 marriage certificate, family note"
					bind:value={title}
				/>
			</div>

			<PersonField label="Who does it concern?" ids={personIds} multiple onchange={(ids) => (personIds = ids)} />

			{#if mysteries.length > 0}
				<div class="field">
					<label for="c-mystery">Does it help with an open mystery?</label>
					<select id="c-mystery" class="select" bind:value={mysteryId}>
						<option value="">Not that I know of</option>
						{#each mysteries as m (m.id)}
							<option value={m.id}>{cleanName(m.personName)} — {m.prompt.slice(0, 70)}</option>
						{/each}
					</select>
				</div>
			{/if}

			<div class="form-row">
				<div class="field">
					<label for="c-kind">Kind of record</label>
					<select id="c-kind" class="select" bind:value={eventKind}>
						<option value="">Not sure</option>
						{#each EVENT_KINDS as kind (kind)}
							<option value={kind}>{EVENT_LABEL[kind]}</option>
						{/each}
					</select>
				</div>
				<div class="field">
					<label for="c-date">Approximate date</label>
					<input id="c-date" class="input" placeholder="e.g. about 1908" bind:value={approximateDate} />
				</div>
			</div>

			<div class="field">
				<label for="c-place">Where was it made or found?</label>
				<input id="c-place" class="input" placeholder="Town, county, country" bind:value={location} />
			</div>

			<div class="field">
				<label for="c-notes">What does it show?<span class="req" aria-hidden="true"> *</span></label>
				<textarea
					id="c-notes"
					class="textarea"
					placeholder="Names, dates and anything written on it. Where has it been kept?"
					bind:value={notes}
					aria-invalid={tried && !hasContent}
					required={files.length === 0}
				></textarea>
			</div>

			<div class="form-rule"></div>

			<div class="form-row">
				<div class="field">
					<label for="c-name">Your name<span class="req" aria-hidden="true"> *</span></label>
					<input id="c-name" class="input" autocomplete="name" bind:value={contributor.name} aria-invalid={tried && !contributor.name.trim()} required />
				</div>
				<div class="field">
					<label for="c-rel">How are you related?</label>
					<input id="c-rel" class="input" placeholder="e.g. great-granddaughter" bind:value={contributor.relation} />
				</div>
			</div>

			{#if tried && totalBytes > maxTotal}
				<p class="form-error" role="alert">
					These files come to {fmtBytes(totalBytes)}, over the {fmtBytes(maxTotal)} one submission can carry. Remove one and send it separately.
				</p>
			{:else if tried && !valid}
				<p class="form-error" role="alert">Please fill in: {missingLabels.join(', ')}.</p>
			{/if}
			{#if outcome && !outcome.ok}
				<div class="form-error" role="alert">
					<span>{outcome.error}</span>
					<button type="button" class="link" onclick={fallback}>Save a receipt file instead</button>
				</div>
			{/if}
		</form>
	{/if}

	{#snippet footer()}
		{#if outcome?.ok}
			<button type="button" class="btn btn--primary" onclick={() => archiveStore.closeModal()}>Done</button>
		{:else}
			{#if tried && !valid}
				<p class="foot-hint" role="alert">
					{totalBytes > maxTotal
						? 'Files exceed the submission size limit.'
						: `Missing: ${missingLabels.join(', ')}`}
				</p>
			{/if}
			<button type="button" class="btn btn--ghost" onclick={() => archiveStore.closeModal()}>Cancel</button>
			<button type="button" class="btn btn--primary" disabled={busy} onclick={submit}>
				{#if busy}<Icon name="spinner" size={14} spin />{/if}
				{intakeIsLive() ? 'Send for review' : 'Save receipt file'}
			</button>
		{/if}
	{/snippet}
</ModalShell>

<style>
	.drop {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 22px 16px 18px;
		border: 1px dashed var(--line-strong);
		border-radius: var(--r-md);
		background: var(--sunken);
		color: var(--ink-3);
		text-align: center;
		transition:
			border-color 150ms ease-out,
			background-color 150ms ease-out;
	}
	.drop.over {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--accent);
	}
	.drop-text {
		font-size: 14px;
		color: var(--ink);
	}
	.drop-pick {
		font-weight: 500;
		text-decoration: underline;
		text-decoration-color: var(--ink-3);
		text-underline-offset: 3px;
		min-height: 24px;
	}
	.drop-hint {
		font-size: 10.5px;
	}
	.files li {
		display: grid;
		grid-template-columns: 16px minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 9px;
		min-height: 40px;
		padding-left: 2px;
		border-bottom: 1px solid var(--line);
		font-size: 13px;
	}
	.files .num {
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.total {
		display: flex;
		align-items: center;
		gap: 10px;
		padding-top: 2px;
		font-size: 10.5px;
		color: var(--ink-3);
	}
	.total-track {
		flex: 1;
		height: 2px;
		background: var(--line);
	}
	.total-track span {
		display: block;
		height: 100%;
		background: var(--ink-2);
		transition: width 200ms var(--ease);
	}
	.total.over {
		color: var(--danger);
	}
	.total.over .total-track span {
		background: var(--danger);
	}
	.file-note {
		color: var(--danger);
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
</style>
