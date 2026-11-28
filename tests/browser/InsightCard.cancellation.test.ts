// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { makeElement } from '../helpers/obsidianDom';
import { Component } from 'obsidian';
import { renderInsightCard } from '../../src/ui/InsightCard';
import { requestAutoFix } from '../../src/agent/autoFix';
import { applyFix } from '../../src/ui/applyFix';
import { DEFAULT_SETTINGS } from '../../src/settings';
import type { Insight } from '../../src/types';

vi.mock('../../src/agent/autoFix', () => ({ requestAutoFix: vi.fn() }));
vi.mock('../../src/ui/applyFix', () => ({ applyFix: vi.fn() }));

const mockedRequestAutoFix = vi.mocked(requestAutoFix);
const mockedApplyFix = vi.mocked(applyFix);

function makeInsight(): Insight {
	return {
		id: 'auto-fix-cancel',
		category: 'improvement',
		title: 'Tighten this sentence',
		body: 'Make the sentence clearer.',
		source: { kind: 'current-note', from: 1, to: 1 },
		confidence: 0.8,
		originalAnchorText: 'original',
		currentAnchorText: 'original',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 1,
		lastTouchedAt: 1,
	};
}

describe('InsightCard auto-fix cancellation', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockedApplyFix.mockResolvedValue({ ok: true });
	});

	it('aborts a pending auto-fix when its card is disposed', async () => {
		let resolveRequest: ((value: null) => void) | undefined;
		mockedRequestAutoFix.mockReturnValue(new Promise((resolve) => { resolveRequest = resolve; }));

		const container = makeElement();
		const handle = renderInsightCard(container, {
			insight: makeInsight(),
			app: {} as never,
			notePath: 'note.md',
			parent: new Component(),
			getSettings: () => DEFAULT_SETTINGS,
			onDismiss: vi.fn(),
		});

		(container.querySelector('.insights-card__autofix-btn') as HTMLButtonElement).click();
		await Promise.resolve();
		const signal = mockedRequestAutoFix.mock.calls[0]?.[0].signal;
		expect(signal).toBeInstanceOf(AbortSignal);
		expect(signal?.aborted).toBe(false);

		handle.dispose();
		expect(signal?.aborted).toBe(true);

		resolveRequest?.(null);
		await Promise.resolve();
		expect(mockedApplyFix).not.toHaveBeenCalled();
	});
});
