import { describe, it, expect } from 'vitest';
import { diff, MAX_LCS_CELLS, type DiffHunk } from '../../src/util/textDiff';

// Side length chosen so that (side+1)*(side+1) > MAX_LCS_CELLS, i.e. the precise
// LCS path would be skipped in favour of the bounded fallback.
const overBudgetSide = Math.ceil(Math.sqrt(MAX_LCS_CELLS)) + 5;

describe('diff budget hardening', () => {
	it('identical large input hits the fast path and returns [] without O(m*n) work', () => {
		const lines = Array.from({ length: overBudgetSide }, (_, i) => `line ${i}`);
		const text = lines.join('\n');
		// prev === next: must short-circuit before splitting/LCS even though the
		// (otherwise quadratic) input exceeds the cell budget.
		const hunks = diff(text, text);
		expect(hunks).toEqual([]);
	});

	it('large changed input takes the bounded fallback as one coarse replacement hunk', () => {
		const prevLines = Array.from({ length: overBudgetSide }, (_, i) => `prev ${i}`);
		const nextLines = Array.from({ length: overBudgetSide }, (_, i) => `next ${i}`);
		const prev = prevLines.join('\n');
		const next = nextLines.join('\n');

		const hunks = diff(prev, next);

		expect(hunks).toHaveLength(1);
		const hunk: DiffHunk = hunks[0]!;
		// Whole-document replacement: inclusive 1..m / 1..n ranges.
		expect(hunk.oldFrom).toBe(1);
		expect(hunk.oldTo).toBe(overBudgetSide);
		expect(hunk.newFrom).toBe(1);
		expect(hunk.newTo).toBe(overBudgetSide);
		// Line arrays cover every old and every new line.
		expect(hunk.oldLines).toEqual(prevLines);
		expect(hunk.newLines).toEqual(nextLines);
	});

	it('coarsens to a single full-replacement hunk even when only one line changed', () => {
		const prevLines = Array.from({ length: overBudgetSide }, (_, i) => `line ${i}`);
		const nextLines = prevLines.slice();
		nextLines[Math.floor(overBudgetSide / 2)] = 'CHANGED';

		const hunks = diff(prevLines.join('\n'), nextLines.join('\n'));

		// Conservative fallback: one hunk covering all lines (never misses a change).
		expect(hunks).toHaveLength(1);
		expect(hunks[0]).toMatchObject({
			oldFrom: 1,
			oldTo: overBudgetSide,
			newFrom: 1,
			newTo: overBudgetSide,
		});
		expect(hunks[0]!.oldLines).toEqual(prevLines);
		expect(hunks[0]!.newLines).toEqual(nextLines);
	});

	it('preserves exact LCS behaviour for inputs within the budget', () => {
		// 50 lines (~2.6k cells) is well under budget, so the precise LCS runs and
		// produces two distinct single-line hunks — not one coarse replacement.
		const prevLines = Array.from({ length: 50 }, (_, i) => `line ${i}`);
		const nextLines = prevLines.map((l, i) => (i === 1 || i === 48 ? l.toUpperCase() : l));

		const hunks = diff(prevLines.join('\n'), nextLines.join('\n'));

		expect(hunks).toHaveLength(2);
		expect(hunks[0]!.newFrom).toBe(2);
		expect(hunks[0]!.newTo).toBe(2);
		expect(hunks[1]!.newFrom).toBe(49);
		expect(hunks[1]!.newTo).toBe(49);
		expect(hunks[0]!.oldLines).toEqual(['line 1']);
		expect(hunks[0]!.newLines).toEqual(['LINE 1']);
	});

	it('the coarse fallback hunk is accepted by the documented coverage contract', () => {
		// A normal (non-empty-side) hunk is covered when newFrom..newTo fits a range.
		const prevLines = Array.from({ length: overBudgetSide }, (_, i) => `prev ${i}`);
		const nextLines = Array.from({ length: overBudgetSide }, (_, i) => `next ${i}`);
		const hunk = diff(prevLines.join('\n'), nextLines.join('\n'))[0]!;
		const covered = (from: number, to: number) => hunk.newFrom >= from && hunk.newTo <= to;
		expect(covered(1, overBudgetSide)).toBe(true);
		expect(covered(2, overBudgetSide)).toBe(false);
	});
});
