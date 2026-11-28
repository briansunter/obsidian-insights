import { describe, it, expect } from 'vitest';
import { diff, formatHunksForPrompt, estimateTokens, type DiffHunk } from '../../src/util/textDiff';

describe('diff', () => {
	it('returns empty array when both are empty strings', () => {
		expect(diff('', '')).toEqual([]);
	});

	it('returns empty array when strings are identical', () => {
		expect(diff('a\nb\nc', 'a\nb\nc')).toEqual([]);
	});

	it('positions empty sides of insertions and deletions at the edit', () => {
		expect(diff('a\nb\nc', 'a\nb\nx\nc')[0]).toMatchObject({ oldFrom: 3, oldTo: 2, newFrom: 3, newTo: 3 });
		expect(diff('a\nb\nc', 'a\nb')[0]).toMatchObject({ oldFrom: 3, oldTo: 3, newFrom: 3, newTo: 2 });
	});

	it('detects a single line addition', () => {
		const hunks = diff('a\nb', 'a\nb\nc');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.newLines).toContain('c');
		expect(hunks[0]!.oldLines).toHaveLength(0);
	});

	it('detects a single line deletion', () => {
		const hunks = diff('a\nb\nc', 'a\nc');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.oldLines).toContain('b');
		expect(hunks[0]!.newLines).toHaveLength(0);
	});

	it('detects a single line modification', () => {
		const hunks = diff('a\nb\nc', 'a\nB\nc');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.oldLines).toContain('b');
		expect(hunks[0]!.newLines).toContain('B');
	});

	it('detects multiple separate hunks', () => {
		const prev = 'line1\nline2\nline3\nline4\nline5';
		const next = 'LINE1\nline2\nline3\nline4\nLINE5';
		const hunks = diff(prev, next);
		expect(hunks).toHaveLength(2);
	});

	it('handles adding to empty file', () => {
		const hunks = diff('', 'hello');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.newLines).toContain('hello');
	});

	it('handles removing all content', () => {
		const hunks = diff('hello\nworld', '');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.oldLines).toContain('hello');
		expect(hunks[0]!.oldLines).toContain('world');
	});

	it('produces correct line numbers (1-indexed)', () => {
		const hunks = diff('a\nb\nc', 'a\nX\nc');
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.oldFrom).toBe(2);
		expect(hunks[0]!.oldTo).toBe(2);
		expect(hunks[0]!.newFrom).toBe(2);
		expect(hunks[0]!.newTo).toBe(2);
	});

	it('handles many-line documents efficiently', () => {
		const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
		const modified = lines.replace('line 50', 'LINE 50');
		const hunks = diff(lines, modified);
		expect(hunks).toHaveLength(1);
		expect(hunks[0]!.oldLines).toContain('line 50');
		expect(hunks[0]!.newLines).toContain('LINE 50');
	});
});

describe('formatHunksForPrompt', () => {
	const makeHunk = (oldFrom: number, oldTo: number, newFrom: number, newTo: number, oldLines: string[], newLines: string[]): DiffHunk => ({
		oldFrom, oldTo, newFrom, newTo, oldLines, newLines,
	});

	it('returns empty string and 0 truncated for no hunks', () => {
		const result = formatHunksForPrompt([], ['a', 'b', 'c']);
		expect(result.text).toBe('');
		expect(result.truncatedHunks).toBe(0);
	});

	it('formats a single hunk with header and content', () => {
		const hunk = makeHunk(2, 2, 2, 2, ['old line'], ['new line']);
		const nextLines = ['line1', 'new line', 'line3'];
		const result = formatHunksForPrompt([hunk], nextLines);
		expect(result.text).toContain('@@ L2-L2');
		expect(result.text).toContain('- ');
		expect(result.text).toContain('+ ');
		expect(result.truncatedHunks).toBe(0);
	});

	it('includes context lines before and after hunk', () => {
		const hunk = makeHunk(5, 5, 5, 5, ['old'], ['new']);
		const nextLines = Array.from({ length: 10 }, (_, i) => `line${i + 1}`);
		const result = formatHunksForPrompt([hunk], nextLines, { contextLines: 2 });
		expect(result.text).toContain('line3');
		expect(result.text).toContain('line4');
		expect(result.text).toContain('line6');
		expect(result.text).toContain('line7');
	});

	it('truncates when maxChars is exceeded', () => {
		const hunks = Array.from({ length: 10 }, (_, i) =>
			makeHunk(i * 10 + 1, i * 10 + 1, i * 10 + 1, i * 10 + 1, [`old line ${i}`], [`new line ${i}`]),
		);
		const nextLines = Array.from({ length: 100 }, (_, i) => `line ${i}`);
		const result = formatHunksForPrompt(hunks, nextLines, { maxChars: 200 });
		expect(result.truncatedHunks).toBeGreaterThan(0);
		expect(result.text).toContain('omitted');
	});

	it('sorts hunks by newFrom ascending', () => {
		const hunk1 = makeHunk(5, 5, 5, 5, ['old5'], ['new5']);
		const hunk2 = makeHunk(1, 1, 1, 1, ['old1'], ['new1']);
		const nextLines = Array.from({ length: 10 }, (_, i) => `line${i + 1}`);
		const result = formatHunksForPrompt([hunk1, hunk2], nextLines, { contextLines: 0 });
		const idx1 = result.text.indexOf('L1-L1');
		const idx5 = result.text.indexOf('L5-L5');
		expect(idx1).toBeLessThan(idx5);
	});

	it('clamps context to document bounds', () => {
		const hunk = makeHunk(1, 1, 1, 1, ['old'], ['new']);
		const nextLines = ['only line'];
		const result = formatHunksForPrompt([hunk], nextLines, { contextLines: 5 });
		expect(result.text).not.toContain('undefined');
	});

	it('handles deletion-only hunk (no newLines)', () => {
		const hunk = makeHunk(2, 2, 2, 1, ['deleted'], []);
		const nextLines = ['line1', 'line3'];
		const result = formatHunksForPrompt([hunk], nextLines);
		expect(result.text).toContain('-');
	});

	it('handles insertion-only hunk (no oldLines)', () => {
		const hunk = makeHunk(2, 1, 2, 2, [], ['inserted']);
		const nextLines = ['line1', 'inserted', 'line3'];
		const result = formatHunksForPrompt([hunk], nextLines);
		expect(result.text).toContain('+');
	});
});

describe('estimateTokens', () => {
	it('returns 0 for empty string', () => {
		expect(estimateTokens('')).toBe(0);
	});

	it('estimates approximately chars/4 rounded up', () => {
		expect(estimateTokens('abcd')).toBe(1);
		expect(estimateTokens('abcde')).toBe(2);
		expect(estimateTokens('a'.repeat(100))).toBe(25);
	});

	it('rounds up for non-divisible lengths', () => {
		expect(estimateTokens('abc')).toBe(1);
		expect(estimateTokens('abcde')).toBe(2);
	});
});
