import { ItemView, type WorkspaceLeaf } from 'obsidian';
import type { Insight, InsightCategory } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsStore, InsightsState } from '../runner/InsightsStore';
import type { InsightsRunner } from '../runner/InsightsRunner';
import type { InsightsSettings } from '../settings';
import { renderInsightCard } from './InsightCard';
import { debounce } from '../util/debounce';

export const INSIGHTS_VIEW_TYPE = 'insights-view';

export interface InsightsViewDeps {
	store: InsightsStore;
	runner: InsightsRunner;
	getSettings: () => InsightsSettings;
	saveSettings: () => Promise<void>;
}

const CATEGORY_LABELS: Record<InsightCategory, string> = {
	improvement: 'Improvement',
	'next-idea': 'Next idea',
	connection: 'Connection',
	'counter-argument': 'Counter',
	reference: 'Reference',
	custom: 'Other',
};

export class InsightsView extends ItemView {
	private deps: InsightsViewDeps;
	private unsubscribe: (() => void) | null = null;
	private filter: Record<InsightCategory, boolean>;
	private statusEl!: HTMLElement;
	private statusDot!: HTMLElement;
	private backendBadge!: HTMLElement;
	private bodyEl!: HTMLElement;
	private footerEl!: HTMLElement;
	private chipsEl!: HTMLElement;
	private guidanceEl!: HTMLTextAreaElement;
	private debouncedSaveGuidance: ReturnType<typeof debounce<[string]>>;

	constructor(leaf: WorkspaceLeaf, deps: InsightsViewDeps) {
		super(leaf);
		this.deps = deps;
		this.filter = Object.fromEntries(
			ALL_CATEGORIES.map((c) => [c, true]),
		) as Record<InsightCategory, boolean>;
		this.debouncedSaveGuidance = debounce((value: string) => {
			const settings = this.deps.getSettings();
			settings.defaultGuidance = value;
			void this.deps.saveSettings();
		}, 500);
	}

	getViewType(): string {
		return INSIGHTS_VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Insights';
	}

	getIcon(): string {
		return 'lightbulb';
	}

	async onOpen(): Promise<void> {
		const root = this.containerEl.children[1] as HTMLElement;
		root.empty();
		root.addClass('insights-root');

		this.renderHeader(root);
		this.bodyEl = root.createDiv({ cls: 'insights-body' });
		this.footerEl = root.createDiv({ cls: 'insights-footer' });

		this.unsubscribe = this.deps.store.subscribe((state) => this.render(state));
	}

	async onClose(): Promise<void> {
		this.unsubscribe?.();
		this.unsubscribe = null;
	}

	private renderHeader(root: HTMLElement): void {
		const header = root.createDiv({ cls: 'insights-header' });

		const statusRow = header.createDiv({ cls: 'insights-status-row' });
		this.statusDot = statusRow.createDiv({ cls: 'insights-status-dot' });
		this.statusEl = statusRow.createSpan({ cls: 'insights-status-label', text: 'Idle' });
		this.backendBadge = statusRow.createSpan({ cls: 'insights-backend-badge', text: '' });

		const regenBtn = statusRow.createEl('button', {
			cls: 'insights-regen-btn',
			text: 'Regenerate',
		});
		regenBtn.addEventListener('click', () => {
			void this.deps.runner.run({ force: true, reason: 'manual' });
		});

		const guidanceWrap = header.createDiv({ cls: 'insights-guidance' });
		guidanceWrap.createEl('label', { text: 'Guidance', cls: 'insights-guidance-label' });
		this.guidanceEl = guidanceWrap.createEl('textarea', {
			cls: 'insights-guidance-input',
			attr: {
				placeholder: 'e.g. focus on technical accuracy, push back on weak claims',
				rows: '2',
			},
		});
		this.guidanceEl.value = this.deps.getSettings().defaultGuidance ?? '';
		this.guidanceEl.addEventListener('input', () => {
			this.debouncedSaveGuidance(this.guidanceEl.value);
		});

		this.chipsEl = header.createDiv({ cls: 'insights-chips' });
		for (const category of ALL_CATEGORIES) {
			const chip = this.chipsEl.createEl('button', {
				cls: 'insights-chip insights-chip--toggle',
				text: CATEGORY_LABELS[category],
			});
			chip.dataset.category = category;
			chip.dataset.active = 'true';
			chip.addEventListener('click', () => {
				this.filter[category] = !this.filter[category];
				chip.dataset.active = String(this.filter[category]);
				const state = this.deps.store.getState();
				this.renderBody(state);
			});
		}
	}

