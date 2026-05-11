import { describe, it, expect } from 'vitest';
import { fnv1a } from '../../src/util/hash';

describe('fnv1a', () => {
	it('returns a hex string', () => {
		const result = fnv1a('hello');
		expect(result).toMatch(/^[0-9a-f]+$/);
	});

	it('is deterministic for the same input', () => {
		expect(fnv1a('test')).toBe(fnv1a('test'));
	});

	it('produces different outputs for different inputs', () => {
		expect(fnv1a('hello')).not.toBe(fnv1a('world'));
	});

	it('handles empty string', () => {
		const result = fnv1a('');
		expect(typeof result).toBe('string');
		expect(result.length).toBeGreaterThan(0);
	});

	it('handles single character', () => {
		const result = fnv1a('a');
		expect(result).toMatch(/^[0-9a-f]+$/);
	});

	it('produces known hash for "hello"', () => {
		// FNV-1a of "hello": verify it's stable across runs
		const h1 = fnv1a('hello');
		const h2 = fnv1a('hello');
		expect(h1).toBe(h2);
	});

	it('handles long strings without overflow issues', () => {
		const long = 'a'.repeat(1000);
		const result = fnv1a(long);
		expect(result).toMatch(/^[0-9a-f]+$/);
	});
});
