import { describe, it, expect } from 'vitest';
import { cleanInsights } from '../../src/agent/AgentClient';

const validBase = {
	category: 'improvement',
	title: 'Fix the typo',
	body: 'There is a typo here.',
	source: { kind: 'current-note', from: 1, to: 1 },
	confidence: 0.9,
};

const validFix = { from: 1, to: 1, newText: 'corrected' };

describe('cleanInsights', () => {
	it('passes a fully valid insight through unchanged', () => {
		const result = cleanInsights([{ ...validBase }]);
		expect(result).toHaveLength(1);
		expect(result[0]!.title).toBe('Fix the typo');
	});

	it('passes a valid insight with a valid fix through unchanged', () => {
		const result = cleanInsights([{ ...validBase, fix: validFix }]);
		expect(result).toHaveLength(1);
		expect(result[0]!.fix).toBeDefined();
		expect(result[0]!.fix?.newText).toBe('corrected');
	});

	// Bug fix: a valid fix must survive source coercion (task 1).
	it('coerces source without losing a valid fix', () => {
		const item = {
			...validBase,
			// source is missing `kind` — needs coercion
			source: { from: 3, to: 5 },
			fix: validFix,
		};
		const result = cleanInsights([item]);
		expect(result).toHaveLength(1);
		expect(result[0]!.fix).toBeDefined();
		expect(result[0]!.fix?.newText).toBe('corrected');
	});

	it('coerces source when kind is missing and no fix present', () => {
		const item = { ...validBase, source: { from: 2, to: 4 } };
		const result = cleanInsights([item]);
		expect(result).toHaveLength(1);
		expect(result[0]!.source).toMatchObject({ kind: 'current-note', from: 2, to: 4 });
	});

	it('coerces source with vault-note when path is present', () => {
		const item = {
			...validBase,
			source: { path: 'notes/other.md', from: 1, to: 2 },
		};
		const result = cleanInsights([item]);
		expect(result).toHaveLength(1);
		expect(result[0]!.source).toMatchObject({ kind: 'vault-note', path: 'notes/other.md' });
	});

	it('drops fix when both fix and source are invalid', () => {
		const item = {
			...validBase,
			// invalid fix (to < from)
			fix: { from: 5, to: 3, newText: 'bad' },
		};
		// fix is caught via .catch(undefined) in the schema so the insight itself still parses
		const result = cleanInsights([item]);
		expect(result).toHaveLength(1);
		expect(result[0]!.fix).toBeUndefined();
	});

	it('drops entirely malformed objects', () => {
		const result = cleanInsights([{ title: 'no category' }]);
		expect(result).toHaveLength(0);
	});

	it('drops non-object items with a warning', () => {
		const result = cleanInsights(['string item', 42, null]);
		expect(result).toHaveLength(0);
	});

	it('handles an empty array', () => {
		expect(cleanInsights([])).toHaveLength(0);
	});

	it('processes a mix of valid and invalid items', () => {
		const items = [
			{ ...validBase },
			'bad',
			{ ...validBase, title: '' }, // invalid title
		];
		const result = cleanInsights(items);
		expect(result).toHaveLength(1);
	});

	it('preserves multiple valid insights', () => {
		const items = [
			{ ...validBase, title: 'First' },
			{ ...validBase, title: 'Second', source: { kind: 'current-note', from: 2, to: 2 } },
		];
		const result = cleanInsights(items);
		expect(result).toHaveLength(2);
	});
});
