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

	test('returns undefined for no usable links and caps the list', () => {
		expect(parseHostLinks(undefined)).toBeUndefined();
		expect(parseHostLinks({ href: '/a', label: 'A' })).toBeUndefined();
		expect(parseHostLinks([{ href: 'https://x', label: 'X' }])).toBeUndefined();
		const many = Array.from({ length: 6 }, (_, i) => ({ href: `/p${i}`, label: `P${i}` }));
		expect(parseHostLinks(many)).toHaveLength(4);
	});
});
