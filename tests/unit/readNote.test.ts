import { describe, it, expect, vi } from 'vitest';
import { TFile, type App } from 'obsidian';
import { readNote } from '../../src/agent/tools/readNote';

interface ReadResult {
	ok: boolean;
	path?: string;
	from?: number;
	to?: number;
	content?: string;
	error?: string;
}

function makeApp(file: TFile | null, cachedRead: (f: TFile) => Promise<string>): App {
	return {
		vault: {
			getAbstractFileByPath: (p: string) => (file && p === file.path ? file : null),
			cachedRead,
		},
		metadataCache: {},
	} as unknown as App;
}

async function exec(app: App, args: { path: string; from?: number; to?: number }, signal?: AbortSignal): Promise<ReadResult> {
	const toolDef = readNote(app, signal);
	return toolDef.execute(args, { toolCallId: 't', messages: [] }) as Promise<ReadResult>;
}

describe('readNote cancellation', () => {
	it('leaves non-Markdown attachments unread', async () => {
		const cachedRead = vi.fn(async () => '');
		const result = await exec(makeApp(new TFile('chart.pdf'), cachedRead), { path: 'chart.pdf' });
		expect(result.ok).toBe(false);
		expect(cachedRead).not.toHaveBeenCalled();
	});

	it('rejects with an AbortError when already aborted, without reading the vault', async () => {
		const controller = new AbortController();
		controller.abort();
		const cachedRead = vi.fn(async () => '');
		const app = makeApp(new TFile('note.md'), cachedRead);

		await expect(exec(app, { path: 'note.md' }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		// Pre-abort must short-circuit before any vault read.
		expect(cachedRead).not.toHaveBeenCalled();
	});

	it('rejects with an AbortError when the signal fires during cachedRead', async () => {
		const controller = new AbortController();
		const cachedRead = vi.fn(async () => {
			// Fire mid-read, before it resolves; the post-await re-check must catch it.
			controller.abort();
			return 'line1\nline2\nline3';
		});
		const app = makeApp(new TFile('note.md'), cachedRead);

		await expect(exec(app, { path: 'note.md' }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
		// The read happened (pre-abort passed) but the post-await check stopped it.
		expect(cachedRead).toHaveBeenCalledTimes(1);
	});
});

describe('readNote ordinary output', () => {
	it('returns the requested line slice when no signal is supplied', async () => {
		const cachedRead = vi.fn(async () => 'line1\nline2\nline3\nline4\nline5');
		const app = makeApp(new TFile('note.md'), cachedRead);

		const result = await exec(app, { path: 'note.md', from: 2, to: 4 });
		expect(result.ok).toBe(true);
		expect(result.path).toBe('note.md');
		expect(result.from).toBe(2);
		expect(result.to).toBe(4);
		expect(result.content).toBe('line2\nline3\nline4');
	});

	it('returns ok:false for a missing file', async () => {
		const app = makeApp(null, vi.fn(async () => ''));
		const result = await exec(app, { path: 'missing.md' });
		expect(result.ok).toBe(false);
		expect(result.error).toMatch(/Not a file/);
	});
});
