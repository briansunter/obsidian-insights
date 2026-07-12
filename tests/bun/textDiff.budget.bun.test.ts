import { describe, it, expect } from 'bun:test';
import { diff, MAX_LCS_CELLS } from '../../src/util/textDiff';

const overBudgetSide = Math.ceil(Math.sqrt(MAX_LCS_CELLS)) + 5;

describe('diff budget hardening (bun)', () => {
	it('identical large input returns [] via the fast path', () => {
		const text = Array.from({ length: overBudgetSide }, (_, i) => `line ${i}`).join('\n');
		expect(diff(text, text)).toEqual([]);
	});

	it('large changed input falls back to one coarse replacement hunk', () => {
		const prevLines = Array.from({ length: overBudgetSide }, (_, i) => `prev ${i}`);
		const nextLines = Array.from({ length: overBudgetSide }, (_, i) => `next ${i}`);
		const hunks = diff(prevLines.join('\n'), nextLines.join('\n'));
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
});
