import type { App, TFile } from 'obsidian';
import { createAbortError } from '../../util/abort';
import { redactFrontmatter } from '../contextLimits';

export interface LexicalCoreDeps {
	app: App;
	getFiles: () => TFile[];
	maxFiles: number;
	maxFileSizeKb: number;
	/**
	 * Run-level cancellation signal (from AgentClient.run). When aborted,
	 * scoreLexical stops promptly — before enumerating files and before/after
	 * each async file read — rejecting with a standard AbortError.
	 */
	signal?: AbortSignal;
	/** Send every frontmatter property in snippets instead of title, tags and aliases. */
	fullFrontmatter?: boolean;
}

export interface LexicalHit {
	file: TFile;
	score: number;
	from: number;
	to: number;
	snippet: string;
}

export const STOP_WORDS = new Set([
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

export function tokenize(s: string): string[] {
	return s
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

export function truncate(s: string, n: number): string {
	if (s.length <= n) return s;
	return s.slice(0, n - 1) + '…';
}

export async function scoreLexical(deps: LexicalCoreDeps, query: string): Promise<LexicalHit[]> {
	const queryTokens = tokenize(query);
	if (queryTokens.length === 0) return [];

	// Pre-abort: never enumerate the vault when the run is already cancelled.
	if (deps.signal?.aborted) throw createAbortError(deps.signal);

	const files = deps.getFiles().slice(0, deps.maxFiles);
	const maxBytes = deps.maxFileSizeKb * 1024;
	const results: LexicalHit[] = [];

	for (const file of files) {
		// Check before each async read so a cancellation between files stops
		// the scan without reading the next file.
		if (deps.signal?.aborted) throw createAbortError(deps.signal);
		if (file.stat.size > maxBytes) continue;
		let content: string;
		try {
			content = await deps.app.vault.cachedRead(file);
		} catch {
			continue;
		}
		// Re-check after the await: cachedRead yields, so the signal may have
		// fired while we waited — stop before scoring this file.
		if (deps.signal?.aborted) throw createAbortError(deps.signal);
		const cache = deps.app.metadataCache.getFileCache(file);
		const headings = cache?.headings?.map((h) => h.heading.toLowerCase()) ?? [];
		const headingHit = headings.some((h) => queryTokens.some((t) => h.includes(t)));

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

		// Score and quote only shareable text, so unshared frontmatter can
		// neither match a query nor appear in a snippet.
		const lines = redactFrontmatter(content.split('\n'), deps.fullFrontmatter ?? false);
		let bestLine = -1;
		let bestLineScore = 0;
		for (let i = 0; i < lines.length; i++) {
			const line = lines[i]!.toLowerCase();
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

		const from = bestLine === -1 ? 1 : bestLine + 1;
		const to = Math.min(lines.length, from + 2);
		const snippet = lines.slice(from - 1, to).join('\n');

		results.push({ file, score, from, to, snippet: truncate(snippet, 400) });
	}

	results.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return b.file.stat.mtime - a.file.stat.mtime;
	});

	return results;
}
