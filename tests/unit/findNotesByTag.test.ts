import { describe, it, expect, vi } from 'vitest';
import type { App } from 'obsidian';
import { findNotesByTag } from '../../src/agent/tools/findNotesByTag';

interface TagResult {
	ok: boolean;
	tag?: string;
	error?: string;
	notes?: Array<{ path: string; modifiedAt: number; firstHeading?: string }>;
}

interface MockFile {
	path: string;
	stat: { size: number; mtime: number };
}

interface TagCache {
	tags?: Array<{ tag: string }>;
	frontmatter?: { tags?: string[] };
	headings?: Array<{ heading: string }>;
}

function makeApp(files: MockFile[], caches: Record<string, TagCache | null>): App {
	return {
		vault: {
			getMarkdownFiles: () => files,
		},
		metadataCache: {
			getFileCache: (f: { path: string }) => caches[f.path] ?? null,
		},
	} as unknown as App;
}

async function exec(app: App, tag: string, signal?: AbortSignal, limit = 10): Promise<TagResult> {
	const toolDef = findNotesByTag(app, () => app.vault.getMarkdownFiles(), signal);
	return toolDef.execute({ tag, limit }, { toolCallId: 't', messages: [] }) as Promise<TagResult>;
}

describe('findNotesByTag cancellation', () => {
	it('rejects with an AbortError when already aborted, without scanning the vault', async () => {
		const controller = new AbortController();
		controller.abort();
		const getMarkdownFiles = vi.fn(() => []);
		const app = {
			vault: { getMarkdownFiles },
			metadataCache: { getFileCache: () => null },
		} as unknown as App;

		await expect(exec(app, 'project/x', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		// Pre-abort short-circuits before enumerating files.
		expect(getMarkdownFiles).not.toHaveBeenCalled();
	});
});

describe('findNotesByTag ordinary output', () => {
	it('matches inline and frontmatter tags, sorted by mtime desc, when no signal is supplied', async () => {
		const files: MockFile[] = [
			{ path: 'a.md', stat: { size: 10, mtime: 100 } },
			{ path: 'b.md', stat: { size: 10, mtime: 200 } },
			{ path: 'c.md', stat: { size: 10, mtime: 50 } },
		];
		const caches: Record<string, TagCache | null> = {
			'a.md': { tags: [{ tag: '#project/x' }] },
			'b.md': { frontmatter: { tags: ['project/x'] } },
			'c.md': { tags: [{ tag: '#other' }] },
		};
		const app = makeApp(files, caches);

		const result = await exec(app, 'Project/X');
		expect(result.ok).toBe(true);
		expect(result.tag).toBe('project/x');
		expect(result.notes).toEqual([
			{ path: 'b.md', modifiedAt: 200 },
			{ path: 'a.md', modifiedAt: 100 },
		]);
	});

	it('respects the limit parameter', async () => {
		const files: MockFile[] = Array.from({ length: 5 }, (_, i) => ({
			path: `n${i}.md`,
			stat: { size: 10, mtime: i },
		}));
		const caches: Record<string, TagCache | null> = {};
		for (const f of files) caches[f.path] = { tags: [{ tag: '#topic' }] };
		const app = makeApp(files, caches);

		const result = await exec(app, 'topic', undefined, 2);
		expect(result.notes).toHaveLength(2);
	});
});
