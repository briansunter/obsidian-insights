import { tool } from 'ai';
import { z } from 'zod';
import type { App, TFile } from 'obsidian';
import { scoreLexical, tokenize } from './lexicalCore';

export interface LexicalToolDeps {
	app: App;
	getFiles: () => TFile[];
	maxFiles: number;
	maxFileSizeKb: number;
	/** Run-level cancellation signal (from AgentClient.run). Propagated to scoreLexical. */
	signal?: AbortSignal;
	fullFrontmatter?: boolean;
}

export function searchVaultLexical(deps: LexicalToolDeps) {
	return tool({
		description:
			'Search open notes and direct links from the draft for notes related to a query using a fast in-process token+heading scorer. Returns top-N matching notes with line ranges and snippets. Use this before emitting any "connection" or "reference" insight.',
		inputSchema: z.object({
			query: z.string().min(1),
			limit: z.number().int().positive().max(10).default(5),
		}),
		execute: async ({ query, limit }) => {
			const queryTokens = tokenize(query);
			if (queryTokens.length === 0) return { ok: true, backend: 'lexical' as const, hits: [] };

			const results = await scoreLexical(deps, query);
			return {
				ok: true,
				backend: 'lexical' as const,
				hits: results.slice(0, limit).map((r) => ({
					path: r.file.path,
					score: r.score,
					from: r.from,
					to: r.to,
					snippet: r.snippet,
				})),
			};
		},
	});
}
