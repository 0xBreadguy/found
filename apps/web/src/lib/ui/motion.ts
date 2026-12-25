import type { TransitionConfig } from 'svelte/transition';
import { easeStandard, prefersReducedMotion } from './format';

/**
 * Enter/exit transitions. Svelte reverses these mid-flight, so every overlay
 * stays interruptible. Exits are shorter and travel less than enters, and under
 * reduced motion everything collapses to a plain opacity cross-fade.
 */

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

function fadeOnly(duration: number): TransitionConfig {
	return { duration, easing: easeOut, css: (t) => `opacity:${t}` };
}

export function fadeIn(_node: Element, { duration = 250 }: { duration?: number } = {}): TransitionConfig {
	return fadeOnly(duration);
}

export function fadeOut(_node: Element, { duration = 150 }: { duration?: number } = {}): TransitionConfig {
	return fadeOnly(duration);
}

/** Centred dialog: 0.98 → 1 on enter, back to 0.99 on exit. */
export function dialogIn(_node: Element): TransitionConfig {
	if (prefersReducedMotion()) return fadeOnly(150);
	return {
		duration: 350,
		easing: easeStandard,
		css: (t) => `opacity:${Math.min(1, t * 1.6)};scale:${0.98 + 0.02 * t};translate:0 ${(1 - t) * 8}px`
	};
}

export function dialogOut(_node: Element): TransitionConfig {
	if (prefersReducedMotion()) return fadeOnly(150);
	return {
		duration: 150,
		easing: easeOut,
		css: (t) => `opacity:${t};scale:${0.99 + 0.01 * t}`
	};
}

/** Bottom sheet: a drawer whose destination has meaning, so it slides fully. */
export function sheetIn(_node: Element): TransitionConfig {
	if (prefersReducedMotion()) return fadeOnly(150);
	return {
		duration: 450,
		easing: easeStandard,
		css: (t) => `translate:0 ${(1 - t) * 70}%;opacity:${Math.min(1, t * 2.5)}`
	};
}

export function sheetOut(_node: Element): TransitionConfig {
	if (prefersReducedMotion()) return fadeOnly(150);
	return {
		duration: 200,
		easing: easeOut,
		css: (t) => `translate:0 ${(1 - t) * 40}%;opacity:${t}`
	};
}

/** Side panel entering from the right edge it is docked to. */
export function panelIn(_node: Element): TransitionConfig {
	if (prefersReducedMotion()) return fadeOnly(150);
	return {
		duration: 350,
		easing: easeStandard,
		css: (t) => `translate:${(1 - t) * 32}px 0;opacity:${Math.min(1, t * 1.8)}`
	};
}

export function panelOut(_node: Element): TransitionConfig {
	if (prefersReducedMotion()) return fadeOnly(120);
	return {
		duration: 150,
		easing: easeOut,
		css: (t) => `translate:${(1 - t) * 12}px 0;opacity:${t}`
	};
}

/** Small popover anchored above/below a trigger. `y` is the travel in px. */
export function popIn(
	_node: Element,
	{ y = -8, origin = 'top left' }: { y?: number; origin?: string } = {}
): TransitionConfig {
	if (prefersReducedMotion()) return fadeOnly(120);
	return {
		duration: 250,
		easing: easeStandard,
		css: (t) =>
			`opacity:${Math.min(1, t * 1.8)};scale:${0.97 + 0.03 * t};translate:0 ${(1 - t) * y}px;transform-origin:${origin}`
	};
}

export function popOut(
	_node: Element,
	{ origin = 'top left' }: { origin?: string } = {}
): TransitionConfig {
	return {
		duration: 150,
		easing: easeOut,
		css: (t) => `opacity:${t};scale:${0.985 + 0.015 * t};transform-origin:${origin}`
	};
}
