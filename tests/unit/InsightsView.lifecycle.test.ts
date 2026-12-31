// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { InsightsView, type InsightsViewDeps } from '../../src/ui/InsightsView';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { Insight } from '../../src/types';

import { makeElement } from '../helpers/obsidianDom';

function makeSettings(overrides: Partial<InsightsSettings> = {}): InsightsSettings {
	return { ...DEFAULT_SETTINGS, ...overrides };
}

function makeView(
	store: InsightsStore,
	settings: InsightsSettings,
	saveSettings: () => Promise<void> = vi.fn(async () => {}),
): InsightsView {
	const deps: InsightsViewDeps = {
		store,
		// InsightsView only invokes runner.run on a Generate click, which these
		// tests never trigger, so a no-op stub is sufficient.
		runner: { run: vi.fn() } as never,
		getSettings: () => settings,
		saveSettings,
	};
	const view = new InsightsView({} as never, deps);
	view.contentEl = makeElement();
	return view;
}

function rootOf(view: InsightsView): HTMLElement {
	return view.contentEl;
}

function makeInsight(overrides: Partial<Insight> = {}): Insight {
	return {
		id: 'insight-1',
		category: 'improvement',
		title: 'Tighten this paragraph',
		body: 'Body text',
		source: { kind: 'current-note', from: 1, to: 3 },
		confidence: 0.8,
		originalAnchorText: 'anchor',
		currentAnchorText: 'anchor',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 1,
		lastTouchedAt: 1,
		isNew: false,
		...overrides,
	};
}

