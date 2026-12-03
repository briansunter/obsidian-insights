import { tool } from 'ai';
import { z } from 'zod';
import type { App, FileSystemAdapter } from 'obsidian';
import {
	qmdQuery,
	QmdNotInstalledError,
	createAbortError,
	isAbortError,
} from '../../util/spawnQmd';
import { scoreLexical, truncate } from './lexicalCore';

export interface QmdToolDeps {
	app: App;
	binary: string;
	timeoutMs?: number;
	maxFiles: number;
	maxFileSizeKb: number;
	onUnavailable?: () => void;
	getFailures: () => number;
	bumpFailure: () => void;
	resetFailures: () => void;
	failureThreshold?: number;
	/** Run-level cancellation signal (from AgentClient.run). Propagated to qmd. */
	signal?: AbortSignal;
}

export function searchVaultQmd(deps: QmdToolDeps) {
	const failureThreshold = deps.failureThreshold ?? 3;
	return tool({
		description:
			'Search the user\'s Obsidian vault for notes related to a query. Uses QMD (hybrid BM25 + embeddings) when available, falls back to in-process lexical scoring otherwise. Returns top-N matching notes with line ranges and snippets. Use this before emitting any "connection" or "reference" insight.',
		inputSchema: z.object({
			query: z.string().min(1).describe('Free-text query, ideally a phrase from the active note.'),
			limit: z.number().int().positive().max(10).default(5),
		}),
		execute: async ({ query, limit }) => {
			if (deps.signal?.aborted) throw createAbortError(deps.signal);
			const vaultPath = resolveVaultPath(deps.app);
			if (!vaultPath) {
				return runLexical(deps, query, limit, 'no-vault-path');
			}
			try {
				const hits = await qmdQuery({
					query,
					limit,
					vaultPath,
					binary: deps.binary,
					timeoutMs: deps.timeoutMs,
					signal: deps.signal,
				});
				deps.resetFailures();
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
				// Cancellation must propagate, not degrade to lexical fallback —
				// a cancelled search should not silently do extra work.
				if (isAbortError(err)) throw err;
				if (deps.signal?.aborted) throw createAbortError(deps.signal);
				if (err instanceof QmdNotInstalledError) {
					deps.onUnavailable?.();
					return runLexical(deps, query, limit, 'qmd-not-installed');
				}
				deps.bumpFailure();
				const fails = deps.getFailures();
				if (fails >= failureThreshold) {
					deps.onUnavailable?.();
				}
				return runLexical(deps, query, limit, `qmd-error: ${(err as Error).message}`);
			}
		},
	});
}

async function runLexical(
	deps: QmdToolDeps,
	query: string,
	limit: number,
	reason: string,
): Promise<{
	ok: true;
	backend: 'lexical';
	fallbackReason: string;
	hits: Array<{ path: string; score: number; from: number; to: number; snippet: string }>;
}> {
	const results = await scoreLexical(deps, query);
	return {
		ok: true,
		backend: 'lexical',
		fallbackReason: reason,
		hits: results.slice(0, limit).map((r) => ({
			path: r.file.path,
			score: r.score,
			from: r.from,
			to: r.to,
			snippet: r.snippet,
		})),
	};
}

function resolveVaultPath(app: App): string | null {
	const adapter = app.vault.adapter as FileSystemAdapter & { getBasePath?: () => string };
	if (typeof adapter.getBasePath === 'function') return adapter.getBasePath();
	return null;
}
