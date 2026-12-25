<script lang="ts">
	import Icon from './Icon.svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { MEDIA_LABEL, cleanName, isPdf, prettyCaption, sourceHeading } from '$lib/ui/format';
	import { personById } from '$lib/ui/research';
	import { fadeIn, fadeOut } from '$lib/ui/motion';

	const box = $derived(ui.lightbox!);
	const item = $derived(box.items[box.index]!);
	const pdf = $derived(isPdf(item));
	const source = $derived(
		item.sourceId ? archiveStore.bundle?.sources.find((s) => s.id === item.sourceId) : undefined
	);
	const mentioned = $derived(
		item.mentions.map((id) => personById(id)).filter((p) => p !== undefined)
	);

	// Zoom & pan live in screen space around the image centre.
	let scale = $state(1);
	let tx = $state(0);
	let ty = $state(0);
	let dragging = $state(false);
	let loaded = $state(false);
	/** The file is missing or is not an image the browser can decode. */
	let failed = $state(false);
	let stageEl: HTMLDivElement | null = $state(null);
	let rootEl: HTMLDivElement | null = $state(null);
	const zoomed = $derived(scale > 1.01);

	function reset() {
		scale = 1;
		tx = 0;
		ty = 0;
	}

	$effect(() => {
		void box.index;
		reset();
		loaded = false;
		failed = false;
	});

	$effect(() => {
		const previous = document.activeElement as HTMLElement | null;
		rootEl?.focus({ preventScroll: true });
		return () => previous?.focus?.({ preventScroll: true });
	});

	function step(delta: number) {
		const count = box.items.length;
		ui.lightbox = { items: box.items, index: (box.index + delta + count) % count };
	}

	function zoomAt(clientX: number, clientY: number, next: number) {
		const rect = stageEl?.getBoundingClientRect();
		if (!rect) return;
		const target = Math.min(6, Math.max(1, next));
		// Keep the point under the cursor fixed while the scale changes.
		const cx = clientX - (rect.left + rect.width / 2);
		const cy = clientY - (rect.top + rect.height / 2);
		const ratio = target / scale;
		tx = cx - (cx - tx) * ratio;
		ty = cy - (cy - ty) * ratio;
		scale = target;
		if (target === 1) {
			tx = 0;
			ty = 0;
		}
	}

	let start: { x: number; y: number; tx: number; ty: number } | null = null;
	let moved = false;

	function onPointerDown(event: PointerEvent) {
		if (pdf || failed) return;
		start = { x: event.clientX, y: event.clientY, tx, ty };
		moved = false;
		(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
	}
	function onPointerMove(event: PointerEvent) {
		if (!start) return;
		const dx = event.clientX - start.x;
		const dy = event.clientY - start.y;
		if (Math.hypot(dx, dy) > 4) moved = true;
		if (zoomed && moved) {
			dragging = true;
			tx = start.tx + dx;
			ty = start.ty + dy;
		}
	}
	function onPointerUp(event: PointerEvent) {
		if (!start) return;
		const wasDrag = moved;
		start = null;
		dragging = false;
		if (!wasDrag) zoomAt(event.clientX, event.clientY, zoomed ? 1 : 2.5);
	}
	function onWheel(event: WheelEvent) {
		if (pdf || failed) return;
		event.preventDefault();
		zoomAt(event.clientX, event.clientY, scale * Math.exp(-event.deltaY * 0.002));
	}

	$effect(() => {
		const el = stageEl;
		if (!el) return;
		el.addEventListener('wheel', onWheel, { passive: false });
		return () => el.removeEventListener('wheel', onWheel);
	});

	/** Tab stays inside the viewer: the page behind it is inert while this is open. */
	function trapTab(event: KeyboardEvent) {
		if (!rootEl) return;
		const stops = [
			...rootEl.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])')
		].filter((el) => el.getClientRects().length > 0);
		if (stops.length === 0) {
			event.preventDefault();
			return;
		}
		const first = stops[0]!;
		const last = stops[stops.length - 1]!;
		const current = document.activeElement;
		const outside = !current || current === rootEl || !rootEl.contains(current);
		if (event.shiftKey ? outside || current === first : outside || current === last) {
			event.preventDefault();
			(event.shiftKey ? last : first).focus();
		}
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Tab') {
			trapTab(event);
		} else if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			if (zoomed) reset();
			else ui.closeLightbox();
		} else if (event.key === 'ArrowRight') step(1);
		else if (event.key === 'ArrowLeft') step(-1);
		else if (event.key === '+' || event.key === '=') scale = Math.min(6, scale * 1.4);
		else if (event.key === '-') {
			scale = Math.max(1, scale / 1.4);
			if (scale === 1) reset();
		} else if (event.key === '0') reset();
	}

	function openPerson(personId: string) {
		ui.closeLightbox();
		ui.openPerson(personId, { expand: true });
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
	class="lightbox"
	role="dialog"
	aria-modal="true"
	aria-label="Evidence viewer"
	tabindex="-1"
	bind:this={rootEl}
	onkeydown={onKeydown}
	in:fadeIn={{ duration: 200 }}
	out:fadeOut
>
	<header class="bar">
		<p class="kicker bar-meta">
			<span class="num">{box.index + 1} / {box.items.length}</span>
			<span>·</span>
			<span>{MEDIA_LABEL[item.category]}</span>
			{#if item.date?.raw}<span>·</span><span>{item.date.raw}</span>{/if}
		</p>
		<div class="bar-tools">
			{#if !pdf && !failed}
				<button type="button" class="icon-btn" aria-label="Zoom out" disabled={!zoomed} onclick={() => { scale = Math.max(1, scale / 1.5); if (scale === 1) reset(); }}>
					<Icon name="minus" size={16} />
				</button>
				<span class="num pct">{Math.round(scale * 100)}%</span>
				<button type="button" class="icon-btn" aria-label="Zoom in" disabled={scale >= 6} onclick={() => (scale = Math.min(6, scale * 1.5))}>
					<Icon name="plus" size={16} />
				</button>
			{/if}
			<a class="icon-btn" href={item.src} target="_blank" rel="noopener noreferrer" aria-label="Open the original in a new tab" title="Open the original in a new tab">
				<Icon name="external" size={16} />
			</a>
			<button type="button" class="icon-btn" aria-label="Close viewer" onclick={() => ui.closeLightbox()}>
				<Icon name="close" size={18} />
			</button>
		</div>
	</header>

	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class={['stage', zoomed && 'zoomed', dragging && 'dragging', (pdf || failed) && 'still']}
		bind:this={stageEl}
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={() => {
			start = null;
			dragging = false;
		}}
	>
		{#if pdf}
			<div class="pdf-card">
				<Icon name="file" size={34} />
				<p class="pdf-title serif">{prettyCaption(item.caption)}</p>
				<p class="pdf-note">This record is a PDF document.</p>
				<a class="btn btn--lg pdf-open" href={item.src} target="_blank" rel="noopener noreferrer">
					Open the PDF <Icon name="external" size={14} />
				</a>
			</div>
		{:else if failed}
			<div class="pdf-card" role="alert">
				<Icon name="image" size={30} />
				<p class="pdf-title serif">This image could not be shown</p>
				<p class="pdf-note">The file is missing, or it is in a format this browser cannot display.</p>
				{#if box.items.length > 1}
					<button type="button" class="btn pdf-open" onclick={() => step(1)}>
						Next item <Icon name="arrow-right" size={14} />
					</button>
				{/if}
			</div>
		{:else}
			{#key item.id}
				<img
					class={['image', loaded && 'loaded']}
					src={item.src}
					alt={prettyCaption(item.caption)}
					draggable="false"
					onload={() => (loaded = true)}
					onerror={() => {
						failed = true;
						reset();
					}}
					style:transform="translate({tx}px, {ty}px) scale({scale})"
				/>
			{/key}
			{#if !loaded}<span class="loading"><Icon name="spinner" size={20} spin /></span>{/if}
		{/if}
	</div>

	{#if box.items.length > 1}
		<button type="button" class="nav nav--prev" aria-label="Previous item" onclick={() => step(-1)}>
			<Icon name="chevron-left" size={22} />
		</button>
		<button type="button" class="nav nav--next" aria-label="Next item" onclick={() => step(1)}>
			<Icon name="chevron-right" size={22} />
		</button>
	{/if}

	<footer class="caption">
		<p class="cap-title serif">{prettyCaption(item.caption)}</p>
		{#if source}
			<p class="cap-source">{sourceHeading(source.title, source.citation, source.url)}</p>
		{/if}
		{#if mentioned.length > 0}
			<div class="cap-people">
				<span class="kicker">Names</span>
				{#each mentioned.slice(0, 6) as person (person.id)}
					<button type="button" class="cap-person" onclick={() => openPerson(person.id)}>
						{cleanName(person.displayName)}
					</button>
				{/each}
				{#if mentioned.length > 6}<span class="num cap-more">+{mentioned.length - 6}</span>{/if}
			</div>
		{/if}
		{#if !pdf && !failed}
			<p class="cap-hint kicker">{zoomed ? 'Drag to pan · click to reset' : 'Click to zoom'}</p>
		{/if}
	</footer>
</div>

<style>
	/* The viewer is always dark: evidence is read against black. */
	.lightbox {
		--lb-ink: oklch(0.96 0.004 85);
		--lb-dim: oklch(0.72 0.006 85);
		--lb-line: oklch(1 0 0 / 0.14);
		position: fixed;
		inset: 0;
		z-index: 110;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto;
		background: oklch(0.11 0.004 260 / 0.97);
		color: var(--lb-ink);
		outline: none;
		overscroll-behavior: contain;
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 10px 8px 20px;
		border-bottom: 1px solid var(--lb-line);
	}
	.bar-meta {
		display: flex;
		gap: 8px;
		min-width: 0;
		color: var(--lb-dim);
		white-space: nowrap;
		overflow: hidden;
	}
	.bar-meta .num {
		color: var(--lb-ink);
	}
	.bar-tools {
		display: flex;
		align-items: center;
		gap: 2px;
		flex: none;
	}
	.lightbox .icon-btn {
		color: var(--lb-dim);
	}
	.pct {
		width: 44px;
		text-align: center;
		font-size: 11px;
		color: var(--lb-dim);
	}

	.stage {
		position: relative;
		display: grid;
		place-items: center;
		min-height: 0;
		overflow: hidden;
		cursor: zoom-in;
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
	}
	.stage.zoomed {
		cursor: grab;
	}
	.stage.dragging {
		cursor: grabbing;
	}
	.stage.still {
		cursor: default;
	}
	.image {
		max-width: calc(100% - 140px);
		max-height: calc(100% - 40px);
		object-fit: contain;
		outline: 1px solid oklch(1 0 0 / 0.1);
		outline-offset: -1px;
		opacity: 0;
		transition:
			opacity 200ms ease-out,
			transform 250ms var(--ease);
		will-change: transform;
	}
	.image.loaded {
		opacity: 1;
	}
	.dragging .image {
		transition: opacity 200ms ease-out;
	}
	.loading {
		position: absolute;
		color: var(--lb-dim);
	}
	.pdf-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 10px;
		max-width: 440px;
		padding: 40px 32px;
		border: 1px solid var(--lb-line);
		border-radius: var(--r-lg);
		text-align: center;
		color: var(--lb-dim);
		cursor: default;
	}
	.pdf-title {
		font-size: 24px;
		line-height: 1.2;
		color: var(--lb-ink);
		overflow-wrap: anywhere;
	}
	.pdf-note {
		font-size: 13px;
	}
	.pdf-open {
		margin-top: 8px;
		border-color: var(--lb-ink);
		color: var(--lb-ink);
	}

	.nav {
		position: absolute;
		top: 50%;
		display: grid;
		place-items: center;
		width: 48px;
		height: 64px;
		border-radius: var(--r-sm);
		color: var(--lb-dim);
		translate: 0 -50%;
		transition:
			color 150ms ease-out,
			background-color 150ms ease-out,
			scale 150ms ease-out;
	}
	.nav:not(:disabled):active {
		scale: 0.96;
	}
	.nav--prev {
		left: 8px;
	}
	.nav--next {
		right: 8px;
	}

	.caption {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: baseline;
		gap: 6px 24px;
		padding: 14px 20px 16px;
		border-top: 1px solid var(--lb-line);
	}
	.cap-title {
		font-size: 19px;
		line-height: 1.25;
		overflow-wrap: anywhere;
	}
	.cap-source {
		grid-column: 1;
		font-size: 12.5px;
		color: var(--lb-dim);
		overflow-wrap: anywhere;
	}
	.cap-people {
		grid-column: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 12px;
		margin-top: 2px;
	}
	.cap-people .kicker,
	.cap-hint {
		color: var(--lb-dim);
	}
	.cap-person {
		min-height: 28px;
		font-size: 13px;
		text-decoration: underline;
		text-decoration-color: var(--lb-line);
		text-underline-offset: 3px;
	}
	.cap-more {
		font-size: 11px;
		color: var(--lb-dim);
	}
	.cap-hint {
		grid-column: 2;
		grid-row: 1;
		white-space: nowrap;
	}

	@media (hover: hover) and (pointer: fine) {
		.lightbox .icon-btn:not(:disabled):hover,
		.nav:hover {
			background: oklch(1 0 0 / 0.08);
			color: var(--lb-ink);
		}
		.cap-person:hover {
			text-decoration-color: var(--lb-ink);
		}
		.pdf-open:hover {
			background: oklch(1 0 0 / 0.08);
		}
	}

	@media (max-width: 899px) {
		.bar {
			padding: 4px 2px 4px 16px;
		}
		.pct {
			display: none;
		}
		.image {
			max-width: 100%;
			max-height: 100%;
		}
		.nav {
			top: auto;
			bottom: 130px;
			width: 44px;
			height: 44px;
			background: oklch(0 0 0 / 0.5);
			translate: none;
		}
		.caption {
			grid-template-columns: minmax(0, 1fr);
			padding: 12px 16px calc(14px + env(safe-area-inset-bottom, 0px));
		}
		.cap-hint {
			display: none;
		}
		.cap-title {
			font-size: 17px;
		}
		.cap-person {
			min-height: 40px;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.image {
			transition: opacity 150ms ease-out;
		}
	}
</style>
