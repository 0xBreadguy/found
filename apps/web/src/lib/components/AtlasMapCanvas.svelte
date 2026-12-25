<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import type { Place, PublishedBundle } from '@found/core/schema';
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { createAtlasMap } from '$lib/engine/map-engine';
	import type {
		AtlasMapFilters,
		AtlasMapHandle,
		AtlasMapProjection,
		AtlasMapTheme
	} from '$lib/engine';

	interface Props {
		bundle: PublishedBundle | null;
		filters?: AtlasMapFilters;
		theme?: AtlasMapTheme;
		projection?: AtlasMapProjection;
		focusPlace?: Place | null;
		pmtilesUrl?: string;
		class?: string;
		onPlaceSelect?: (placeId: string | null) => void;
		onPlaceHover?: (placeId: string | null) => void;
		onCorridorSelect?: (corridorId: string | null) => void;
		onHandleReady?: (handle: AtlasMapHandle | null) => void;
	}

	let {
		bundle,
		filters = {},
		theme = 'paper',
		projection = 'globe',
		focusPlace = null,
		pmtilesUrl,
		class: className = '',
		onPlaceSelect,
		onPlaceHover,
		onCorridorSelect,
		onHandleReady
	}: Props = $props();

	let containerEl: HTMLDivElement | null = $state(null);
	let handle: AtlasMapHandle | null = $state(null);

	onMount(() => {
		if (!containerEl) return;
		const mapHandle = createAtlasMap(containerEl, {
			theme,
			projection,
			pmtilesUrl,
			onPlaceSelect,
			onPlaceHover,
			onCorridorSelect
		});
		handle = mapHandle;
		onHandleReady?.(mapHandle);

		if (bundle) {
			mapHandle.setData(bundle, filters);
		}
	});

	onDestroy(() => {
		onHandleReady?.(null);
		handle?.destroy();
		handle = null;
	});

	$effect(() => {
		if (handle && bundle) {
			handle.setData(bundle, filters);
		}
	});

	$effect(() => {
		if (handle) {
			handle.setTheme(theme);
		}
	});

	$effect(() => {
		if (handle) {
			handle.setProjection(projection);
		}
	});

	$effect(() => {
		if (handle && focusPlace) {
			handle.flyToPlace(focusPlace);
		}
	});

	export function getHandle(): AtlasMapHandle | null {
		return handle;
	}
</script>

<div class="atlas-map-canvas {className}" bind:this={containerEl}></div>

<style>
	.atlas-map-canvas {
		width: 100%;
		height: 100%;
		min-height: 420px;
		position: relative;
	}
	/* MapLibre chrome, re-inked. Scoped so it outranks maplibre-gl.css, which now
	   arrives with this lazy chunk — after app.css rather than before it. */
	.atlas-map-canvas:global(.maplibregl-map) {
		font-family: var(--font-sans);
		background: var(--paper);
	}
	.atlas-map-canvas :global(.maplibregl-canvas:focus-visible) {
		outline: none;
	}
</style>