describe('InsightsView open/close lifecycle — body render cache', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('renders the empty state into the body on initial open', async () => {
		const store = new InsightsStore();
		const settings = makeSettings({ autoRun: true });
		const view = makeView(store, settings);

		await view.onOpen();

		const root = rootOf(view);
		const empty = root.querySelector('.insights-empty');
		expect(empty).not.toBeNull();
		expect(empty?.textContent).toContain('Settings → Insights');
		const generate = root.querySelector<HTMLButtonElement>('.insights-regen-btn')!;
		expect(generate.disabled).toBe(true);
		settings.apiKey = 'stub';
		store.refresh();
		expect(generate.disabled).toBe(false);
		expect(root.querySelector('.insights-empty')?.textContent).toContain('Open a Markdown note');
		store.clearForNote('draft.md');
		expect(root.querySelector('.insights-empty')?.textContent).toContain('insights will appear');

		await view.onClose();
	});

	it('re-renders the empty state on reopen even when store state is unchanged', async () => {
		// Regression: lastBodySig survives onClose() (only timer/unsubscribe
		// cleanup runs there). On reopen, onOpen builds a fresh empty bodyEl and
		// subscribes — but if the cache still matches the unchanged state,
		// renderBodyIfChanged skips the initial render and the sidebar stays
		// blank. onOpen must invalidate the cache first.
		const store = new InsightsStore();
		const view = makeView(store, makeSettings({ autoRun: true }));
		const root = rootOf(view);

		await view.onOpen();
		expect(root.querySelector('.insights-empty')).not.toBeNull();

		await view.onClose();

		// Store state is identical to the first open.
		await view.onOpen();
		expect(root.querySelector('.insights-empty')).not.toBeNull();

		await view.onClose();
	});

	it('re-renders insight cards on reopen even when store state is unchanged', async () => {
		const store = new InsightsStore();
		const insight = makeInsight();
		store.startRun('notes/test.md', 'claude-haiku-4-5', 'full');
		store.replaceInsights([insight], 'notes/test.md', 'claude-haiku-4-5', 'full');
		store.finishRun('full');
		expect(store.getState().insights).toHaveLength(1);

		const view = makeView(store, makeSettings());
		const root = rootOf(view);

		await view.onOpen();
		expect(root.querySelector('.insights-card')).not.toBeNull();

		await view.onClose();

		// Same insight set, unchanged — cards must re-render into the fresh body.
		await view.onOpen();
		expect(root.querySelector('.insights-card')).not.toBeNull();

		await view.onClose();
	});

	it('does not rebuild the body when only thinking steps change during an open session', async () => {
		// The signature optimization must survive the fix: thinking-only updates
		// (rendered separately, excluded from the body signature) still skip the
		// body rebuild while the view stays open.
		const store = new InsightsStore();
		const view = makeView(store, makeSettings());
		const root = rootOf(view);

		await view.onOpen();

		const empty = root.querySelector('.insights-empty');
		store.pushThinkingStep({ kind: 'text', text: 'a reasoning step', at: 1 });
		expect(root.querySelector('.insights-empty')).toBe(empty);

		await view.onClose();
	});

	it('still skips thinking-only rebuilds after a close/reopen', async () => {
		// The cache invalidation on reopen must force only the *initial* render;
		// afterwards the signature is re-established and thinking-only updates
		// again skip the rebuild.
		const store = new InsightsStore();
		const view = makeView(store, makeSettings());
		const root = rootOf(view);

		await view.onOpen();
		await view.onClose();
		await view.onOpen();

		const empty = root.querySelector('.insights-empty');
		store.pushThinkingStep({ kind: 'text', text: 'a reasoning step', at: 1 });
		expect(root.querySelector('.insights-empty')).toBe(empty);

		await view.onClose();
	});

	it('swallows a failed pause save after restoring the settings value', async () => {
		const store = new InsightsStore();
		const settings = makeSettings();
		const saveSettings = vi.fn(async () => {
			// Mirror InsightsPlugin.saveSettings() rollback before rejecting.
			settings.paused = false;
			throw new Error('disk full');
		});
		const view = makeView(store, settings, saveSettings);

		await view.onOpen();
		await (view as unknown as { togglePause: () => Promise<void> }).togglePause();

		expect(saveSettings).toHaveBeenCalledTimes(1);
		expect(settings.paused).toBe(false);
		await view.onClose();
	});

	it('keeps fix guidance while highlight flags expire and other cards are dismissed', async () => {
		const store = new InsightsStore();
		store.replaceInsights([makeInsight({ isNew: true }), makeInsight({ id: 'other' })], 'draft.md', 'model', 'full');
		const view = makeView(store, makeSettings());
		await view.onOpen();
		const root = rootOf(view);
		const card = root.querySelector<HTMLElement>('.insights-card')!;
		card.querySelector<HTMLButtonElement>('.insights-card__fix-caret')!.click();
		const input = card.querySelector('textarea')!;
		input.value = 'Keep the tone';
		vi.advanceTimersByTime(2000);
		store.dismissInsight('other');
		expect(root.querySelector('.insights-card')).toBe(card);
		expect(card.classList.contains('is-new')).toBe(false);
		expect(card.querySelector('textarea')?.value).toBe('Keep the tone');
		expect(card.querySelector('.insights-card__fix-caret')?.getAttribute('aria-expanded')).toBe('true');
		await view.onClose();
	});

	it('recovers all filtered results with the empty-state action', async () => {
		const store = new InsightsStore();
		store.replaceInsights([makeInsight()], 'draft.md', 'model', 'full');
		const view = makeView(store, makeSettings());
		await view.onOpen();
		const root = rootOf(view);
		const filter = root.querySelector<HTMLButtonElement>('.insights-chips [data-category="improvement"]')!;
		filter.click();
		expect(filter.getAttribute('aria-pressed')).toBe('false');
		expect(root.querySelector('.insights-card')).toBeNull();
		root.querySelector<HTMLButtonElement>('.insights-empty button')!.click();
		expect(root.querySelector('.insights-card')).not.toBeNull();
		expect(filter.getAttribute('aria-pressed')).toBe('true');
		await view.onClose();
	});

	it('keeps hidden results discoverable when the filters are collapsed', async () => {
		const store = new InsightsStore();
		store.replaceInsights([makeInsight(), makeInsight({ id: 'two', category: 'connection' })], 'draft.md', 'model', 'full');
		const view = makeView(store, makeSettings());
		await view.onOpen();
		const root = rootOf(view);
		const filter = root.querySelector<HTMLButtonElement>('.insights-chips [data-category="connection"]')!;
		expect(filter.textContent).toContain('Connection · 1');
		filter.click();
		expect(root.querySelector('summary')?.textContent).toContain('1 hidden');
		expect(root.querySelectorAll('.insights-card')).toHaveLength(1);
		const reset = root.querySelector<HTMLButtonElement>('.insights-filter-row button')!;
		expect(reset.hidden).toBe(false);
		reset.click();
		expect(reset.hidden).toBe(true);
		expect(root.querySelector('summary')?.textContent).toBe('Guidance and filters');
		expect(root.querySelectorAll('.insights-card')).toHaveLength(2);
		await view.onClose();
	});

	it('stops a running generation without changing the auto-run preference', async () => {
		const store = new InsightsStore();
		const settings = makeSettings({ apiKey: 'test' });
		const runner = { run: vi.fn(), abort: vi.fn(() => store.abortRun()) };
		const view = new InsightsView({} as never, {
			store, runner: runner as never, getSettings: () => settings, saveSettings: vi.fn(),
		});
		view.contentEl = makeElement();
		store.startRun('draft.md', 'model', 'full');
		await view.onOpen();
		const button = rootOf(view).querySelector<HTMLButtonElement>('.insights-regen-btn')!;
		expect(button.textContent).toBe('Stop');
		button.click();
		expect(runner.abort).toHaveBeenCalledOnce();
		expect(runner.run).not.toHaveBeenCalled();
		expect(settings.paused).toBe(false);
		expect(button.textContent).toBe('Generate');
		button.click();
		expect(runner.run).toHaveBeenCalledWith({ force: true, reason: 'manual' });
		await view.onClose();
	});

	it('keeps existing activity rows on updates and removes them when a new run starts', async () => {
		const store = new InsightsStore();
		const view = makeView(store, makeSettings({ showThinking: true }));
		await view.onOpen();
		store.startRun('draft.md', 'example', 'full');
		store.pushThinkingStep({ kind: 'text', text: 'First', at: 1 });
		const root = rootOf(view);
		const list = root.querySelector<HTMLElement>('.insights-thinking-panel__list')!;
		const first = list.firstElementChild;
		store.pushThinkingStep({ kind: 'text', text: 'Second', at: 2 });
		expect(list.firstElementChild).toBe(first);
		expect(list.children.length).toBe(2);
		const second = list.lastElementChild;
		for (let n = 3; n <= 201; n++) store.pushThinkingStep({ kind: 'text', text: String(n), at: n });
		expect(list.firstElementChild).toBe(second);
		expect(list.children.length).toBe(200);
		store.startRun('draft.md', 'example', 'full');
		expect(root.querySelector('.insights-thinking-step')).toBeNull();
		await view.onClose();
	});
});
