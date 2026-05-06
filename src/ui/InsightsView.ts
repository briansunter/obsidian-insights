import { ItemView, setIcon, type WorkspaceLeaf } from 'obsidian';
import type { Insight, InsightCategory } from '../types';
import { ALL_CATEGORIES, CATEGORY_LABELS, labelForMode } from '../types';
import type { InsightsStore, InsightsState } from '../runner/InsightsStore';
import type { InsightsRunner } from '../runner/InsightsRunner';
import type { InsightsSettings } from '../settings';
import { renderInsightCard } from './InsightCard';
import { renderThinkingPanel } from './ThinkingPanel';
import { debounce } from '../util/debounce';

export const INSIGHTS_VIEW_TYPE = 'insights-view';

export interface InsightsViewDeps {
	store: InsightsStore;
	runner: InsightsRunner;
	getSettings: () => InsightsSettings;
	saveSettings: () => Promise<void>;
}

export class InsightsView extends ItemView {
	private deps: InsightsViewDeps;
	private unsubscribe: (() => void) | null = null;
	private filter: Record<InsightCategory, boolean>;
	private thinkingExpanded = false;

	private statusEl!: HTMLElement;
	private statusDot!: HTMLElement;
	private backendBadge!: HTMLElement;
	private modeBadge!: HTMLElement;
	private thinkingEl!: HTMLElement;
	private bodyEl!: HTMLElement;
	private footerEl!: HTMLElement;
	private chipsEl!: HTMLElement;
	private guidanceEl!: HTMLTextAreaElement;
	private regenBtn!: HTMLButtonElement;
	private pauseBtn!: HTMLButtonElement;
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
		this.thinkingEl = root.createDiv();
		this.bodyEl = root.createDiv({ cls: 'insights-body' });
		this.footerEl = root.createDiv({ cls: 'insights-footer' });

