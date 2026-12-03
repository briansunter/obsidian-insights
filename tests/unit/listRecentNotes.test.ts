import { describe, it, expect, vi } from 'vitest';
import type { App } from 'obsidian';
import { listRecentNotes } from '../../src/agent/tools/listRecentNotes';

interface RecentResult {
	ok: boolean;
	sinceDays?: number;
	error?: string;
	notes?: Array<{ path: string; modifiedAt: number; firstHeading?: string }>;
}

interface MockFile {
	path: string;
	stat: { size: number; mtime: number };
}

interface RecentCache {
	headings?: Array<{ heading: string }>;
}

function makeApp(files: MockFile[], caches: Record<string, RecentCache | null>): App {
	return {
		vault: {
			getMarkdownFiles: () => files,
		},
		metadataCache: {
			getFileCache: (f: { path: string }) => caches[f.path] ?? null,
		},
	} as unknown as App;
}

async function exec(
	app: App,
	opts: { limit?: number; sinceDays?: number },
	signal?: AbortSignal,
): Promise<RecentResult> {
	const toolDef = listRecentNotes(app, () => app.vault.getMarkdownFiles(), signal);
	return toolDef.execute(
		{ limit: opts.limit ?? 10, sinceDays: opts.sinceDays ?? 14 },
		{ toolCallId: 't', messages: [] },
	) as Promise<RecentResult>;
}

describe('listRecentNotes cancellation', () => {
	it('rejects with an AbortError when already aborted, without scanning the vault', async () => {
		const controller = new AbortController();
		controller.abort();
		const getMarkdownFiles = vi.fn(() => []);
		const app = {
			vault: { getMarkdownFiles },
			metadataCache: { getFileCache: () => null },
		} as unknown as App;

		await expect(exec(app, {}, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		// Pre-abort short-circuits before enumerating files.
		expect(getMarkdownFiles).not.toHaveBeenCalled();
	});
});

describe('listRecentNotes ordinary output', () => {
	it('lists notes modified within the window, newest first, when no signal is supplied', async () => {
		const now = Date.now();
		const files: MockFile[] = [
			{ path: 'recent.md', stat: { size: 10, mtime: now } },
			{ path: 'old.md', stat: { size: 10, mtime: 0 } },
		];
		const caches: Record<string, RecentCache | null> = {
			'recent.md': { headings: [{ heading: 'Recent' }] },
			'old.md': { headings: [{ heading: 'Old' }] },
		};
		const app = makeApp(files, caches);

		const result = await exec(app, {});
		expect(result.ok).toBe(true);
		expect(result.sinceDays).toBe(14);
		expect(result.notes).toEqual([{ path: 'recent.md', modifiedAt: now, firstHeading: 'Recent' }]);
	});

	it('respects the limit parameter', async () => {
		const now = Date.now();
		const files: MockFile[] = Array.from({ length: 5 }, (_, i) => ({
			path: `n${i}.md`,
			stat: { size: 10, mtime: now - i * 1000 },
		}));
		const caches: Record<string, RecentCache | null> = {};
		for (const f of files) caches[f.path] = null;
		const app = makeApp(files, caches);

		const result = await exec(app, { limit: 2 });
		expect(result.notes).toHaveLength(2);
		expect(result.notes?.[0]?.path).toBe('n0.md');
	});
});
