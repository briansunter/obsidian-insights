import { describe, it, expect } from 'vitest';
import {
	InsightSourceSchema,
	InsightFixSchema,
	InsightSchema,
	SubmitInsightsParams,
	RevisedInsightsParams,
} from '../../src/agent/schema';

describe('InsightSourceSchema', () => {
	describe('current-note', () => {
		it('accepts valid current-note source', () => {
			const result = InsightSourceSchema.safeParse({ kind: 'current-note', from: 1, to: 3 });
			expect(result.success).toBe(true);
		});

		it('accepts single-line source (from === to)', () => {
			const result = InsightSourceSchema.safeParse({ kind: 'current-note', from: 5, to: 5 });
			expect(result.success).toBe(true);
		});

		it('rejects when to < from', () => {
			const result = InsightSourceSchema.safeParse({ kind: 'current-note', from: 5, to: 3 });
			expect(result.success).toBe(false);
		});

		it('rejects non-positive from', () => {
			const result = InsightSourceSchema.safeParse({ kind: 'current-note', from: 0, to: 1 });
			expect(result.success).toBe(false);
		});

		it('rejects float line numbers', () => {
			const result = InsightSourceSchema.safeParse({ kind: 'current-note', from: 1.5, to: 2 });
			expect(result.success).toBe(false);
		});
	});

	describe('vault-note', () => {
		it('accepts valid vault-note source', () => {
			const result = InsightSourceSchema.safeParse({
				kind: 'vault-note',
				path: 'notes/foo.md',
				from: 1,
				to: 5,
			});
			expect(result.success).toBe(true);
		});

		it('rejects when to < from for vault-note', () => {
			const result = InsightSourceSchema.safeParse({
				kind: 'vault-note',
				path: 'notes/foo.md',
				from: 10,
				to: 5,
			});
			expect(result.success).toBe(false);
		});

		it('rejects missing path', () => {
			const result = InsightSourceSchema.safeParse({ kind: 'vault-note', from: 1, to: 5 });
			expect(result.success).toBe(false);
		});
	});

	it('rejects unknown kind', () => {
		const result = InsightSourceSchema.safeParse({ kind: 'external', from: 1, to: 1 });
		expect(result.success).toBe(false);
	});
});

describe('InsightFixSchema', () => {
	it('accepts valid fix', () => {
		const result = InsightFixSchema.safeParse({
			from: 1,
			to: 3,
			newText: 'replacement text',
			description: 'Fix typo',
		});
		expect(result.success).toBe(true);
	});

	it('accepts fix without description', () => {
		const result = InsightFixSchema.safeParse({ from: 1, to: 1, newText: 'fixed' });
		expect(result.success).toBe(true);
	});

	it('accepts empty newText (deletion)', () => {
		const result = InsightFixSchema.safeParse({ from: 2, to: 4, newText: '' });
		expect(result.success).toBe(true);
	});

	it('rejects when to < from', () => {
		const result = InsightFixSchema.safeParse({ from: 5, to: 3, newText: 'text' });
		expect(result.success).toBe(false);
	});

	it('rejects description longer than 120 chars', () => {
		const result = InsightFixSchema.safeParse({
			from: 1,
			to: 1,
			newText: 'x',
			description: 'a'.repeat(121),
		});
		expect(result.success).toBe(false);
	});

	it('accepts description of exactly 120 chars', () => {
		const result = InsightFixSchema.safeParse({
			from: 1,
			to: 1,
			newText: 'x',
			description: 'a'.repeat(120),
		});
		expect(result.success).toBe(true);
	});
});

