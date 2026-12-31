import { describe, it, expect } from 'vitest';
import {
	clamp,
	findExactInLines,
	findFuzzyInLines,
	findTrimmedCandidates,
} from '../../src/util/anchors';

describe('clamp', () => {
	it('clamps below the lower bound', () => {
		expect(clamp(2, 5, 10)).toBe(5);
	});

	it('returns the value when equal to the lower bound', () => {
		expect(clamp(5, 5, 10)).toBe(5);
	});

	it('returns the value when within bounds', () => {
		expect(clamp(7, 5, 10)).toBe(7);
	});

	it('returns the value when equal to the upper bound', () => {
		expect(clamp(10, 5, 10)).toBe(10);
	});

	it('clamps above the upper bound', () => {
		expect(clamp(15, 5, 10)).toBe(10);
	});
});

describe('findExactInLines', () => {
	it('returns null when the anchor is empty (no empty lines to match)', () => {
		expect(findExactInLines(['a', 'b'], '', 1)).toBeNull();
	});

	it('returns null when the anchor is missing', () => {
		expect(findExactInLines(['alpha', 'beta'], 'gamma', 1)).toBeNull();
	});

	it('finds a single exact match', () => {
		expect(findExactInLines(['x', 'target', 'y'], 'target', 1)).toEqual({ from: 2, to: 2 });
	});

	it('prefers the duplicate closest to preferLine', () => {
		// 'dup' appears at lines 1 and 7; preferLine 6 is closer to 7.
		const lines = ['dup', 'a', 'b', 'c', 'd', 'e', 'dup'];
		expect(findExactInLines(lines, 'dup', 6)).toEqual({ from: 7, to: 7 });
	});

	it('chooses the earlier match on a tie and handles a preferred line past the end', () => {
		expect(findExactInLines(['same', 'x', 'same'], 'same', 2)).toEqual({ from: 1, to: 1 });
		expect(findExactInLines(['same', 'x', 'same'], 'same', 999)).toEqual({ from: 3, to: 3 });
	});

	it('resolves a multi-line anchor', () => {
		const lines = ['preamble', 'line one', 'line two', 'trailer'];
		expect(findExactInLines(lines, 'line one\nline two', 1)).toEqual({ from: 2, to: 3 });
	});

	it('skips a position whose first line matches but later lines do not', () => {
		// 'line one' matches at line 1 but line 2 differs; real match starts at line 3.
		const lines = ['line one', 'wrong', 'line one', 'line two'];
		expect(findExactInLines(lines, 'line one\nline two', 1)).toEqual({ from: 3, to: 4 });
	});
});

describe('findFuzzyInLines', () => {
	it('finds a fuzzy match within max drift', () => {
		// 'helo world' vs 'hello world' = 1 edit / 11 chars ≈ 0.09 drift.
		expect(findFuzzyInLines(['hello world'], 'helo world', 1, 0.4)).toEqual({ from: 1, to: 1 });
	});

	it('rejects candidates over max drift and returns null', () => {
		expect(findFuzzyInLines(['completely different content'], 'hello world', 1, 0.1)).toBeNull();
	});

	it('returns null when there are no candidates (empty lines)', () => {
		expect(findFuzzyInLines([], 'hello world', 1, 0.5)).toBeNull();
	});

	it('returns null at the boundary where the anchor span exceeds the lines', () => {
		// span (2) > lines.length (1) → loop never runs.
		expect(findFuzzyInLines(['only one line'], 'line one\nline two', 1, 0.5)).toBeNull();
	});

	it('prefers the closer of two passing candidates', () => {
		// Both lines match exactly (drift 0); line 2 is closer to preferLine 2.
		const lines = ['match', 'match'];
		expect(findFuzzyInLines(lines, 'match', 2, 0.3)).toEqual({ from: 2, to: 2 });
	});

	it('keeps the better-scoring earlier candidate when a later one scores worse', () => {
		// Line 1 is an exact match (score 0); line 2 has drift and is farther.
		const lines = ['match', 'matc'];
		expect(findFuzzyInLines(lines, 'match', 1, 0.3)).toEqual({ from: 1, to: 1 });
	});
});

describe('findTrimmedCandidates', () => {
	it('rejects an anchor whose first line is too short after trimming', () => {
		// 'short line'.trim().length === 10 < default 12.
		expect(findTrimmedCandidates(['short line'], 'short line', 1)).toEqual([]);
	});

	it('rejects an anchor whose first line is empty', () => {
		expect(findTrimmedCandidates(['whatever'], '\nlong enough line here', 1)).toEqual([]);
	});

	it('matches a first line that only differs by surrounding whitespace', () => {
		const lines = ['  long anchor text  ', 'other'];
		expect(findTrimmedCandidates(lines, 'long anchor text', 1)).toEqual([1]);
	});

	it('verifies remaining lines of a multi-line anchor (matching)', () => {
		const lines = ['  first line here  ', '  second line here  ', 'x'];
		expect(findTrimmedCandidates(lines, 'first line here\nsecond line here', 1)).toEqual([1]);
	});

	it('rejects a multi-line anchor when a later line does not match (regression)', () => {
		const lines = ['  first line here  ', 'wrong second line'];
		expect(findTrimmedCandidates(lines, 'first line here\nsecond line here', 1)).toEqual([]);
	});

	it('rejects a multi-line anchor whose subsequent line is out of range', () => {
		// First line matches at the last line; lines[1] is undefined → '' !== second line.
		expect(findTrimmedCandidates(['first line here'], 'first line here\nsecond line here', 1)).toEqual([]);
	});

	it('returns empty when the trimmed first line is not present', () => {
		expect(findTrimmedCandidates(['totally different', 'also different'], 'first line here', 1)).toEqual([]);
	});

	it('orders multiple matches by proximity to preferLine', () => {
		const lines = ['long anchor text', 'long anchor text', 'long anchor text'];
		// All three match; preferLine 2 → [2, 1, 3].
		expect(findTrimmedCandidates(lines, 'long anchor text', 2)).toEqual([2, 1, 3]);
	});
});