	private render(state: InsightsState): void {
		this.renderStatus(state);
		this.renderBody(state);
		this.renderFooter(state);
	}

	private renderStatus(state: InsightsState): void {
		this.statusDot.removeClass('is-idle', 'is-busy', 'is-error');
		switch (state.status.kind) {
			case 'idle':
				this.statusDot.addClass('is-idle');
				this.statusEl.setText('Idle');
				break;
			case 'generating':
				this.statusDot.addClass('is-busy');
				this.statusEl.setText('Generating…');
				break;
			case 'error':
				this.statusDot.addClass('is-error');
				this.statusEl.setText(`Error: ${state.status.message}`);
				break;
			case 'aborted':
				this.statusDot.addClass('is-idle');
				this.statusEl.setText('Aborted');
				break;
		}
		if (state.searchBackend) {
			this.backendBadge.setText(`search: ${state.searchBackend}`);
			this.backendBadge.removeClass('is-hidden');
		} else {
			this.backendBadge.addClass('is-hidden');
		}
	}

	private renderBody(state: InsightsState): void {
		this.bodyEl.empty();
		const settings = this.deps.getSettings();

		const isGenerating = state.status.kind === 'generating';
		const visible = this.filterInsights(state.insights);
		const previous = this.filterInsights(state.previousInsights);

		if (visible.length === 0 && previous.length === 0) {
			if (isGenerating) {
				this.renderSkeleton();
			} else if (state.status.kind === 'error') {
				this.bodyEl.createDiv({
					cls: 'insights-empty',
					text: state.status.message,
				});
			} else {
				this.bodyEl.createDiv({
					cls: 'insights-empty',
					text: settings.autoRun
						? 'Type in a note for a moment and insights will appear here.'
						: 'Auto-run is disabled. Click Regenerate to fetch insights for the active note.',
				});
			}
			return;
		}

		const groups = new Map<InsightCategory, Insight[]>();
		const list = visible.length > 0 ? visible : previous;
		const dim = visible.length === 0 && isGenerating;

		for (const insight of list) {
			const arr = groups.get(insight.category) ?? [];
			arr.push(insight);
			groups.set(insight.category, arr);
		}

		for (const category of ALL_CATEGORIES) {
			const items = groups.get(category);
			if (!items || items.length === 0) continue;
			const group = this.bodyEl.createDiv({ cls: 'insights-group' });
			group.createDiv({
				cls: 'insights-group__heading',
				text: `${CATEGORY_LABELS[category]} · ${items.length}`,
			});
			for (const insight of items) {
				renderInsightCard(group, {
					insight,
					app: this.app,
					notePath: state.notePath,
					parent: this,
					dim,
				});
			}
		}

		if (isGenerating && visible.length > 0 && visible.length < settings.maxInsights) {
			this.renderInlineSpinner();
		}
	}

	private renderSkeleton(): void {
		const skel = this.bodyEl.createDiv({ cls: 'insights-skeleton' });
		skel.createDiv({ cls: 'insights-skeleton__line' });
		skel.createDiv({ cls: 'insights-skeleton__line' });
		skel.createDiv({ cls: 'insights-skeleton__line is-short' });
	}

	private renderInlineSpinner(): void {
		this.bodyEl.createDiv({ cls: 'insights-thinking', text: 'Looking for more…' });
	}

	private renderFooter(state: InsightsState): void {
		this.footerEl.empty();
		const parts: string[] = [];
		if (state.model) parts.push(state.model);
		if (state.lastLatencyMs != null) parts.push(`${(state.lastLatencyMs / 1000).toFixed(1)}s`);
		if (state.notePath) parts.push(state.notePath);
		this.footerEl.setText(parts.join(' · '));
	}

	private filterInsights(insights: Insight[]): Insight[] {
		return insights.filter((i) => this.filter[i.category] !== false);
	}
}
