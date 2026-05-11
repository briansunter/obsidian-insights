import { describe, it, expect } from 'bun:test';
import { diff, estimateTokens, formatHunksForPrompt } from '../../src/util/textDiff';

describe('diff (bun)', () => {
	it('returns empty for identical strings', () => {
		expect(diff('a\nb\nc', 'a\nb\nc')).toHaveLength(0);
	});

	it('detects single-line change', () => {
		const hunks = diff('a\nb\nc', 'a\nB\nc');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.oldLines).toContain('b');
		expect(hunks[0]!.newLines).toContain('B');
	});

	it('detects line addition', () => {
		const hunks = diff('a\nb', 'a\nb\nc');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.newLines).toContain('c');
	});

	it('detects line deletion', () => {
		const hunks = diff('a\nb\nc', 'a\nc');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.oldLines).toContain('b');
	});
});

describe('estimateTokens (bun)', () => {
	it('returns 0 for empty string', () => {
		expect(estimateTokens('')).toBe(0);
	});

	it('estimates ~chars/4 rounded up', () => {
		expect(estimateTokens('abcd')).toBe(1);
		expect(estimateTokens('abcde')).toBe(2);
	});
});

describe('formatHunksForPrompt (bun)', () => {
	it('returns empty text for no hunks', () => {
		const result = formatHunksForPrompt([], ['a', 'b']);
		expect(result.text).toBe('');
		expect(result.truncatedHunks).toBe(0);
	});
});
