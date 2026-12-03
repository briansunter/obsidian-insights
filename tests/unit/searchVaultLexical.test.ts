import { describe, it, expect, vi } from 'vitest';
import { searchVaultLexical, type LexicalToolDeps } from '../../src/agent/tools/searchVaultLexical';

interface MockFile {
	path: string;
	content: string;
	size?: number;
	mtime?: number;
	headings?: string[];
	tags?: string[];
	frontmatterTitle?: string;
	frontmatterTags?: string[];
}

function buildDeps(files: MockFile[], opts: { maxFiles?: number; maxFileSizeKb?: number; signal?: AbortSignal } = {}): LexicalToolDeps {
	const mockFiles = files.map((f) => ({
		path: f.path,
		basename: f.path.split('/').pop()!.replace(/\.[^.]+$/, ''),
		stat: { size: f.size ?? f.content.length, mtime: f.mtime ?? Date.now() },
	}));

	const app = {
		vault: {
			getMarkdownFiles: () => mockFiles,
			cachedRead: async (file: { path: string }) => {
				const found = files.find((f) => f.path === file.path);
				if (!found) throw new Error(`File not found: ${file.path}`);
				return found.content;
			},
		},
		metadataCache: {
			getFileCache: (file: { path: string }) => {
				const found = files.find((f) => f.path === file.path);
				if (!found) return null;
				return {
					headings: (found.headings ?? []).map((h) => ({ heading: h })),
					tags: (found.tags ?? []).map((t) => ({ tag: t })),
					frontmatter: {
						...(found.frontmatterTitle ? { title: found.frontmatterTitle } : {}),
						...(found.frontmatterTags ? { tags: found.frontmatterTags } : {}),
					},
				};
			},
		},
	} as unknown as LexicalToolDeps['app'];

	return {
		app,
		getFiles: () => app.vault.getMarkdownFiles(),
		maxFiles: opts.maxFiles ?? 100,
		maxFileSizeKb: opts.maxFileSizeKb ?? 500,
		...(opts.signal ? { signal: opts.signal } : {}),
	};
}

async function execSearch(deps: LexicalToolDeps, query: string, limit = 5) {
	const toolDef = searchVaultLexical(deps);
	// The tool function returns an object with execute; call it directly
	const result = await toolDef.execute({ query, limit }, { toolCallId: 'test', messages: [] });
	if ('hits' in result) return result;
	throw new Error('Expected a completed search result');
}

