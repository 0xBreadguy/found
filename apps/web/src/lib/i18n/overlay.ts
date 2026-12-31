import {
	isValidOverlayLocale,
	validateContentOverlay,
	type PublishedBundle,
	type PublishedContentOverlay
} from '@found/core';
import { DEFAULT_LOCALE } from './index';

/**
 * Resolves the optional sibling overlay URL for a loaded same-origin bundle
 * (e.g. `/family/published-bundle.json` + `'de'` -> `/family/overlay-de.json`).
 * Returns `null` for the default canonical locale, local/in-memory bundles,
 * invalid locale codes, or non-same-origin paths.
 */
export function resolveOverlayUrl(bundleUrl: string | null, locale: string): string | null {
	if (!bundleUrl || locale === DEFAULT_LOCALE || !isValidOverlayLocale(locale)) return null;
	const trimmed = bundleUrl.trim();
	if (!trimmed || trimmed.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
		return null;
	}
	if (!trimmed.startsWith('/') && !trimmed.startsWith('./')) return null;

	const withoutQuery = trimmed.split(/[?#]/, 1)[0] ?? '';
	const lastSlash = withoutQuery.lastIndexOf('/');
	if (lastSlash === -1) return null;

	const dir = withoutQuery.slice(0, lastSlash + 1);
	if (/(?:^|\/)\.\.(?:\/|$)/.test(dir)) return null;
	return `${dir}overlay-${locale}.json`;
}

/**
 * Fetches and validates an optional static content overlay. Missing files (404),
 * HTML responses (SPA fallback or passcode gate), schema/PII failures, or
 * archive/mode mismatches fail closed and return `null` silently.
 */
export async function fetchValidatedOverlay(
	url: string,
	bundle: PublishedBundle,
	expectedLocale: string,
	fetchImpl: typeof fetch = fetch
): Promise<PublishedContentOverlay | null> {
	if (!isValidOverlayLocale(expectedLocale)) return null;
	try {
		const res = await fetchImpl(url, {
			method: 'GET',
			headers: { Accept: 'application/json' },
			credentials: 'same-origin'
		});
		if (!res.ok) return null;
		const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
		if (!contentType.includes('json')) return null;
		const json = (await res.json()) as unknown;
		const overlay = validateContentOverlay(json, bundle);
		if (overlay.locale !== expectedLocale) return null;
		return overlay;
	} catch {
		return null;
	}
}
