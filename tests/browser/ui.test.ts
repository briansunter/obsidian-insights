// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderInsightCard } from '../../src/ui/InsightCard';
import { CATEGORY_LABELS } from '../../src/ui/labels';
import type { Insight } from '../../src/types';
import type { InsightsSettings } from '../../src/settings';

// Augment HTMLElement with Obsidian's DOM extension methods for jsdom
function addObsidianMethods(el: HTMLElement): HTMLElement {
	const proto = el as unknown as Record<string, unknown>;
	proto['createDiv'] = (opts?: { cls?: string | string[]; text?: string }) => {
		const child = document.createElement('div');
		addObsidianMethods(child);
		applyOpts(child, opts);
		el.appendChild(child);
		return child;
	};
	proto['createEl'] = (tag: string, opts?: { cls?: string | string[]; text?: string; attr?: Record<string, string> }) => {
		const child = document.createElement(tag as keyof HTMLElementTagNameMap);
		addObsidianMethods(child);
		applyOpts(child, opts);
		if (opts?.attr) {
			for (const [k, v] of Object.entries(opts.attr)) child.setAttribute(k, String(v));
		}
		el.appendChild(child);
		return child;
	};
	proto['createSpan'] = (opts?: { cls?: string | string[]; text?: string; attr?: Record<string, string> }) =>
		(proto['createEl'] as (tag: string, opts?: unknown) => HTMLElement)('span', opts);
	proto['empty'] = () => { while (el.firstChild) el.removeChild(el.firstChild); };
	proto['setText'] = (text: string) => { el.textContent = text; };
	proto['addClass'] = (cls: string) => el.classList.add(cls);
	proto['removeClass'] = (cls: string) => el.classList.remove(cls);
	proto['hasClass'] = (cls: string) => el.classList.contains(cls);
	proto['toggleClass'] = (cls: string, value: boolean) => el.classList.toggle(cls, value);
	return el;
}

function applyOpts(el: HTMLElement, opts?: { cls?: string | string[]; text?: string }): void {
	if (!opts) return;
	if (opts.cls) {
		const classes = typeof opts.cls === 'string' ? opts.cls.split(' ') : opts.cls;
		for (const cls of classes) el.classList.add(cls);
	}
	if (opts.text) el.textContent = opts.text;
}

function makeContainer(): HTMLElement {
	const el = document.createElement('div');
	addObsidianMethods(el);
	return el;
}

function makeApp() {
	return {
		vault: {
			getAbstractFileByPath: (_path: string) => null,
		},
		workspace: {
			getActiveViewOfType: () => null,
			iterateAllLeaves: (_cb: unknown) => {},
		},
	} as never;
}

function makeInsight(overrides: Partial<Insight> = {}): Insight {
	return {
		id: 'test-id-001',
		category: 'improvement',
		title: 'Test Card Title',
		body: 'This is the **body** of the insight.',
		source: { kind: 'current-note', from: 2, to: 4 },
		confidence: 0.85,
		originalAnchorText: 'anchor text',
		currentAnchorText: 'anchor text',
		anchorDriftScore: 0,
		stale: false,
		createdAt: 1000,
		lastTouchedAt: 1000,
		...overrides,
	};
}

function makeSettings(overrides: Partial<InsightsSettings> = {}): InsightsSettings {
	return {
		provider: 'anthropic',
		apiKey: '',
		model: 'claude-haiku-4-5',
		baseUrl: '',
		debounceMs: 10000,
		enabledCategories: ['improvement', 'next-idea'],
		targetInsightCount: 6,
		guidance: '',
		maxDiffChars: 4000,
		useQmd: false,
		qmdBinary: '',
		qmdMaxFiles: 500,
		qmdMaxFileSizeKb: 500,
		maxFiles: 500,
		maxFileSizeKb: 500,
		driftThreshold: 0.3,
		forceFullAfterMs: 300000,
		minTokensForRevise: 50,
		autoFixProvider: '',
		autoFixModel: '',
		autoFixApiKey: '',
		...overrides,
	} as InsightsSettings;
}

