import { describe, it, expect } from 'vitest';
import { cleanInsights, extractObservedPaths } from '../../src/agent/resultValidation';

/**
 * Focused edge-case coverage for the model-output normalization and ADR-0004
 * provenance helpers extracted from AgentClient into resultValidation. These
 * branch cases were previously unmeasured because they lived in AgentClient
 * (excluded from coverage); the extraction surfaces them, so pin them here.
 *
 * Note: the "drop fix and retry" success branches in cleanInsights (steps 3/4)
 * are unreachable in practice — InsightSchema.fix uses .catch(undefined), so a
 * malformed fix can never cause a parse failure — and are intentionally not
 * covered here.
 */

const base = {
	category: 'improvement' as const,
	title: 'Tidy phrasing',
	body: 'A body of sufficient length.',
	confidence: 0.8,
};

describe('cleanInsights source coercion fallback keys (coerceSource)', () => {
	it('coerces `start` as the from-line when `from` is absent', () => {
		const r = cleanInsights([{ ...base, source: { start: 3, to: 5 } }]);
		expect(r).toHaveLength(1);
		expect(r[0]!.source).toMatchObject({ kind: 'current-note', from: 3, to: 5 });
	});

	it('coerces `line` as the from-line when `from`/`start` are absent', () => {
		const r = cleanInsights([{ ...base, source: { line: 3, to: 5 } }]);
		expect(r).toHaveLength(1);
		expect(r[0]!.source).toMatchObject({ kind: 'current-note', from: 3, to: 5 });
	});

	it('coerces `lineFrom` as the from-line when earlier keys are absent', () => {
		const r = cleanInsights([{ ...base, source: { lineFrom: 3, to: 5 } }]);
		expect(r).toHaveLength(1);
		expect(r[0]!.source).toMatchObject({ kind: 'current-note', from: 3, to: 5 });
	});

	it('coerces `end` as the to-line when `to` is absent', () => {
		const r = cleanInsights([{ ...base, source: { from: 3, end: 5 } }]);
		expect(r).toHaveLength(1);
		expect(r[0]!.source).toMatchObject({ kind: 'current-note', from: 3, to: 5 });
	});

	it('coerces `lineTo` as the to-line when `to`/`end` are absent', () => {
		const r = cleanInsights([{ ...base, source: { from: 3, lineTo: 5 } }]);
		expect(r).toHaveLength(1);
		expect(r[0]!.source).toMatchObject({ kind: 'current-note', from: 3, to: 5 });
	});

	it('falls back to the from-line for `to` when no to-key is present', () => {
		const r = cleanInsights([{ ...base, source: { from: 3 } }]);
		expect(r).toHaveLength(1);
		expect(r[0]!.source).toMatchObject({ kind: 'current-note', from: 3, to: 3 });
	});

	it('drops an insight whose `from` is non-numeric (coerceSource returns null)', () => {
		// from is not a number → from becomes null → coerceSource returns null and
		// the original source is still invalid (no kind), so the insight is dropped.
		const r = cleanInsights([{ ...base, source: { from: 'x', to: 5 } }]);
		expect(r).toHaveLength(0);
	});

	it('falls back to `from` for `to` when `to` is non-numeric', () => {
		// to is not a number → to becomes `from` (3); valid current-note results.
		const r = cleanInsights([{ ...base, source: { from: 3, to: 'y' } }]);
		expect(r).toHaveLength(1);
		expect(r[0]!.source).toMatchObject({ kind: 'current-note', from: 3, to: 3 });
	});
});

describe('extractObservedPaths defensive handling', () => {
	it('returns [] for non-object results', () => {
		expect(extractObservedPaths(null)).toEqual([]);
		expect(extractObservedPaths(undefined)).toEqual([]);
		expect(extractObservedPaths('a string')).toEqual([]);
		expect(extractObservedPaths(42)).toEqual([]);
	});

	it('skips non-object entries in notes[]', () => {
		const r = extractObservedPaths({ ok: true, notes: ['str', null, 42, { path: 'n1.md' }] });
		expect(r).toEqual(['n1.md']);
	});

	it('skips non-object entries in backlinks[]', () => {
		const r = extractObservedPaths({ ok: true, backlinks: ['str', { path: 'b1.md' }] });
		expect(r).toEqual(['b1.md']);
	});

	it('skips non-object entries in links[]', () => {
		const r = extractObservedPaths({ ok: true, links: ['str', { target: 'l1.md' }] });
		expect(r).toEqual(['l1.md']);
	});
});
