import { ItemView, type WorkspaceLeaf } from 'obsidian';
import type { Insight, InsightCategory, RunMode } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsStore, InsightsState } from '../runner/InsightsStore';
import type { InsightsRunner } from '../runner/InsightsRunner';
import type { InsightsSettings } from '../settings';
import { renderInsightCard } from './InsightCard';
import { renderThinkingPanel } from './ThinkingPanel';
import { CATEGORY_LABELS } from './labels';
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

	// Body render signature: tracks what was last rendered so we skip unnecessary rebuilds.
	private lastBodySig = '';
	// Timer for clearing isNew/isUpdated transient flags after a short delay.
	private clearFlagsTimer: ReturnType<typeof setTimeout> | null = null;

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
		// Flush so any pending guidance text is saved rather than discarded.
		this.debouncedSaveGuidance.flush();
		this.unsubscribe?.();
		this.unsubscribe = null;
		if (this.clearFlagsTimer !== null) {
			clearTimeout(this.clearFlagsTimer);
			this.clearFlagsTimer = null;
		}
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
		});
		this.pauseBtn.addEventListener('click', () => {
			void this.togglePause();
		});

		this.regenBtn = statusRow.createEl('button', {
			cls: 'insights-regen-btn',
			text: 'Generate',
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
				// Force body rebuild by clearing the cached signature when the filter changes.
				this.lastBodySig = '';
				this.renderBody(state);
			});
		}
	}

	private render(state: InsightsState): void {
		this.renderStatus(state);
		this.renderThinking(state);
		this.renderBodyIfChanged(state);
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

	/**
	 * Compute a cheap signature over the parts of state that determine what
	 * the body renders. We skip rebuilding the DOM when the signature is
	 * unchanged — avoiding thrash during streaming thinking steps.
	 */
	private bodySignature(state: InsightsState): string {
		const statusKind = state.status.kind;
		const insightSig = state.insights
			.map((i) => `${i.id}:${i.title}:${i.body}:${i.stale ? 1 : 0}:${i.isNew ? 1 : 0}:${i.isUpdated ? 1 : 0}`)
			.join('|');
		const filterSig = ALL_CATEGORIES.map((c) => (this.filter[c] ? '1' : '0')).join('');
		const settings = this.deps.getSettings();
		const autoRunSig = settings.autoRun ? '1' : '0';
		const maxInsightsSig = String(settings.maxInsights ?? '');
		// Status kind drives which empty-state is shown (skeleton, error text, idle hint).
		return `${statusKind}|${insightSig}|${filterSig}|${autoRunSig}|${maxInsightsSig}`;
	}

	private renderBodyIfChanged(state: InsightsState): void {
		const sig = this.bodySignature(state);
		if (sig === this.lastBodySig) return;
		this.lastBodySig = sig;
		this.renderBody(state);
		this.scheduleTransientFlagClear(state);
	}

	/**
	 * If any rendered insight has isNew or isUpdated set, schedule a one-shot
	 * timer to clear those flags so highlight styling doesn't persist forever.
	 * Resets any previously scheduled timer.
	 */
	private scheduleTransientFlagClear(state: InsightsState): void {
		if (this.clearFlagsTimer !== null) {
			clearTimeout(this.clearFlagsTimer);
			this.clearFlagsTimer = null;
		}
		const hasTransient = state.insights.some((i) => i.isNew || i.isUpdated);
		if (!hasTransient) return;
		this.clearFlagsTimer = setTimeout(() => {
			this.clearFlagsTimer = null;
			this.deps.store.clearTransientFlags();
		}, 2000);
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

	private renderInlineSpinner(): void {
		this.bodyEl.createDiv({ cls: 'insights-thinking-trail', text: 'Looking for more…' });
	}

	private renderFooter(state: InsightsState): void {
		this.footerEl.empty();
		const parts: string[] = [];
		if (state.lastMode) parts.push(`mode: ${state.lastMode}`);
		if (state.model) parts.push(state.model);
		if (state.lastLatencyMs != null) parts.push(`${(state.lastLatencyMs / 1000).toFixed(1)}s`);
		if (state.notePath) parts.push(state.notePath);
		this.footerEl.setText(parts.join(' · '));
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

function labelForMode(mode: RunMode): string {
	switch (mode) {
		case 'full': return 'Full regenerate';
		case 'revise': return 'Incremental';
		case 'reanchor-only': return 'Re-anchor';
	}
}
