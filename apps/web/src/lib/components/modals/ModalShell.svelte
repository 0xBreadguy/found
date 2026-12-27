<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { TransitionConfig } from 'svelte/transition';
	import Icon from '../Icon.svelte';
	import { ui } from '$lib/ui/ui.svelte';
	import { dialogIn, dialogOut, fadeIn, fadeOut, sheetIn, sheetOut } from '$lib/ui/motion';

	interface Props {
		title: string;
		kicker?: string;
		size?: 'md' | 'lg';
		onclose: () => void;
		children: Snippet;
		footer?: Snippet;
	}

	let { title, kicker, size = 'md', onclose, children, footer }: Props = $props();

	let dialogEl: HTMLDivElement | null = $state(null);
	const titleId = `modal-${Math.random().toString(36).slice(2, 9)}`;

	const FOCUSABLE =
		'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

	// Focus moves into the dialog, stays there, and returns where it came from.
	$effect(() => {
		const el = dialogEl;
		if (!el) return;
		const previous = document.activeElement as HTMLElement | null;
		const first = el.querySelector<HTMLElement>('[data-autofocus]') ?? el;
		first.focus({ preventScroll: true });
		return () => previous?.focus?.({ preventScroll: true });
	});

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			onclose();
			return;
		}
		if (event.key !== 'Tab' || !dialogEl) return;
		const items = [...dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
		if (items.length === 0) return;
		const first = items[0]!;
		const last = items[items.length - 1]!;
		if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogEl)) {
			event.preventDefault();
			last.focus();
		} else if (!event.shiftKey && document.activeElement === last) {
			event.preventDefault();
			first.focus();
		}
	}

	// Centred dialog on desktop; a bottom sheet rising from the thumb on phones.
	const enter = (node: Element): TransitionConfig => (ui.isMobile ? sheetIn(node) : dialogIn(node));
	const exit = (node: Element): TransitionConfig => (ui.isMobile ? sheetOut(node) : dialogOut(node));
</script>

<div class="layer">
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="scrim" onclick={onclose} in:fadeIn={{ duration: 200 }} out:fadeOut></div>
	<div
		class={['dialog', `dialog--${size}`]}
		role="dialog"
		aria-modal="true"
		aria-labelledby={titleId}
		tabindex="-1"
		bind:this={dialogEl}
		onkeydown={onKeydown}
		in:enter
		out:exit
	>
		<header class="dialog-head">
			<div>
				{#if kicker}<p class="kicker">{kicker}</p>{/if}
				<h2 id={titleId} class="display dialog-title">{title}</h2>
			</div>
			<button type="button" class="icon-btn" aria-label="Close" onclick={onclose}>
				<Icon name="close" size={17} />
			</button>
		</header>
		<div class="dialog-body scroll-y">
			{@render children()}
		</div>
		{#if footer}
			<footer class="dialog-foot">
				{@render footer()}
			</footer>
		{/if}
	</div>
</div>

<style>
	.layer {
		position: fixed;
		inset: 0;
		z-index: 90;
		display: grid;
		place-items: center;
		padding: 24px;
	}
	.scrim {
		position: absolute;
		inset: 0;
		background: var(--scrim);
	}
	.dialog {
		position: relative;
		display: flex;
		flex-direction: column;
		width: 100%;
		max-width: 560px;
		max-height: min(88dvh, 860px);
		border: 1px solid transparent;
		border-radius: 12px;
		background: var(--surface);
		box-shadow: var(--shadow-modal);
		outline: none;
	}
	.dialog--lg {
		max-width: 660px;
	}
	.dialog-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 16px;
		padding: 22px 16px 16px 26px;
		border-bottom: 1px solid var(--line);
		flex: none;
	}
	.dialog-title {
		margin-top: 6px;
		font-size: 30px;
	}
	.dialog-body {
		flex: 1;
		min-height: 0;
		padding: 20px 26px 24px;
	}
	.dialog-foot {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 8px;
		padding: 14px 26px;
		border-top: 1px solid var(--line);
		flex: none;
	}

	@media (max-width: 899px) {
		.layer {
			place-items: end center;
			padding: 0;
		}
		.dialog,
		.dialog--lg {
			max-width: none;
			max-height: 94dvh;
			border-radius: 16px 16px 0 0;
		}
		.dialog-head {
			padding: 18px 8px 14px 18px;
		}
		.dialog-title {
			font-size: 26px;
		}
		.dialog-body {
			padding: 18px 18px 22px;
		}
		.dialog-foot {
			padding: 12px 18px calc(12px + env(safe-area-inset-bottom, 0px));
		}
		.dialog-foot :global(.btn) {
			flex: 1;
		}
	}
</style>
