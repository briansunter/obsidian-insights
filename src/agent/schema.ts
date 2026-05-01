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

export type SubmitInsightsParamsT = z.infer<typeof SubmitInsightsParams>;
