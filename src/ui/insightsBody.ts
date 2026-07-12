import type { App, Component } from 'obsidian';
import type { Insight, InsightCategory } from '../types';
import { ALL_CATEGORIES } from '../types';
import type { InsightsState } from '../runner/InsightsStore';
import type { InsightsSettings } from '../settings';
import { renderInsightCard, type InsightCardHandle } from './InsightCard';
import { CATEGORY_LABELS } from './labels';

export interface InsightsBodyOptions {
	bodyEl: HTMLElement;
	state: InsightsState;
	filter: Record<InsightCategory, boolean>;
	settings: InsightsSettings;
	app: App;
	parent: Component;
	getSettings: () => InsightsSettings;
	onDismiss: (id: string) => void;
	onApplied: (id: string) => void;
}

export function renderInsightsBody(opts: InsightsBodyOptions): InsightCardHandle[] {
	const { bodyEl, state, filter, settings, app, parent, getSettings, onDismiss, onApplied } = opts;
	bodyEl.empty();

	const isGenerating = state.status.kind === 'generating';
	const visible = state.insights.filter((i) => filter[i.category] !== false);
	if (visible.length === 0) {
		if (isGenerating) {
			renderSkeleton(bodyEl);
		} else if (state.status.kind === 'error') {
			bodyEl.createDiv({ cls: 'insights-empty', text: state.status.message });
		} else {
			bodyEl.createDiv({
				cls: 'insights-empty',
				text: settings.autoRun
					? 'Type in a note for a moment and insights will appear here.'
					: 'Auto-run is disabled. Click Regenerate to fetch insights for the active note.',
			});
		}
		return [];
	}

	const groups = new Map<InsightCategory, Insight[]>();
	for (const insight of visible) {
		const arr = groups.get(insight.category) ?? [];
		arr.push(insight);
		groups.set(insight.category, arr);
	}

	const handles: InsightCardHandle[] = [];
	for (const category of ALL_CATEGORIES) {
		const items = groups.get(category);
		if (!items || items.length === 0) continue;
		const group = bodyEl.createDiv({ cls: 'insights-group' });
		group.createDiv({
			cls: 'insights-group__heading',
			text: `${CATEGORY_LABELS[category]} · ${items.length}`,
		});
		for (const insight of items) {
			handles.push(
				renderInsightCard(group, {
					insight,
					app,
					notePath: state.notePath,
					parent,
					getSettings,
					onDismiss,
					onApplied,
				}),
			);
		}
	}

	if (isGenerating && visible.length < settings.maxInsights) {
		bodyEl.createDiv({ cls: 'insights-thinking-trail', text: 'Looking for more…' });
	}
	return handles;
}

function renderSkeleton(bodyEl: HTMLElement): void {
	const skel = bodyEl.createDiv({ cls: 'insights-skeleton' });
	skel.createDiv({ cls: 'insights-skeleton__line' });
	skel.createDiv({ cls: 'insights-skeleton__line' });
	skel.createDiv({ cls: 'insights-skeleton__line is-short' });
}
