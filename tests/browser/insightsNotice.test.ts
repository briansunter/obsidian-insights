// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { InsightsBody } from '../../src/ui/insightsBody';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS } from '../../src/settings';
import { ALL_CATEGORIES } from '../../src/types';
import { makeElement } from '../helpers/obsidianDom';

describe('sidebar notice', () => {
	it('shows the run notice, and clears it when the next run starts', () => {
		const root = makeElement();
		const body = new InsightsBody(root, {
			app: {} as never, parent: { addChild: vi.fn(), removeChild: vi.fn(), register: vi.fn() } as never,
			getSettings: () => DEFAULT_SETTINGS, onDismiss: vi.fn(), resetFilters: vi.fn(),
		});
		const filter = Object.fromEntries(ALL_CATEGORIES.map((c) => [c, true])) as Record<(typeof ALL_CATEGORIES)[number], boolean>;
		const store = new InsightsStore();
		store.startRun('n.md', 'm', 'full');
		store.setNotice('Only part of this note was sent.');
		body.render(store.getState(), filter);
		expect(root.querySelector('.insights-notice')?.textContent).toBe('Only part of this note was sent.');

		store.startRun('n.md', 'm', 'full');
		body.render(store.getState(), filter);
		expect(root.querySelector('.insights-notice')).toBeNull();
	});
});