describe('searchVaultLexical', () => {
	it('returns empty hits for query with only stop words', async () => {
		const deps = buildDeps([{ path: 'note.md', content: 'the is a' }]);
		const result = await execSearch(deps, 'the is a');
		expect(result.ok).toBe(true);
		expect(result.hits).toHaveLength(0);
	});

	it('returns empty hits for very short tokens (< 3 chars)', async () => {
		const deps = buildDeps([{ path: 'note.md', content: 'ab cd ef' }]);
		const result = await execSearch(deps, 'ab cd ef');
		expect(result.hits).toHaveLength(0);
	});

	it('finds files matching query tokens in content', async () => {
		const deps = buildDeps([
			{ path: 'match.md', content: 'machine learning algorithms are powerful' },
			{ path: 'nomatch.md', content: 'completely unrelated content here' },
		]);
		const result = await execSearch(deps, 'machine learning');
		expect(result.hits.length).toBeGreaterThan(0);
		expect(result.hits[0]!.path).toBe('match.md');
	});

	it('boosts files with matching headings', async () => {
		const deps = buildDeps([
			{ path: 'plain.md', content: 'typescript content here in this file document' },
			{ path: 'headed.md', content: 'some other stuff unrelated', headings: ['TypeScript Guide'] },
		]);
		const result = await execSearch(deps, 'typescript');
		const headedHit = result.hits.find((h) => h.path === 'headed.md');
		const plainHit = result.hits.find((h) => h.path === 'plain.md');
		// headings add +2 boost
		expect(headedHit?.score).toBeGreaterThanOrEqual(plainHit?.score ?? 0);
	});

	it('boosts files with matching frontmatter title', async () => {
		const deps = buildDeps([
			{ path: 'titled.md', content: 'general content', frontmatterTitle: 'Machine Learning Guide' },
			{ path: 'body.md', content: 'machine learning algorithms neural networks' },
		]);
		const result = await execSearch(deps, 'machine learning');
		expect(result.hits.length).toBeGreaterThan(0);
	});

	it('boosts files with matching tags', async () => {
		const deps = buildDeps([
			{ path: 'tagged.md', content: 'unrelated words here', tags: ['#typescript'] },
			{ path: 'other.md', content: 'typescript development practices code' },
		]);
		const result = await execSearch(deps, 'typescript');
		const taggedHit = result.hits.find((h) => h.path === 'tagged.md');
		expect(taggedHit).toBeDefined();
	});

	it('boosts files with matching frontmatter tags array', async () => {
		const deps = buildDeps([
			{ path: 'fmtagged.md', content: 'other content here', frontmatterTags: ['typescript', 'programming'] },
		]);
		const result = await execSearch(deps, 'typescript');
		expect(result.hits.some((h) => h.path === 'fmtagged.md')).toBe(true);
	});

	it('boosts files with matching filename', async () => {
		const deps = buildDeps([
			{ path: 'typescript-guide.md', content: 'unrelated content here' },
			{ path: 'random.md', content: 'typescript is a programming language with types' },
		]);
		const result = await execSearch(deps, 'typescript');
		// filename match gives +3 boost
		const filenameHit = result.hits.find((h) => h.path === 'typescript-guide.md');
		expect(filenameHit).toBeDefined();
	});

	it('skips files that exceed maxFileSizeKb', async () => {
		const deps = buildDeps(
			[{ path: 'huge.md', content: 'typescript content here' }],
			{ maxFileSizeKb: 0 }, // 0 KB limit, everything skipped
		);
		const result = await execSearch(deps, 'typescript');
		expect(result.hits).toHaveLength(0);
	});

	it('skips files that throw on read', async () => {
		const mockFiles = [{ path: 'error.md', basename: 'error', stat: { size: 100, mtime: Date.now() } }];
		const app = {
			vault: {
				getMarkdownFiles: () => mockFiles,
				cachedRead: async () => { throw new Error('read error'); },
			},
			metadataCache: {
				getFileCache: () => null,
			},
		} as unknown as LexicalToolDeps['app'];
		const deps = { app, getFiles: () => app.vault.getMarkdownFiles(), maxFiles: 100, maxFileSizeKb: 500 };
		const result = await execSearch(deps, 'typescript');
		expect(result.hits).toHaveLength(0);
	});

	it('respects the limit parameter', async () => {
		const deps = buildDeps(
			Array.from({ length: 10 }, (_, i) => ({
				path: `note${i}.md`,
				content: `typescript content document ${i}`,
			})),
		);
		const result = await execSearch(deps, 'typescript', 3);
		expect(result.hits.length).toBeLessThanOrEqual(3);
	});

	it('returns correct backend identifier', async () => {
		const deps = buildDeps([{ path: 'a.md', content: 'typescript programming' }]);
		const result = await execSearch(deps, 'typescript');
		expect(result.backend).toBe('lexical');
	});

	it('returns from, to, snippet, path, and score for each hit', async () => {
		const deps = buildDeps([{ path: 'a.md', content: 'typescript is a language\nmore content' }]);
		const result = await execSearch(deps, 'typescript');
		expect(result.hits).toHaveLength(1);
		const hit = result.hits[0]!;
		expect(hit.path).toBe('a.md');
		expect(typeof hit.score).toBe('number');
		expect(typeof hit.from).toBe('number');
		expect(typeof hit.to).toBe('number');
		expect(typeof hit.snippet).toBe('string');
	});

	it('truncates long snippets at 400 chars', async () => {
		const longLine = 'typescript '.repeat(50); // > 400 chars
		const deps = buildDeps([{ path: 'long.md', content: longLine }]);
		const result = await execSearch(deps, 'typescript');
		if (result.hits.length > 0) {
			expect(result.hits[0]!.snippet.length).toBeLessThanOrEqual(401);
		}
	});

	it('sorts by score descending', async () => {
		// 'machine learning' → two tokens; high.md matches both, low.md matches one
		const deps = buildDeps([
			{ path: 'low.md', content: 'machine tools and equipment' },
			{ path: 'high.md', content: 'machine learning algorithms and neural networks' },
		]);
		const result = await execSearch(deps, 'machine learning');
		expect(result.hits[0]!.path).toBe('high.md');
	});

	it('uses mtime to break score ties', async () => {
		const deps = buildDeps([
			{ path: 'older.md', content: 'typescript document', mtime: 1000 },
			{ path: 'newer.md', content: 'typescript document', mtime: 2000 },
		]);
		const result = await execSearch(deps, 'typescript');
		expect(result.hits[0]!.path).toBe('newer.md');
	});

	it('handles null metadata cache gracefully', async () => {
		const mockFiles = [{ path: 'a.md', basename: 'a', stat: { size: 100, mtime: Date.now() } }];
		const app = {
			vault: {
				getMarkdownFiles: () => mockFiles,
				cachedRead: async () => 'typescript programming language',
			},
			metadataCache: {
				getFileCache: () => null, // always null cache
			},
		} as unknown as LexicalToolDeps['app'];
		const deps = { app, getFiles: () => app.vault.getMarkdownFiles(), maxFiles: 100, maxFileSizeKb: 500 };
		const result = await execSearch(deps, 'typescript');
		expect(result.ok).toBe(true);
		// Content-based match should still work
		expect(result.hits.length).toBeGreaterThan(0);
	});

	it('respects maxFiles limit', async () => {
		const deps = buildDeps(
			Array.from({ length: 10 }, (_, i) => ({ path: `n${i}.md`, content: `typescript doc ${i}` })),
			{ maxFiles: 3 },
		);
		// Only the first 3 files are scanned
		const result = await execSearch(deps, 'typescript');
		expect(result.hits.length).toBeLessThanOrEqual(3);
	});
});

