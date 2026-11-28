import { describe, it, expect, vi } from 'vitest';
import { App, TFile } from 'obsidian';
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