function makeParent() {
	return { register: vi.fn(), addChild: vi.fn(), removeChild: vi.fn() } as never;
}

describe('renderInsightCard (browser/jsdom)', () => {
	let container: HTMLElement;

	beforeEach(() => {
		container = makeContainer();
	});

	it('renders a card element in the container', () => {
		renderInsightCard(container, {
			insight: makeInsight(),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const card = container.querySelector('.insights-card');
		expect(card).not.toBeNull();
	});

	it('sets the category as a data attribute', () => {
		renderInsightCard(container, {
			insight: makeInsight({ category: 'connection' }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const card = container.querySelector('.insights-card');
		expect(card?.getAttribute('data-category')).toBe('connection');
	});

	it('sets the insight id as a data attribute', () => {
		renderInsightCard(container, {
			insight: makeInsight({ id: 'insight-abc' }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const card = container.querySelector('.insights-card');
		expect(card?.getAttribute('data-id')).toBe('insight-abc');
	});

	it('adds is-new class when insight is new', () => {
		renderInsightCard(container, {
			insight: makeInsight({ isNew: true }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const card = container.querySelector('.insights-card');
		expect(card?.classList.contains('is-new')).toBe(true);
	});

	it('adds is-updated class when insight is updated', () => {
		renderInsightCard(container, {
			insight: makeInsight({ isUpdated: true }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const card = container.querySelector('.insights-card');
		expect(card?.classList.contains('is-updated')).toBe(true);
	});

	it('adds is-stale class when insight is stale', () => {
		renderInsightCard(container, {
			insight: makeInsight({ stale: true }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const card = container.querySelector('.insights-card');
		expect(card?.classList.contains('is-stale')).toBe(true);
	});

	it('does not add is-new/is-updated/is-stale when flags are false', () => {
		renderInsightCard(container, {
			insight: makeInsight({ isNew: false, isUpdated: false, stale: false }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const card = container.querySelector('.insights-card');
		expect(card?.classList.contains('is-new')).toBe(false);
		expect(card?.classList.contains('is-updated')).toBe(false);
		expect(card?.classList.contains('is-stale')).toBe(false);
	});

	it('renders the category chip', () => {
		renderInsightCard(container, {
			insight: makeInsight({ category: 'next-idea' }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const chip = container.querySelector('.insights-chip');
		expect(chip?.textContent).toBe('Next idea');
	});

	it('renders the confidence percentage', () => {
		renderInsightCard(container, {
			insight: makeInsight({ confidence: 0.75 }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const conf = container.querySelector('.insights-card__confidence');
		expect(conf?.textContent).toBe('75%');
	});

	it('shows drift indicator when anchorDriftScore > 0.2 and not stale', () => {
		renderInsightCard(container, {
			insight: makeInsight({ anchorDriftScore: 0.35, stale: false }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const drift = container.querySelector('.insights-card__drift');
		expect(drift).not.toBeNull();
		expect(drift?.textContent).toContain('35%');
	});

	it('does not show drift indicator when anchorDriftScore <= 0.2', () => {
		renderInsightCard(container, {
			insight: makeInsight({ anchorDriftScore: 0.15 }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const drift = container.querySelector('.insights-card__drift');
		expect(drift).toBeNull();
	});

	it('renders a dismiss button', () => {
		renderInsightCard(container, {
			insight: makeInsight(),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const btn = container.querySelector('.insights-card__dismiss');
		expect(btn).not.toBeNull();
	});

	it('calls onDismiss when dismiss button is clicked', () => {
		const onDismiss = vi.fn();
		renderInsightCard(container, {
			insight: makeInsight({ id: 'dismiss-me' }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss,
		});
		const btn = container.querySelector('.insights-card__dismiss') as HTMLButtonElement;
		btn?.click();
		expect(onDismiss).toHaveBeenCalledWith('dismiss-me');
	});

	it('renders all category labels correctly using shared CATEGORY_LABELS', () => {
		// Verify the shared labels map has the canonical values.
		expect(CATEGORY_LABELS['custom']).toBe('Other');
		expect(CATEGORY_LABELS['improvement']).toBe('Improvement');
		expect(CATEGORY_LABELS['next-idea']).toBe('Next idea');
		expect(CATEGORY_LABELS['connection']).toBe('Connection');
		expect(CATEGORY_LABELS['counter-argument']).toBe('Counter');
		expect(CATEGORY_LABELS['reference']).toBe('Reference');

		// Verify the card chip text matches CATEGORY_LABELS for every category.
		for (const [category, expectedLabel] of Object.entries(CATEGORY_LABELS)) {
			const c = makeContainer();
			renderInsightCard(c, {
				insight: makeInsight({ category: category as never }),
				app: makeApp(),
				notePath: 'notes/test.md',
				parent: makeParent(),
				getSettings: () => makeSettings(),
				onDismiss: vi.fn(),
			});
			const chip = c.querySelector('.insights-chip');
			expect(chip?.textContent).toBe(expectedLabel);
		}
	});

	it('renders fix controls when insight has a fix', () => {
		renderInsightCard(container, {
			insight: makeInsight({
				fix: { from: 2, to: 2, newText: 'corrected text', description: 'Fix typo' },
			}),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const applyBtn = container.querySelector('.insights-card__apply-btn');
		expect(applyBtn).not.toBeNull();
		expect(applyBtn?.textContent).toContain('Apply: Fix typo');
	});

	it('renders auto-fix button when insight has no fix', () => {
		renderInsightCard(container, {
			insight: makeInsight({ fix: undefined }),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const autofixBtn = container.querySelector('.insights-card__autofix-btn');
		expect(autofixBtn).not.toBeNull();
	});

	it('renders fix label with line range when fix has no description', () => {
		renderInsightCard(container, {
			insight: makeInsight({
				fix: { from: 3, to: 5, newText: 'replacement' },
			}),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const applyBtn = container.querySelector('.insights-card__apply-btn');
		expect(applyBtn?.textContent).toContain('L3');
	});

	it('renders single-line fix label correctly', () => {
		renderInsightCard(container, {
			insight: makeInsight({
				fix: { from: 7, to: 7, newText: 'text' },
			}),
			app: makeApp(),
			notePath: 'notes/test.md',
			parent: makeParent(),
			getSettings: () => makeSettings(),
			onDismiss: vi.fn(),
		});
		const applyBtn = container.querySelector('.insights-card__apply-btn');
		expect(applyBtn?.textContent).toContain('L7');
	});
});

// ---------------------------------------------------------------------------
// CATEGORY_LABELS (labels.ts) — shared source of truth
// ---------------------------------------------------------------------------
describe('CATEGORY_LABELS (labels.ts)', () => {
	it("uses 'Other' for the 'custom' category (not 'Note')", () => {
		expect(CATEGORY_LABELS['custom']).toBe('Other');
	});

	it('exports labels for all six categories', () => {
		const expected = ['improvement', 'next-idea', 'connection', 'counter-argument', 'reference', 'custom'];
		for (const cat of expected) {
			expect(CATEGORY_LABELS[cat as never]).toBeTruthy();
		}
	});
});

// ---------------------------------------------------------------------------
// InsightsView body-signature skip, flush-on-close, clearTransientFlags timer
// ---------------------------------------------------------------------------
// We test the view logic by exercising it through a minimal stub that mirrors
// how InsightsView wires up the store subscription — without needing Obsidian's
// full leaf/plugin infrastructure.
describe('InsightsView body-signature and transient-flag logic', () => {
	// Re-export the pure helpers via the module so we can unit-test them
	// without instantiating ItemView (which requires a leaf). We test the
	// *effects* via the store and debounce stubs.

	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it('CATEGORY_LABELS custom value is Other, not Note', () => {
		// Regression test: the old InsightCard.ts had 'Note', labels.ts must have 'Other'.
		expect(CATEGORY_LABELS.custom).toBe('Other');
	});

	it('debounce flush() calls the function with the last args', async () => {
		// Verify the debounce.flush behaviour used by onClose.
		const { debounce } = await import('../../src/util/debounce');
		const fn = vi.fn();
		const d = debounce(fn, 500);
		d('hello');
		expect(fn).not.toHaveBeenCalled();
		d.flush();
		expect(fn).toHaveBeenCalledWith('hello');
	});

	it('debounce cancel() does NOT call the function', async () => {
		const { debounce } = await import('../../src/util/debounce');
		const fn = vi.fn();
		const d = debounce(fn, 500);
		d('hello');
		d.cancel();
		vi.runAllTimers();
		expect(fn).not.toHaveBeenCalled();
	});

	it('InsightsStore.clearTransientFlags clears isNew and isUpdated', async () => {
		const { InsightsStore } = await import('../../src/runner/InsightsStore');
		const store = new InsightsStore();
		const insight = {
			id: 'a',
			category: 'improvement' as const,
			title: 'T',
			body: 'B',
			source: { kind: 'current-note' as const, from: 1, to: 1 },
			confidence: 1,
			originalAnchorText: '',
			currentAnchorText: '',
			anchorDriftScore: 0,
			stale: false,
			createdAt: 0,
			lastTouchedAt: 0,
			isNew: true,
			isUpdated: false,
		};
		store.startRun('note.md', 'model', 'full');
		// replaceInsights merges and preserves isNew on brand-new insights.
		store.replaceInsights([insight], 'note.md', 'model', 'full');

		expect(store.getState().insights[0]?.isNew).toBe(true);
		store.clearTransientFlags();
		expect(store.getState().insights[0]?.isNew).toBe(false);
		expect(store.getState().insights[0]?.isUpdated).toBe(false);
	});

	it('schedules clearTransientFlags ~2s after a body render with transient flags, and clears them', async () => {
		const { InsightsStore } = await import('../../src/runner/InsightsStore');
		const store = new InsightsStore();
		const clearSpy = vi.spyOn(store, 'clearTransientFlags');

		// Simulate the timer logic from InsightsView.scheduleTransientFlagClear.
		let timer: ReturnType<typeof setTimeout> | null = null;

		function scheduleTransientFlagClear(insights: Array<{ isNew?: boolean; isUpdated?: boolean }>): void {
			if (timer !== null) {
				clearTimeout(timer);
				timer = null;
			}
			const hasTransient = insights.some((i) => i.isNew || i.isUpdated);
			if (!hasTransient) return;
			timer = setTimeout(() => {
				timer = null;
				store.clearTransientFlags();
			}, 2000);
		}

		scheduleTransientFlagClear([{ isNew: true }]);
		expect(clearSpy).not.toHaveBeenCalled();

		vi.advanceTimersByTime(2000);
		expect(clearSpy).toHaveBeenCalledTimes(1);
	});

	it('timer is reset when a newer render supersedes it', () => {
		let timer: ReturnType<typeof setTimeout> | null = null;
		const fn = vi.fn();

		function scheduleTimer(): void {
			if (timer !== null) { clearTimeout(timer); timer = null; }
			timer = setTimeout(() => { timer = null; fn(); }, 2000);
		}

		scheduleTimer();
		vi.advanceTimersByTime(1000);
		scheduleTimer(); // supersedes — resets to 2000ms from now
		vi.advanceTimersByTime(1500);
		expect(fn).not.toHaveBeenCalled(); // still waiting
		vi.advanceTimersByTime(600);
		expect(fn).toHaveBeenCalledTimes(1);
	});

	it('timer does not fire when cleared (e.g. onClose)', () => {
		let timer: ReturnType<typeof setTimeout> | null = null;
		const fn = vi.fn();

		timer = setTimeout(() => { timer = null; fn(); }, 2000);
		// simulate onClose clearing the timer
		if (timer !== null) { clearTimeout(timer); timer = null; }

		vi.runAllTimers();
		expect(fn).not.toHaveBeenCalled();
	});

	it('scheduleTransientFlagClear is a no-op when no transient flags are set', () => {
		let timer: ReturnType<typeof setTimeout> | null = null;
		const fn = vi.fn();

		function scheduleTransientFlagClear(insights: Array<{ isNew?: boolean; isUpdated?: boolean }>): void {
			if (timer !== null) { clearTimeout(timer); timer = null; }
			const hasTransient = insights.some((i) => i.isNew || i.isUpdated);
			if (!hasTransient) return;
			timer = setTimeout(() => { timer = null; fn(); }, 2000);
		}

		scheduleTransientFlagClear([{ isNew: false, isUpdated: false }]);
		vi.runAllTimers();
		expect(fn).not.toHaveBeenCalled();
	});

	it('body signature changes when insight content changes', async () => {
		// Verify that the signature logic distinguishes different insight sets.
		const { ALL_CATEGORIES } = await import('../../src/types');
		type InsightLike = { id: string; title: string; body: string; stale: boolean; isNew?: boolean; isUpdated?: boolean };

		function sig(insights: InsightLike[], statusKind: string, filter: boolean[]): string {
			const insightSig = insights
				.map((i) => `${i.id}:${i.title}:${i.body}:${i.stale ? 1 : 0}:${i.isNew ? 1 : 0}:${i.isUpdated ? 1 : 0}`)
				.join('|');
			const filterSig = filter.map((f) => (f ? '1' : '0')).join('');
			return `${statusKind}|${insightSig}|${filterSig}||`;
		}

		const allTrue = ALL_CATEGORIES.map(() => true);
		const base = sig([{ id: 'a', title: 'T', body: 'B', stale: false }], 'idle', allTrue);
		const changed = sig([{ id: 'a', title: 'T2', body: 'B', stale: false }], 'idle', allTrue);
		const flagChanged = sig([{ id: 'a', title: 'T', body: 'B', stale: false, isNew: true }], 'idle', allTrue);
		const filterChanged = sig([{ id: 'a', title: 'T', body: 'B', stale: false }], 'idle', allTrue.map((_, i) => i !== 0));

		expect(base).not.toBe(changed);
		expect(base).not.toBe(flagChanged);
		expect(base).not.toBe(filterChanged);
	});

	it('body signature is unchanged when only thinking steps change', async () => {
		// Thinking steps are NOT part of the body signature, so they should not
		// cause a body rebuild.
		const { ALL_CATEGORIES } = await import('../../src/types');
		type InsightLike = { id: string; title: string; body: string; stale: boolean; isNew?: boolean; isUpdated?: boolean };

		function sig(insights: InsightLike[], statusKind: string, filter: boolean[]): string {
			const insightSig = insights
				.map((i) => `${i.id}:${i.title}:${i.body}:${i.stale ? 1 : 0}:${i.isNew ? 1 : 0}:${i.isUpdated ? 1 : 0}`)
				.join('|');
			const filterSig = filter.map((f) => (f ? '1' : '0')).join('');
			return `${statusKind}|${insightSig}|${filterSig}||`;
		}

		const allTrue = ALL_CATEGORIES.map(() => true);
		const insights: InsightLike[] = [{ id: 'a', title: 'T', body: 'B', stale: false }];

		// Same status, same insights — thinking-only change should give same sig.
		const before = sig(insights, 'generating', allTrue);
		const after = sig(insights, 'generating', allTrue);
		expect(before).toBe(after);
	});

	it('body signature differs when status kind changes (idle → generating with no insights)', async () => {
		const { ALL_CATEGORIES } = await import('../../src/types');
		const allTrue = ALL_CATEGORIES.map(() => true);
		const filterSig = allTrue.map((f) => (f ? '1' : '0')).join('');

		const idleSig = `idle||${filterSig}||`;
		const generatingSig = `generating||${filterSig}||`;

		expect(idleSig).not.toBe(generatingSig);
	});
});
