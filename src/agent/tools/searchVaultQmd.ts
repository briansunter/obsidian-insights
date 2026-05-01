import { tool } from 'ai';
import { z } from 'zod';
import type { App, FileSystemAdapter, TFile } from 'obsidian';
import { qmdQuery, QmdNotInstalledError } from '../../util/spawnQmd';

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
}

export function searchVaultQmd(deps: QmdToolDeps) {
	const failureThreshold = deps.failureThreshold ?? 3;
	return tool({
		description:
			'Search the user\'s Obsidian vault for notes related to a query. Uses QMD (hybrid BM25 + embeddings) when available, falls back to in-process lexical scoring otherwise. Returns top-N matching notes with line ranges and snippets. Use this before emitting any "connection" or "reference" insight.',
		parameters: z.object({
			query: z.string().min(1).describe('Free-text query, ideally a phrase from the active note.'),
			limit: z.number().int().positive().max(10).default(5),
		}),
		execute: async ({ query, limit }) => {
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

interface ScoredHit {
	file: TFile;
	score: number;
	from: number;
	to: number;
	snippet: string;
}

const STOP_WORDS = new Set([
	'the', 'a', 'an', 'and', 'or', 'but', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
	'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'should', 'could', 'may',
	'might', 'must', 'shall', 'can', 'need', 'this', 'that', 'these', 'those', 'i', 'me',
	'my', 'we', 'our', 'you', 'your', 'he', 'him', 'his', 'she', 'her', 'it', 'its', 'they',
	'them', 'their', 'what', 'which', 'who', 'whom', 'how', 'when', 'where', 'why', 'of',
	'in', 'on', 'at', 'to', 'from', 'by', 'for', 'with', 'about', 'as', 'into', 'through',
]);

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
	const queryTokens = query
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
	const files = deps.app.vault.getMarkdownFiles().slice(0, deps.maxFiles);
	const maxBytes = deps.maxFileSizeKb * 1024;
	const results: ScoredHit[] = [];

	for (const file of files) {
		if (file.stat.size > maxBytes) continue;
		let content: string;
		try {
			content = await deps.app.vault.cachedRead(file);
		} catch {
			continue;
		}
		const cache = deps.app.metadataCache.getFileCache(file);
		const headings = cache?.headings?.map((h) => h.heading.toLowerCase()) ?? [];
		const headingHit = headings.some((h) => queryTokens.some((t) => h.includes(t)));
		const fmTitle = String(cache?.frontmatter?.title ?? '').toLowerCase();
		const titleHit = fmTitle.length > 0 && queryTokens.some((t) => fmTitle.includes(t));
		const tagSet = new Set<string>();
		for (const t of cache?.tags ?? []) tagSet.add(t.tag.replace(/^#/, '').toLowerCase());
		const fmTags: unknown = cache?.frontmatter?.tags;
		if (Array.isArray(fmTags)) for (const t of fmTags) tagSet.add(String(t).replace(/^#/, '').toLowerCase());
		const tagHit = queryTokens.some((t) => tagSet.has(t));
		const filenameLower = file.basename.toLowerCase();
		const filenameHit = queryTokens.some((t) => filenameLower.includes(t));

		const lines = content.split('\n');
		let bestLine = -1;
		let bestLineScore = 0;
		for (let i = 0; i < lines.length; i++) {
			const line = (lines[i] ?? '').toLowerCase();
			let s = 0;
			for (const t of queryTokens) if (line.includes(t)) s++;
			if (s > bestLineScore) {
				bestLineScore = s;
				bestLine = i;
			}
		}
		if (bestLineScore === 0 && !headingHit && !titleHit && !tagHit && !filenameHit) continue;

		const score =
			bestLineScore +
			(headingHit ? 2 : 0) +
			(titleHit ? 2 : 0) +
			(tagHit ? 2 : 0) +
			(filenameHit ? 3 : 0);
		const from = Math.max(1, bestLine === -1 ? 1 : bestLine);
		const to = Math.min(lines.length, (bestLine === -1 ? 1 : bestLine) + 3);
		const snippet = lines.slice(from - 1, to).join('\n');

		results.push({ file, score, from, to, snippet: truncate(snippet, 400) });
	}

	results.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return b.file.stat.mtime - a.file.stat.mtime;
	});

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

function truncate(s: string, n: number): string {
	if (s.length <= n) return s;
	return s.slice(0, n - 1) + '…';
}
