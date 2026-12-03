import { describe, it, expect, vi } from 'vitest';
import { TFile, type App } from 'obsidian';
import { getNoteMetadata } from '../../src/agent/tools/getNoteMetadata';

interface MetaResult {
	ok: boolean;
	path?: string;
	error?: string;
	frontmatter?: unknown;
	headings?: Array<{ level: number; text: string; line: number }>;
	tags?: string[];
	wordCount?: number;
	lineCount?: number;
	incomingLinks?: number;
	outgoingLinks?: number;
	createdAt?: number;
	modifiedAt?: number;
}

interface MetaCache {
	frontmatter?: Record<string, unknown>;
	headings?: Array<{ heading: string; level: number; position: { start: { line: number }; end: { line: number } } }>;
	tags?: Array<{ tag: string }>;
	links?: unknown[];
	embeds?: unknown[];
}

function makeApp(opts: {
	file?: TFile;
	content?: string;
	cache?: MetaCache | null;
	resolvedLinks?: Record<string, Record<string, number>>;
	cachedRead?: (f: TFile) => Promise<string>;
}): App {
	return {
		vault: {
			getAbstractFileByPath: (p: string) => (opts.file && p === opts.file.path ? opts.file : null),
			cachedRead: opts.cachedRead ?? (async () => opts.content ?? ''),
		},
		metadataCache: {
			getFileCache: () => opts.cache ?? null,
			resolvedLinks: opts.resolvedLinks ?? {},
		},
	} as unknown as App;
}

async function exec(app: App, path: string, signal?: AbortSignal): Promise<MetaResult> {
	const toolDef = getNoteMetadata(app, () => Object.keys(app.metadataCache.resolvedLinks ?? {}).map(path => ({ path }) as import('obsidian').TFile), signal);
	return toolDef.execute({ path }, { toolCallId: 't', messages: [] }) as Promise<MetaResult>;
}

describe('getNoteMetadata cancellation', () => {
	it('rejects with an AbortError when already aborted, without reading the vault', async () => {
		const controller = new AbortController();
		controller.abort();
		const cachedRead = vi.fn(async () => '');
		const app = makeApp({ file: new TFile('note.md'), cachedRead });

		await expect(exec(app, 'note.md', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		expect(cachedRead).not.toHaveBeenCalled();
	});

	it('rejects with an AbortError when the signal fires during cachedRead', async () => {
		const controller = new AbortController();
		const cachedRead = vi.fn(async () => {
			controller.abort();
			return 'one two three';
		});
		const app = makeApp({ file: new TFile('note.md'), cache: null, cachedRead });

		await expect(exec(app, 'note.md', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		expect(cachedRead).toHaveBeenCalledTimes(1);
	});
});

describe('getNoteMetadata ordinary output', () => {
	it('summarises frontmatter, headings, tags, and counts when no signal is supplied', async () => {
		const cache: MetaCache = {
			frontmatter: { title: 'My Note' },
			headings: [
				{ heading: 'Intro', level: 1, position: { start: { line: 0 }, end: { line: 0 } } },
				{ heading: 'Body', level: 2, position: { start: { line: 2 }, end: { line: 2 } } },
			],
			tags: [{ tag: '#foo' }, { tag: '#bar' }],
			links: [{}, {}],
			embeds: [{}],
		};
		const app = makeApp({
			file: new TFile('note.md'),
			content: 'one two three\nfour five',
			cache,
			resolvedLinks: { 'other.md': { 'note.md': 2 } },
		});

		const result = await exec(app, 'note.md');
		expect(result.ok).toBe(true);
		expect(result.path).toBe('note.md');
		expect(result.headings).toEqual([
			{ level: 1, text: 'Intro', line: 1 },
			{ level: 2, text: 'Body', line: 3 },
		]);
		expect(result.tags).toEqual(['foo', 'bar']);
		expect(result.wordCount).toBe(5);
		expect(result.lineCount).toBe(2);
		expect(result.incomingLinks).toBe(2);
		expect(result.outgoingLinks).toBe(3);
		expect(result.createdAt).toEqual(expect.any(Number));
		expect(result.modifiedAt).toEqual(expect.any(Number));
	});

	it('returns ok:false for a missing file', async () => {
		const app = makeApp({});
		const result = await exec(app, 'missing.md');
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/Not a file/);
	});
});
