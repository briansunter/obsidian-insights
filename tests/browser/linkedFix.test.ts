// @vitest-environment jsdom
import { App, Component, MarkdownView, TFile, WorkspaceLeaf } from 'obsidian';
import { describe, expect, it, vi } from 'vitest';
import { generateText } from 'ai';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS } from '../../src/settings';
import { ALL_CATEGORIES, type Insight, type InsightCategory } from '../../src/types';
import { InsightsBody } from '../../src/ui/insightsBody';
import { makeElement } from '../helpers/obsidianDom';

vi.mock('ai', async (load) => ({ ...await load<typeof import('ai')>(), generateText: vi.fn() }));

describe('confirmed fixes for closed linked notes', () => {
	it.each(['open', 'close sidebar', 'target changed', 'queued dismissal'])('%s', async (scenario) => {
		const app = new App();
		const linked = new TFile('linked.md');
		vi.spyOn(app.vault, 'getAbstractFileByPath').mockReturnValue(linked);
		const read = vi.spyOn(app.vault, 'cachedRead').mockResolvedValue('before\r\n');
		vi.mocked(generateText).mockResolvedValue({ text: 'after', finishReason: 'stop' } as Awaited<ReturnType<typeof generateText>>);
		const store = new InsightsStore();
		const target = new MarkdownView();
		target.file = linked;
		Object.assign(target, { getState: () => ({ mode: 'source' }) });
		Object.assign(target.editor, {
			getLine: () => scenario === 'target changed' ? 'changed' : 'before',
			lineCount: () => 1, setCursor: vi.fn(), scrollIntoView: vi.fn(),
		});
		const replace = vi.spyOn(target.editor, 'replaceRange');
		const root = makeElement();
		const onDismiss = vi.fn((id: string, path: string | null) => store.dismissInsight(id, path));
		const body = new InsightsBody(root, {
			app, parent: new Component(), getSettings: () => DEFAULT_SETTINGS, onDismiss, resetFilters: vi.fn(),
		});
		const filter = Object.fromEntries(ALL_CATEGORIES.map((category) => [category, true])) as Record<InsightCategory, boolean>;
		const unsubscribe = store.subscribe((state) => body.render(state, filter));
		const insight: Insight = {
			id: 'linked', title: 'Revise', body: 'Clarify this line.', category: 'improvement',
			confidence: 1, source: { kind: 'vault-note', path: linked.path, from: 1, to: 1 },
			createdAt: 1, lastTouchedAt: 1, originalAnchorText: '', currentAnchorText: '',
			anchorDriftScore: 0, stale: false,
		};
		store.replaceInsights([insight], 'origin.md', 'example', 'full');

		const leaf = new WorkspaceLeaf();
		let opened!: () => void;
		const opening = new Promise<void>((resolve) => { opened = resolve; });
		Object.assign(leaf, { openFile: async () => {
			// A real tab may take focus during asynchronous open. That removes
			// the old card, even though the user just confirmed its edit.
			store.clearForNote(linked.path);
			if (scenario === 'close sidebar') body.dispose();
			leaf.view = target;
			opened();
		} });
		const getLeaf = vi.fn(() => leaf);
		Object.assign(app.workspace, { getLeaf });
		expect(read).not.toHaveBeenCalled();
		root.querySelector<HTMLButtonElement>('.insights-card__autofix-btn')!.click();
		await vi.waitFor(() => expect(root.querySelector<HTMLElement>('.insights-preview')?.hidden).toBe(false));
		expect(read).toHaveBeenCalledExactlyOnceWith(linked);
		expect(getLeaf).not.toHaveBeenCalled();
		expect(root.querySelector('.insights-preview__before .insights-preview__text')?.textContent).toBe('before');
		root.querySelector<HTMLButtonElement>('.insights-preview__actions .mod-cta')!.click();
		if (scenario === 'queued dismissal') store.clearForNote('other.md');
		else await opening;
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(root.querySelector('.insights-card')).toBeNull();
		if (scenario === 'open') {
			expect(replace).toHaveBeenCalledExactlyOnceWith('after', { line: 0, ch: 0 }, { line: 0, ch: 6 });
			expect(onDismiss).toHaveBeenCalledExactlyOnceWith('linked', 'origin.md');
			expect(store.getState().dismissedIds.size).toBe(0);
		} else {
			expect(replace).not.toHaveBeenCalled();
			expect(onDismiss).not.toHaveBeenCalled();
			if (scenario === 'queued dismissal') expect(getLeaf).not.toHaveBeenCalled();
		}
		unsubscribe();
		body.dispose();
	});
});
