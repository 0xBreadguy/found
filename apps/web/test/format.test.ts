import { describe, expect, test } from 'bun:test';
import { fmtBytes } from '../src/lib/ui/format';

describe('fmtBytes', () => {
	test('carries rounded kilobytes into megabytes', () => {
		expect(fmtBytes(1048063)).toBe('1023 KB');
		expect(fmtBytes(1048064)).toBe('1.0 MB');
		expect(fmtBytes(1048570)).toBe('1.0 MB');
		expect(fmtBytes(1048575)).toBe('1.0 MB');
		expect(fmtBytes(1048576)).toBe('1.0 MB');
	});

	test('preserves other byte, kilobyte and megabyte output', () => {
		expect(fmtBytes(-5)).toBe('-5 B');
		expect(fmtBytes(0)).toBe('0 B');
		expect(fmtBytes(1023)).toBe('1023 B');
		expect(fmtBytes(1024)).toBe('1 KB');
		expect(fmtBytes(1536)).toBe('2 KB');
		expect(fmtBytes(1572864)).toBe('1.5 MB');
		expect(fmtBytes(2147483648)).toBe('2048.0 MB');
		expect(fmtBytes(2199023255552)).toBe('2097152.0 MB');
	});
});
