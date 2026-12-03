import { describe, it, expect, vi } from 'vitest';
import { TFile, type App } from 'obsidian';
import { listBacklinks } from '../../src/agent/tools/listBacklinks';

interface BacklinksResult {
	ok: boolean;
	path?: string;
	error?: string;
	backlinks?: Array<{
		path: string;
		count: number;
		contexts: Array<{ from: number; to: number; text: string }>;
	}>;
}

interface LinkPos {
	link: string;
	position: { start: { line: number }; end: { line: number } };
}

interface LinkerCache {
	links?: LinkPos[];
	embeds?: LinkPos[];
}

function makeApp(opts: {
	files: Record<string, TFile>;
	resolvedLinks?: Record<string, Record<string, number>>;
	caches?: Record<string, LinkerCache>;
	resolve?: (raw: string, source: string) => { path: string } | null;
	cachedRead: (f: TFile) => Promise<string>;
}): App {
	return {
		vault: {
			getAbstractFileByPath: (p: string) => opts.files[p] ?? null,
			cachedRead: opts.cachedRead,
		},
		metadataCache: {
			getFileCache: (f: { path: string }) => opts.caches?.[f.path] ?? null,
			getFirstLinkpathDest: (raw: string, source: string) => opts.resolve?.(raw, source) ?? null,
			resolvedLinks: opts.resolvedLinks ?? {},
			// getBacklinksForFile intentionally absent: the resolvedLinks fallback is used.
		},
	} as unknown as App;
}

async function exec(app: App, path: string, signal?: AbortSignal): Promise<BacklinksResult> {
	const toolDef = listBacklinks(app, () => Object.keys(app.metadataCache.resolvedLinks ?? {}).map(path => ({ path }) as import('obsidian').TFile), signal);
	return toolDef.execute({ path }, { toolCallId: 't', messages: [] }) as Promise<BacklinksResult>;
}

// Shared backlink topology: linker.md -> target.md (single link at line 0).
function baseFiles() {
	return {
		files: { 'target.md': new TFile('target.md'), 'linker.md': new TFile('linker.md') },
		resolvedLinks: { 'linker.md': { 'target.md': 1 } },
		caches: {
			'linker.md': {
				links: [{ link: 'target', position: { start: { line: 0 }, end: { line: 0 } } }],
			},
		},
		resolve: (raw: string) => (raw === 'target' ? { path: 'target.md' } : null),
	};
}

describe('listBacklinks cancellation', () => {
	it('rejects with an AbortError when already aborted, without reading the vault', async () => {
		const controller = new AbortController();
		controller.abort();
		const cachedRead = vi.fn(async () => '');
		const getAbstractFileByPath = vi.fn(() => new TFile('target.md'));
		const app = {
			vault: { getAbstractFileByPath, cachedRead },
			metadataCache: { getFileCache: () => null, resolvedLinks: {} },
		} as unknown as App;

		await expect(exec(app, 'target.md', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		// Pre-abort short-circuits before any file lookup or read.
		expect(getAbstractFileByPath).not.toHaveBeenCalled();
		expect(cachedRead).not.toHaveBeenCalled();
	});

	it('rejects with an AbortError (not swallowed) when the signal fires during a linker read', async () => {
		const controller = new AbortController();
		const cachedRead = vi.fn(async () => {
			// Fire mid-read; the post-await re-check inside the best-effort try must
			// throw, and the catch must rethrow it rather than swallow it.
			controller.abort();
			return 'this links to [[target]] here';
		});
		const app = makeApp({ ...baseFiles(), cachedRead });

		await expect(exec(app, 'target.md', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		// The linker was read once, then cancellation stopped the scan.
		expect(cachedRead).toHaveBeenCalledTimes(1);
	});
});

describe('listBacklinks best-effort read catches', () => {
	it('tolerates a non-abort read failure and returns empty contexts', async () => {
		const cachedRead = vi.fn(async () => {
			throw new Error('disk read failed');
		});
		const app = makeApp({ ...baseFiles(), cachedRead });

		const result = await exec(app, 'target.md');
		expect(result.ok).toBe(true);
		expect(result.backlinks).toEqual([{ path: 'linker.md', count: 1, contexts: [] }]);
	});
});

describe('listBacklinks ordinary output', () => {
	it('returns backlinks with surrounding-line context when no signal is supplied', async () => {
		const cachedRead = vi.fn(async () => 'this links to [[target]] here\nmore body');
		const app = makeApp({ ...baseFiles(), cachedRead });

		const result = await exec(app, 'target.md');
		expect(result.ok).toBe(true);
		expect(result.path).toBe('target.md');
		expect(result.backlinks).toEqual([
			{
				path: 'linker.md',
				count: 1,
				contexts: [{ from: 1, to: 1, text: 'this links to [[target]] here' }],
			},
		]);
	});

	it('returns ok:false for a missing file', async () => {
		const app = makeApp({ files: {}, cachedRead: vi.fn(async () => '') });
		const result = await exec(app, 'missing.md');
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/Not a file/);
	});
});
