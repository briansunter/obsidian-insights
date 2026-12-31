import { ItemView, Notice, type WorkspaceLeaf } from 'obsidian';
import type { InsightCategory } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsStore, InsightsState } from '../runner/InsightsStore';
import type { InsightsRunner } from '../runner/InsightsRunner';
import type { InsightsSettings } from '../settings';
import { InsightsBody } from './insightsBody';
import { renderThinkingPanel } from './ThinkingPanel';
import { CATEGORY_LABELS } from './labels';
import { debounce } from '../util/debounce';
import { buildBodySignature } from './bodySignature';

// Keep the existing public import path stable while the pure helper lives in
// its own module with the rest of the body-rendering logic.
export { buildBodySignature } from './bodySignature';
export type { BodySignatureSettings } from './bodySignature';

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
	private guidancePending = false;

	private noteEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private thinkingEl!: HTMLElement;
	private body!: InsightsBody;
	private footerEl!: HTMLElement;
	private chipsEl!: HTMLElement;
	private filterSummary!: HTMLElement;
	private resetBtn!: HTMLButtonElement;
	private guidanceEl!: HTMLTextAreaElement;
	private regenBtn!: HTMLButtonElement;
	private pauseBtn!: HTMLButtonElement;
	private debouncedSaveGuidance: ReturnType<typeof debounce<[string]>>;

	// Body render signature: tracks what was last rendered so we skip unnecessary rebuilds.
	private lastBodySig = '';
	// Timer for clearing isNew/isUpdated transient flags after a short delay.
	private clearFlagsTimer: number | null = null;

	constructor(leaf: WorkspaceLeaf, deps: InsightsViewDeps) {
		super(leaf);
		this.deps = deps;
		this.filter = Object.fromEntries(
			ALL_CATEGORIES.map((c) => [c, true]),
		) as Record<InsightCategory, boolean>;
		this.debouncedSaveGuidance = debounce((value: string) => {
			this.guidancePending = false;
			this.deps.getSettings().defaultGuidance = value;
			void this.persistSettings();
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
		const root = this.contentEl;
		root.empty();
		root.addClass('insights-root');

		this.renderHeader(root);
		this.thinkingExpanded = this.deps.getSettings().showThinking;
		this.thinkingEl = root.createDiv();
		this.body = new InsightsBody(root.createDiv({ cls: 'insights-body' }), {
			app: this.app, parent: this, getSettings: this.deps.getSettings,
			onDismiss: (id, path) => this.deps.store.dismissInsight(id, path),
			resetFilters: () => this.resetFilters(),
		});
		this.footerEl = root.createDiv({ cls: 'insights-footer' });
		this.lastBodySig = '';

		this.unsubscribe = this.deps.store.subscribe((state) => this.render(state));
	}

	async onClose(): Promise<void> {
		// Flush so any pending guidance text is saved rather than discarded.
		this.debouncedSaveGuidance.flush();
		this.body?.dispose();
		this.unsubscribe?.();
		this.unsubscribe = null;
		if (this.clearFlagsTimer !== null) {
			window.clearTimeout(this.clearFlagsTimer);
			this.clearFlagsTimer = null;
		}
	}

	private renderHeader(root: HTMLElement): void {
		const header = root.createDiv({ cls: 'insights-header' });

		const statusRow = header.createDiv({ cls: 'insights-status-row' });
		const context = statusRow.createDiv({ cls: 'insights-context' });
		this.noteEl = context.createEl('h2', { cls: 'insights-note-title' });
		this.statusEl = context.createSpan( { cls: 'insights-status-label', attr: { role: 'status' } });
		this.pauseBtn = statusRow.createEl('button', {
			cls: 'insights-pause-btn',
			text: 'Pause',
		});
		this.pauseBtn.addEventListener('click', () => {
			void this.togglePause();
		});

		this.regenBtn = statusRow.createEl('button', {
			cls: 'insights-regen-btn mod-cta',
			text: 'Generate',
		});
		this.regenBtn.addEventListener('click', () => {
			if (this.deps.store.getState().status.kind === 'generating') {
				this.deps.runner.abort();
				return;
			}
			this.debouncedSaveGuidance.flush();
			void this.deps.runner.run({ force: true, reason: 'manual' });
		});

		const options = header.createEl('details', { cls: 'insights-options' });
		this.filterSummary = options.createEl('summary');
		const guidanceWrap = options.createDiv({ cls: 'insights-guidance' });
		const guidanceLabel = guidanceWrap.createEl('label', { text: 'Writing guidance', cls: 'insights-guidance-label' });
		this.guidanceEl = guidanceLabel.createEl('textarea', {
			cls: 'insights-guidance-input',
			attr: {
				placeholder: 'e.g. focus on technical accuracy, push back on weak claims',
				rows: '2',
			},
		});
		this.guidanceEl.value = this.deps.getSettings().defaultGuidance ?? '';
		this.guidanceEl.addEventListener('input', () => {
			this.guidancePending = true;
			this.debouncedSaveGuidance(this.guidanceEl.value);
		});

		const filterRow = options.createDiv({ cls: 'insights-filter-row' });
		filterRow.createSpan({ text: 'Show categories' });
		this.resetBtn = filterRow.createEl('button', { text: 'Show all' });
		this.resetBtn.onclick = () => {
			this.resetFilters();
			this.filterSummary.focus();
		};
		this.chipsEl = options.createDiv({ cls: 'insights-chips' });
		for (const category of ALL_CATEGORIES) {
			const chip = this.chipsEl.createEl('button', {
				cls: 'insights-chip insights-chip--toggle',
				text: CATEGORY_LABELS[category],
			});
			chip.dataset.category = category;
			chip.setAttribute('aria-pressed', String(this.filter[category]));
			chip.addEventListener('click', () => {
				this.filter[category] = !this.filter[category];
				this.renderBodyIfChanged(this.deps.store.getState());
			});
		}
	}

	private resetFilters(): void {
		for (const category of ALL_CATEGORIES) this.filter[category] = true;
		this.renderBodyIfChanged(this.deps.store.getState());
	}

	private renderFilters({ insights }: InsightsState): void {
		let hidden = 0;
		for (const chip of Array.from(this.chipsEl.querySelectorAll('button'))) {
			const category = chip.dataset.category as InsightCategory;
			const count = insights.filter((i) => i.category === category).length;
			chip.setAttribute('aria-pressed', String(this.filter[category]));
			chip.setText(CATEGORY_LABELS[category] + (count ? ` · ${count}` : ''));
			if (!this.filter[category]) hidden += count;
		}
		this.resetBtn.hidden = ALL_CATEGORIES.every((category) => this.filter[category]);
		const suffix = this.resetBtn.hidden ? '' : hidden ? ` · ${hidden} hidden` : ' · Filtered';
		this.filterSummary.setText('Guidance and filters' + suffix);
	}

	private render(state: InsightsState): void {
		const guidance = this.deps.getSettings().defaultGuidance;
		if (!this.guidancePending && this.guidanceEl.value !== guidance) this.guidanceEl.value = guidance;
		this.renderStatus(state);
		this.renderThinking(state);
		this.renderBodyIfChanged(state);
		this.renderFooter(state);
	}

	private renderStatus(state: InsightsState): void {
		const { paused, apiKey, autoRun } = this.deps.getSettings();
		const name = state.notePath?.split('/').pop()?.replace(/\.md$/i, '');
		this.noteEl.setText(name || 'Insights');
		this.noteEl.title = state.notePath ?? '';
		const status = state.status;
		const labels = { idle: 'Ready', generating: 'Generating…', error: 'Generation failed', aborted: 'Cancelled' };
		let label = labels[status.kind];
		if (status.kind === 'idle') {
			if (!apiKey.trim()) label = 'Setup needed';
			else if (!state.notePath) label = 'No note open';
			else if (autoRun && paused) label = 'Auto-run paused';
		}
		if (this.statusEl.textContent !== label) this.statusEl.setText(label);
		this.statusEl.dataset.status = status.kind;

		const isGenerating = state.status.kind === 'generating';
		const hasInsights = state.insights.length > 0;
		this.regenBtn.setText(isGenerating ? 'Stop' : hasInsights ? 'Regenerate' : 'Generate');
		this.regenBtn.disabled = !isGenerating && !apiKey.trim();
		this.regenBtn.title = isGenerating ? 'Stop the current run'
			: this.regenBtn.disabled ? 'Add an API key in Settings → Insights' : 'Review the open note';
		this.regenBtn.toggleClass('mod-cta', !isGenerating);

		this.pauseBtn.hidden = !autoRun;
		this.pauseBtn.setText(paused ? 'Resume' : 'Pause');
		this.pauseBtn.toggleClass('is-paused', paused);
		this.pauseBtn.setAttr(
			'aria-label',
			paused ? 'Resume auto-run on edit' : 'Pause auto-run on edit',
		);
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

	private renderBodyIfChanged(state: InsightsState): void {
		const sig = buildBodySignature(state, this.filter, this.deps.getSettings());
		if (sig === this.lastBodySig) return;
		this.lastBodySig = sig;
		this.renderFilters(state);
		this.body.render(state, this.filter);
		this.scheduleTransientFlagClear(state);
	}

	/**
	 * If any rendered insight has isNew or isUpdated set, schedule a one-shot
	 * timer to clear those flags so highlight styling doesn't persist forever.
	 * Resets any previously scheduled timer.
	 */
	private scheduleTransientFlagClear(state: InsightsState): void {
		if (this.clearFlagsTimer !== null) {
			window.clearTimeout(this.clearFlagsTimer);
			this.clearFlagsTimer = null;
		}
		const hasTransient = state.insights.some((i) => i.isNew || i.isUpdated);
		if (!hasTransient) return;
		this.clearFlagsTimer = window.setTimeout(() => {
			this.clearFlagsTimer = null;
			this.deps.store.clearTransientFlags();
		}, 2000);
	}

	private renderFooter(state: InsightsState): void {
		this.footerEl.empty();
		const parts: string[] = [];
		if (state.lastMode) parts.push({ full: 'Full run', revise: 'Revision', 'reanchor-only': 'Anchors refreshed' }[state.lastMode]);
		if (state.model) parts.push(state.model);
		if (state.lastLatencyMs != null) parts.push(`${(state.lastLatencyMs / 1000).toFixed(1)}s`);
		if (state.searchBackend) parts.push(`${state.searchBackend} search`);
		this.footerEl.hidden = parts.length === 0;
		this.footerEl.setText(parts.join(' · '));
	}

	private async togglePause(): Promise<void> {
		const settings = this.deps.getSettings();
		settings.paused = !settings.paused;
		await this.persistSettings();
		this.renderStatus(this.deps.store.getState());
	}

	private async persistSettings(): Promise<void> {
		try {
			await this.deps.saveSettings();
		} catch (err) {
			console.error('[insights] settings save failed:', err);
			new Notice('Insights: settings could not be saved; changes were reverted.');
			if (!this.guidancePending && this.guidanceEl) {
				this.guidanceEl.value = this.deps.getSettings().defaultGuidance ?? '';
			}
		}
	}
}
