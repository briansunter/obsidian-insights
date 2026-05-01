import { tool } from 'ai';
import { z } from 'zod';
import type { App, FileSystemAdapter } from 'obsidian';
import { qmdQuery, QmdNotInstalledError } from '../../util/spawnQmd';

export interface QmdToolDeps {
	app: App;
	binary: string;
	timeoutMs?: number;
	onUnavailable?: () => void;
}

export function searchVaultQmd(deps: QmdToolDeps) {
	return tool({
		description:
			'Search the user\'s Obsidian vault for notes related to a query using QMD (hybrid BM25 + embeddings + LLM rerank). Returns top-N matching notes with line ranges. Use this before emitting any "connection" or "reference" insight.',
		parameters: z.object({
			query: z.string().min(1).describe('Free-text query, ideally a phrase from the active note.'),
			limit: z.number().int().positive().max(10).default(5),
		}),
		execute: async ({ query, limit }) => {
			const vaultPath = resolveVaultPath(deps.app);
			if (!vaultPath) {
				return { ok: false, error: 'Could not resolve vault filesystem path; QMD requires desktop.' };
			}
			try {
				const hits = await qmdQuery({
					query,
					limit,
					vaultPath,
					binary: deps.binary,
					timeoutMs: deps.timeoutMs,
				});
				return {
					ok: true,
					backend: 'qmd' as const,
					hits: hits.map((h) => ({
						path: h.path,
						score: h.score,
						from: h.line_from,
						to: h.line_to,
						snippet: truncate(h.snippet, 400),
					})),
				};
			} catch (err) {
				if (err instanceof QmdNotInstalledError) {
					deps.onUnavailable?.();
					return { ok: false, error: 'qmd binary not found. Falling back to lexical search next run.' };
				}
				return { ok: false, error: (err as Error).message };
			}
		},
	});
}

function resolveVaultPath(app: App): string | null {
	const adapter = app.vault.adapter as FileSystemAdapter & { getBasePath?: () => string };
	if (typeof adapter.getBasePath === 'function') return adapter.getBasePath();
	return null;
}

function truncate(s: string, n: number): string {
	if (s.length <= n) return s;
	return s.slice(0, n - 1) + '…';
}