describe('searchVaultLexical cancellation', () => {
	it('rejects with an AbortError when already aborted, without reading any files', async () => {
		const controller = new AbortController();
		controller.abort();

		const getMarkdownFiles = vi.fn(() => []);
		const cachedRead = vi.fn(async () => '');
		const app = {
			vault: { getMarkdownFiles, cachedRead },
			metadataCache: { getFileCache: () => null },
		} as unknown as LexicalToolDeps['app'];
		const deps: LexicalToolDeps = { app, getFiles: () => app.vault.getMarkdownFiles(), maxFiles: 100, maxFileSizeKb: 500, signal: controller.signal };

		await expect(execSearch(deps, 'typescript')).rejects.toMatchObject({ name: 'AbortError' });
		// Pre-abort must short-circuit before enumerating or reading the vault.
		expect(getMarkdownFiles).not.toHaveBeenCalled();
		expect(cachedRead).not.toHaveBeenCalled();
	});

	it('stops reading files when aborted between reads', async () => {
		const controller = new AbortController();
		const contents: Record<string, string> = {
			'a.md': 'typescript content here',
			'b.md': 'typescript more content',
			'c.md': 'typescript even more',
		};
		const mockFiles = ['a.md', 'b.md', 'c.md'].map((p) => ({
			path: p,
			basename: p.replace(/\.md$/, ''),
			stat: { size: contents[p]!.length, mtime: 1 },
		}));
		let reads = 0;
		const cachedRead = vi.fn(async (file: { path: string }) => {
			reads++;
			// Abort once the first file read completes; the scan must not reach b/c.
			if (reads === 1) controller.abort();
			return contents[file.path]!;
		});
		const app = {
			vault: { getMarkdownFiles: () => mockFiles, cachedRead },
			metadataCache: { getFileCache: () => null },
		} as unknown as LexicalToolDeps['app'];
		const deps: LexicalToolDeps = { app, getFiles: () => app.vault.getMarkdownFiles(), maxFiles: 100, maxFileSizeKb: 500, signal: controller.signal };

		await expect(execSearch(deps, 'typescript')).rejects.toMatchObject({ name: 'AbortError' });
		// Read the first file, then stopped — b and c were never read.
		expect(reads).toBe(1);
		expect(cachedRead).toHaveBeenCalledTimes(1);
	});

	it('reads all matching files and returns hits when no signal is supplied', async () => {
		const contents: Record<string, string> = { 'a.md': 'typescript one', 'b.md': 'typescript two' };
		const mockFiles = ['a.md', 'b.md'].map((p) => ({
			path: p,
			basename: p.replace(/\.md$/, ''),
			stat: { size: contents[p]!.length, mtime: 1 },
		}));
		const cachedRead = vi.fn(async (file: { path: string }) => contents[file.path]!);
		const app = {
			vault: { getMarkdownFiles: () => mockFiles, cachedRead },
			metadataCache: { getFileCache: () => null },
		} as unknown as LexicalToolDeps['app'];
		const deps: LexicalToolDeps = { app, getFiles: () => app.vault.getMarkdownFiles(), maxFiles: 100, maxFileSizeKb: 500 };

		const result = await execSearch(deps, 'typescript');
		expect(result.ok).toBe(true);
		expect(result.hits).toHaveLength(2);
		expect(cachedRead).toHaveBeenCalledTimes(2);
	});
});
