import { describe, it, expect } from 'vitest';
import { hunksCoveredByRanges } from '../../src/runner/InsightsRunner';
import type { DiffHunk } from '../../src/util/textDiff';

function hunk(newFrom: number, newTo: number): DiffHunk {
	return {
		oldFrom: newFrom,
		oldTo: newTo,
		newFrom,
		newTo,
		oldLines: [],
		newLines: [],
	};
}

function range(from: number, to: number) {
	return { from, to };
}

describe('hunksCoveredByRanges', () => {
	it('returns true when there are no hunks', () => {
		expect(hunksCoveredByRanges([], [range(1, 10)])).toBe(true);
	});

	it('returns true when a normal hunk fits inside a range', () => {
		expect(hunksCoveredByRanges([hunk(3, 5)], [range(1, 10)])).toBe(true);
	});

	it('returns false when a normal hunk is outside all ranges', () => {
		expect(hunksCoveredByRanges([hunk(15, 18)], [range(1, 10)])).toBe(false);
	});

	it('returns false when a hunk partially overlaps but extends beyond range', () => {
		expect(hunksCoveredByRanges([hunk(8, 12)], [range(1, 10)])).toBe(false);
	});

	it('returns true when multiple hunks each fit inside their respective ranges', () => {
		const hunks = [hunk(2, 3), hunk(7, 9)];
		const ranges = [range(1, 5), range(6, 10)];
		expect(hunksCoveredByRanges(hunks, ranges)).toBe(true);
	});

	it('returns false when only one of two hunks is covered', () => {
		const hunks = [hunk(2, 3), hunk(20, 22)];
		const ranges = [range(1, 5)];
		expect(hunksCoveredByRanges(hunks, ranges)).toBe(false);
	});

	// Bug fix: pure-deletion hunks (newTo = newFrom - 1) must NOT be spuriously covered.
	it('does not mark a pure-deletion hunk as covered when its position is outside ranges', () => {
		// Deletion at position newFrom=5 → position = 4, outside range 10–20
		const deletionHunk = hunk(5, 4); // newTo = newFrom - 1
		expect(hunksCoveredByRanges([deletionHunk], [range(10, 20)])).toBe(false);
	});

	it('marks a pure-deletion hunk as covered when its position falls inside a range', () => {
		// Deletion at newFrom=5 → position = 4, inside range 1–10
		const deletionHunk = hunk(5, 4);
		expect(hunksCoveredByRanges([deletionHunk], [range(1, 10)])).toBe(true);
	});

	it('returns true when no ranges exist but no hunks either', () => {
		expect(hunksCoveredByRanges([], [])).toBe(true);
	});

	it('returns false when hunks exist but ranges are empty', () => {
		expect(hunksCoveredByRanges([hunk(1, 3)], [])).toBe(false);
	});

	it('handles a hunk exactly matching the range boundaries', () => {
		expect(hunksCoveredByRanges([hunk(1, 10)], [range(1, 10)])).toBe(true);
	});

	it('handles a single-line hunk at the boundary of a range', () => {
		expect(hunksCoveredByRanges([hunk(10, 10)], [range(1, 10)])).toBe(true);
		expect(hunksCoveredByRanges([hunk(11, 11)], [range(1, 10)])).toBe(false);
	});
});
