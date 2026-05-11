import { describe, it, expect } from 'bun:test';
import { levenshtein, driftScore } from '../../src/util/levenshtein';

describe('levenshtein (bun)', () => {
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

	it('handles both empty', () => {
		expect(levenshtein('', '')).toBe(0);
	});

	it('computes kitten → sitting (edit distance 3)', () => {
		expect(levenshtein('kitten', 'sitting')).toBe(3);
	});
});

describe('driftScore (bun)', () => {
	it('returns 0 for identical strings', () => {
		expect(driftScore('same', 'same')).toBe(0);
	});

	it('returns 0 for both empty', () => {
		expect(driftScore('', '')).toBe(0);
	});

	it('returns value between 0 and 1 for partial match', () => {
		const score = driftScore('hello world', 'hello there');
		expect(score).toBeGreaterThan(0);
		expect(score).toBeLessThanOrEqual(1);
	});
});
