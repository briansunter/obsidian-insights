import { describe, it, expect, vi } from 'vitest';
import { App, MarkdownView, TFile } from 'obsidian';
import { applyFix } from '../../src/ui/applyFix';

const fix = { from: 1, to: 1, newText: 'replacement' };

describe('applyFix cancellation', () => {
	it('does not edit when the signal is already aborted', async () => {
		const app = new App();
		const vault = app.vault as unknown as { setFile(path: string, content: string): TFile };
		const workspace = app.workspace as unknown as { setActiveView(view: MarkdownView): void };
		const file = vault.setFile('note.md', 'original');
		const view = new MarkdownView();
		view.file = file;
		const replaceRange = vi.spyOn(view.editor, 'replaceRange');
		workspace.setActiveView(view);

		const controller = new AbortController();
		controller.abort();
		const result = await applyFix(app, 'note.md', fix, { signal: controller.signal });

		expect(result).toEqual({ ok: false, reason: 'Fix cancelled.' });
		expect(replaceRange).not.toHaveBeenCalled();
	});

	it('skips a queued edit when its signal aborts before the queue turn', async () => {
		const app = new App();
		const vault = app.vault as unknown as { setFile(path: string, content: string): TFile };
		const workspace = app.workspace as unknown as { setActiveView(view: MarkdownView): void };
		const file = vault.setFile('note.md', 'original');
		const view = new MarkdownView();
		view.file = file;
		workspace.setActiveView(view);

		let releaseState: (() => void) | undefined;
		Object.assign(view, {
			getState: () => ({ mode: 'preview' }),
			setState: () => new Promise<void>((resolve) => { releaseState = resolve; }),
		});
		Object.assign(view.editor, {
			lineCount: () => 1,
			getLine: () => 'original',
			setCursor: vi.fn(),
			scrollIntoView: vi.fn(),
		});
		const replaceRange = vi.spyOn(view.editor, 'replaceRange');
		const first = applyFix(app, 'note.md', fix);
		await new Promise((resolve) => setTimeout(resolve, 0));

		const controller = new AbortController();
		const second = applyFix(app, 'note.md', fix, { signal: controller.signal });
		controller.abort();
		releaseState?.();

		expect(await first).toEqual({ ok: true });
		expect(await second).toEqual({ ok: false, reason: 'Fix cancelled.' });
		expect(replaceRange).toHaveBeenCalledTimes(1);
	});

	it.each([
		{ from: 2, to: 3, anchor: undefined },
		{ from: 1, to: 1, anchor: '  ' },
		{ from: 1, to: 1, anchor: 'original draft' },
		// In-bounds target with no anchor: strict mode must not edit blind.
		{ from: 1, to: 1, anchor: undefined },
	])('rejects a missing or changed target instead of replacing unrelated text', async ({ from, to, anchor }) => {
		const app = new App();
		const view = new MarkdownView();
		view.file = new TFile('draft.md');
		(app.workspace as unknown as { setActiveView(v: MarkdownView): void }).setActiveView(view);
		Object.assign(view, { getState: () => ({ mode: 'source' }) });
		Object.assign(view.editor, { lineCount: () => 1, getLine: () => 'original drafts' });
		const replace = vi.spyOn(view.editor, 'replaceRange');
		expect((await applyFix(app, 'draft.md', { from, to, newText: 'new' }, { strictAnchor: true, anchorText: anchor })).ok).toBe(false);
		expect(replace).not.toHaveBeenCalled();
	});

	it('never redirects a reviewed edit to another occurrence of the original text', async () => {
		const app = new App();
		const view = new MarkdownView();
		view.file = new TFile('draft.md');
		(app.workspace as unknown as { setActiveView(v: MarkdownView): void }).setActiveView(view);
		Object.assign(view, { getState: () => ({ mode: 'source' }) });
		const getLine = vi.fn((index: number) => index === 0 ? 'edited' : 'original');
		Object.assign(view.editor, { lineCount: () => 9000, getLine });
		const replace = vi.spyOn(view.editor, 'replaceRange');
		const result = await applyFix(app, 'draft.md', fix, { strictAnchor: true, anchorText: 'original' });
		expect(result.ok).toBe(false);
		expect(replace).not.toHaveBeenCalled();
		expect(getLine).toHaveBeenCalledOnce();
	});

	it('reports success after a committed edit even if cursor positioning fails', async () => {
		const app = new App();
		const view = new MarkdownView();
		view.file = new TFile('draft.md');
		(app.workspace as unknown as { setActiveView(v: MarkdownView): void }).setActiveView(view);
		Object.assign(view, { getState: () => ({ mode: 'source' }) });
		Object.assign(view.editor, {
			lineCount: () => 1, getLine: () => 'original', setCursor: () => { throw new Error('view closed'); },
		});
		const replace = vi.spyOn(view.editor, 'replaceRange');
		const result = await applyFix(app, 'draft.md', fix, { strictAnchor: true, anchorText: 'original' });
		expect(result.ok).toBe(true);
		expect(replace).toHaveBeenCalledOnce();
	});
});
