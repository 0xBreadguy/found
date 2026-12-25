<script lang="ts">
	import 'maplibre-gl/dist/maplibre-gl.css';
	import { onMount } from 'svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';

	let { children } = $props();

	onMount(() => {
		void archiveStore.initialize();
	});
</script>

<div class="found-shell" data-theme={archiveStore.theme}>
	{@render children()}
</div>

<style>
	:global(*, *::before, *::after) {
		box-sizing: border-box;
	}

	:global(html, body) {
		margin: 0;
		padding: 0;
		min-height: 100%;
		font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
		-webkit-font-smoothing: antialiased;
	}

	.found-shell {
		min-height: 100vh;
		background: var(--bg, #f8f7f4);
		color: var(--fg, #18181b);
	}

	.found-shell[data-theme='dark'] {
		--bg: #0e1013;
		--surface: #16191f;
		--border: #272c36;
		--fg: #f1f5f9;
		--muted: #94a3b8;
		--accent: #f59e0b;
	}

	.found-shell[data-theme='light'] {
		--bg: #f8f7f4;
		--surface: #ffffff;
		--border: #e4e1d8;
		--fg: #18181b;
		--muted: #64615a;
		--accent: #b45309;
	}
</style>
