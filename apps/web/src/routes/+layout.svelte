<script lang="ts">
	import '../app.css';
	import { onMount, untrack } from 'svelte';
	import { archiveStore } from '$lib/stores/archive.svelte';
	import { i18n } from '$lib/i18n/i18n.svelte';

	let { children } = $props();

	onMount(() => {
		i18n.init();
		void archiveStore.initialize();
	});

	$effect(() => {
		const locale = i18n.locale;
		untrack(() => {
			void archiveStore.loadOverlayForLocale(locale);
		});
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
	<meta name="theme-color" content={archiveStore.theme === 'dark' ? '#0d0f13' : '#fbfcfd'} />
</svelte:head>

{@render children()}
