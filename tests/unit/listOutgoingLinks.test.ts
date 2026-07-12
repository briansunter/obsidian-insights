import { describe, it, expect, vi } from 'vitest';
import { TFile, type App } from 'obsidian';
import { listOutgoingLinks } from '../../src/agent/tools/listOutgoingLinks';

interface LinksResult {
	ok: boolean;
	path?: string;
	error?: string;
	links?: Array<{ target: string; display: string; kind: 'link' | 'embed'; from: number; to: number; resolved: boolean }>;
}

interface LinkLike {
	link: string;
	displayText?: string;
	position: { start: { line: number; col: number }; end: { line: number; col: number } };
}

interface LinksCache {
	links?: LinkLike[];
	embeds?: LinkLike[];
}

function makeApp(opts: { file?: TFile; cache?: LinksCache | null; resolve?: (raw: string, source: string) => { path: string } | null }): App {
	return {
		vault: {
			getAbstractFileByPath: (p: string) => (opts.file && p === opts.file.path ? opts.file : null),
		},
		metadataCache: {
			getFileCache: () => opts.cache ?? null,
			getFirstLinkpathDest: (raw: string, source: string) => opts.resolve?.(raw, source) ?? null,
		},
	} as unknown as App;
}

async function exec(app: App, path: string, signal?: AbortSignal): Promise<LinksResult> {
	const toolDef = listOutgoingLinks(app, signal);
	return toolDef.execute({ path }, { toolCallId: 't', messages: [] }) as Promise<LinksResult>;
}

describe('listOutgoingLinks cancellation', () => {
	it('rejects with an AbortError when already aborted, before inspecting the note', async () => {
		const controller = new AbortController();
		controller.abort();
		const getFileCache = vi.fn(() => null);
		const app = {
			vault: { getAbstractFileByPath: vi.fn(() => new TFile('src.md')) },
			metadataCache: { getFileCache },
		} as unknown as App;

		await expect(exec(app, 'src.md', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		// Pre-abort short-circuits before any metadata lookup.
		expect(getFileCache).not.toHaveBeenCalled();
	});
});

describe('listOutgoingLinks ordinary output', () => {
	it('lists resolved and unresolved links and embeds when no signal is supplied', async () => {
		const cache: LinksCache = {
			links: [
				{ link: 'target', displayText: 'T', position: { start: { line: 0, col: 0 }, end: { line: 0, col: 6 } } },
				{ link: 'gone', position: { start: { line: 2, col: 0 }, end: { line: 2, col: 4 } } },
			],
			embeds: [
				{ link: 'pic', position: { start: { line: 4, col: 0 }, end: { line: 4, col: 3 } } },
			],
		};
		const app = makeApp({
			file: new TFile('src.md'),
			cache,
			resolve: (raw) => (raw === 'target' ? { path: 'target.md' } : null),
		});

		const result = await exec(app, 'src.md');
		expect(result.ok).toBe(true);
		expect(result.path).toBe('src.md');
		expect(result.links).toEqual([
			{ target: 'target.md', display: 'T', kind: 'link', from: 1, to: 1, resolved: true },
			{ target: 'gone', display: 'gone', kind: 'link', from: 3, to: 3, resolved: false },
			{ target: 'pic', display: 'pic', kind: 'embed', from: 5, to: 5, resolved: false },
		]);
	});

	it('returns ok:false for a missing file', async () => {
		const app = makeApp({});
		const result = await exec(app, 'missing.md');
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/Not a file/);
	});
});
