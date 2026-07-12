// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { InsightsView, type InsightsViewDeps } from '../../src/ui/InsightsView';
import { InsightsStore } from '../../src/runner/InsightsStore';
import { DEFAULT_SETTINGS, type InsightsSettings } from '../../src/settings';
import type { Insight } from '../../src/types';

// Obsidian augments HTMLElement with createDiv/createEl/createSpan/empty/setText/
// addClass/removeClass/toggleClass/hasClass/setAttr. jsdom elements don't have
// these, so install them (mirroring tests/__mocks__/obsidian.ts) letting
// InsightsView render into a real DOM tree the tests can query.
function addObsidianMethods(el: HTMLElement): void {
	const proto = el as unknown as Record<string, unknown>;
	proto['createDiv'] = (opts?: { cls?: string | string[]; text?: string }): HTMLElement => {
		const child = document.createElement('div');
		addObsidianMethods(child);
		applyOpts(child, opts);
		el.appendChild(child);
		return child;
	};
	proto['createEl'] = (
		tag: string,
		opts?: { cls?: string | string[]; text?: string; attr?: Record<string, string> },
	): HTMLElement => {
		const child = document.createElement(tag as keyof HTMLElementTagNameMap);
		addObsidianMethods(child);
		applyOpts(child, opts);
		if (opts?.attr) {
			for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, String(v));
		}
		el.appendChild(child);
		return child;
	};
	proto['createSpan'] = (opts?: { cls?: string | string[]; text?: string }): HTMLElement =>
		(proto['createEl'] as (
			tag: string,
			opts?: { cls?: string | string[]; text?: string },
		) => HTMLElement)('span', opts);
	proto['empty'] = (): void => {
		while (el.firstChild) el.removeChild(el.firstChild);
	};
	proto['setText'] = (text: string): void => {
		el.textContent = text;
	};
	proto['setAttr'] = (name: string, value: string | number | boolean | null): void => {
		if (value === null) el.removeAttribute(name);
		else el.setAttribute(name, String(value));
	};
	proto['addClass'] = (cls: string): void => {
		el.classList.add(cls);
	};
	proto['removeClass'] = (cls: string): void => {
		el.classList.remove(cls);
	};
	proto['hasClass'] = (cls: string): boolean => el.classList.contains(cls);
	proto['toggleClass'] = (cls: string, value: boolean): void => {
		el.classList.toggle(cls, value);
	};
}

function applyOpts(el: HTMLElement, opts?: { cls?: string | string[]; text?: string }): void {
	if (!opts) return;
	if (opts.cls) {
		const classes = typeof opts.cls === 'string' ? opts.cls.split(' ') : opts.cls;
		for (const cls of classes) el.classList.add(cls);
	}
	if (opts.text) el.textContent = opts.text;
}

function makeSettings(overrides: Partial<InsightsSettings> = {}): InsightsSettings {
	return { ...DEFAULT_SETTINGS, ...overrides };
}

/**
 * Build an InsightsView whose containerEl has a content root at children[1]
 * (the index Obsidian's real ItemView uses). The mock ItemView ships an empty
 * container, so we install that structure ourselves; onOpen empties and renders
 * into children[1].
 */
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
	const container = document.createElement('div');
	addObsidianMethods(container);
	container.createDiv(); // children[0] — unused placeholder, mirrors Obsidian's structure
	container.createDiv(); // children[1] — content root onOpen renders into
	view.containerEl = container;
	return view;
}

function rootOf(view: InsightsView): HTMLElement {
	const root = view.containerEl.children[1];
	if (!root) throw new Error('test setup: content root missing from containerEl');
	return root as HTMLElement;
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
		const view = makeView(store, makeSettings({ autoRun: true }));

		await view.onOpen();

		const root = rootOf(view);
		const empty = root.querySelector('.insights-empty');
		expect(empty).not.toBeNull();
		expect(empty?.textContent).toContain('insights will appear');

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

		const bodyEl = root.querySelector('.insights-body');
		if (!bodyEl) throw new Error('test setup: .insights-body missing');
		const emptySpy = vi.spyOn(bodyEl as unknown as { empty: () => void }, 'empty');

		store.pushThinkingStep({ kind: 'text', text: 'a reasoning step', at: 1 });

		// renderBody starts with this.bodyEl.empty(); if it ran, the spy fires.
		expect(emptySpy).not.toHaveBeenCalled();
		expect(root.querySelector('.insights-empty')).not.toBeNull();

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

		const bodyEl = root.querySelector('.insights-body');
		if (!bodyEl) throw new Error('test setup: .insights-body missing');
		const emptySpy = vi.spyOn(bodyEl as unknown as { empty: () => void }, 'empty');

		store.pushThinkingStep({ kind: 'text', text: 'a reasoning step', at: 1 });

		expect(emptySpy).not.toHaveBeenCalled();
		expect(root.querySelector('.insights-empty')).not.toBeNull();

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
});