		this.unsubscribe = this.deps.store.subscribe((state) => this.render(state));
	}

	async onClose(): Promise<void> {
		this.debouncedSaveGuidance.cancel();
		this.unsubscribe?.();
		this.unsubscribe = null;
	}

	private renderHeader(root: HTMLElement): void {
		const header = root.createDiv({ cls: 'insights-header' });

		const statusRow = header.createDiv({ cls: 'insights-status-row' });
		this.statusDot = statusRow.createDiv({ cls: 'insights-status-dot' });
		this.statusEl = statusRow.createSpan({ cls: 'insights-status-label', text: 'Idle' });
		this.modeBadge = statusRow.createSpan({ cls: 'insights-mode-badge' });
		this.backendBadge = statusRow.createSpan({ cls: 'insights-backend-badge' });

		this.pauseBtn = statusRow.createEl('button', {
			cls: 'insights-pause-btn',
			text: 'Pause',
			attr: { 'aria-label': 'Pause insight generation' },
		});
		this.pauseBtn.addEventListener('click', () => {
			void this.togglePause();
		});

		this.regenBtn = statusRow.createEl('button', {
			cls: 'insights-regen-btn',
			text: 'Generate',
			attr: { 'aria-label': 'Generate insights for the active note' },
		});
		this.regenBtn.addEventListener('click', () => {
			void this.deps.runner.run({ force: true, reason: 'manual' });
		});

		const guidanceWrap = header.createDiv({ cls: 'insights-guidance' });
		guidanceWrap.createEl('label', { text: 'Guidance', cls: 'insights-guidance-label' });
		this.guidanceEl = guidanceWrap.createEl('textarea', {
			cls: 'insights-guidance-input',
			attr: {
				placeholder: 'e.g. focus on technical accuracy, push back on weak claims',
				rows: '2',
				'aria-label': 'Default guidance for insight runs',
			},
		});
		this.guidanceEl.value = this.deps.getSettings().defaultGuidance ?? '';
		this.guidanceEl.addEventListener('input', () => {
			this.debouncedSaveGuidance(this.guidanceEl.value);
		});

		this.chipsEl = header.createDiv({
			cls: 'insights-chips',
			attr: { role: 'group', 'aria-label': 'Filter visible insight categories' },
		});
		for (const category of ALL_CATEGORIES) {
			const chip = this.chipsEl.createEl('button', {
				cls: `insights-chip insights-chip--toggle insights-chip--${category}`,
				text: CATEGORY_LABELS[category],
				attr: {
					'aria-pressed': 'true',
					'aria-label': `Toggle ${CATEGORY_LABELS[category]} insights`,
				},
			});
			chip.dataset.category = category;
			chip.dataset.active = 'true';
			chip.addEventListener('click', () => {
				this.filter[category] = !this.filter[category];
				chip.dataset.active = String(this.filter[category]);
				chip.setAttr('aria-pressed', String(this.filter[category]));
				this.renderBody(this.deps.store.getState());
			});
		}
	}

	private render(state: InsightsState): void {
		this.renderStatus(state);
		this.renderThinking(state);
		this.renderBody(state);
		this.renderFooter(state);
	}

	private renderStatus(state: InsightsState): void {
		const paused = this.deps.getSettings().paused;
		this.statusDot.removeClass('is-idle', 'is-busy', 'is-error', 'is-paused');
		if (paused && state.status.kind !== 'generating') {
			this.statusDot.addClass('is-paused');
			this.statusEl.setText('Paused');
		} else {
			switch (state.status.kind) {
				case 'idle':
					this.statusDot.addClass('is-idle');
					this.statusEl.setText('Idle');
					break;
				case 'generating':
					this.statusDot.addClass('is-busy');
					this.statusEl.setText(labelForMode(state.status.mode));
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
		}

		const isGenerating = state.status.kind === 'generating';
		const hasInsights = state.insights.length > 0;
		this.regenBtn.setText(isGenerating ? 'Generating…' : hasInsights ? 'Regenerate' : 'Generate');
		this.regenBtn.disabled = isGenerating;

		this.pauseBtn.setText(paused ? 'Resume' : 'Pause');
		this.pauseBtn.toggleClass('is-paused', paused);
		this.pauseBtn.setAttr(
			'aria-label',
			paused ? 'Resume insight generation' : 'Pause insight generation',
		);

		this.modeBadge.removeClass('is-hidden');
		if (state.lastMode) {
			this.modeBadge.setText(labelForMode(state.lastMode));
			this.modeBadge.dataset.mode = state.lastMode;
		} else {
			this.modeBadge.addClass('is-hidden');
		}

		if (state.searchBackend) {
			this.backendBadge.setText(`search: ${state.searchBackend}`);
			this.backendBadge.removeClass('is-hidden');
		} else {
			this.backendBadge.addClass('is-hidden');
		}
	}

	private renderThinking(state: InsightsState): void {
		const busy = state.status.kind === 'generating';
		renderThinkingPanel(
			this.thinkingEl,
			{
				steps: state.thinking,
				expanded: this.thinkingExpanded,
				busy,
			},
			() => {
				this.thinkingExpanded = !this.thinkingExpanded;
				this.renderThinking(this.deps.store.getState());
			},
		);
	}

	private renderBody(state: InsightsState): void {
		this.bodyEl.empty();
		const settings = this.deps.getSettings();

		const isGenerating = state.status.kind === 'generating';
		const visible = this.filterInsights(state.insights);

		if (visible.length === 0) {
			if (isGenerating) {
				this.renderSkeleton();
			} else if (state.status.kind === 'error') {
				this.renderEmpty('alert-circle', state.status.message);
			} else {
				this.renderEmpty(
					'lightbulb',
					settings.autoRun
						? 'Type in a note for a moment and insights will appear here.'
						: 'Auto-run is disabled. Click Generate to fetch insights for the active note.',
				);
			}
			return;
		}

		const groups = new Map<InsightCategory, Insight[]>();
		for (const insight of visible) {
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
					getSettings: this.deps.getSettings,
					onDismiss: (id) => this.deps.store.dismissInsight(id),
					onApplied: (id) => this.deps.store.dismissInsight(id),
				});
			}
		}

		if (isGenerating && visible.length < settings.maxInsights) {
			this.renderInlineSpinner();
		}
	}

	private renderSkeleton(): void {
		const skel = this.bodyEl.createDiv({ cls: 'insights-skeleton' });
		skel.createDiv({ cls: 'insights-skeleton__line' });
		skel.createDiv({ cls: 'insights-skeleton__line' });
		skel.createDiv({ cls: 'insights-skeleton__line is-short' });
	}

	private renderEmpty(iconName: string, message: string): void {
		const empty = this.bodyEl.createDiv({ cls: 'insights-empty' });
		const icon = empty.createDiv({ cls: 'insights-empty__icon' });
		setIcon(icon, iconName);
		empty.createDiv({ text: message });
	}

	private renderInlineSpinner(): void {
		this.bodyEl.createDiv({ cls: 'insights-thinking-trail', text: 'Looking for more…' });
	}

	private renderFooter(state: InsightsState): void {
		this.footerEl.empty();
		const parts: string[] = [];
		if (state.model) parts.push(state.model);
		if (state.lastLatencyMs != null) parts.push(`${(state.lastLatencyMs / 1000).toFixed(1)}s`);
		if (state.notePath) parts.push(basename(state.notePath));
		this.footerEl.setText(parts.join(' · '));
		if (state.notePath) this.footerEl.setAttr('title', state.notePath);
	}

	private filterInsights(insights: Insight[]): Insight[] {
		return insights.filter((i) => this.filter[i.category] !== false);
	}

	private async togglePause(): Promise<void> {
		const settings = this.deps.getSettings();
		settings.paused = !settings.paused;
		await this.deps.saveSettings();
		this.renderStatus(this.deps.store.getState());
	}
}

function basename(path: string): string {
	const slash = path.lastIndexOf('/');
	const file = slash >= 0 ? path.slice(slash + 1) : path;
	return file.replace(/\.md$/, '');
}
