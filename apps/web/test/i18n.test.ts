import { describe, expect, test } from 'bun:test';
import en from '../src/lib/i18n/locales/en.json';
import {
	DEFAULT_LOCALE,
	LOCALES,
	SUPPORTED_LOCALES,
	extractPlaceholders,
	formatKinshipLabel,
	resolveLocale,
	translate,
	type LocaleCode,
	type MessageKey
} from '../src/lib/i18n';
import { detectGateLocale, renderGatePage } from '../functions/lib/gate-page';

describe('modular UI i18n framework & locale completeness (CI check)', () => {
	const canonicalKeys = Object.keys(en) as MessageKey[];

	test('every registered locale matches en.json keys, has no empty values, and preserves interpolation placeholders', () => {
		expect(SUPPORTED_LOCALES.some((l) => l.code === DEFAULT_LOCALE)).toBe(true);

		for (const meta of SUPPORTED_LOCALES) {
			const dict = LOCALES[meta.code] as Record<string, string>;
			expect(dict).toBeDefined();

			const localeKeys = Object.keys(dict);
			const missing = canonicalKeys.filter((k) => !Object.prototype.hasOwnProperty.call(dict, k));
			const extra = localeKeys.filter((k) => !Object.prototype.hasOwnProperty.call(en, k));

			expect(missing).toEqual([]);
			expect(extra).toEqual([]);

			for (const key of canonicalKeys) {
				const val = dict[key];
				expect(typeof val).toBe('string');
				expect(val!.trim().length).toBeGreaterThan(0);

				const expectedPlaceholders = extractPlaceholders(en[key]);
				const actualPlaceholders = extractPlaceholders(val!);
				expect(actualPlaceholders).toEqual(expectedPlaceholders);
			}
		}
	});

	test('resolves locales cleanly from query params or Accept-Language headers and defaults to English', () => {
		expect(resolveLocale(undefined)).toBe('en');
		expect(resolveLocale('')).toBe('en');
		expect(resolveLocale('fr-FR,fr;q=0.9')).toBe('en');
		expect(resolveLocale('de')).toBe('de');
		expect(resolveLocale('de-DE,de;q=0.9,en;q=0.8')).toBe('de');
		expect(resolveLocale('en-US,de;q=0.8')).toBe('en');
	});

	test('falls back automatically to English when a partial locale omits a key', () => {
		const partial: Record<LocaleCode, Partial<Record<MessageKey, string>>> = {
			en,
			de: { 'nav.tree': 'Stammbaum' }
		};
		expect(translate('de', 'nav.tree', undefined, partial)).toBe('Stammbaum');
		expect(translate('de', 'nav.overview', undefined, partial)).toBe('Index');
		expect(translate('de', 'tree.steps', { count: 4 }, partial)).toBe('4 steps');
	});

	test('localizes kinship labels cleanly while leaving English labels verbatim', () => {
		expect(formatKinshipLabel('en', 'Maternal 2nd Great-Grandmother')).toBe(
			'Maternal 2nd Great-Grandmother'
		);
		expect(formatKinshipLabel('de', 'Self')).toBe('Selbst');
		expect(formatKinshipLabel('de', 'Maternal Grandfather')).toBe('Großvater (mütterlicherseits)');
		expect(formatKinshipLabel('de', 'Paternal 2nd Great-Grandfather')).toBe(
			'2× Ur-Großvater (väterlicherseits)'
		);
		expect(formatKinshipLabel('de', 'Spouse of Maternal Aunt')).toBe(
			'Ehepartner von Tante (mütterlicherseits)'
		);
		expect(formatKinshipLabel('de', '1st Cousin once removed')).toBe('Cousin / Cousine');
	});

	test('renders the Cloudflare passcode gate page in English by default and German when requested', async () => {
		const enRes = renderGatePage({ notice: 'invalid_passcode' });
		const enHtml = await enRes.text();
		expect(enHtml).toContain('<html lang="en">');
		expect(enHtml).toContain('A family archive, kept for family.');
		expect(enHtml).toContain('Family passcode');

		const deRes = renderGatePage({ notice: 'invalid_passcode', lang: 'de-DE,de;q=0.9' });
		const deHtml = await deRes.text();
		expect(deHtml).toContain('<html lang="de">');
		expect(deHtml).toContain('Ein Familienarchiv, für die Familie bewahrt.');
		expect(deHtml).toContain('Familienpasswort');
		expect(deHtml).toContain('Dieses Passwort hat nicht gepasst.');

		const reqQuery = new Request('https://archive.example/?lang=de', {
			headers: { 'Accept-Language': 'en-US' }
		});
		expect(detectGateLocale(reqQuery)).toBe('de');

		const reqHeader = new Request('https://archive.example/', {
			headers: { 'Accept-Language': 'de-AT,de;q=0.9' }
		});
		expect(detectGateLocale(reqHeader)).toBe('de');
	});
});
