import { describe, expect, test } from 'bun:test';
import { parseHostLinks } from '../src/lib/engine/intake-client';

describe('parseHostLinks', () => {
	test('keeps same-origin links with a known kind', () => {
		expect(
			parseHostLinks([
				{ href: '/mine', label: ' My suggestions ', kind: 'submissions' },
				{ href: '/admin?status=open', label: 'Review', kind: 'review' },
				{ href: '/help', label: 'Help', kind: 'other' }
			])
		).toEqual([
			{ href: '/mine', label: 'My suggestions', kind: 'submissions' },
			{ href: '/admin?status=open', label: 'Review', kind: 'review' },
			{ href: '/help', label: 'Help' }
		]);
	});

	test('drops off-site, script and malformed links one by one', () => {
		expect(
			parseHostLinks([
				{ href: 'https://evil.example/', label: 'Off site' },
				{ href: '//evil.example/', label: 'Protocol relative' },
				{ href: '/\\evil.example', label: 'Backslash' },
				{ href: 'javascript:alert(1)', label: 'Script' },
				{ href: '/ok', label: '' },
				{ href: '/ok', label: 'x'.repeat(41) },
				{ href: '/ok' },
				null,
				'string',
				{ href: '/kept', label: 'Kept' }
			])
		).toEqual([{ href: '/kept', label: 'Kept' }]);
	});

	test('deduplicates hrefs while keeping the first valid entry', () => {
		expect(
			parseHostLinks([
				{ href: '/mine', label: '' },
				{ href: '/mine', label: 'My suggestions', kind: 'submissions' },
				{ href: '/mine', label: 'Duplicate', kind: 'review' },
				{ href: '/review', label: 'Review', kind: 'review' },
				{ href: '/review', label: 'Review again' }
			])
		).toEqual([
			{ href: '/mine', label: 'My suggestions', kind: 'submissions' },
			{ href: '/review', label: 'Review', kind: 'review' }
		]);
	});

	test('returns undefined for no usable links and caps the list', () => {
		expect(parseHostLinks(undefined)).toBeUndefined();
		expect(parseHostLinks({ href: '/a', label: 'A' })).toBeUndefined();
		expect(parseHostLinks([{ href: 'https://x', label: 'X' }])).toBeUndefined();
		const many = Array.from({ length: 6 }, (_, i) => ({ href: `/p${i}`, label: `P${i}` }));
		expect(parseHostLinks(many)).toHaveLength(4);
	});
});
