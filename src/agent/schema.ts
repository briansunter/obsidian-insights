import { z } from 'zod';

export const InsightSourceSchema = z.union([
	z.object({
		kind: z.literal('current-note'),
		from: z.number().int().positive().describe('1-indexed start line in the current note'),
		to: z.number().int().positive().describe('1-indexed end line, inclusive'),
	}).refine((source) => source.to >= source.from, {
		message: 'to must be greater than or equal to from',
		path: ['to'],
	}),
	z.object({
		kind: z.literal('vault-note'),
		path: z.string().describe('vault-relative markdown path returned by a search tool'),
		from: z.number().int().positive(),
		to: z.number().int().positive(),
	}).refine((source) => source.to >= source.from, {
		message: 'to must be greater than or equal to from',
		path: ['to'],
	}),
]);

export const InsightFixSchema = z.object({
	from: z.number().int().positive().describe('1-indexed start line of the range to replace'),
	to: z.number().int().positive().describe('1-indexed end line, inclusive'),
	newText: z
		.string()
		.describe(
			'String that replaces the cited lines verbatim. Always use the literal field name "newText". Multi-line allowed. Empty string deletes the range. Example: { "from": 3, "to": 3, "newText": "fixed line content here", "description": "Fix typo" }',
		),
	description: z
		.string()
		.max(120)
		.optional()
		.describe('Short label for the apply button, e.g. "Fix typo: fire → for"'),
}).refine((fix) => fix.to >= fix.from, {
	message: 'to must be greater than or equal to from',
	path: ['to'],
});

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
	fix: InsightFixSchema.optional()
		.catch(undefined)
		.describe(
			'Optional one-click edit. Include only when the insight points at a concrete mechanical change (typos, awkward phrasing, missing words, redundant text). Skip for observational, suggesting-new-content, or judgement insights.',
		),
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
				fix: InsightFixSchema.nullable().optional(),
			}),
		)
		.default([])
		.describe('In-place edits to existing insights. Only include fields that change. Use fix: null to clear a stale one-click fix.'),
	add: z
		.array(InsightSchema)
		.default([])
		.describe('New insights for genuinely new content. Cite line numbers from the AFTER side of the diff.'),
});

export type SubmitInsightsParamsT = z.infer<typeof SubmitInsightsParams>;
export type RevisedInsightsParamsT = z.infer<typeof RevisedInsightsParams>;
