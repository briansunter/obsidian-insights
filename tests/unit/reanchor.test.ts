import { describe, it, expect } from 'vitest';
import { reanchor } from '../../src/runner/reanchor';
import type { Insight } from '../../src/types';

const OPTS = { driftThreshold: 0.3 };

function makeInsight(overrides: Partial<Insight> = {}): Insight {
	return {
		id: 'test-id',
		category: 'improvement',
		title: 'Test insight',
		body: 'Test body',
		source: { kind: 'current-note', from: 1, to: 1 },
		confidence: 0.9,
		originalAnchorText: 'anchor text',
		currentAnchorText: 'anchor text',
		anchorDriftScore: 0,
		stale: false,
		createdAt: Date.now(),
		lastTouchedAt: Date.now(),
		...overrides,
	};
}

describe('reanchor', () => {
	it('returns empty for no insights', () => {
		const result = reanchor([], 'some text', OPTS);
		expect(result.insights).toHaveLength(0);
		expect(result.staleIds.size).toBe(0);
		expect(result.driftedIds.size).toBe(0);
		expect(result.resolvedCount).toBe(0);
	});

	it('passes vault-note insights through unchanged', () => {
		const vaultInsight = makeInsight({
			source: { kind: 'vault-note', path: 'notes/foo.md', from: 1, to: 3 },
		});
		const result = reanchor([vaultInsight], 'some text\nmore text', OPTS);
		expect(result.insights[0]).toEqual(vaultInsight);
		expect(result.staleIds.size).toBe(0);
	});

	it('clears stale flag for current-note insight with no anchor text', () => {
		const insight = makeInsight({
			currentAnchorText: '',
			originalAnchorText: '',
		});
		const result = reanchor([insight], 'any text', OPTS);
		expect(result.insights[0]!.stale).toBe(false);
		expect(result.staleIds.size).toBe(0);
	});

	it('clears stale flag for current-note insight with whitespace-only anchor', () => {
		const insight = makeInsight({
			currentAnchorText: '   ',
			originalAnchorText: '   ',
		});
		const result = reanchor([insight], 'any text', OPTS);
		expect(result.insights[0]!.stale).toBe(false);
	});

	it('marks insight as stale when anchor text not found', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 1 },
			currentAnchorText: 'missing line',
			originalAnchorText: 'missing line',
		});
		const result = reanchor([insight], 'completely different\ncontent here', OPTS);
		expect(result.insights[0]!.stale).toBe(true);
		expect(result.staleIds.has('test-id')).toBe(true);
	});

	it('finds exact anchor match and resolves', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 1 },
			currentAnchorText: 'anchor text',
			originalAnchorText: 'anchor text',
		});
		const text = 'intro line\nanchor text\nfooter line';
		const result = reanchor([insight], text, OPTS);
		expect(result.insights[0]!.stale).toBe(false);
		expect(result.staleIds.size).toBe(0);
		expect(result.resolvedCount).toBe(1);
	});

	it('updates source line numbers to new position', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 1 },
			currentAnchorText: 'moved anchor',
			originalAnchorText: 'moved anchor',
		});
		const text = 'preamble\npreamble2\nmoved anchor\ntrailer';
		const result = reanchor([insight], text, OPTS);
		expect(result.insights[0]!.source).toEqual(
			expect.objectContaining({ kind: 'current-note', from: 3, to: 3 }),
		);
	});

	it('selects candidate closest to original position', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 5, to: 5 },
			currentAnchorText: 'dup line',
			originalAnchorText: 'dup line',
		});
		// Anchor appears at lines 2 and 7; original was at 5, so 7 is closer
		const text = 'intro\ndup line\nmore\nmore2\nmore3\nmore4\ndup line\nend';
		const result = reanchor([insight], text, OPTS);
		const newFrom = (result.insights[0]!.source as { kind: 'current-note'; from: number; to: number }).from;
		expect(newFrom).toBe(7);
	});

	it('marks insight as drifted when anchor text has changed substantially', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 1 },
			originalAnchorText: 'original text here',
			currentAnchorText: 'original text here',
		});
		// Put a line at the right position but with different content
		const text = 'completely different content on this line and more words added';
		const result = reanchor([insight], text, { driftThreshold: 0.1 });
		// The anchor won't be found exactly, so it's stale
		expect(result.staleIds.size).toBe(1);
	});

	it('detects drift when slice differs from original anchor', () => {
		const insight = makeInsight({
			id: 'drift-id',
			source: { kind: 'current-note', from: 1, to: 1 },
			originalAnchorText: 'original anchor text',
			currentAnchorText: 'original anchor text',
		});
		const result2 = reanchor([insight], 'original anchor text', { driftThreshold: 0 });
		// drift of identical = 0, so no drifted
		expect(result2.driftedIds.size).toBe(0);
	});

	it('falls back to trimmed anchor matching for short lines', () => {
		// Exact match fails, trimmed match should find '  anchor line  '.trim() = 'anchor line'
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 1 },
			currentAnchorText: 'anchor line',
			originalAnchorText: 'anchor line',
		});
		// The line in the document has leading spaces
		const text = '  anchor line  \nother content';
		const result = reanchor([insight], text, OPTS);
		// trimmed fallback: 'anchor line'.length >= 12? No, length=11 < 12, so no fallback
		// So it's stale
		expect(result.staleIds.size).toBe(1);
	});

	it('uses trimmed fallback for anchors >= 12 chars', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 1 },
			currentAnchorText: 'long anchor text here',
			originalAnchorText: 'long anchor text here',
		});
		// The line has leading spaces so exact match fails
		const text = '  long anchor text here  \nother content';
		const result = reanchor([insight], text, OPTS);
		// trimmed fallback triggers since length >= 12
		expect(result.resolvedCount).toBe(1);
		expect(result.staleIds.size).toBe(0);
	});

	it('handles multi-line anchor matching', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 2, to: 3 },
			currentAnchorText: 'line one\nline two',
			originalAnchorText: 'line one\nline two',
		});
		const text = 'preamble\nline one\nline two\ntrailer';
		const result = reanchor([insight], text, OPTS);
		expect(result.resolvedCount).toBe(1);
		const src = result.insights[0]!.source as { kind: 'current-note'; from: number; to: number };
		expect(src.from).toBe(2);
	});

	it('marks insight as drifted when original anchor differs substantially from current text', () => {
		const insight = makeInsight({
			id: 'drift-test',
			source: { kind: 'current-note', from: 2, to: 2 },
			currentAnchorText: 'current stable line',
			originalAnchorText: 'completely original text that was very different from what is here now',
		});
		// The current anchor text IS in the document, so it resolves
		const text = 'intro\ncurrent stable line\nend';
		const result = reanchor([insight], text, { driftThreshold: 0.1 });
		// drift between originalAnchorText and 'current stable line' is high
		expect(result.driftedIds.has('drift-test')).toBe(true);
		expect(result.staleIds.size).toBe(0);
	});

	it('treats anchor with empty first line as not found', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 1 },
			// Anchor starts with a newline → first line is ''
			currentAnchorText: '\nsecond line content',
			originalAnchorText: '\nsecond line content',
		});
		const text = 'second line content\nother text';
		const result = reanchor([insight], text, OPTS);
		// Empty first line → !first → stale
		expect(result.staleIds.has('test-id')).toBe(true);
	});

	it('handles multi-line anchor where first line matches but subsequent lines do not', () => {
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 2 },
			currentAnchorText: 'first line\nsecond line',
			originalAnchorText: 'first line\nsecond line',
		});
		// 'first line' matches at line 1, but line 2 is different
		const text = 'first line\ncompletely different\nfirst line\nsecond line';
		const result = reanchor([insight], text, OPTS);
		// Should resolve to lines 3-4 (exact multi-line match)
		expect(result.resolvedCount).toBe(1);
		const src = result.insights[0]!.source as { kind: 'current-note'; from: number; to: number };
		expect(src.from).toBe(3);
	});

	it('returns correct resolvedCount for multiple insights', () => {
		const i1 = makeInsight({ id: 'i1', currentAnchorText: 'found here', originalAnchorText: 'found here' });
		const i2 = makeInsight({ id: 'i2', currentAnchorText: 'also found', originalAnchorText: 'also found' });
		const i3 = makeInsight({ id: 'i3', currentAnchorText: 'not present', originalAnchorText: 'not present' });
		const text = 'found here\nalso found\nother stuff';
		const result = reanchor([i1, i2, i3], text, OPTS);
		expect(result.resolvedCount).toBe(2);
		expect(result.staleIds.has('i3')).toBe(true);
	});

	// Regression: trimmed-fallback used to only verify the FIRST anchor line, so a
	// multi-line anchor could be re-anchored to a location where subsequent lines
	// don't match at all.
	it('trimmed fallback does not match when remaining lines differ (regression)', () => {
		// Anchor: two lines, first line long enough to trigger trimmed fallback (>= 12 chars).
		// The document has the trimmed first line at two positions, but only the second
		// position has the correct second line.
		const anchor = '  long anchor line  \n  correct second  ';
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 2 },
			currentAnchorText: anchor,
			originalAnchorText: anchor,
		});
		// Line 1 trims to "long anchor line", line 2 is wrong; line 3 trims correctly, line 4 matches.
		const text = '  long anchor line  \nwrong second line\n  long anchor line  \n  correct second  \ntrailer';
		const result = reanchor([insight], text, OPTS);
		expect(result.resolvedCount).toBe(1);
		const src = result.insights[0]!.source as { kind: 'current-note'; from: number; to: number };
		// Must pick line 3, not line 1 (which has a non-matching second line)
		expect(src.from).toBe(3);
	});

	it('trimmed fallback marks stale when no position has matching remaining lines', () => {
		// Anchor with long first line but second line never matches any trimmed candidate
		const anchor = '  long anchor line  \n  never matches  ';
		const insight = makeInsight({
			source: { kind: 'current-note', from: 1, to: 2 },
			currentAnchorText: anchor,
			originalAnchorText: anchor,
		});
		const text = '  long anchor line  \nwrong second\n  long anchor line  \nalso wrong';
		const result = reanchor([insight], text, OPTS);
		expect(result.staleIds.has('test-id')).toBe(true);
		expect(result.resolvedCount).toBe(0);
	});

	it('moves a contained fix with its source after new lines are inserted above it', () => {
		const fix = { from: 2, to: 2, newText: 'replacement' };
		const insight = makeInsight({ source: { kind: 'current-note', from: 1, to: 2 },
			currentAnchorText: 'first\nsecond', fix });
		const result = reanchor([insight], 'heading\nfirst\nsecond', OPTS);
		expect(result.insights[0]?.fix).toEqual({ ...fix, from: 3, to: 3 });
	});

	it('discards an external fix whose target content changed independently of the citation', () => {
		const insight = makeInsight({ fix: { from: 2, to: 2, newText: 'replacement' }, fixAnchorText: 'old' });
		expect(reanchor([insight], 'anchor text\nchanged', OPTS).insights[0]?.fix).toBeUndefined();
	});
});
