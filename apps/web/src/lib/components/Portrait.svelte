<script lang="ts">
	import type { PublicMediaItem } from '@found/core/schema';
	import { markPortraitBroken } from '$lib/ui/portraits.svelte';

	interface Props {
		item: PublicMediaItem;
		/** Rendered width in CSS px; height follows a 4:5 portrait crop. */
		size?: number;
		/** Accessible name. Leave empty when the portrait sits inside a labelled row. */
		alt?: string;
		/** When given, the portrait is its own button (e.g. opens the lightbox). */
		onopen?: () => void;
		openLabel?: string;
		class?: string;
	}

	let { item, size = 56, alt = '', onopen, openLabel, class: className = '' }: Props = $props();
</script>

{#snippet picture()}
	<img
		src={item.src}
		{alt}
		width={size}
		height={Math.round(size * 1.25)}
		loading="lazy"
		decoding="async"
		draggable="false"
		onerror={() => markPortraitBroken(item)}
	/>
{/snippet}

{#if onopen}
	<button
		type="button"
		class="portrait portrait--open {className}"
		style:--portrait-size="{size}px"
		aria-label={openLabel ?? 'Open portrait'}
		onclick={onopen}
	>
		{@render picture()}
	</button>
{:else}
	<span class="portrait {className}" style:--portrait-size="{size}px">
		{@render picture()}
	</span>
{/if}

<style>
	.portrait {
		position: relative;
		display: block;
		flex: none;
		/* A parent may set --portrait-w to resize at a breakpoint. */
		width: var(--portrait-w, var(--portrait-size));
		aspect-ratio: 4 / 5;
		border-radius: var(--r-xs);
		overflow: hidden;
		background: var(--sunken);
	}
	.portrait img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: 50% 22%;
	}
	/* Inset hairline in pure black/white so the photograph never bleeds into paper. */
	.portrait::after {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: inherit;
		outline: 1px solid var(--img-outline);
		outline-offset: -1px;
		pointer-events: none;
	}
	.portrait--open {
		cursor: zoom-in;
		transition: scale 150ms ease-out;
	}
	.portrait--open:active {
		scale: 0.96;
	}
	@media (hover: hover) and (pointer: fine) {
		.portrait--open img {
			transition: filter 150ms ease-out;
		}
		.portrait--open:hover img {
			filter: brightness(1.06);
		}
	}
</style>
