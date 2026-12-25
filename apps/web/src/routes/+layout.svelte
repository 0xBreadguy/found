<script lang="ts">
	import 'maplibre-gl/dist/maplibre-gl.css';
	import '../app.css';
	import { onMount } from 'svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';

	let { children } = $props();

	onMount(() => {
		void archiveStore.initialize();
	});

	// Theme lives on <html> so tokens, form controls and scrollbars all follow.
	// On a switch, transitions are suppressed for one frame so colours snap
	// together instead of smearing through 150ms of mismatched fades.
	let themeApplied = false;
	$effect(() => {
		const theme = archiveStore.theme;
		const root = document.documentElement;
		if (!themeApplied) {
			root.dataset.theme = theme;
			themeApplied = true;
			return;
		}
		root.setAttribute('data-theme-switching', '');
		root.dataset.theme = theme;
		void getComputedStyle(root).opacity;
		requestAnimationFrame(() => {
			requestAnimationFrame(() => root.removeAttribute('data-theme-switching'));
		});
	});
</script>

<svelte:head>
	<meta name="theme-color" content={archiveStore.theme === 'dark' ? '#0e0f11' : '#fbfaf8'} />
</svelte:head>

{@render children()}
