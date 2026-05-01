import { z } from 'zod';

export const InsightSourceSchema = z.union([
	z.object({
		kind: z.literal('current-note'),
		from: z.number().int().nonnegative().describe('1-indexed start line in the current note'),
		to: z.number().int().nonnegative().describe('1-indexed end line, inclusive'),
	}),
	z.object({
		kind: z.literal('vault-note'),
		path: z.string().describe('vault-relative markdown path returned by a search tool'),
		from: z.number().int().nonnegative(),
		to: z.number().int().nonnegative(),
	}),
]);

export const InsightSchema = z.object({
	category: z.enum([
		'improvement',
		'next-idea',
		'connection',
		'counter-argument',
		'reference',
		'custom',
	]),
	title: z.string().min(1).max(120),
	body: z.string().min(1).max(1200).describe('markdown body explaining the insight'),
	source: InsightSourceSchema,
	confidence: z.number().min(0).max(1),
});

export const SubmitInsightsParams = z.object({
	insights: z.array(InsightSchema).min(0).max(12),
});

export const RevisedInsightsParams = z.object({
	drop: z
		.array(z.string())
		.default([])
		.describe('Insight ids to remove. Always include all stale ids unless you supersede them in `update` or replace via `add`.'),
	update: z
		.array(
			z.object({
				id: z.string().describe('Existing insight id from the digest'),
				title: z.string().min(1).max(120).optional(),
				body: z.string().min(1).max(1200).optional(),
				source: InsightSourceSchema.optional(),
				confidence: z.number().min(0).max(1).optional(),
			}),
		)
		.default([])
		.describe('In-place edits to existing insights. Only include fields that change.'),
	add: z
		.array(InsightSchema)
		.default([])
		.describe('New insights for genuinely new content. Cite line numbers from the AFTER side of the diff.'),
});

export type SubmitInsightsParamsT = z.infer<typeof SubmitInsightsParams>;
export type RevisedInsightsParamsT = z.infer<typeof RevisedInsightsParams>;
