import { describe, it, expect, vi } from 'vitest';
import { App, TFile, MarkdownView } from 'obsidian';
import { generateText } from 'ai';
import { requestAutoFix } from '../../src/agent/autoFix';
import { DEFAULT_SETTINGS } from '../../src/settings';
import type { Insight } from '../../src/types';

vi.mock('ai', async (load) => ({ ...await load<typeof import('ai')>(), generateText: vi.fn() }));

describe('auto-fix responses for closed notes', () => {
	it.each(['length', 'stop'] as const)('accepts only a complete replacement (%s)', async (finishReason) => {
		const app = new App();
		const file = new TFile('reference.md');
		vi.spyOn(app.vault, 'getAbstractFileByPath').mockReturnValue(file);
		vi.spyOn(app.vault, 'cachedRead').mockResolvedValue('before\noriginal');
		const response = { text: 'replacement', finishReason } as Awaited<ReturnType<typeof generateText>>;
		vi.mocked(generateText).mockResolvedValue(response);
		const insight: Insight = {
			id: 'id', category: 'improvement', title: 'Revise', body: 'Clarify the sentence.',
			source: { kind: 'vault-note', path: file.path, from: 2, to: 2 }, confidence: 1,
			originalAnchorText: '', currentAnchorText: '', anchorDriftScore: 0, stale: false,
			createdAt: 0, lastTouchedAt: 0,
		};
		const result = await requestAutoFix({ app, insight, notePath: file.path, settings: DEFAULT_SETTINGS });
		if (finishReason === 'length') expect(result).toBeNull();
		else expect(result).toMatchObject({ anchorText: 'original', fix: { from: 2, to: 2, newText: 'replacement' } });
	});
});

describe('auto-fix and frontmatter', () => {
	const note = ['---', 'title: T', 'client: ACME secret', '---', 'Body line one.', 'Body line two.'].join('\n');
	function insightAt(from: number, to: number): Insight {
		return {
			id: 'fm', category: 'improvement', title: 'Fix', body: 'b',
			source: { kind: 'vault-note', path: 'fm.md', from, to }, confidence: 1,
			originalAnchorText: '', currentAnchorText: '', anchorDriftScore: 0, stale: false,
			createdAt: 0, lastTouchedAt: 0,
		};
	}
	function appWith() {
		const app = new App();
		vi.spyOn(app.vault, 'getAbstractFileByPath').mockReturnValue(new TFile('fm.md'));
		vi.spyOn(app.vault, 'cachedRead').mockResolvedValue(note);
		return app;
	}

	it('uses unsaved editor lines when preparing a linked fix', async () => {
		const app = appWith();
		const read = vi.spyOn(app.vault, 'cachedRead');
		const view = new MarkdownView();
		view.file = new TFile('fm.md');
		view.editor.getValue = () => 'draft\nunsaved text';
		(app.workspace as unknown as { setActiveView(view: MarkdownView): void }).setActiveView(view);
		vi.mocked(generateText).mockResolvedValue({ text: 'new text', finishReason: 'stop' } as Awaited<ReturnType<typeof generateText>>);
		const result = await requestAutoFix({ app, insight: insightAt(2, 2), notePath: 'fm.md', settings: DEFAULT_SETTINGS });
		expect(result?.anchorText).toBe('unsaved text');
		expect(read).not.toHaveBeenCalled();
	});

	it('refuses to send cited lines that are unshared frontmatter', async () => {
		vi.mocked(generateText).mockClear();
		const result = await requestAutoFix({ app: appWith(), insight: insightAt(3, 3), notePath: 'fm.md', settings: DEFAULT_SETTINGS });
		expect(result).toBeNull();
		expect(generateText).not.toHaveBeenCalled();
	});

	it('withholds unshared frontmatter from the surrounding context', async () => {
		vi.mocked(generateText).mockClear();
		vi.mocked(generateText).mockResolvedValue({ text: 'Body line one!', finishReason: 'stop' } as Awaited<ReturnType<typeof generateText>>);
		await requestAutoFix({ app: appWith(), insight: insightAt(5, 5), notePath: 'fm.md', settings: DEFAULT_SETTINGS });
		const prompt = vi.mocked(generateText).mock.calls[0]![0].prompt as string;
		expect(prompt).not.toContain('ACME');
		expect(prompt).toContain('title: T');
		expect(vi.mocked(generateText).mock.calls[0]![0].maxRetries).toBe(1);
	});
});
