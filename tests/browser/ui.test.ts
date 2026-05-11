// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderInsightCard } from '../../src/ui/InsightCard';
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

	it('renders all category labels correctly', () => {
		const labelMap: Record<string, string> = {
			improvement: 'Improvement',
			'next-idea': 'Next idea',
			connection: 'Connection',
			'counter-argument': 'Counter',
			reference: 'Reference',
			custom: 'Note',
		};
		for (const [category, expectedLabel] of Object.entries(labelMap)) {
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
