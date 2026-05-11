import { describe, it, expect } from 'vitest';
import { levenshtein, driftScore } from '../../src/util/levenshtein';

describe('levenshtein', () => {
	it('returns 0 for identical strings', () => {
		expect(levenshtein('hello', 'hello')).toBe(0);
	});

	it('returns b.length when a is empty', () => {
		expect(levenshtein('', 'abc')).toBe(3);
	});

	it('returns a.length when b is empty', () => {
		expect(levenshtein('xyz', '')).toBe(3);
	});

	it('computes single substitution', () => {
		expect(levenshtein('cat', 'bat')).toBe(1);
	});

	it('computes single insertion', () => {
		expect(levenshtein('cat', 'cats')).toBe(1);
	});

	it('computes single deletion', () => {
		expect(levenshtein('cats', 'cat')).toBe(1);
	});

	it('handles completely different strings', () => {
		expect(levenshtein('abc', 'xyz')).toBe(3);
	});

	it('handles multi-character edits', () => {
		expect(levenshtein('kitten', 'sitting')).toBe(3);
	});

	it('handles unicode-safe charCode comparison', () => {
		expect(levenshtein('a', 'b')).toBe(1);
	});

	it('is case-sensitive', () => {
		expect(levenshtein('Hello', 'hello')).toBe(1);
	});

	it('handles empty both', () => {
		expect(levenshtein('', '')).toBe(0);
	});
});

describe('driftScore', () => {
	it('returns 0 when strings are identical', () => {
		expect(driftScore('same', 'same')).toBe(0);
	});

	it('returns 0 when both are empty', () => {
		expect(driftScore('', '')).toBe(0);
	});

	it('returns value between 0 and 1 for partial match', () => {
		const score = driftScore('hello world', 'hello there');
		expect(score).toBeGreaterThan(0);
		expect(score).toBeLessThanOrEqual(1);
	});

	it('returns 1 when completely different same-length strings', () => {
		const score = driftScore('aaa', 'bbb');
		expect(score).toBe(1);
	});

	it('normalizes by max length', () => {
		// "abc" → "abcdef": 3 insertions, max=6, score = 3/6 = 0.5
		expect(driftScore('abc', 'abcdef')).toBeCloseTo(0.5);
	});

	it('handles single-char strings', () => {
		expect(driftScore('a', 'b')).toBe(1);
		expect(driftScore('a', 'a')).toBe(0);
	});
});