describe('InsightSchema', () => {
	const validInsight = {
		category: 'improvement',
		title: 'Fix the typo',
		body: 'There is a typo on line 3.',
		source: { kind: 'current-note', from: 3, to: 3 },
		confidence: 0.9,
	};

	it('accepts a valid insight', () => {
		const result = InsightSchema.safeParse(validInsight);
		expect(result.success).toBe(true);
	});

	it('accepts all valid categories', () => {
		const categories = ['improvement', 'next-idea', 'connection', 'counter-argument', 'reference', 'custom'];
		for (const category of categories) {
			const result = InsightSchema.safeParse({ ...validInsight, category });
			expect(result.success).toBe(true);
		}
	});

	it('rejects invalid category', () => {
		const result = InsightSchema.safeParse({ ...validInsight, category: 'unknown' });
		expect(result.success).toBe(false);
	});

	it('rejects empty title', () => {
		const result = InsightSchema.safeParse({ ...validInsight, title: '' });
		expect(result.success).toBe(false);
	});

	it('rejects title longer than 120 chars', () => {
		const result = InsightSchema.safeParse({ ...validInsight, title: 'a'.repeat(121) });
		expect(result.success).toBe(false);
	});

	it('rejects empty body', () => {
		const result = InsightSchema.safeParse({ ...validInsight, body: '' });
		expect(result.success).toBe(false);
	});

	it('rejects body longer than 1200 chars', () => {
		const result = InsightSchema.safeParse({ ...validInsight, body: 'a'.repeat(1201) });
		expect(result.success).toBe(false);
	});

	it('rejects confidence < 0', () => {
		const result = InsightSchema.safeParse({ ...validInsight, confidence: -0.1 });
		expect(result.success).toBe(false);
	});

	it('rejects confidence > 1', () => {
		const result = InsightSchema.safeParse({ ...validInsight, confidence: 1.1 });
		expect(result.success).toBe(false);
	});

	it('accepts confidence of exactly 0 and 1', () => {
		expect(InsightSchema.safeParse({ ...validInsight, confidence: 0 }).success).toBe(true);
		expect(InsightSchema.safeParse({ ...validInsight, confidence: 1 }).success).toBe(true);
	});

	it('accepts optional fix', () => {
		const result = InsightSchema.safeParse({
			...validInsight,
			fix: { from: 3, to: 3, newText: 'corrected text' },
		});
		expect(result.success).toBe(true);
	});

	it('uses catch(undefined) for invalid fix, does not fail', () => {
		// Invalid fix should be caught and become undefined
		const result = InsightSchema.safeParse({
			...validInsight,
			fix: { from: 5, to: 3, newText: 'bad' }, // to < from
		});
		// Should succeed with fix silently dropped due to .catch(undefined)
		expect(result.success).toBe(true);
	});
});

describe('SubmitInsightsParams', () => {
	it('accepts empty array', () => {
		const result = SubmitInsightsParams.safeParse({ insights: [] });
		expect(result.success).toBe(true);
	});

	it('accepts array of up to 12 insights', () => {
		const insight = {
			category: 'improvement',
			title: 'Test',
			body: 'Body',
			source: { kind: 'current-note', from: 1, to: 1 },
			confidence: 0.5,
		};
		const result = SubmitInsightsParams.safeParse({
			insights: Array.from({ length: 12 }, () => insight),
		});
		expect(result.success).toBe(true);
	});

	it('rejects more than 12 insights', () => {
		const insight = {
			category: 'improvement',
			title: 'Test',
			body: 'Body',
			source: { kind: 'current-note', from: 1, to: 1 },
			confidence: 0.5,
		};
		const result = SubmitInsightsParams.safeParse({
			insights: Array.from({ length: 13 }, () => insight),
		});
		expect(result.success).toBe(false);
	});
});

describe('RevisedInsightsParams', () => {
	it('accepts empty ops with defaults', () => {
		const result = RevisedInsightsParams.safeParse({});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.drop).toEqual([]);
			expect(result.data.update).toEqual([]);
			expect(result.data.add).toEqual([]);
		}
	});

	it('accepts drop array of ids', () => {
		const result = RevisedInsightsParams.safeParse({ drop: ['id1', 'id2'] });
		expect(result.success).toBe(true);
	});

	it('accepts update array', () => {
		const result = RevisedInsightsParams.safeParse({
			update: [{ id: 'abc', title: 'New Title' }],
		});
		expect(result.success).toBe(true);
	});

	it('accepts update with fix set to null (clearing a fix)', () => {
		const result = RevisedInsightsParams.safeParse({
			update: [{ id: 'abc', fix: null }],
		});
		expect(result.success).toBe(true);
	});

	it('accepts add array of new insights', () => {
		const result = RevisedInsightsParams.safeParse({
			add: [{
				category: 'next-idea',
				title: 'New insight',
				body: 'Description',
				source: { kind: 'current-note', from: 5, to: 5 },
				confidence: 0.7,
			}],
		});
		expect(result.success).toBe(true);
	});
});
