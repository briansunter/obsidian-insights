import { tool } from 'ai';
import { z } from 'zod';
import type { App, TFile } from 'obsidian';

export interface LexicalToolDeps {
	app: App;
	maxFiles: number;
	maxFileSizeKb: number;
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
	'during', 'before', 'after', 'above', 'below', 'between', 'up', 'down', 'out', 'off',
	'over', 'under', 'again', 'further', 'then', 'once', 'so', 'just', 'also', 'only',
	'than', 'too', 'very', 'not', 'no', 'nor', 'if', 'because', 'while', 'all', 'any',
	'both', 'each', 'few', 'more', 'most', 'other', 'some', 'such', 'own', 'same',
]);

export function searchVaultLexical(deps: LexicalToolDeps) {
	return tool({
		description:
			'Search the user\'s Obsidian vault for notes related to a query using a fast in-process token+heading scorer. Returns top-N matching notes with line ranges and snippets. Use this before emitting any "connection" or "reference" insight.',
		parameters: z.object({
			query: z.string().min(1),
			limit: z.number().int().positive().max(10).default(5),
		}),
		execute: async ({ query, limit }) => {
			const queryTokens = tokenize(query);
			if (queryTokens.length === 0) return { ok: true, backend: 'lexical' as const, hits: [] };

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
				const headingHit = headings.some((h) =>
					queryTokens.some((t) => h.includes(t)),
				);

				const fmTitle = String(cache?.frontmatter?.title ?? '').toLowerCase();
				const titleHit = fmTitle.length > 0 && queryTokens.some((t) => fmTitle.includes(t));

				const tagSet = new Set<string>();
				for (const t of cache?.tags ?? []) tagSet.add(t.tag.replace(/^#/, '').toLowerCase());
				const fmTags: unknown = cache?.frontmatter?.tags;
				if (Array.isArray(fmTags)) {
					for (const t of fmTags) tagSet.add(String(t).replace(/^#/, '').toLowerCase());
				}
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

				const from = Math.max(1, (bestLine === -1 ? 0 : bestLine));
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

function tokenize(s: string): string[] {
	return s
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function truncate(s: string, n: number): string {
	if (s.length <= n) return s;
	return s.slice(0, n - 1) + '…';
}
